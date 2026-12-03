# Asset pack and asset sources

Deployed builds read runtime assets from one uncompressed pack on the asset CDN
(an R2 public bucket). Local development reads the repository copies.
`src/asset-pack/source.ts` is the only place that decides which source to use,
so loaders ask for an `AssetPath` and never build asset URLs themselves.

## Source selection

| Situation | Source |
| --- | --- |
| `vite` dev server (any host, including LAN devices) | Repository (`/src/assets/...`, with the HTML preloads) |
| Production build served from a loopback host (`vite preview` on localhost) | Repository (`/assets/...` emitted by Vite) |
| Production build on any other host | Pack on the CDN; per-asset fallback to the repository copy |
| Production build with `VITE_ASSET_PACK_BASE` set | Pack at that base (absolute, or relative to the page), loopback included |

`VITE_ASSET_PACK_BASE` exists so that the pack path can be exercised locally.
Build with `VITE_ASSET_PACK_BASE=/`, copy the pack into the output folder and
run `vite preview` on it. The CDN bucket's CORS allows only the deployed origin,
so localhost cannot reach the real bucket.

## Fallback contract

- An asset delivered from the pack is never requested from the repository.
- Any failure is final for the session: an error, a status other than `206`, a
  short body, or 15 s with no bytes. Unfinished assets in that range, and every
  later request, go to the repository copies. Assets that already arrived
  complete stay in use.
- A `200` is treated as failure and aborted at once, because a server that
  ignores `Range` would otherwise stream all of the pack's roughly 47 MB.
- Pack fetches never reject. A prefetch nobody has awaited yet must not surface
  as an `unhandledrejection`, because `main.ts` treats that as a fatal boot error.
- Response headers are not read (R2 does not expose `Content-Range` to CORS).
  The byte count is checked instead. The file name is content-addressed, so it
  cannot hold different bytes.

## Pack layout and ordering

`scripts/asset-pack.mjs` owns the format: a `JBPK` header, a JSON index, then
entries aligned to 64 bytes at absolute offsets. Its file name is
`jelly-assets-<first 16 hex of the pack's SHA-256>.pak`.

The ORDER list puts each load group in one contiguous byte range, so each group
costs a single range request:

- mobile startup is `wood_base_4k` followed by the shared startup set;
- desktop startup is the shared set followed by the 8K `wood_base`;
- the fish GLB and the four Soccer turf maps follow as lazy groups.

Mobile therefore never downloads the 14 MB desktop albedo, and neither platform
downloads the lazy assets at startup. `scripts/verify-asset-pack.mjs` checks
that each group is one range. Requests made in the same task are batched into
one range per run of adjacent entries.

A range is streamed and split directly into one exact-size buffer per asset as
the bytes arrive. Each asset resolves as soon as its last byte lands, so the
environments can start PMREM while the wood is still downloading. No consumer
holds on to the whole range; the cage and the environment textures keep their
own buffers for the session. Images go through a temporary object URL into
the same `TextureLoader` path as before, and the URL is revoked once loading
finishes. The fish GLB is parsed from its buffer.

## Startup

`main.ts` calls `prefetchAssets(startupAssetPaths(mobile))` before it imports
the runtime. This takes the place of the HTML preloads, which the build strips
(`stripRepositoryAssetPreloads` in `vite.config.js`), so startup transfer still
overlaps module loading and WebGPU start. Without the strip, a deployed page
would download every startup asset a second time from the repository. Byte
progress across the startup set drives the loading bar; see
[Input, audio, and UI](input-audio-ui.md).

## Changing assets

1. Add a new runtime file to `ORDER` in `scripts/asset-pack.mjs`, placed with
   its load group. The packer refuses unlisted files.
2. Run `npm run pack:assets`. It writes the pack to `dev-assets/deployed_pack/`
   and regenerates `src/asset-pack/manifest.generated.ts`: the file name, entry
   ranges, the `AssetPath` union, and literal `new URL()` fallbacks that Vite
   emits into `dist/`.
3. Upload the new pack. The bucket must serve it as `application/octet-stream`,
   uncompressed, and CORS must allow `GET` and `HEAD` and the `Range` header from
   the deployed origin.

`npm run build` rebuilds the pack in memory and refuses to build if the
manifest does not match `src/assets`. A stale manifest would point valid ranges
at the wrong bytes. A missing upload of a new name is safe, because it only
causes the repository fallback.
