/**
 * The whale's satin-dome eyes: each sphere is shaded by projecting its surface into the
 * reference's front view and drawing the measured iris, pupil, water line and glints
 * there. Ported from refs/whale-hat.html, evaluated in hat units.
 */
import * as THREE from 'three/webgpu';
import { abs, atan, clamp, cos, dot, float, fwidth, length, max, mix, normalize, positionLocal, pow, select, smoothstep, uniform, vec2, vec3 } from 'three/tsl';
import type Node from 'three/src/nodes/core/Node.js';
import type { WhaleEye } from './skin.worker.ts';

type Float = Node<'float'>;
type Vec2 = Node<'vec2'>;
type Vec3 = Node<'vec3'>;
/** A reference camera view: yaw/pitch (deg), pixels per unit, image centre offset. */
type View = { yaw: number; pitch: number; ppc: number; px: number[] };
/** One eye, measured in reference front-view pixels: ellipses [cx, cy, rx, ry], circles [cx, cy, r]. */
type EyeSpec = { gold: number[]; pupil: number[]; hi: number[]; sparkle: number[]; star: number[]; wave: number[][] };

const F_PX = 627 / Math.tan(3 * Math.PI / 180);
const VIEWS: Record<'front' | 'side', View> = {
  front: {
    yaw: 0,
    pitch: -3.41,
    ppc: 42.75,
    px: [623.5, 607.2]
  },
  side: {
    yaw: 90,
    pitch: 0,
    ppc: 40,
    px: [640, 600]
  }
};
const distOf = (v: View) => F_PX / v.ppc;
function camBasis(view: keyof typeof VIEWS) {
  let v = VIEWS[view], yaw = v.yaw * Math.PI / 180, pitch = v.pitch * Math.PI / 180, back = [
    Math.sin(yaw) * Math.cos(pitch),
    Math.sin(pitch),
    Math.cos(yaw) * Math.cos(pitch)
  ], fwd = back.map((c) => -c), right = [
    -fwd[2],
    0,
    fwd[0]
  ], rl = Math.hypot(...right);
  right = right.map((c) => c / rl);
  let up = [
    right[1] * fwd[2] - right[2] * fwd[1],
    right[2] * fwd[0] - right[0] * fwd[2],
    right[0] * fwd[1] - right[1] * fwd[0]
  ], d = distOf(v);
  return {
    pos: back.map((c) => c * d),
    fwd,
    right,
    up,
    dist: d
  };
}
const EYES: Record<'L' | 'R', EyeSpec> = {} as Record<'L' | 'R', EyeSpec>;
EYES.L = {
  gold: [
    432,
    426,
    65,
    69
  ],
  pupil: [
    443,
    425,
    55,
    60
  ],
  hi: [
    461,
    394.4,
    19.5
  ],
  sparkle: [
    417.4,
    427.4,
    13.5,
    16.5
  ],
  star: [
    423.8,
    462.2,
    6.2
  ],
  wave: [
    [386, 457],
    [400, 455],
    [412, 447],
    [424, 443],
    [436, 452],
    [448, 458],
    [460, 457],
    [470, 451],
    [480, 439],
    [492, 442],
    [502, 446]
  ]
};
EYES.R = {
  gold: [
    815,
    426,
    65,
    69
  ],
  pupil: [
    804,
    425,
    55,
    60
  ],
  hi: [
    793.6,
    394.5,
    19.5
  ],
  sparkle: [
    836.2,
    427.5,
    13.5,
    16.5
  ],
  star: [
    829.4,
    462.4,
    6.2
  ],
  wave: EYES.L.wave.map(([x, y]) => [1247 - x, y]).reverse()
};
function frontProjector() {
  const { pos, fwd, right, up } = camBasis("front"), [cx, cy] = VIEWS.front.px;
  const P = vec3(pos[0], pos[1], pos[2]), Fw = vec3(fwd[0], fwd[1], fwd[2]), Rt = vec3(right[0], right[1], right[2]), Up = vec3(up[0], up[1], up[2]);
  return (p: Vec3): Vec2 => {
    const v = p.sub(P), zc = dot(v, Fw);
    return vec2(float(cx).add(dot(v, Rt).mul(F_PX).div(zc)), float(cy).sub(dot(v, Up).mul(F_PX).div(zc)));
  };
}
const ellipseD = (q: Vec2, e: number[]) => {
  const d = q.sub(vec2(e[0], e[1])).div(vec2(e[2], e[3]));
  return length(d).sub(1).mul(Math.min(e[2], e[3]));
};
const circleD = (q: Vec2, c: number[]) => length(q.sub(vec2(c[0], c[1]))).sub(c[2]);
function eyeMaterial(side: 'L' | 'R') {
  const E = EYES[side], proj = frontProjector(), mat = new THREE.MeshPhysicalNodeMaterial(), C = uniform(new THREE.Vector3());
  // The eye's surface, turned a little toward its side, projected into the front view.
  const phi = (side === "L" ? 1 : -1) * .3, rel = positionLocal;
  const rp = vec3(rel.x.mul(Math.cos(phi)).add(rel.z.mul(Math.sin(phi))), rel.y, rel.x.mul(-Math.sin(phi)).add(rel.z.mul(Math.cos(phi))));
  const q = proj(C.add(rp)).add(vec2(side === "L" ? 23 : -23, 0));
  const aa = max(fwidth(q.x), fwidth(q.y)).mul(.8).add(.35), cov = (d: Float) => smoothstep(aa, aa.negate(), d);
  // The water line: a polyline in reference pixels.
  const waveY = (x: Float) => {
    let y: Float = float(E.wave[0][1]);
    for (let i = 0; i < E.wave.length - 1; i++) {
      const [x0, y0] = E.wave[i], [x1, y1] = E.wave[i + 1], t = clamp(x.sub(x0).div(x1 - x0), 0, 1);
      y = select(x.greaterThanEqual(x0), mix(float(y0), float(y1), t), y);
    }
    return y;
  };
  const dGold = ellipseD(q, E.gold), dPupil = ellipseD(q, E.pupil), dHi = circleD(q, E.hi);
  const sp = q.sub(vec2(E.sparkle[0], E.sparkle[1])).div(vec2(E.sparkle[2], E.sparkle[3]));
  const dSpark = pow(abs(sp.x), .55).add(pow(abs(sp.y), .55)).sub(1).mul(E.sparkle[2] * .6);
  const st = q.sub(vec2(E.star[0], E.star[1])), ang = atan(st.x, st.y.negate()), k = cos(ang.mul(5)).mul(.5).add(.5);
  const dStar = length(st).sub(mix(float(E.star[2] * .45), float(E.star[2]), pow(k, 2)));
  const sclera = vec3(.93, .93, .95);
  const gdir = normalize(q.sub(vec2(E.gold[0], E.gold[1])).add(vec2(.001, 0))), gShade = dot(gdir, vec2(-.6, -.8)).mul(.5).add(.5);
  const gold = mix(vec3(.62, .33, .04), vec3(.98, .66, .16), gShade);
  const pv = clamp(q.y.sub(E.pupil[1] - E.pupil[3]).div(E.pupil[3] * 2), 0, 1), dark = mix(vec3(.03, .025, .03), vec3(.09, .07, .08), pv);
  const water = mix(vec3(.02, .2, .75), vec3(.01, .1, .5), clamp(q.y.sub(450).div(40), 0, 1));
  const below = smoothstep(aa.negate(), aa, q.y.sub(waveY(q.x)));
  let col: Vec3 = sclera;
  col = mix(col, gold, cov(dGold));
  col = mix(col, mix(dark, water, below), cov(dPupil));
  col = mix(col, vec3(.05, .05, .07), cov(dHi.sub(1.6)).mul(cov(dPupil)));
  col = mix(col, vec3(.97, .97, .98), cov(dHi));
  col = mix(col, vec3(.97, .97, .98), cov(dSpark));
  col = mix(col, vec3(.95, .96, .98), cov(dStar));
  mat.colorNode = col;
  const rimH = cov(dGold).mul(float(1).sub(cov(dPupil)));
  mat.roughnessNode = mix(float(.16), float(.3), rimH);mat.metalnessNode = rimH.mul(.35);
  mat.clearcoat = 1;mat.clearcoatRoughness = .06;mat.specularIntensity = .6;
  return { material: mat, centre: C };
}
function buildEyes(S: { EYE: WhaleEye }) {
  const group = new THREE.Group(), { c, R } = S.EYE, eyeGeo = new THREE.SphereGeometry(R, 40, 28);
  for (const side of ["L", "R"] as const) {
    const { material, centre } = eyeMaterial(side), m = new THREE.Mesh(eyeGeo, material);
    m.position.set(side === "L" ? -c[0] : c[0], c[1], c[2]);centre.value.copy(m.position);
    m.castShadow = m.receiveShadow = true;m.userData.facilityShadowCaster = false;m.name = "eye" + side;group.add(m);
  }
  return group;
}

export { buildEyes };
