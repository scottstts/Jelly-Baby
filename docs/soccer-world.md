# Soccer world

The pitch is **2 × 3.08 metres**, against the existing 7 cm jelly. It stays on
the shared wooden table under the shared room lighting. The stadium extends
beyond the pitch: the near end includes a 29 cm clear concourse behind the net,
an offset entry aisle, an open gate and a decorative welcome desk. The entrance
is 60 cm off the goal centreline. Never move it back behind the net or fill the
entry aisle with seating. These are both measured and traversed in tests.

The shared portal offers Home, Play Tricycle and Play Soccer. Soccer geometry
loads on first selection and reuses objects and compiled pipelines afterward. Its
identical seat shells share one immutable authored geometry during construction;
static batching still applies every seat transform/material exactly as before instead
of regenerating the same manufactured mesh hundreds of times. Arrival uses the shared
camera-side placement and camera-facing rest pose. Reset stays in Soccer and
resets the score, ball and goalkeeper state.

Soccer has no equipment mode or contextual entry interaction. The player uses
the ordinary camera-relative locomotion path from the concourse, through the
ramp and directly onto or off the pitch. Entering the pitch bounds switches the
ordinary locomotion rig to a 3× movement-speed and 3× gait-cadence profile; the
jump, grab, collision and other movement behavior remain the shared on-foot
behavior. Artificial-turf running audio follows this field-only motion.

Space and the touch hop button remain the ordinary jump action everywhere,
including inside the pitch bounds. Soccer adds no player shooting action; the
ball, boards, posts, goalkeeper and goal restart continue to run as independent
physics.

The soccer camera smoothly lowers the view to a more grazing polar angle and
eases the orbit distance to the maximum `.42 m` zoom-out on field entry;
crossing back off the field returns to the captured normal polar angle and
distance. While on the pitch, the camera checks the authored side and end
boundary walls along the jelly-to-camera ray. If a wall would occlude the jelly,
the camera squeezes in front of that wall, preserves its preferred orbit
distance, and restores that distance smoothly when the view clears. Horizontal
orbit remains manual, there is no player-heading chase, and releasing a drag
never snaps the camera behind the player. Movement remains relative to the
current view angle.

The pitch uses the authored four-map grass package in
[`src/assets/grass_texture`](../src/assets/grass_texture/). Its base, normal,
roughness, and displacement maps repeat at a `.16 m` tile size, giving the
2 × 3.08 m field a consistent square texture scale. The roughness map is used as
an actual linear PBR roughness map without the toy-enamel clearcoat/remap. The
macro material also restrains coherent dielectric specular to `0.16`; unresolved
grass fibres should scatter the bright studio window instead of producing a
large smooth reflection across the pitch. The turf
stays diffuse rather than producing a coated reflective sheen. The existing pitch
lines remain an overlay in the same turf material, so they do not z-fight with the
textured slab.

All three hats remain attached across travel and normal soccer locomotion and
cast onto the raised pitch while worn. Soccer's lazily-created pitch shadow
field inherits the original registered caster list, so reparenting a hat from
the dressing table to the shared baby before the first stadium visit cannot
drop it from that field. The shared carried-attire E action remains available
according to the usual grounded wearable rules.

The goalkeeper uses an independent clone of the existing cage, the blue
material and existing face rendering. Its face binds in the original local rest
frame before the skin moves to the goal; binding after world placement would
silently put features in the wrong places. The keeper uses a force-driven foot
gait plus a stateful controller for set positioning, shot interception,
loose-ball challenges, behind-goalie rescue and post-save clearance. Prediction
still has finite reaction/error, and saves remain bounded by physical movement,
body lean, reach and jumps. It never teleports to the ball.

The blue keeper also has a separate personality layer driving its existing
face: it may laugh after saves or during an occasional quiet confident moment,
and cries after conceding. Small randomized reaction hops are restricted to
dead-ball restart windows, so the visual variation cannot interrupt live
goalkeeping decisions.

See [soccer physics](soccer-physics.md) and
[soccer geometry and collision](soccer-geometry.md) for implementation contracts.

## Collision-query allocation policy

The static stadium collision grid uses nested numeric X/Z maps and reusable candidate/seen
storage. The 240 Hz nearby-box query creates no string cell keys; this does not change
which collision boxes reach the narrow phase.
