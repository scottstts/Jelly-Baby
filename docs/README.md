# Jelly Baby documentation

This directory describes the running project as it exists in the repository. The
game is a WebGPU-only Three.js experience: one small soft body, a tabletop,
portal-linked play worlds, and a deliberately measured optical treatment.

## Documentation map

- [Architecture and runtime](architecture.md) — boot, initialization order,
  frame order, ownership boundaries, and teardown.
- [Soft body and interaction physics](soft-body-and-interaction.md) — the
  tetrahedral model, XPBD solver, WASM accelerator, surface embedding, grabs,
  locomotion, fixed stepping, and sleep.
- [Rendering and materials](rendering-and-materials.md) — WebGPU startup,
  resize policy, HDR environment, table, baby material, compositing, and
  failure handling.
- [Optical transport](optical-transport.md) — GPU caustics, worker-backed
  thickness/shadow transport, the optical proxy, and the approximation budget.
- [Facilities](facilities.md) — the shared facility contract, swing,
  trampoline, bed, head wearables, collisions, facility shadows, and
  extension points.
- [Portal worlds](portal-worlds.md) — travel, loading, world ownership and shadows.
- [Toy road and tricycle](toy-road-and-tricycle.md) — layout, steering, riding
  physics and crash recovery.
- [Soccer world](soccer-world.md) — stadium scale, direct field running, jumping and attire;
  [physics](soccer-physics.md) and [geometry/collision](soccer-geometry.md) cover
  the ball, keeper, construction and access contracts.
- [Head wearables](head-wearables.md) — the dressing table, reference hat
  assets, interaction state, head attachment, and jump hop.
- [Bed and sleeping](bed-and-sleeping.md) — reclining support, blanket physics,
  and sleepy facial performance.
- [Big fat fish](big-fat-fish.md) — the second, opaque character: pause-based
  switching, load-time mesh cage, clip-driven force rig, shared floor shadow,
  the painted face and eating expression, her rice table, and her default view.
- [Fish hats](fish-hats.md) — her hat stands: the ported lion and whale plush hats
  (fur in the hat frame, density, when fur simulates), the steel bowl, head fitting,
  stands and shadows.
- [Input, audio, and UI](input-audio-ui.md) — desktop and touch controls,
  picking, camera behavior, flavor selection, facial animation, sound, and
  responsive presentation.
- [Spatial audio](spatial-audio.md) — camera-relative emitters, distance and
  direction cues, and the reference-fitted procedural grass steps.
- [Asset pack](asset-pack.md) — CDN pack vs repository sources, fallback
  contract, range ordering, and the change workflow.
- [Assets and verification](assets-and-verification.md) — generated model
  data, build scripts, test coverage, benchmarks, and operational commands.
- [Source structure](source-structure.md) — the application, shared facility,
  rendering, physics, and world-owned feature boundaries.

## Reading the code

The entry point is [`src/main.ts`](../src/main.ts). It creates the DOM shell and
observes every startup failure. The game implementation is assembled by
[`src/app/runtime.ts`](../src/app/runtime.ts), but the runtime remains an
orchestrator: physics, rendering, input, audio, transport, and facilities live
in their own modules.

The most important shared invariant is that the full-resolution deformed
surface is the source of truth for rendering, picking, facial attachment, and
transmission. Lower-resolution data exists only where a bounded optical
calculation needs it.
