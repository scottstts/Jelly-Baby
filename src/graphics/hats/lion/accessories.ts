/**
 * The lion hat's modelled parts: horn, pompoms with their fur, hanging tassels (corded
 * knot, gold bead, pompom), felt fangs and tongue. Ported from refs/lion-hat.html; the
 * strands are created in the hat's frame (see kit/strands.js).
 */
import * as THREE from 'three/webgpu';
import { abs, atan, clamp, float, fract, fwidth, mix, mx_noise_float, normalLocal, normalize, positionLocal, select, sin, smoothstep, step, transformNormalToView, uv, vec2, vec3 } from 'three/tsl';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { createStrands, type StrandRoots, type StrandSystem } from '../kit/strands.ts';
import { norm3, type Sculpt } from './form.ts';
import { HANG_POM, STATIC_POMS } from './poms.ts';
import { TASSEL_X } from './head-fit.ts';

/** Least outward hang (rad) of the left and right tassels. */
type Splay = readonly [number, number];
/** Tassels free to swing either way. */
const FREE: Splay = [-Infinity, -Infinity];
/** Pompom strand roots from the build worker: the static pompoms (top first) and each tassel's. */
export type PomRoots = { statics: StrandRoots; topCount: number; "hang-1": StrandRoots; hang1: StrandRoots };
type Hanger = { pivot: THREE.Group; pomG: THREE.Group; sys: StrandSystem; sx: number; ang: number; vel: number; tilt: number; tiltVel: number; phase: number };

function coneMesh() {
  const H = 3.9, r0 = 3.05, r1 = 1;
  const bands: [number, number, string][] = [
    [
      0,
      1,
      "g"
    ],
    [
      1,
      2,
      "b"
    ],
    [
      2,
      2.95,
      "g"
    ],
    [
      2.95,
      3.9,
      "b"
    ]
  ];
  const pts = [];
  pts.push(new THREE.Vector2(.001, -.6));
  pts.push(new THREE.Vector2(r0 - .1, -.6));
  const N = 300;
  for (let i = 0; i <= N; i++) {
    const y2 = i / N * H;
    let r = r0 + (r1 - r0) * (y2 / H);
    for (const [a, b] of bands) if (y2 >= a && y2 <= b) {
      const t = (y2 - a) / (b - a);
      r += .13 * Math.pow(Math.sin(Math.PI * t), .55);
    }
    pts.push(new THREE.Vector2(r, y2));
  }
  for (let k = 1; k <= 8; k++) {
    const a = k / 8 * Math.PI / 2;
    pts.push(new THREE.Vector2(r1 * .55 + r1 * .45 * Math.cos(a), H + .25 * Math.sin(a)));
  }
  pts.push(new THREE.Vector2(.001, H + .26));
  const g = new THREE.LatheGeometry(pts, 180);
  g.computeVertexNormals();
  const mat = new THREE.MeshPhysicalNodeMaterial();
  const y = positionLocal.y;
  const isGold = step(float(-.6), y).mul(step(y, float(1))).add(step(float(2), y).mul(step(y, float(2.95))));
  const ang = atan(positionLocal.z, positionLocal.x);
  const bandT = fract(y.sub(select(y.lessThan(1), float(0), select(y.lessThan(2), float(1), select(y.lessThan(2.95), float(2), float(2.95))))).div(select(y.lessThan(2), float(1), float(.95))));
  const seam = smoothstep(0, .12, bandT).mul(smoothstep(1, .88, bandT));
  const v = bandT.sub(.5);
  const herring = fract(ang.mul(mix(float(30), float(44), isGold)).add(abs(v).mul(mix(float(7), float(9), isGold))));
  const satin = sin(herring.mul(Math.PI)).mul(2).sub(1);
  const relief = satin.mul(mix(float(.55), float(.4), isGold));
  const blueC = vec3(.002, .035, .32).mul(mix(float(.78), float(1.06), satin.mul(.5).add(.5)));
  const goldC = vec3(.7, .45, .12).mul(mix(float(.8), float(1.08), satin.mul(.5).add(.5)));
  mat.colorNode = mix(blueC, goldC, isGold).mul(mix(float(.55), float(1), seam));
  const nl = normalize(normalLocal);
  const tang = normalize(vec3(positionLocal.z.negate(), 0, positionLocal.x));
  mat.normalNode = transformNormalToView(normalize(nl.add(tang.mul(relief.mul(.18)))));
  mat.metalnessNode = isGold.mul(.6);
  mat.roughnessNode = mix(float(.5), float(.42), isGold);
  mat.sheenNode = float(1).sub(isGold).mul(.18);
  mat.sheenRoughnessNode = float(.3);
  const m = new THREE.Mesh(g, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}
function ropeAlong(curve: THREE.Curve<THREE.Vector3>, { radius = .17, plies = 3, twist = 2.6, segs = 200, radial = 12, color = 2054344 }) {
  const group = new THREE.Group();
  const frames = curve.computeFrenetFrames(segs, false);
  const L = curve.getLength();
  const mat = new THREE.MeshPhysicalNodeMaterial({
    color,
    roughness: .42,
    sheen: .8,
    sheenRoughness: .35,
    sheenColor: new THREE.Color(8368383)
  });
  const vU = uv();
  const fib = sin(vU.x.mul(L * 22).add(vU.y.mul(6.283 * 3))).mul(.5).add(.5);
  mat.colorNode = vec3(new THREE.Color(color).r, new THREE.Color(color).g, new THREE.Color(color).b).mul(mix(float(.78), float(1.08), fib));
  for (let k = 0; k < plies; k++) {
    const pts = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs, p = curve.getPointAt(t), N = frames.normals[i], B = frames.binormals[i];
      const a = k * 2 * Math.PI / plies + t * L * twist;
      const off = radius * .55;
      pts.push(p.clone().addScaledVector(N, Math.cos(a) * off).addScaledVector(B, Math.sin(a) * off));
    }
    const pc = new THREE.CatmullRomCurve3(pts);
    const tg = new THREE.TubeGeometry(pc, segs, radius * .52, radial, false);
    const m = new THREE.Mesh(tg, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }
  return group;
}
function knotCurve() {
  const P: THREE.Vector3[] = [];
  const add = (x: number, y: number, z = 0) => P.push(new THREE.Vector3(x, y, z));
  const loop = (cx: number, cy: number, r: number, a0: number, a1: number, z = 0) => {
    const n = 9;
    for (let i = 0; i <= n; i++) {
      const a = a0 + (a1 - a0) * i / n;
      add(cx + Math.cos(a) * r, cy + Math.sin(a) * r, z + .03 * Math.sin(a * 2));
    }
  };
  const D = Math.PI / 180;
  add(0, 1.4);
  add(0, .95);
  add(.05, .62, -.05);
  loop(.8, .6, .34, 200 * D, -150 * D);
  add(.36, .26, .1);
  add(0, 0, .14);
  add(-.38, -.24, .1);
  loop(-1.32, -.06, .52, -20 * D, -340 * D);
  add(-.4, .14, -.1);
  add(0, -.05, -.12);
  add(.4, -.24, -.1);
  loop(1.32, -.06, .52, 200 * D, -160 * D);
  add(.4, .16, .1);
  add(0, .05, .12);
  add(-.36, .26, .1);
  loop(-.8, .6, .34, -20 * D, 330 * D);
  add(-.08, .3, -.12);
  add(.02, -.25, -.12);
  add(-.06, -.55, .05);
  add(0, -.95);
  add(0, -1.3);
  return new THREE.CatmullRomCurve3(P, false, "centripetal");
}
function sphereMesh(r: number, mat: THREE.Material, seg = 64) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, seg, seg / 2), mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}
function puffedOutline(outline: number[][], centre: number[], thick: (u: number, v: number, top: boolean) => number, e = .6) {
  const NA = 1440, R = new Float32Array(NA);
  for (let k = 0; k < NA; k++) {
    const th = k / NA * Math.PI * 2, dx = Math.cos(th), dy = Math.sin(th);
    let best = 0;
    for (let i = 0; i < outline.length; i++) {
      const a = outline[i], b = outline[(i + 1) % outline.length];
      const ax = a[0] - centre[0], ay = a[1] - centre[1], ex = b[0] - a[0], ey = b[1] - a[1];
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const t = (ax * ey - ay * ex) / den, s = (ax * dy - ay * dx) / den;
      if (t > 0 && s >= 0 && s <= 1) best = Math.max(best, t);
    }
    R[k] = best;
  }
  const Rat = (th: number) => {
    const f = (th / (Math.PI * 2) % 1 + 1) % 1 * NA, i = Math.floor(f), u = f - i;
    return R[i % NA] * (1 - u) + R[(i + 1) % NA] * u;
  };
  let g: THREE.BufferGeometry = new THREE.SphereGeometry(1, 160, 80);
  g.rotateX(Math.PI / 2);
  g.deleteAttribute("normal");
  g.deleteAttribute("uv");
  g = mergeVertices(g, 1e-6);
  const p = g.attributes.position, uvA = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const sx = p.getX(i), sy = p.getY(i), sz = p.getZ(i);
    const rho = Math.hypot(sx, sy), th = Math.atan2(sy, sx);
    const rr = Math.pow(rho, e) * Rat(th);
    const u = centre[0] + Math.cos(th) * rr, v = centre[1] + Math.sin(th) * rr;
    const h = Math.sign(sz) * Math.pow(Math.abs(sz), e);
    p.setXYZ(i, u, v, h * thick(u, v, sz >= 0));
    uvA[i * 2] = u;
    uvA[i * 2 + 1] = v;
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uvA, 2));
  return g;
}
const TOOTH_CTRL = [
  [-.84, .6],
  [-.2, .62],
  [.6, .6],
  [.67, 0],
  [.64, -.62],
  [.52, -1.06],
  [.26, -1.3],
  [-.06, -1.2],
  [-.42, -.86],
  [-.71, -.4],
  [-.84, .08]
];
function toothGeometry(mirror: boolean) {
  const curve = new THREE.CatmullRomCurve3(TOOTH_CTRL.map(([u, v]) => new THREE.Vector3(u, v, 0)), true, "centripetal", .5);
  const outline = curve.getSpacedPoints(480).slice(0, -1).map((q) => [q.x, q.y]);
  const halfT = .36;
  const g = puffedOutline(outline, [-.05, -.32], (_u: number, v: number) => halfT * (.72 + .28 * THREE.MathUtils.smoothstep(v, -1.3, -.2)), .62);
  if (mirror) {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setX(i, -p.getX(i));
    const I = g.index!.array;
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t + 1];
      I[t + 1] = I[t + 2];
      I[t + 2] = a;
    }
  }
  g.computeVertexNormals();
  return g;
}
function feltMaterial() {
  const mat = new THREE.MeshPhysicalNodeMaterial({
    roughness: .9,
    sheen: .7,
    sheenRoughness: .45,
    sheenColor: new THREE.Color(16777215)
  });
  const n = mx_noise_float(positionLocal.mul(22)).mul(.025).add(mx_noise_float(positionLocal.mul(5)).mul(.02));
  mat.colorNode = vec3(.93, .915, .9).add(n);
  return mat;
}
function hitFront(S: Sculpt, x: number, y: number, z0 = 13) {
  let z = z0;
  for (let k = 0; k < 400; k++) {
    const v = S.skin(x, y, z);
    if (v < 1e-4) return z;
    z -= Math.max(v * .45, .002);
    if (z < -12) break;
  }
  return null;
}
function skinNormal(S: Sculpt, x: number, y: number, z: number, e = .01) {
  const f = S.skin;
  return norm3([
    f(x + e, y, z) - f(x - e, y, z),
    f(x, y + e, z) - f(x, y - e, z),
    f(x, y, z + e) - f(x, y, z - e)
  ]);
}
function tongueMesh(S: Sculpt) {
  const cx = 0, cy = 1.66, ax = 1.63, by = .8;
  let g: THREE.BufferGeometry = new THREE.SphereGeometry(1, 128, 64);
  g.rotateX(Math.PI / 2);
  g.deleteAttribute("normal");
  g.deleteAttribute("uv");
  g = mergeVertices(g, 1e-6);
  const p = g.attributes.position, uvA = new Float32Array(p.count * 2);
  const cache = new Map<string, { z: number; n: number[] }>();
  const wall = (X: number, Y: number) => {
    const key = Math.round(X * 200) + "," + Math.round(Y * 200);
    let c = cache.get(key);
    if (!c) {
      // A miss counts as z = 0, as the reference's arithmetic on a null miss did.
      const z = hitFront(S, X, Y) ?? 0;
      c = {
        z,
        n: skinNormal(S, X, Y, z, .3)
      };
      cache.set(key, c);
    }
    return c;
  };
  const e = .6;
  for (let i = 0; i < p.count; i++) {
    const sx = p.getX(i), sy = p.getY(i), sz = p.getZ(i);
    const rho = Math.hypot(sx, sy), th = Math.atan2(sy, sx), rr = Math.pow(rho, e);
    const X = cx + ax * rr * Math.cos(th), Y = cy + by * rr * Math.sin(th);
    const r2 = rr * rr;
    const top = .32 * Math.pow(Math.abs(sz), e) * (1 - .18 * Math.max(0, (Y - cy) / by));
    const groove = .09 * Math.exp(-(X * X) / .035) * THREE.MathUtils.smoothstep(Y, cy - .55, cy + .5) * (1 - r2);
    const h = sz >= 0 ? top - groove : -.14 * Math.pow(Math.abs(sz), e);
    const w = wall(X, Y);
    p.setXYZ(i, X + w.n[0] * h, Y + w.n[1] * h, w.z + w.n[2] * h);
    uvA[i * 2] = X;
    uvA[i * 2 + 1] = Y;
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uvA, 2));
  g.computeVertexNormals();
  const mat = new THREE.MeshPhysicalNodeMaterial({
    roughness: .7,
    sheen: .3,
    sheenRoughness: .45,
    sheenColor: new THREE.Color(16751258),
    specularIntensity: .6
  });
  const q = uv().sub(vec2(cx, cy)).div(vec2(ax, by));
  const rowC = q.x.mul(1.3).add(q.y.mul(q.y).mul(.6)).add(q.y.mul(.35)).add(mx_noise_float(positionLocal.mul(2.5)).mul(.04)).mul(20);
  const fade2 = clamp(float(1).sub(fwidth(rowC).mul(1.6)), 0, 1);
  const rows = sin(rowC.mul(6.2832)).mul(.5).add(.5).mul(fade2).add(float(.5).mul(float(1).sub(fade2)));
  mat.colorNode = vec3(.78, .1, .105).mul(mix(float(.86), float(1.05), rows)).add(mx_noise_float(positionLocal.mul(16)).mul(.02));
  const m = new THREE.Mesh(g, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}
function buildAccessories(S: Sculpt, renderer: THREE.WebGPURenderer, pre: PomRoots, fur: { widthScale: number }) {
  const group = new THREE.Group();
  const systems = [];
  const cone = coneMesh();
  cone.position.set(0, 12.75, 1);
  cone.rotation.x = -.07;
  group.add(cone);
  const topC = [
    0,
    17.7,
    .72
  ];
  const noseC = [[
    -2.78,
    6.05,
    9.35
  ], [
    2.78,
    6.05,
    9.35
  ]];
  const statics = pre.statics;
  const whiteN = pre.topCount;
  for (let i = 0; i < statics.count; i++) statics.col[i * 4 + 3] = i < whiteN ? 0 : 1;
  const topSys = createStrands(renderer, sliceRoots(statics, 0, whiteN), {
    P: 6,
    width: .012,
    tipWidth: .2,
    wave: .2,
    waveFreq: 2.6,
    droop: .02,
    ...fur,
    rootColor: [
      .92,
      .9,
      .91
    ],
    tipColor: [
      1,
      .98,
      .99
    ],
    aoRoot: .8,
    aoPow: 1,
    visFloor: .7,
    spec1: [.035, 60],
    spec2: [.07, 10],
    diffSoft: .78,
    stiffRoot: .7,
    stiffTip: .35
  });
  const noseSys = createStrands(renderer, sliceRoots(statics, whiteN, statics.count), {
    P: 6,
    width: .013,
    tipWidth: .25,
    wave: .15,
    waveFreq: 2.2,
    droop: .02,
    ...fur,
    rootColor: [
      0,
      .035,
      .4
    ],
    tipColor: [
      .02,
      .24,
      .88
    ],
    aoRoot: .35,
    aoPow: .9,
    visFloor: .35,
    spec1: [.08, 60],
    spec2: [.25, 12],
    diffSoft: .55,
    stiffRoot: .7,
    stiffTip: .35
  });
  systems.push(topSys, noseSys);
  const coreMat = new THREE.MeshStandardNodeMaterial({
    color: 14474460,
    roughness: 1
  });
  {
    const m = sphereMesh(.75, coreMat, 32);
    m.userData.furRadius = STATIC_POMS[0].rOuter;
    m.position.fromArray(topC);
    group.add(m);
  }
  const noseCore = new THREE.MeshStandardNodeMaterial({
    color: 535178,
    roughness: 1
  });
  for (const c of noseC) {
    const m = sphereMesh(.76, noseCore, 32);
    m.userData.furRadius = STATIC_POMS[1].rOuter;
    m.position.fromArray(c);
    group.add(m);
  }
  const hangers: Hanger[] = [];
  for (const sx of [-1, 1]) {
    const pivot = new THREE.Group();
    let yA = -9.4;
    {
      let best = 1e9;
      for (const p of S.rimPts) if (Math.sign(p[0]) === sx) {
        const d = Math.hypot(Math.abs(p[0]) - TASSEL_X, p[2] + 2.4);
        if (d < best && p[1] < -7) {
          best = d;
          yA = p[1];
        }
      }
    }
    const pY = yA - .95, knotY = -12.2 - pY, beadY = -13.85 - pY, pomY = -16.95 - pY;
    pivot.position.set(sx * TASSEL_X, pY, -2.4);
    group.add(pivot);
    const cordTop = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, .75, 0),
      new THREE.Vector3(0, (knotY + 1.3) * .5, 0),
      new THREE.Vector3(0, knotY + 1.3, 0)
    ]);
    pivot.add(ropeAlong(cordTop, {
      radius: .27,
      twist: 2.6,
      segs: 120
    }));
    const knot = ropeAlong(knotCurve(), {
      radius: .24,
      twist: 3,
      segs: 1e3,
      radial: 12
    });
    knot.position.set(0, knotY, 0);
    pivot.add(knot);
    const cordLow = new THREE.CatmullRomCurve3([new THREE.Vector3(0, knotY - 1.2, 0), new THREE.Vector3(0, beadY + .65, 0)]);
    pivot.add(ropeAlong(cordLow, {
      radius: .17,
      twist: 3,
      segs: 30
    }));
    const goldMat = new THREE.MeshPhysicalNodeMaterial({
      color: 15910250,
      metalness: 1,
      roughness: .22,
      clearcoat: .3
    });
    const bead = sphereMesh(.78, goldMat, 64);
    bead.position.set(0, beadY, 0);
    pivot.add(bead);
    const pomG = new THREE.Group();
    pomG.position.set(0, pomY + 7.15, 0);
    pivot.add(pomG);
    const pr = sx < 0 ? pre["hang-1"] : pre.hang1;
    const sys = createStrands(renderer, pr, {
      P: 7,
      width: .016,
      tipWidth: .2,
      wave: .24,
      waveFreq: 2.6,
      droop: .05,
      ...fur,
      rootColor: [
        .08,
        .26,
        .72
      ],
      tipColor: [
        .42,
        .67,
        1
      ],
      aoRoot: .68,
      aoPow: .9,
      visFloor: .5,
      spec1: [.05, 60],
      spec2: [.15, 12],
      diffSoft: .7,
      stiffRoot: .7,
      stiffTip: .3
    });
    const core = sphereMesh(1, new THREE.MeshStandardNodeMaterial({
      color: 6263e3,
      roughness: 1
    }), 32);
    core.position.set(0, -7.15, 0);
    core.userData.furRadius = HANG_POM[0].rOuter;
    pomG.add(core);
    systems.push(sys);
    hangers.push({
      pivot,
      pomG,
      sys,
      sx,
      ang: 0,
      vel: 0,
      tilt: 0,
      tiltVel: 0,
      phase: sx * 1.3
    });
  }
  {
    const mat = feltMaterial();
    for (const sx of [-1, 1]) {
      const xc = sx * 2.66, yC = S.parts.mouthTop(xc);
      const yaw = sx * .62;
      const geo = toothGeometry(sx > 0);
      let zc = Infinity;
      for (let u = -.84; u <= .67; u += .05) {
        const lu = sx < 0 ? u : -u;
        const wx = xc + lu * Math.cos(yaw), dz = -lu * Math.sin(yaw);
        const zf = hitFront(S, wx, S.parts.mouthTop(wx) + .3);
        if (zf !== null) zc = Math.min(zc, zf - .32 - .36 - dz);
      }
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = true;
      m.receiveShadow = true;
      m.position.set(xc, yC, zc);
      m.rotation.y = yaw;
      group.add(m);
    }
    group.add(tongueMesh(S));
  }
  return {
    group,
    systems,
    /**
     * The tassels' pendulum. The reference's spring and idle sway are kept; the hang
     * angle now follows the effective gravity in the hat's frame (gravity less the
     * hat's own acceleration, as a unit-g vector), so they hang plumb when the head
     * tilts and swing when it moves. Upright and at rest this is the reference.
     * `splay` is the least outward angle (rad) each tassel ([left, right]) may hang at:
     * where it comes to rest against whatever the hat is worn over.
     */
    update(dt: number, t: number, gravity: THREE.Vector3, splay = FREE) {
      const down = Math.max(1e-3, -gravity.y);
      const swing = Math.atan2(gravity.x, down), lean = Math.atan2(-gravity.z, down);
      for (const h of hangers) {
        const target = swing + .015 * Math.sin(t * .9 + h.phase);
        const acc = -9 * (h.ang - target) - 1.6 * h.vel;
        h.vel += acc * dt;
        h.ang += h.vel * dt;
        const least = splay[h.sx < 0 ? 0 : 1];
        if (h.sx * h.ang < least) {
          h.ang = h.sx * least;
          if (h.sx * h.vel < 0) h.vel = 0;
        }
        const tiltTarget = lean + .03 * Math.sin(t * .7 + h.phase);
        const tiltAcc = -9 * (h.tilt - tiltTarget) - 1.6 * h.tiltVel;
        h.tiltVel += tiltAcc * dt;
        h.tilt += h.tiltVel * dt;
        h.pivot.rotation.z = h.ang;
        h.pivot.rotation.x = h.tilt;
        h.pivot.updateMatrix();
        h.pomG.updateMatrix();
        // Strands are simulated in the hat's frame: the pompom's pose within it.
        h.sys.uniforms.uModel.value.multiplyMatrices(h.pivot.matrix, h.pomG.matrix);
      }
    },
    /** Snap the tassels to rest (no swing) for the given hat-frame gravity. */
    settle(gravity: THREE.Vector3, splay = FREE) {
      const down = Math.max(1e-3, -gravity.y);
      for (const h of hangers) {
        h.vel = h.tiltVel = 0;
        h.ang = h.sx * Math.max(splay[h.sx < 0 ? 0 : 1], h.sx * Math.atan2(gravity.x, down));
        h.tilt = Math.atan2(-gravity.z, down);
      }
      this.update(0, 0, gravity, splay);
    }
  };
}
function sliceRoots(r: StrandRoots, a: number, b: number) {
  return {
    count: b - a,
    root: r.root.slice(a * 4, b * 4),
    nrm: r.nrm.slice(a * 4, b * 4),
    dir: r.dir.slice(a * 4, b * 4),
    col: r.col.slice(a * 4, b * 4),
    cen: r.cen?.slice(a * 4, b * 4)
  };
}

export { buildAccessories };
