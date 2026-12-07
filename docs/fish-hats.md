# Fish hats

Three hats stand on their own turned stands on the floor at the big fat fish's left,
left to right: the lion dance hat, the whale hat and a plain stainless-steel bowl. She
wears them with the jelly's rules (see [Head wearables](head-wearables.md)). Code:
`src/graphics/hats/` (the hats) and `src/worlds/fish/facilities/hat-stands/` (stands,
rules, placement).

## The plush hats are ports, not re-models

`refs/lion-hat.html` and `refs/whale-hat.html` are the authored sources. Their shape,
meshing, embroidery, fur and materials are ported unchanged (the lion is then made deeper
for her head: see "The lion's depth"); when changing a hat,
change it in the reference first and port again. Each hat is built in its own units
(about a centimetre on the reference) with the reference's origin, and placed with one
uniform scale (`unit` in `catalog.ts`). Things that had to change, and why:

- The references used `positionWorld` in their materials because their world was the
  hat's frame. In game those read `positionLocal`.
- Fur strands are simulated and drawn in the hat's frame, so a carried hat needs no
  re-simulation. Each strand mesh refreshes its hat-local camera position and the window
  key-light's view-space direction in `onBeforeRender`, hoists view-space tangent/normal,
  colour ramp, AO and per-strand jitter to the vertex stage (clamping the interpolated
  varyings in the fragment shader so 4× MSAA pixel-center extrapolation on sub-pixel
  sliver triangles cannot blow up into HDR bloom orbs), skips `aCen` on non-pompom
  systems, and collapses far-side strands (`dot(nRoot, toCamRoot) < backCull`) on the
  closed hood coats (not thin tubes or small-core pompoms whose strands wrap the
  silhouette) to degenerate zero-area ribbons at their root before rasterisation.
  Ribbons stay `DoubleSide` because strands curving across the view ray can twist
  `sideDir` between segments. A pompom's `uModel` is its pose relative to the hat root,
  not its world matrix.
- The rest pose is written by a compute pass. The references built it on the CPU,
  which for millions of strands blocked the main thread for seconds.
- Everything readable is TypeScript; only the two build workers are kept as the
  references compiled them (`build.worker.js`: minified, lint-exempt, the hats' only
  JavaScript). Their job contracts are typed where they are called (`WorkerPool.run<T>`
  in each hat's build). Edits to them: the whale's `spout` job takes a strand
  density like the other fur jobs, and the lion's takes the fit (a first `{sculpt}` message
  with sculpt parameters, a placement on patch jobs, symmetric x bounds ±17.03 and meshing bounds back to z = -20.5); hot SDF, `ogrid` and `spout` loops also replace `Math.hypot` / per-voxel array allocations with scalar math and slice-sized SDF buffers, and the whale's buried spout core meshes at `h = 0.15` (and its buried trim core tube is subsampled from the full-res centreline while `trimRoots` keeps the full centreline). Both skins are X-symmetric, so workers mesh only the left half (`x <= 0`) and `skin.worker.ts` mirrors it during slab merging (the whale's skin worker builds only the hem curve, not the full shape) alongside a coarse inset shadow proxy. The main thread keeps only the lion's sculpt (~30 ms), needed by its modelled parts, and modelled accessories (horn, knots, cords, beads, fangs, tongue, eyes, buried cores) use game-scale tessellation.
- Helpers both references carried identical copies of (noise, smoothstep, mesh repair)
  live once in `kit/shape-math.ts`; each hat keeps its own smooth-min and normalise,
  which differ between them.
- The references set `sheenColorNode` on several materials. three.js has no such
  property, so it never did anything; typing the port removed it without changing the
  look.

## Fur density and LOD

The references fill a 1254 px frame. In game a hat covers a fraction of that, so
`FUR_DENSITY` builds a quarter of the strands and widens each ribbon four times (with the
whale's trim ring halved relative to the reference's 4× over-dense `3600` at matching
ribbon width). Strand segment counts `P` match physical length (`P = 3` on ~1 mm short
plush and trim, `4` on spout and medium pompoms, `5` on long mane and tassel pompoms)
with pointed single-triangle tips (`2·P − 3` triangles per strand). Both skins mesh at a
0.59 mm edge (`SKIN_RES = 0.24` lion / `0.18` whale, watertight at `x = 0`), cutting
hidden-skin triangles ~3× and slab loading time ~2.8×.

At render time, each strand system shuffles its roots deterministically at build so any
prefix is spatially uniform, and scales `instanceCount` smoothly from 100% within
0.18 m (at 36° FOV) down to 28% at range while widening ribbons sub-linearly
(`(1 / lod)^0.85`) so coat coverage stays solid and ribbons remain finer in screen pixels
than up close. A 0.03 LOD deadband with smooth damping prevents walking head-bob from
churning strands, and a 12% tail fade tapers entering/leaving strands smoothly through
width 0 so LOD transitions never flash. Simulation still steps all `S` strands while worn
so zooming in never reveals unsettled strands.

## When fur simulates

A hat on its stand does not simulate: once settled it costs nothing per frame. The
references' idle wind gust freezes there on purpose. A worn hat simulates every frame
(all of its strand systems batched into one compute submit);
any hat that was just moved settles for 2 seconds (long enough for a pompom's swing to
die out regardless of display refresh rate), then stops.
Freezing also keeps the stands' facility shadows from re-rendering every frame.

What reaches the coat is the effective gravity in the hat's frame: world gravity
less the hat's own (smoothed) acceleration, capped at 3 g so a teleport cannot fling
it. It is scaled to the references' per-step gravity, so an upright, still hat is
exactly the reference.

The hanging pompoms of both hats (the lion's tassels, the whale's ties) are damped
pendulums hinged where the cord leaves the hat (`kit/pendulum.ts`), in the hat's frame.
Each falls toward the effective gravity at its own hinge: the hat's, less the hinge's
acceleration about the hat's root, so a head turn flings them out even though the root
does not move. They hang plumb when her head tilts. A straight hop changes only the
strength of that gravity, not its direction, so a plumb pompom does not swing from it.
The references' own motion is replaced: the lion's slow spring and idle sway, and the
whale's rigid ties. The pompoms' fur is rooted in the hat's frame and follows the hinge
through the strand system's `uModel`.

Worn, the lion's tassels hang beside her fin-ears. They rest against them:
`wornSplay` is the least outward angle that clears her rest mesh, per side (her head
is not symmetric: 0.51 and 0.19 rad), applied as a contact limit
rather than a spring. The whale's ties hang clear in front of her cheeks; worn, they may
not swing inward of plumb or more than 0.12 rad back. Limits apply only while worn.

## Fitting to her head

### Size

The lion and whale hats are the same size. The references are not in common units:
each frames its own hat to fill the same 1254 px image, the lion at 32 px per unit and
the whale at 42.75, so `LION_UNIT` = `WHALE_UNIT` × 32/42.75. The whale's 0.33 cm per
unit sets the size (about 11 cm across its flippers). Giving both the same unit made the
lion a third bigger.

### Seat

Every hat is seated by one rule: upright, lowered straight down as far as it goes such
that

- her head never shows through the hat's outside (it may pass the hat's inside surface
  and its padding: that is hidden);
- the hat's front stays above her eyes;
- it covers her crown, temples and the back of her head (hat material within 1.5 cm
  outward, 2.5 cm above the crown where the whale's dome is tall);

at the front-to-back position where that seat is lowest. Worn also means the front edge
of the hat's opening is on her forehead (4–13 mm above her eyes) with the hat coming down
behind her head and beside both cheeks: a hat perched on her crown passes everything
above and is still wrong. `verify-fish-hats.mjs` checks all of it on every vertex.

"Shows through" is tested radially from her head's centre: a point of her surface fails
when hat material lies between it and her centre and nothing of the hat lies beyond it.
Not along her normals: her hair is overlapping shells whose undersides face inward, and
normals flag hidden hair under a hovering hat. March in steps finer than the hats'
walls (1–2 mm) and test every vertex; a coarse test passes a fin straight through one.

Rejected: "no contact with the inside" (a hood shallower than her head can then only
perch); "sits lowest" without the coverage condition (drives a hood onto her nape); a
per-hat size or tilt (the hats stop matching).

Read a hat's shape from sections of its `skin` field, not from its origin: the lion's
cavity lies behind its origin (back wall at z ≈ -16 units, jaw at +4, solid stuffed head
above y ≈ 0.5, the back wall straight down to its hem).

- Lion: seated at 5.80 cm, 1.9 cm forward; her crown is up inside its stuffed head, the
  jaw's trim is on her forehead and her face is in the opening under it. That is 1 mm
  above the lowest seat that passes: the limit is her right fin's tip against the flap,
  with under a millimetre to spare front to back.
- Whale: seated at 6.19 cm; its front wall stays above her eyes, and its ties hang
  clear in front of her cheeks.
- Bowl: rim radius 2.65 cm, inner depth 2.2 cm; its wall is 0.5 mm, so it sits where it
  touches her crown, rim at 5.75 cm.

### The lion's depth

The reference lion is a stuffed head over a hood about 1.5 cm deep and 3 cm front to
back at the shared size; her head is 4.5 cm front to back. As authored it can only perch.
`lion/head-fit.ts` makes it wearable by changing the sculpt's own parameters, so cloth,
quilting, hem, trim and fur are generated on the new shape and nothing is stretched:

- Everything behind the hood's axis (`zc`) is 1.9 times deeper: back profile, ears, fur
  bands and the ear's patch together. Everything in front of the axis, the lion's face, is
  the reference's (tested).
- The back wall hangs straight to the hem instead of tucking under the nape, where her
  head is still full depth.
- The side flaps keep the lower band's width down to her fins (half-width 14.9 units at
  most, for 12.4) instead of narrowing below the jaw; the flap's patch and the tassels
  move out with them.
- The hem's knots keep their angles about the axis (`HEM` is the reference's `ybotS`
  re-expressed on the longer section; the test recomputes it and fails if the profile
  changes without it).

The hat must stay one shape. Deepening only the hood, from the nape up to the ears'
height, fitted her head equally well and was rejected: the reference-depth head then sat
on a hood that stood out behind and beside it like a skirt. Any further change to its
proportions has to apply to the whole form (head, bands and hood keep the reference's
stacking) and be judged worn from the front, both sides, the back and above. Also
rejected: stretching the built mesh and fur (it distorts cloth, patches and fur density).

Seats are points in her rest space. `HeadFrame.restOffset` turns them into offsets in
her rest head frame, and the worn orientation is the live frame relative to the rest
frame (her rest frame leans a little), so at rest each hat is exactly where it was
fitted. If her model or a hat's unit changes, re-fit; do not nudge offsets by eye.

## The stands

Three free-standing turned stands (foot, post, ellipsoid hat block) on the floor in a
row at her left, the first as far from her spawn point as the rice table. Each stand
is as tall as its own hat needs: the dome centre is the lowest at which its hanging
parts clear the floor by 4 mm (4.1 cm for the lion, 6.9 cm for the whale, 4.6 cm for
the bowl). Each hat's seat on its dome (`stand` in `catalog.ts`) was found the same way
as its head seat, upright.

She collides with each stand (foot, post, dome) and with each hat on it (its cloth's
bounds); a worn hat's box is dropped while it is away.

Reach is the distance to the nearest stand's axis, with hysteresis (11 / 12.5 cm) and
the rice table's airborne grace: her body radius plus the hat's reach (the lion's ears
and the whale's flippers stop her about 9 cm from their axes), so that, unlike the rice, the hats are not offered
from her spawn point.

## Shadows

The facility shadow proxies draw source geometry with their own material, which cannot
place GPU strands, so fur meshes are marked `userData.facilityShadow=false` and left
out (they would otherwise also gain the raised-surface occlusion in their shader).
Each plush skin is marked `userData.facilityShadowCaster=false` so it still receives
raised-surface shadows while a coarse watertight proxy (`h = 0.55` lion / `0.70` whale,
inset `0.08` hat units along normals to stay behind the fine skin and embroidery) casts
for it on layer 1 (`groundReceiver=true` so `SurfaceShadows` skips injecting PCF onto
unrendered shadow-only meshes). Fur-only pompoms would otherwise cast just their small
cores: each core tagged with `furRadius` is excluded (`facilityShadow=false`) and carries
a layer-1 sphere (`groundReceiver=true`) of most of the fur's reach. Flush embroidery
patches and the whale's recessed eyes are marked `userData.facilityShadowCaster=false` so
they still receive raised-surface shadows without casting redundant proxy geometry, and
all hat-stand meshes opt out of jelly caustics (`receiveCaustics=false`). A worn hat
travels, so the stands register a broad play-area shadow envelope that also expands in
steps via `FacilityShadows.expandEnvelope` if she walks beyond it (restored on reset)
so the worn hat's floor shadow never clips.

## Loading

The hats build concurrently with her model behind the first-visit loading card, each
plush hat on half the spare cores, with all independent whale jobs queued upfront so
workers stay busy. The coats are laid and settled in one fused/batched GPU compute
submit when the stands are constructed, so the first-visit warm-up compiles everything
with the hats already in place.

## The steel bowl

A lathe of a superellipse wall (flat-ish base, steep sides), 0.5 mm sheet and a rolled
bead, worn upside down. Spun stainless: anisotropy runs radially (highlights streak
across the concentric lathe lines), and the lathe lines are a normal ripple that fades
out once sub-pixel.
