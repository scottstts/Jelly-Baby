/**
 * The whale's hanging cords (knotted, beaded, pompom cores) and the spout's core mesh,
 * from refs/whale-hat.html. The reference's cords are rigid; here each hangs from a hinge
 * where it leaves the flap (kit/pendulum.ts).
 */
import * as THREE from 'three/webgpu';
import { abs, float, fract, mix, smoothstep, uv, vec3 } from 'three/tsl';
import { dot3, norm3 } from './form.ts';
import { cross3 } from '../kit/shape-math.ts';
import { Pendulum } from '../kit/pendulum.ts';

/** One hinged cord: its hinge group (hat units), side (-1 left, +1 right) and pendulum. */
export type WhaleHanger = { pivot: THREE.Group; sx: number; pendulum: Pendulum };

/** Indexed tube or spout geometry (hat units), as built here or by the build worker. */
export type TubeArrays = { positions: Float32Array; normals: Float32Array; uv?: Float32Array; indices: Uint32Array };

const HANG = {
  x: 7.45,
  z: 4.25,
  top: -8.45,
  knotY: -10.25,
  beadY: -11.45,
  pomY: -13.55,
  knotR: 1.25,
  beadR: .5,
  pomCore: .72,
  pomR: 1.92,
  cordR: .12,
  knotYaw: Math.PI / 7
};
function knotCurve(n = 112) {
  let pts = [];
  for (let i = 0; i < n; i++) {
    let t = i / n * Math.PI * 2, r = .38 + .9 * Math.pow(Math.abs(Math.sin(2 * t)), .9), wob = .12 * Math.cos(6 * t);
    pts.push([
      (r + wob) * Math.cos(t),
      (r + wob) * Math.sin(t) * .82,
      .16 * Math.sin(3 * t)
    ]);
  }
  return pts;
}
function centreCurve(n = 56) {
  let pts = [];
  for (let i = 0; i < n; i++) {
    let t = i / n * Math.PI * 2, r = .42 / Math.pow(Math.pow(Math.abs(Math.cos(t)), 4) + Math.pow(Math.abs(Math.sin(t)), 4), .25);
    pts.push([
      r * Math.cos(t + Math.PI / 4),
      r * Math.sin(t + Math.PI / 4),
      .12 * Math.cos(4 * t)
    ]);
  }
  return pts;
}
function tube(pts: number[][], radius: number | ((t: number) => number), { closed = !1, seg = 16 } = {}) {
  let m = pts.length, T = [], N = [], B = [];
  for (let i = 0; i < m; i++) {
    let a = pts[closed ? (i - 1 + m) % m : Math.max(0, i - 1)], b = pts[closed ? (i + 1) % m : Math.min(m - 1, i + 1)];
    T.push(norm3([
      b[0] - a[0],
      b[1] - a[1],
      b[2] - a[2]
    ]));
  }
  let n0 = norm3(cross3(T[0], Math.abs(T[0][1]) < .9 ? [
    0,
    1,
    0
  ] : [
    1,
    0,
    0
  ]));
  for (let i = 0; i < m; i++) {
    if (i > 0) {
      let t = T[i], d = dot3(n0, t);
      n0 = norm3([
        n0[0] - t[0] * d,
        n0[1] - t[1] * d,
        n0[2] - t[2] * d
      ]);
    }
    N.push(n0), B.push(cross3(T[i], n0));
  }
  let rows = m, pos = new Float32Array(rows * seg * 3), nrm = new Float32Array(rows * seg * 3), uvs = new Float32Array(rows * seg * 2), s = 0;
  for (let i = 0; i < m; i++) {
    i > 0 && (s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]));
    let R = typeof radius == "function" ? radius(i / (m - 1)) : radius;
    for (let j = 0; j < seg; j++) {
      let a = j / seg * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a), d = [
        N[i][0] * c + B[i][0] * sn,
        N[i][1] * c + B[i][1] * sn,
        N[i][2] * c + B[i][2] * sn
      ], k = i * seg + j;
      pos.set([
        pts[i][0] + d[0] * R,
        pts[i][1] + d[1] * R,
        pts[i][2] + d[2] * R
      ], k * 3), nrm.set(d, k * 3), uvs.set([s, j / seg], k * 2);
    }
  }
  let idx = [], last = closed ? m : m - 1;
  for (let i = 0; i < last; i++) for (let j = 0; j < seg; j++) {
    let a = i * seg + j, b = (i + 1) % m * seg + j, c = (i + 1) % m * seg + (j + 1) % seg, d = i * seg + (j + 1) % seg;
    idx.push(a, b, c, a, c, d);
  }
  return {
    positions: pos,
    normals: nrm,
    uv: uvs,
    indices: new Uint32Array(idx)
  };
}
function geo(o: TubeArrays) {
  let g = new THREE.BufferGeometry();
  return g.setAttribute("position", new THREE.BufferAttribute(o.positions, 3)), g.setAttribute("normal", new THREE.BufferAttribute(o.normals, 3)), o.uv && g.setAttribute("uv", new THREE.BufferAttribute(o.uv, 2)), g.setIndex(new THREE.BufferAttribute(o.indices, 1)), g;
}
function cordMaterial(color: number[], plies = 3, pitch = .42) {
  let m = new THREE.MeshPhysicalNodeMaterial(), U = uv(), ph = U.y.mul(plies).add(U.x.div(pitch)), ridge = abs(fract(ph).sub(.5)).mul(2), crown = smoothstep(0, .9, float(1).sub(ridge));
  return m.colorNode = vec3(...color).mul(mix(float(.55), float(1.05), crown)), m.roughness = .55, m.specularIntensity = .5, m;
}
function buildHanging() {
  let group = new THREE.Group(), blue = [
    .006,
    .075,
    .55
  ], cordMat = cordMaterial(blue), knotMat = cordMaterial(blue, 3, .3), goldMat = new THREE.MeshPhysicalNodeMaterial({
    color: new THREE.Color(1, .72, .32),
    metalness: 1,
    roughness: .22,
    clearcoat: .6,
    clearcoatRoughness: .1
  }), coreMat = new THREE.MeshStandardNodeMaterial({
    color: new THREE.Color(.25, .5, .9),
    roughness: .9
  });
  let hangers: WhaleHanger[] = [];
  let sc = HANG.knotR;
  let knotGeos = [
    knotCurve().map(([a, b, c]) => [a * sc, b * sc, c * sc]),
    centreCurve().map(([a, b, c]) => [a * sc, b * sc, c * sc]),
  ].map(path => geo(tube(path, HANG.cordR * 1.05, { closed: !0, seg: 8 })));
  let knotTop = HANG.knotY + HANG.knotR * .55, knotBot = HANG.knotY - HANG.knotR * .55;
  let cordPath = (y0: number, y1: number, n = 4) => Array.from({ length: n }, (_, i) => [
    0,
    y0 + (y1 - y0) * (i / (n - 1)) - HANG.top,
    0
  ]);
  let cordGeos = [[HANG.top + .25, knotTop - .05], [knotBot + .1, HANG.beadY + HANG.beadR * .6]]
    .map(([a, b]) => geo(tube(cordPath(a, b), HANG.cordR, { seg: 8 })));
  let beadGeo = new THREE.SphereGeometry(HANG.beadR, 24, 16);
  let coreGeo = new THREE.SphereGeometry(HANG.pomCore, 12, 8);
  for (let sx of [-1, 1]) {
    // Everything below is laid out in the hinge's frame.
    let pivot = new THREE.Group();
    pivot.position.set(HANG.x * sx, HANG.top, HANG.z), group.add(pivot), hangers.push({ pivot, sx, pendulum: new Pendulum(pivot.position) });
    for (let cg of cordGeos) {
      let m = new THREE.Mesh(cg, cordMat);
      m.castShadow = m.receiveShadow = !0, pivot.add(m);
    }
    let kq = new THREE.Group();
    kq.position.set(0, HANG.knotY - HANG.top, 0), kq.rotation.y = HANG.knotYaw * sx;
    for (let kg of knotGeos) {
      let m = new THREE.Mesh(kg, knotMat);
      m.castShadow = m.receiveShadow = !0, kq.add(m);
    }
    pivot.add(kq);
    let bead = new THREE.Mesh(beadGeo, goldMat);
    bead.position.set(0, HANG.beadY - HANG.top, 0), bead.castShadow = bead.receiveShadow = !0, pivot.add(bead);
    let core = new THREE.Mesh(coreGeo, coreMat);
    core.position.set(0, HANG.pomY - HANG.top, 0), core.userData.furRadius = HANG.pomR, pivot.add(core);
  }
  return { group, hangers };
}
function spoutMesh(o: TubeArrays) {
  let m = new THREE.Mesh(geo(o), new THREE.MeshStandardNodeMaterial({
    color: new THREE.Color(.25, .52, .92),
    roughness: .9
  }));
  return m.castShadow = m.receiveShadow = !0, m;
}

export { buildHanging, spoutMesh };
