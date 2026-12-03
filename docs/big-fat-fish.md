# Big fat fish (second character)

The character button in the top-right group swaps the jelly baby for an opaque
character built from one authored GLB. She uses the same soft-body solver, force
rig, grabbing, input, camera, floor and sound as the jelly baby. She does not
use worlds, facilities, portals, flavors, caustics or the optical proxy: while
she is out, the table is bare.

## Switching is a pause, not a teardown

`CharacterSwitch` never disposes or resets the jelly baby. `pauseJelly` hides the
three world roots and the baby, disables every `Facilities` manager, parks the
world-dependent `Input` callbacks, and zeroes the caustic strength;
`resumeJelly` puts back exactly what it saved. The jelly's body is not stepped
in between, so a paused swing ride or toy-world visit continues from the same
instant. Consequences worth knowing:

- Anything new that is world- or jelly-specific and lives outside the three
  world roots / `baby.group` must be added to `pauseJelly`/`resumeJelly`, or it
  will stay visible or keep running beside the fish.
- Lighting can change while the jelly is away. `resumeJelly` therefore always
  reruns the jelly's lighting derivatives (`refreshJellyLighting`), which also
  hands the floor shadow field back (below).
- The first visit lazy-loads `fish-session.ts` (and with it GLTFLoader), builds
  the cage, and warms pipelines behind the loading card. Later switches are
  immediate. The GLB is deliberately not a startup preload.

## One GLB, cage built at load

`src/assets/model/big-fat-fish.glb` is the only runtime asset: mesh, texture,
five-bone rig (`root`, `body`, `head`, `leg.L`, `leg.R`), the `walk` and `jump`
clips, and a `_FACE` vertex attribute marking the bare head-skin shell. It is
the authored source as well: there is no separate input mesh or generation
script, so any change to the mesh, rig or clips is made by editing this file
in Blender and re-exporting it with the same bone, clip and attribute names.

There is no packed cage file. `src/physics/mesh-cage.ts` builds the same kind of
lattice cage as `scripts/model-cage.mjs`, at load (~50 ms), from the triangles:

- The mesh is ~60 overlapping, partly open shells, so signed volume and single
  parity rays are unreliable. Occupancy is a per-axis signed-crossing winding
  count with a two-of-three vote; this is also what makes the space under the
  skirt solid.
- A lattice plane is forced onto `x = 0` so left and right legs get mirrored
  elements.
- `reinforceCage` raises the material volume of leg elements. With the uniform
  jelly material her stub legs are crushed by the head (6 mm sag at 8 cm tall);
  volume is the only per-element stiffness the solver has, and it also lowers
  the centre of mass. If per-element moduli are ever added to the kernel, this
  should move to them.
- Cage pitch matches the jelly (7.5 mm → ~800 nodes / ~3,050 tets), keeping her
  inside the jelly's solver budget. A finer cage would resolve the legs better
  but costs proportionally more per substep.

## Clips drive the force rig, not the mesh

The CPU-deformed surface stays the single source of truth (rendering, picking,
grabs), so the clips never skin the rendered mesh. Instead:

1. `cageSkinWeights` gives each cage node the bone weights of the vertices
   embedded around it (interior nodes inherit from neighbours).
2. `bakePoseClips` evaluates each clip once and stores per-frame rest-space node
   targets, with root-bone motion removed — travel and flight belong to the
   solver.
3. `Locomotion.pose` (optional; unset for the jelly, whose arithmetic is
   unchanged) replaces the procedural stride with those targets. `FishGait`
   scrubs the walk by the rig's own stride phase and gait weight, so cadence and
   blending still come from `Locomotion`.

The jump clip's anticipation crouch is skipped because the solver launches on
the same step as the input, as it does for the jelly. The airborne tuck is held
until the solver reports a landing; only then does the landing squash play.
Clip time alone is not trusted for either.

`WALK_SPEED_SCALE`/`WALK_CADENCE_SCALE` in `fish-session.ts` are what make the
walk read as baby steps; they are the only locomotion values that differ from
the jelly.

## Opaque rendering and the shared floor shadow

She is a `MeshPhysicalNodeMaterial` with the GLB texture, lit by the scene
environment (no local reflection probe, no transmission).

Every ground receiver already samples the jelly's projected shadow/contact
field (`optics.shadowTexture` and its origin/span uniforms). `OpaqueShadow`
rasterises her silhouette into that same field from a worker, reusing
`OpticalShadowField`, rather than adding a second shadow path or recompiling
floor materials. Only one character owns the field at a time: whoever takes it
must clear and re-trace it (`OpaqueShadow.refresh`, or the jelly's
`transport.refreshLighting`). She casts no shadow onto facility surfaces, which
is fine only because no facility is visible with her.

## Painted face

The GLB's face is blank. `fish/face.ts` draws eyes, lashes, mouth and blush in
the material from the rest-pose front projection (`restPosition`), so the face
deforms with the soft body and costs a few uniform writes per frame.

- The layout was measured off `refs/big-fat-fish-ref.webp` in reference pixels
  and placed by overlaying the reference on a matched render
  (`dev-assets/big-fat-fish-face.html?overlay=…`). Judging by eye at game zoom
  was not accurate enough. Re-use the overlay for any face change, and compare
  numerically: row/column scans of colour classes and per-eye crops of the
  render against the reference caught 2–8 px errors that looked "close" side by
  side.
- The reference head is rolled about 4° (the screen-right eye sits 13 px higher), and
  its two eyes also differ in width (63 vs 71 px). Measure each eye about its own
  iris centre in a levelled copy (rotate about the midpoint between the eyes),
  mirror, and average. The symmetric face sits at the levelled height; biasing
  it toward either eye made the eyes look wrong.
- Align the overlay on the face contour (cheek edges, chin, collar bow), not
  on the whole silhouette. Her generated head and hair differ from the
  reference, and her face is about 12% larger relative to her head, so a
  silhouette match put the eyes too small, too close together and under the
  bangs. `PX` and `CHIN` in `face.ts` are the face-contour calibration; with
  them every feature uses its measured reference-pixel offset unchanged. The
  matched view is
  `?overlay=.5&rw=1617&rx=-216&ry=-314&dist=.42&ty=.046&fov=6` at a 1024×768
  viewport.
- The eye is fitted, not designed, in iris-centred coordinates (u outward):
  the opening is one ellipse drooping 23° toward the temple; the upper lash
  edge is a polynomial in u; the wing's lower edge is a line to the tip at
  (73, 3.5). All fit both eyes within ~1 px. The iris is taller than wide and
  leans 4° outward. The inner end of the lash lifts off the opening, is cut on a
  slant and continues as two red-brown strands, and the lash warms to
  red-brown there and on the wing's lower half. These shapes were measured off
  the screen-right eye, the one whose inner corner the bangs leave visible on the
  model.
- Inside the iris, glints are shared (both at screen-left, one light), but the
  lit bowl, pupil notch and pale pool are mirrored, each ~4 px toward the nose.
  The pupil is the upper iris's own navy dropping into the bowl, not a lighter
  spot. The whites sit in the lash's shadow at the top and a hairline of white
  rims the iris where it meets skin.
- The resting brows are thin navy arcs ~120 px above the irises, mostly over
  the bangs. Like the angry brows they are painted on every front-facing
  surface (bangs included), not only on the face shell, because the reference
  draws brows across the hair. Expressions with their own brows (cry, angry)
  hide them.
- The mouth is a darker throat band under the lip over a flat light tongue, with
  only a faint outline; a superellipse cup gives the fuller, rounder bottom.
  The blush is broad: from just under the eye to below the mouth line.
- The texture's skin is tanner than the reference. `fish.ts` lifts it toward
  the reference's tone on every skin-coloured texel (keyed so gold trim and
  white cloth are untouched) plus the whole head shell, so face, hands and legs
  keep one complexion.
- Expressions are sequenced, never cross-faded: lids shut first, then the
  closed shape grows out of the lid line. Cross-fading left a ghosted
  half-transparent eye mid-transition.
- Timing reuses `FaceExpression` (grab → cry, release → laugh, blinks). The cry
  eyes are the jelly baby's folded oval reproduced in 2D; the laugh is also held
  while she is airborne from a hop.
- Releasing a rough grab sulks instead of laughing (`angry` in
  `FaceExpression`; the jelly never reports rough handling, so its behaviour is
  unchanged). The sulk suppresses the hop laugh while it lasts. The angry face
  is the default eye with its lid lowered onto a curve measured on
  `refs/big-fat-fish-angry-ref.webp` (levelled, its roll is 8.5°; scaled by iris
  width since the sticker's proportions differ), a small glint under the lid,
  slanted brows over each eye, stronger blush and a pout. The open mouth
  collapses before the pout appears. The angry reference's anger marks (💢) are
  off the face shell and were left out.
- `GrabRoughness` (`src/app/grab-roughness.ts`) classifies a grab from its peak
  pull (target lead over the grabbed point) and peak travel, sampled per physics
  step. Because the target servo is speed-limited, pull stays under ~8 mm even on
  a yank and travel carries most of the signal: a 6 cm drag reads as gentle, an
  8 cm lift as rough. `verify-fish` checks both sides.

## Lower orbit

Her free orbit may drop lower than the jelly's: `Input.setCharacter(..., grazing)`
switches the polar limit to `horizonPolarLimit`: the frame's top edge (including
the downward view offset) must still meet the floor before the fog starts
(`FLOOR_FOG.near`, from the camera's current height). Stopping merely below the
horizon left a visible fogged fade along the top of the shot. The jelly, facilities and the tricycle chase
keep the original limit with its extra 0.1 rad of margin.

## Tail sway

`fish/tail.ts` swishes the tail in the vertex stage: a progressive bend about
the vertical through a tail-root vertex, from two incommensurate sines with a
lag toward the fluke and a slow wandering envelope. Its weight is built at load
as the welded mesh component holding the model's outermost vertex (the fluke),
ramping from the root, so hair and skirt never move. It deliberately breaks the
rule that the CPU surface is the single source of truth: driving cage nodes would
keep a resting body awake (the solver, surface upload, BVH and shadow every
frame) for a tail only two or three cells wide. The cost is that picking and the
floor shadow use the unswayed tail, which is invisible at this amplitude. It is
rotation about the world vertical through the deformed root, so it is
independent of her yaw, and it settles while she is held or airborne.

## Dev pages

Served by the dev server, never bundled: `dev-assets/big-fat-fish-preview.html`
plays the raw skeletal clips; `dev-assets/big-fat-fish-face.html` is the
close-up expression lab with the reference overlay (`roll=4.2` levels the
reference for eye checks, `roll=0` for the mouth; `tx`/`ty` pan the camera,
`ref=` swaps the overlaid reference, `?tail` shows the tail's sway weight).
