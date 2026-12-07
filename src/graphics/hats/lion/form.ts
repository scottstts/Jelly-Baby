/**
 * The lion hat's shape: the sculpted signed-distance hood (loft, face relief, mouth, ears,
 * trim tubes) and the merge of the worker-meshed skin slabs with its quilting. Ported
 * from refs/lion-hat.html; units are the reference's (about a centimetre on the reference
 * child-size hat, origin at the hood's centre). `makeSculpt()` is the reference's shape;
 * the game builds it with head-fit.ts's parameters, which is why the meshing bounds reach
 * further back than the reference's.
 */
import { FITTED } from './fitted.ts';
import { clamp, cross3, mix, splitNonManifold, sstep, vnoise3, type Vec } from '../kit/shape-math.ts';

/** The closest point on a tube, filled in when a tube field is asked for it. */
type TubeHit = { s?: number; q?: Vec; r?: number; tan?: Vec };
type TubeSeg = { a: Vec; b: Vec; c: Vec; br: number; s0: number; L: number };
type TubeChunk = { g: TubeSeg[]; c: Vec; r: number };
/** A trim tube authored as control points [x, y, z, radius] (hat units). */
type TubeDef = { name: string; pts: number[][]; N?: number; inset?: number; snap?: boolean };
/** One worker-meshed skin slab: vertex keys and data, faces as vertex keys. */
export type Slab = { keys: ArrayLike<number>; pos: Float32Array; nrm: Float32Array; reg: Float32Array; faces: ArrayLike<number> };
export type Sculpt = ReturnType<typeof makeSculpt>;

const smin = (a: number, b: number, k: number) => {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * .25;
};
const smax = (a: number, b: number, k: number) => -smin(-a, -b, k);
const norm3 = (v: Vec) => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [
    v[0] / l,
    v[1] / l,
    v[2] / l
  ];
};
function curve1D(tab: number[][]) {
  const n = tab.length, xs = tab.map((t: number[]) => t[0]), ys = tab.map((t: number[]) => t[1]);
  const d = [], m = new Array(n);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  return (x: number) => {
    if (x <= xs[0]) return ys[0] + m[0] * (x - xs[0]);
    if (x >= xs[n - 1]) return ys[n - 1] + m[n - 1] * (x - xs[n - 1]);
    let i = 0, j = n - 1;
    while (j - i > 1) {
      const k = i + j >> 1;
      if (xs[k] > x) j = k;
      else i = k;
    }
    const h = xs[j] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[j] + (t3 - t2) * h * m[j];
  };
}
function spline3(ctrl: number[][], N: number, closed = false) {
  const P = closed ? [
    ctrl[ctrl.length - 1],
    ...ctrl,
    ctrl[0],
    ctrl[1]
  ] : [
    mirrorEnd(ctrl[1], ctrl[0]),
    ...ctrl,
    mirrorEnd(ctrl[ctrl.length - 2], ctrl[ctrl.length - 1])
  ];
  const segs = closed ? ctrl.length : ctrl.length - 1;
  const dim = ctrl[0].length, out = [];
  const tj = (ti: number, a: Vec, b: Vec) => ti + Math.pow(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) + 1e-6, .5);
  const steps = Math.max(2, Math.ceil(N / segs));
  for (let s = 0; s < segs; s++) {
    const p0 = P[s], p1 = P[s + 1], p2 = P[s + 2], p3 = P[s + 3];
    const t0 = 0, t1 = tj(t0, p0, p1), t2 = tj(t1, p1, p2), t3 = tj(t2, p2, p3);
    for (let k = 0; k < steps; k++) {
      const t = t1 + (t2 - t1) * (k / steps);
      const q = new Array(dim);
      for (let c = 0; c < dim; c++) {
        const A1 = (t1 - t) / (t1 - t0) * p0[c] + (t - t0) / (t1 - t0) * p1[c];
        const A2 = (t2 - t) / (t2 - t1) * p1[c] + (t - t1) / (t2 - t1) * p2[c];
        const A3 = (t3 - t) / (t3 - t2) * p2[c] + (t - t2) / (t3 - t2) * p3[c];
        const B1 = (t2 - t) / (t2 - t0) * A1 + (t - t0) / (t2 - t0) * A2;
        const B2 = (t3 - t) / (t3 - t1) * A2 + (t - t1) / (t3 - t1) * A3;
        q[c] = (t2 - t) / (t2 - t1) * B1 + (t - t1) / (t2 - t1) * B2;
      }
      out.push(q);
    }
  }
  if (!closed) out.push(ctrl[ctrl.length - 1].slice());
  return out;
}
const mirrorEnd = (inner: Vec, end: Vec) => end.map((v: number, i: number) => 2 * v - inner[i]);
function roundCone(px: number, py: number, pz: number, A: Vec, B: Vec) {
  const r1 = A[3], r2 = B[3];
  const bax = B[0] - A[0], bay = B[1] - A[1], baz = B[2] - A[2];
  const l2 = bax * bax + bay * bay + baz * baz;
  if (l2 < 1e-10) return Math.hypot(px - A[0], py - A[1], pz - A[2]) - Math.max(r1, r2);
  const rr = r1 - r2, a2 = l2 - rr * rr, il2 = 1 / l2;
  const pax = px - A[0], pay = py - A[1], paz = pz - A[2];
  const y = pax * bax + pay * bay + paz * baz, z = y - l2;
  const xx = pax * l2 - bax * y, xy = pay * l2 - bay * y, xz = paz * l2 - baz * y;
  const x2 = xx * xx + xy * xy + xz * xz, y2 = y * y * l2, z2 = z * z * l2;
  const k = Math.sign(rr) * rr * rr * x2;
  if (Math.sign(z) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
  if (Math.sign(y) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
  return (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
}
function makeTube(pts: number[][], closed = false) {
  const segs: TubeSeg[] = [], n = pts.length, last = closed ? n : n - 1;
  let total = 0;
  for (let i = 0; i < last; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    segs.push({
      a,
      b,
      c: [
        (a[0] + b[0]) / 2,
        (a[1] + b[1]) / 2,
        (a[2] + b[2]) / 2
      ],
      br: L / 2 + Math.max(a[3], b[3]),
      s0: total,
      L
    });
    total += L;
  }
  const CH = 8, chunks: TubeChunk[] = [];
  for (let i = 0; i < segs.length; i += CH) {
    const g = segs.slice(i, i + CH);
    let cx2 = 0, cy2 = 0, cz2 = 0;
    for (const s of g) {
      cx2 += s.c[0];
      cy2 += s.c[1];
      cz2 += s.c[2];
    }
    cx2 /= g.length;
    cy2 /= g.length;
    cz2 /= g.length;
    let r = 0;
    for (const s of g) r = Math.max(r, Math.hypot(s.c[0] - cx2, s.c[1] - cy2, s.c[2] - cz2) + s.br);
    chunks.push({
      g,
      c: [
        cx2,
        cy2,
        cz2
      ],
      r
    });
  }
  let cx = 0, cy = 0, cz = 0;
  for (const c of chunks) {
    cx += c.c[0];
    cy += c.c[1];
    cz += c.c[2];
  }
  cx /= chunks.length;
  cy /= chunks.length;
  cz /= chunks.length;
  let R = 0;
  for (const c of chunks) R = Math.max(R, Math.hypot(c.c[0] - cx, c.c[1] - cy, c.c[2] - cz) + c.r);
  const f = (x: number, y: number, z: number, out?: TubeHit) => {
    const dB = Math.hypot(x - cx, y - cy, z - cz) - R;
    if (dB > 3 && !out) return dB;
    let best = 1e9, bs: TubeSeg | null = null;
    for (const ch of chunks) {
      if (Math.hypot(x - ch.c[0], y - ch.c[1], z - ch.c[2]) - ch.r > best) continue;
      for (const s of ch.g) {
        if (Math.hypot(x - s.c[0], y - s.c[1], z - s.c[2]) - s.br > best) continue;
        const d = roundCone(x, y, z, s.a, s.b);
        if (d < best) {
          best = d;
          bs = s;
        }
      }
    }
    if (out && bs) {
      const ax = bs.b[0] - bs.a[0], ay = bs.b[1] - bs.a[1], az = bs.b[2] - bs.a[2];
      const t = clamp(((x - bs.a[0]) * ax + (y - bs.a[1]) * ay + (z - bs.a[2]) * az) / (bs.L * bs.L + 1e-12), 0, 1);
      out.s = (bs.s0 + t * bs.L) / total;
      out.q = [
        bs.a[0] + ax * t,
        bs.a[1] + ay * t,
        bs.a[2] + az * t
      ];
      out.r = bs.a[3] + (bs.b[3] - bs.a[3]) * t;
      out.tan = [
        ax / (bs.L + 1e-9),
        ay / (bs.L + 1e-9),
        az / (bs.L + 1e-9)
      ];
    }
    return best;
  };
  f.pts = pts;
  f.closed = closed;
  f.total = total;
  return f;
}
function superSection(x: number, z: number, a: number, cf: number, cb: number, n: number) {
  const c = z > 0 ? cf : cb;
  const u = Math.abs(x) / a + 1e-9, v = Math.abs(z) / c + 1e-9;
  const un = Math.pow(u, n), vn = Math.pow(v, n), r = Math.pow(un + vn, 1 / n);
  const k = Math.pow(r, 1 - n);
  const gx = k * (un / u) / a, gz = k * (vn / v) / c;
  return (r - 1) / Math.max(Math.hypot(gx, gz), 1e-6);
}
const DEFAULTS = {
  zc: -1.6,
  yTop: 13.9,
  a: [
    [-10.2, 10.6],
    [-9.4, 12.4],
    [-8.4, 13],
    [-6.5, 13.1],
    [-4, 13],
    [-1, 12.9],
    [2, 12.7],
    [5, 12.4],
    [8, 12],
    [10, 11],
    [11.6, 9.6],
    [12.8, 7.6],
    [13.5, 5],
    [13.9, 1.6]
  ],
  zf: [
    [-10.2, -2.4],
    [-9, -1.4],
    [-7, .2],
    [-5, 1.4],
    [-3, 2.8],
    [-1.2, 3.9],
    [1, 4.3],
    [3, 4.2],
    [5, 4],
    [7, 4.6],
    [9, 5.8],
    [10.7, 6],
    [12, 5],
    [13.2, 3],
    [13.9, .8]
  ],
  zb: [
    [-10.2, -3],
    [-8.5, -4.8],
    [-7, -5.6],
    [-5.4, -6.6],
    [-4, -7.8],
    [-2.5, -8.9],
    [-1, -9.4],
    [1, -9.6],
    [4, -9.8],
    [7, -9.6],
    [9.3, -9.2],
    [11, -8.2],
    [12.5, -6.4],
    [13.4, -4.2],
    [13.9, -1.6]
  ],
  n: [
    [-10, 2.5],
    [-6, 2.4],
    [0, 2.3],
    [8, 2.2],
    [14, 2]
  ],
  shell: .85,
  ybot: [
    [0, -1.3],
    [30, -1.3],
    [50, -1.7],
    [62, -2.4],
    [70, -3.6],
    [76, -5.4],
    [81, -7.2],
    [87, -8.8],
    [94, -9.5],
    [100, -9.2],
    [106, -8.2],
    [113, -7],
    [122, -6.1],
    [140, -5.6],
    [180, -5.4]
  ],
  ybotS: [
    [0, -8.4],
    [.3, -8.3],
    [.35, -9.2],
    [.4, -9.6],
    [.54, -9.1],
    [.73, -7.5],
    [.86, -6.05],
    [1, -5.32]
  ],
  hole: {
    hx: 8.4,
    top: -1.35,
    cr: 2.4,
    flap: [
      [8, -7.2],
      [8.4, -8.4],
      [9.2, -9.05],
      [10.6, -9.35],
      [12, -9.25],
      [13.2, -8.7],
      [14.5, -7.6]
    ]
  },
  ear: {
    c: [
      -9.3,
      14.1,
      -6.7
    ],
    n: [
      -.68,
      .14,
      .72
    ],
    R: 3.55,
    T: 1.2
  },
  furBlue: .55,
  relief: {
    snout: 5,
    chin: 3.5,
    socket: 1.9,
    cheek: 1.4
  },
  tubeScale: {
    upperBand: 1,
    lowerBand: 1,
    lowerLip: 1,
    earRim: 1,
    rimTrim: 1
  },
  tubeDy: {
    upperBand: 0,
    lowerBand: 0
  },
  mouthShape: {
    xc: 3.95,
    yc: 2.45,
    top: 1.05,
    bot: 1.8,
    botPow: .7,
    zBack: [
      [0, 7.7],
      [1, 7.5],
      [1.5, 7.15],
      [2, 6.7],
      [2.5, 5.7],
      [3, 4.4],
      [3.5, 3.3],
      [4, 3],
      [5, 2.8]
    ],
    backR: .45,
    backLean: .42
  }
};
function makeSculpt(P0: Partial<typeof DEFAULTS> & { tubes?: TubeDef[] } = {}) {
  const P = {
    ...DEFAULTS,
    ...FITTED,
    ...P0
  };
  const A = curve1D(P.a), ZF = curve1D(P.zf), ZB = curve1D(P.zb), NN = curve1D(P.n);
  const zc = P.zc, yTop = P.yTop, tau = P.shell;
  const slopeCorr = curve1D((() => {
    const t = [];
    for (let y = -11.5; y <= yTop; y += .25) {
      const e = .05, dA = Math.abs(A(y + e) - A(y - e)) / (2 * e), dF = Math.abs(ZF(y + e) - ZF(y - e)) / (2 * e), dB = Math.abs(ZB(y + e) - ZB(y - e)) / (2 * e);
      t.push([y, 1 / Math.sqrt(1 + Math.max(dA, dF, dB) ** 2)]);
    }
    return t;
  })());
  const loft = (x: number, y: number, z: number) => {
    const yc = clamp(y, -11.5, yTop - .05);
    const a = Math.max(A(yc), .3), cf = Math.max(ZF(yc) - zc, .3), cb = Math.max(zc - ZB(yc), .3), n = NN(yc);
    let d = superSection(x, z - zc, a, cf, cb, n) * Math.min(1, slopeCorr(yc));
    d = smax(d, y - yTop, 1.6);
    return d;
  };
  const angDeg = (x: number, z: number) => Math.abs(Math.atan2(x, z - zc)) * 180 / Math.PI;
  const H: typeof P.hole & { hxY?: number[][] } = P.hole;
  const segSD = (pts: number[][], px: number, py: number) => {
    let lo = 0, hi = pts.length - 1;
    while (hi - lo > 1) {
      const m = lo + hi >> 1;
      if (pts[m][0] > px) hi = m;
      else lo = m;
    }
    let best = 1e9;
    const seg = (i: number) => {
      const a = pts[i], b = pts[i + 1];
      const bx = b[0] - a[0], by = b[1] - a[1], qx = px - a[0], qy = py - a[1];
      const t = clamp((qx * bx + qy * by) / (bx * bx + by * by + 1e-12), 0, 1);
      const d = Math.hypot(qx - bx * t, qy - by * t);
      if (d < best) best = d;
    };
    for (let i = lo; i < pts.length - 1; i++) {
      if (pts[i][0] - px > best) break;
      seg(i);
    }
    for (let i = lo - 1; i >= 0; i--) {
      if (px - pts[i + 1][0] > best) break;
      seg(i);
    }
    return best;
  };
  const interpY = (pts: number[][], x: number) => {
    if (x <= pts[0][0]) return pts[0][1];
    if (x >= pts[pts.length - 1][0]) return pts[pts.length - 1][1];
    let lo = 0, hi = pts.length - 1;
    while (hi - lo > 1) {
      const m = lo + hi >> 1;
      if (pts[m][0] > x) hi = m;
      else lo = m;
    }
    const a = pts[lo], b = pts[hi];
    return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0] + 1e-9);
  };
  const HX = curve1D(H.hxY ?? [[-12, H.hx], [0, H.hx]]);
  const holeSD = (x: number, y: number) => {
    const hx = HX(Math.min(y, H.top - H.cr)), ax = Math.abs(x), qx = ax - (hx - H.cr), qy = y - (H.top - H.cr);
    if (qy < 0) return (ax - hx) * .97;
    if (qx < 0) return y - H.top;
    return Math.hypot(qx, qy) - H.cr;
  };
  const YREF = -8, NS = 720;
  const sec: Vec[] = [], sArr = [0];
  for (let i = 0; i <= NS; i++) {
    const th = Math.PI * i / NS, sx = Math.sin(th), sz = Math.cos(th);
    let r0 = .2, r1 = 20;
    for (let k = 0; k < 36; k++) {
      const rm = (r0 + r1) / 2;
      if (loft(sx * rm, YREF, zc + sz * rm) < 0) r0 = rm;
      else r1 = rm;
    }
    const r = (r0 + r1) / 2;
    sec.push([sx * r, zc + sz * r]);
    if (i > 0) sArr.push(sArr[i - 1] + Math.hypot(sec[i][0] - sec[i - 1][0], sec[i][1] - sec[i - 1][1]));
  }
  const SL = sArr[NS];
  const sOf = (x: number, z: number) => {
    const ax = Math.abs(x), th = Math.atan2(ax, z - zc), i0 = Math.round(th / Math.PI * NS);
    let best = 1e9, bs = 0;
    for (let i = Math.max(0, i0 - 90); i < Math.min(NS, i0 + 90); i++) {
      const a = sec[i], b = sec[i + 1], bx = b[0] - a[0], bz = b[1] - a[1], qx = ax - a[0], qz = z - a[1];
      const t = clamp((qx * bx + qz * bz) / (bx * bx + bz * bz + 1e-12), 0, 1), d = Math.hypot(qx - bx * t, qz - bz * t);
      if (d < best) {
        best = d;
        bs = sArr[i] + (sArr[i + 1] - sArr[i]) * t;
      }
    }
    return bs;
  };
  const posOfS = (sv: number) => {
    let lo = 0, hi = NS;
    while (hi - lo > 1) {
      const m = lo + hi >> 1;
      if (sArr[m] > sv) hi = m;
      else lo = m;
    }
    const t = (sv - sArr[lo]) / (sArr[hi] - sArr[lo] + 1e-9);
    return [sec[lo][0] + (sec[hi][0] - sec[lo][0]) * t, sec[lo][1] + (sec[hi][1] - sec[lo][1]) * t];
  };
  const botPts = spline3(P.ybotS.map(([sv, y]) => [
    sv * SL,
    y,
    0
  ]), 200, false).map((q) => [q[0], q[1]]);
  botPts.push([2 * SL - botPts[botPts.length - 2][0], botPts[botPts.length - 2][1]]);
  const botTop = Math.max(...P.ybotS.map((q) => q[1]));
  const bottomSD = (x: number, y: number, z: number) => {
    const sv = sOf(x, z), yc = interpY(botPts, sv), d = segSD(botPts, sv, y);
    return y < yc ? -d : d;
  };
  const slotSD = (x: number, y: number, z: number) => Math.max(holeSD(x, y), zc - 2 - z);
  const cutTop = Math.max(H.top, botTop);
  const cutSD = (x: number, y: number, z: number) => {
    if (y > cutTop + 1) return y - cutTop;
    const a = y > H.top + 1 ? y - H.top : slotSD(x, y, z);
    const b = y > botTop + 1 ? y - botTop : bottomSD(x, y, z);
    return Math.min(a, b);
  };
  const cutY = (x: number, z: number) => interpY(botPts, sOf(x, z));
  const bump = (u: number) => {
    const t = 1 - u * u;
    return t > 0 ? t * t : 0;
  };
  const bumpE = (u: number, v: number) => bump(Math.min(Math.hypot(u, v), 1));
  const faceRelief = (x: number, y: number) => {
    const ax = Math.abs(x);
    let D = 0;
    D += P.relief.snout * bumpE(x / 6.4, (y - 4.6) / 3.6) * (.75 + .25 * bump(clamp(x / 5, -1, 1)));
    D += .9 * bumpE((ax - 3.4) / 3, (y - 2.9) / 1.4);
    D += P.relief.chin * bumpE(x / 5.6, (y - .15) / 1.9);
    D += P.relief.cheek * bumpE((ax - 7.6) / 3.6, (y - 3.2) / 2.8);
    const bc = [-6.2, 9.3];
    const bu = (ax - Math.abs(bc[0])) / 4.4, bv = (y - bc[1] - .9 * (1 - Math.min(1, bu * bu))) / 1.5;
    D += .9 * bumpE(bu, bv);
    D -= P.relief.socket * bumpE((ax - 6.4) / 3.6, (y - 6.8) / 3.3);
    D += .5 * bumpE(x / 3.6, (y - 10.6) / 2.8);
    return D;
  };
  const frontW = (z: number) => sstep(zc + .5, zc + 5, z);
  const M = P.mouthShape;
  const mouthTop = (x: number) => M.yc + M.top * (1 - (x / M.xc) ** 2);
  const mouthBot = (x: number) => M.yc - M.bot * Math.pow(Math.max(0, 1 - (x / M.xc) ** 2), M.botPow);
  const ZBK = curve1D(M.zBack), mouthBack = (x: number, y: number) => ZBK(Math.abs(x)) + M.backLean * (1 - sstep(1, 2.2, Math.abs(x))) * (M.yc - y);
  const mouth2D = (() => {
    const N = 96, poly = [];
    for (let i = 0; i <= N; i++) {
      const x = -M.xc + 2 * M.xc * i / N;
      poly.push([x, mouthTop(x)]);
    }
    for (let i = N - 1; i > 0; i--) {
      const x = -M.xc + 2 * M.xc * i / N;
      poly.push([x, mouthBot(x)]);
    }
    const h = .05, gx0 = 0, gy0 = -2, nx = 141, ny = 161;
    const g = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const px = gx0 + i * h, py = gy0 + j * h;
      let d2 = Infinity;
      for (let k = 0; k < poly.length; k++) {
        const a = poly[k], b = poly[(k + 1) % poly.length];
        const ex = b[0] - a[0], ey = b[1] - a[1], wx = px - a[0], wy = py - a[1];
        const t = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey), 0, 1);
        const dx = wx - ex * t, dy = wy - ey * t;
        d2 = Math.min(d2, dx * dx + dy * dy);
      }
      const inside = px < M.xc && py > mouthBot(px) && py < mouthTop(px);
      g[i + nx * j] = inside ? -Math.sqrt(d2) : Math.sqrt(d2);
    }
    return (x: number, y: number) => {
      const ax = Math.abs(x);
      const fx = clamp((ax - gx0) / h, 0, nx - 1.001), fy = clamp((y - gy0) / h, 0, ny - 1.001);
      const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, k = i + nx * j;
      const val = (g[k] * (1 - u) + g[k + 1] * u) * (1 - v) + (g[k + nx] * (1 - u) + g[k + nx + 1] * u) * v;
      const over = Math.hypot(Math.max(0, ax - (gx0 + (nx - 1) * h)), Math.max(0, gy0 - y, y - (gy0 + (ny - 1) * h)));
      return val + over;
    };
  })();
  const mouth = (x: number, y: number, z: number) => smax(mouth2D(x, y), mouthBack(x, y) - z, M.backR);
  const eN = norm3(P.ear.n), eU0 = [
    0,
    1,
    0
  ];
  const eR = norm3(cross3(eU0, eN)), eU = cross3(eN, eR);
  const ear = (x: number, y: number, z: number) => {
    const px = -Math.abs(x) - P.ear.c[0], py = y - P.ear.c[1], pz = z - P.ear.c[2];
    const h = px * eN[0] + py * eN[1] + pz * eN[2];
    const u = px * eR[0] + py * eR[1] + pz * eR[2], v = px * eU[0] + py * eU[1] + pz * eU[2];
    const q = Math.hypot(u, v / 1.06);
    const halfT = P.ear.T * (1 - .55 * Math.pow(Math.min(q / P.ear.R, 1), 2)) + .05;
    const dEdge = q - P.ear.R, dFace = Math.abs(h + .15 * (1 - Math.min(q / P.ear.R, 1))) - halfT;
    return smax(dEdge, dFace, .7);
  };
  const skin = (x: number, y: number, z: number) => {
    const w = frontW(z);
    const D = w > 0 ? faceRelief(x, y) * w : 0;
    const o = loft(x, y, z - D);
    const o0 = loft(x, y, z);
    const cav = smax(o0 + tau, y - .9, 1.2);
    let d = Math.max(o, -cav);
    d = smax(d, -cutSD(x, y, z), .4);
    const m2 = mouth2D(x, y);
    if (m2 < 2.5) {
      const zb = mouthBack(x, y);
      d = smin(d, smax(smax(m2 - .5, z - zb, .3), zb - 3 - z, .3), .3);
      d = smax(d, -smax(m2, zb - z, M.backR), .6);
    }
    d = smin(d, ear(x, y, z), 1.4);
    return d;
  };
  const rimPts = [];
  {
    const frontPt = (x: number, y: number) => {
      let z0 = zc, z1 = 20;
      for (let k = 0; k < 40; k++) {
        const zm = (z0 + z1) / 2;
        if (loft(x, y, zm) < 0) z0 = zm;
        else z1 = zm;
      }
      return [
        x,
        y,
        (z0 + z1) / 2 - tau * .55
      ];
    };
    const bottomPt = (sv: number, sign: number) => {
      const [sx0, sz0] = posOfS(sv), y = interpY(botPts, sv) + .15;
      const th = Math.atan2(sx0, sz0 - zc), dx = Math.sin(th) * sign, dz = Math.cos(th);
      let r0 = .2, r1 = 20;
      for (let k = 0; k < 40; k++) {
        const rm = (r0 + r1) / 2;
        if (loft(dx * rm, y, zc + dz * rm) < 0) r0 = rm;
        else r1 = rm;
      }
      const r = (r0 + r1) / 2 - tau * .5;
      return [
        dx * r,
        y,
        zc + dz * r
      ];
    };
    let sCorner;
    {
      const hb = HX(-8.5), zf = frontPt(hb, -8.5)[2] + tau * .55;
      sCorner = sOf(hb, zf);
    }
    const yCorner = interpY(botPts, sCorner);
    const slot = [];
    const hxTop = HX(H.top - H.cr);
    for (let y = yCorner + .2; y < H.top - H.cr; y += .3) slot.push([-HX(y), y]);
    for (let k = 0; k <= 12; k++) {
      const a = Math.PI - k / 12 * Math.PI / 2;
      slot.push([-(hxTop - H.cr) + Math.cos(a) * H.cr, H.top - H.cr + Math.sin(a) * H.cr]);
    }
    for (let x = -(hxTop - H.cr) + .3; x < 0; x += .3) slot.push([x, H.top]);
    const loop = [];
    const nb = Math.ceil((SL - sCorner) / .3);
    for (let k = nb; k >= 0; k--) loop.push(bottomPt(sCorner + (SL - sCorner) * k / nb, -1));
    for (const [x, y] of slot) loop.push(frontPt(x, y));
    for (let k = slot.length - 1; k >= 0; k--) loop.push(frontPt(-slot[k][0], slot[k][1]));
    for (let k = 0; k <= nb; k++) loop.push(bottomPt(sCorner + (SL - sCorner) * k / nb, 1));
    for (const p of loop) rimPts.push(p);
  }
  const rimR = curve1D([
    [0, .95],
    [40, 1.05],
    [70, 1.2],
    [110, 1.2],
    [150, .85],
    [180, .75]
  ]);
  const rimTube = makeTube(spline3(rimPts.map((p) => [...p, rimR(angDeg(p[0], p[2])) * P.tubeScale.rimTrim]), 320, true), true);
  const earRimPts = [];
  for (let i = 0; i <= 14; i++) {
    const a = (-155 + 240 * i / 14) * Math.PI / 180;
    const rr = P.ear.R * .97, s = Math.sin(a), c = Math.cos(a);
    const off = [
      eR[0] * s * rr + eU[0] * c * rr * 1.08,
      eR[1] * s * rr + eU[1] * c * rr * 1.08,
      eR[2] * s * rr + eU[2] * c * rr * 1.08
    ];
    const tr = 1.55 + .55 * Math.cos((a + .35) * .9);
    earRimPts.push([
      P.ear.c[0] + off[0] - eN[0] * .25,
      P.ear.c[1] + off[1] - eN[1] * .25,
      P.ear.c[2] + off[2] - eN[2] * .25,
      tr
    ]);
  }
  const snap = (q: Vec, inset: number) => {
    let [x, y, z] = q;
    for (let k = 0; k < 8; k++) {
      const f = skin(x, y, z), e = .01;
      const gx = (skin(x + e, y, z) - skin(x - e, y, z)) / (2 * e), gy = (skin(x, y + e, z) - skin(x, y - e, z)) / (2 * e), gz = (skin(x, y, z + e) - skin(x, y, z - e)) / (2 * e);
      const g2 = gx * gx + gy * gy + gz * gz + 1e-9;
      x -= f * gx / g2;
      y -= f * gy / g2;
      z -= f * gz / g2;
      if (k === 7) {
        const gl = Math.sqrt(g2);
        x -= gx / gl * inset;
        y -= gy / gl * inset;
        z -= gz / gl * inset;
      }
    }
    return [
      x,
      y,
      z,
      q[3]
    ];
  };
  const tubeDefs = P.tubes ?? defaultTubes();
  const tubes = tubeDefs.map((t: TubeDef) => {
    const sc = (P.tubeScale as Record<string, number>)[t.name] ?? 1, dy = (P.tubeDy as Record<string, number>)[t.name] ?? 0;
    const raw = spline3(t.pts.map((q: Vec) => [
      q[0],
      q[1] + dy,
      q[2],
      q[3] * sc
    ]), t.N ?? 96, false);
    const pts = t.snap === false ? raw : raw.map((q) => snap(q, q[3] * (t.inset ?? .12)));
    return {
      name: t.name,
      f: makeTube(pts, false),
      mirror: true
    };
  });
  tubes.push({
    name: "earRim",
    f: makeTube(spline3(earRimPts.map((q) => [
      q[0],
      q[1],
      q[2],
      q[3] * P.tubeScale.earRim
    ]), 64, false).map((q) => snap(q, q[3] * .1)), false),
    mirror: true
  });
  tubes.push({
    name: "rimTrim",
    f: rimTube,
    mirror: false
  });
  const tubeField = (x: number, y: number, z: number, which?: string) => {
    let d = 1e9;
    for (const t of tubes) {
      if (which && which !== t.name) continue;
      const v = t.mirror ? t.f(-Math.abs(x), y, z) : t.f(x, y, z);
      d = smin(d, v, .5);
    }
    return d;
  };
  const env = (x: number, y: number, z: number) => {
    let d = skin(x, y, z) - P.furBlue;
    return smin(d, tubeField(x, y, z), .8);
  };
  return {
    P,
    skin,
    env,
    loft,
    cutY,
    cutSD,
    sOf,
    SL,
    tubeField,
    tubes,
    rimPts,
    faceRelief,
    earFrame: {
      c: P.ear.c,
      n: eN,
      r: eR,
      u: eU
    },
    parts: {
      mouth,
      mouth2D,
      mouthTop,
      mouthBot,
      mouthBack,
      ear
    }
  };
}
function defaultTubes() {
  return [
    {
      name: "upperBand",
      N: 120,
      inset: .05,
      pts: [
        [
          -2.9,
          7.9,
          7.4,
          1.3
        ],
        [
          -3.6,
          9,
          7.1,
          1.65
        ],
        [
          -4.7,
          10.2,
          6.4,
          1.8
        ],
        [
          -6.2,
          10.8,
          5.4,
          1.85
        ],
        [
          -7.8,
          10.85,
          4.2,
          1.85
        ],
        [
          -9.4,
          9.9,
          2.9,
          1.9
        ],
        [
          -11,
          8.4,
          1.4,
          1.95
        ],
        [
          -12.5,
          7.3,
          -.6,
          2.05
        ],
        [
          -12.5,
          7,
          -3.2,
          2.1
        ],
        [
          -11.9,
          6.9,
          -4.8,
          2.05
        ],
        [
          -9.8,
          6.6,
          -7.2,
          2.05
        ],
        [
          -6,
          6.4,
          -8.95,
          2.05
        ],
        [
          -2,
          6.4,
          -9.3,
          2.05
        ],
        [
          0,
          6.4,
          -9.35,
          2.05
        ],
        [
          1.5,
          6.4,
          -9.3,
          2.05
        ]
      ]
    },
    {
      name: "lowerBand",
      N: 120,
      inset: -.5,
      pts: [
        [
          1.5,
          4.5,
          9.45,
          1.4
        ],
        [
          0,
          4.5,
          9.55,
          1.4
        ],
        [
          -2.8,
          4.2,
          8.95,
          1.35
        ],
        [
          -5.2,
          3.2,
          7.9,
          1.75
        ],
        [
          -7.6,
          1.6,
          6,
          1.75
        ],
        [
          -9.4,
          .3,
          4.4,
          1.65
        ],
        [
          -10.9,
          -.45,
          2.6,
          1.7
        ],
        [
          -12.8,
          -.05,
          -1.4,
          1.8
        ],
        [
          -12.6,
          .1,
          -4.4,
          1.85
        ],
        [
          -10.1,
          1.2,
          -7.2,
          2.05
        ],
        [
          -6,
          1.1,
          -9.2,
          2
        ],
        [
          -2,
          1.1,
          -9.45,
          2
        ],
        [
          0,
          1.1,
          -9.5,
          2
        ],
        [
          1.5,
          1.1,
          -9.45,
          2
        ]
      ]
    },
    {
      name: "lowerLip",
      N: 48,
      inset: -.25,
      pts: [
        [
          1.5,
          -.2,
          8.5,
          1.05
        ],
        [
          0,
          -.2,
          8.55,
          1.05
        ],
        [
          -2.6,
          -.1,
          8.25,
          1.05
        ],
        [
          -4.6,
          .2,
          7.2,
          1
        ],
        [
          -6.3,
          .8,
          5.8,
          .92
        ],
        [
          -7.4,
          1.4,
          4.6,
          .85
        ]
      ]
    }
  ];
}
/** Meshing bounds. X is an exact multiple of 0.13 (131×0.13) so the grid mirrors cleanly across x = 0; Z reaches -20.5 for the fitted hood (head-fit.ts). */
const BOUNDS = {
  min: [-17.03, -12.5, -20.5],
  max: [17.03, 19.5, 13.5]
};
function quiltHeight(S: Sculpt, x: number, y: number, z: number, opts?: { panel?: boolean }) {
  const sArc = S.sOf(x, z);
  const u = ((S.SL - sArc) / 2.8 % 1 + 1) % 1;
  const du = Math.min(u, 1 - u);
  const seamY = -4.6;
  const yb = S.cutY(x, z);
  const dv = Math.abs(y - seamY);
  const pv = 1 - Math.exp(-du * du / .012);
  const ph = 1 - Math.exp(-dv * dv / .05);
  const roll = sstep(yb, yb + .45, y) * sstep(seamY + .05, seamY - .35, y);
  const panel = y > seamY ? pv * ph : ph * (.55 + .45 * roll);
  const wrinkle = .03 * vnoise3(x * 1.7, y * 2.3, z * 1.7);
  if (opts && opts.panel) return panel;
  return .8 * Math.pow(panel, .6) + wrinkle * panel;
}
function skinGrid(h = .13) {
  const nx = Math.ceil((BOUNDS.max[0] - BOUNDS.min[0]) / h), ny = Math.ceil((BOUNDS.max[1] - BOUNDS.min[1]) / h), nz = Math.ceil((BOUNDS.max[2] - BOUNDS.min[2]) / h);
  return {
    h,
    nx,
    ny,
    nz
  };
}
function mergeSkin(S: Sculpt, slabs: Slab[], mirrorX?: { nx: number }) {
  let nv = 0, nf = 0;
  let P: Float32Array, normals: Float32Array, region: Float32Array, I: Uint32Array, missing = 0;
  if (mirrorX) {
    const nx = mirrorX.nx, halfNx = nx >> 1;
    let nvHalf = 0;
    for (const s of slabs) for (let k = 0; k < s.keys.length; k++) if (s.keys[k] % nx < halfNx) nvHalf++;
    nv = nvHalf * 2;
    P = new Float32Array(nv * 3); normals = new Float32Array(nv * 3); region = new Float32Array(nv * 4);
    const map = new Map<number, number>();
    let o = 0;
    for (const s of slabs) {
      for (let k = 0; k < s.keys.length; k++) {
        const key = s.keys[k], i = key % nx;
        if (i >= halfNx) continue;
        const id = o, mid = o + nvHalf;
        map.set(key, id); map.set((nx - 1 - i) + (key - i), mid);
        P[id * 3] = s.pos[k * 3]; P[id * 3 + 1] = s.pos[k * 3 + 1]; P[id * 3 + 2] = s.pos[k * 3 + 2];
        normals[id * 3] = s.nrm[k * 3]; normals[id * 3 + 1] = s.nrm[k * 3 + 1]; normals[id * 3 + 2] = s.nrm[k * 3 + 2];
        region[id * 4] = s.reg[k * 4]; region[id * 4 + 1] = s.reg[k * 4 + 1]; region[id * 4 + 2] = s.reg[k * 4 + 2]; region[id * 4 + 3] = s.reg[k * 4 + 3];
        P[mid * 3] = -s.pos[k * 3]; P[mid * 3 + 1] = s.pos[k * 3 + 1]; P[mid * 3 + 2] = s.pos[k * 3 + 2];
        normals[mid * 3] = -s.nrm[k * 3]; normals[mid * 3 + 1] = s.nrm[k * 3 + 1]; normals[mid * 3 + 2] = s.nrm[k * 3 + 2];
        region[mid * 4] = s.reg[k * 4]; region[mid * 4 + 1] = s.reg[k * 4 + 1]; region[mid * 4 + 2] = s.reg[k * 4 + 2]; region[mid * 4 + 3] = s.reg[k * 4 + 3];
        o++;
      }
    }
    for (const s of slabs) nf += s.faces.length * 2;
    const idx = new Uint32Array(nf); let f = 0;
    for (const s of slabs) for (let k = 0; k < s.faces.length; k += 3) {
      const ka = s.faces[k], kb = s.faces[k + 1], kc = s.faces[k + 2];
      const ia = ka % nx, ib = kb % nx, ic = kc % nx;
      if (ia >= halfNx && ib >= halfNx && ic >= halfNx) continue;
      const a = map.get(ka), b = map.get(kb), c = map.get(kc);
      if (a === void 0 || b === void 0 || c === void 0) { missing++; continue; }
      idx[f++] = a; idx[f++] = b; idx[f++] = c;
      if (ia < halfNx && ib < halfNx && ic < halfNx) {
        idx[f++] = a + nvHalf; idx[f++] = c + nvHalf; idx[f++] = b + nvHalf;
      }
    }
    I = idx.subarray(0, f);
  } else {
    for (const s of slabs) {
      nv += s.keys.length;
      nf += s.faces.length;
    }
    P = new Float32Array(nv * 3); normals = new Float32Array(nv * 3); region = new Float32Array(nv * 4);
    const map = new Map<number, number>();
    let o = 0;
    for (const s of slabs) {
      P.set(s.pos, o * 3);
      normals.set(s.nrm, o * 3);
      region.set(s.reg, o * 4);
      for (let k = 0; k < s.keys.length; k++) map.set(s.keys[k], o + k);
      o += s.keys.length;
    }
    const idx = new Uint32Array(nf);
    let f = 0;
    for (const s of slabs) for (let k = 0; k < s.faces.length; k += 3) {
      const a = map.get(s.faces[k]), b = map.get(s.faces[k + 1]), c = map.get(s.faces[k + 2]);
      if (a === void 0 || b === void 0 || c === void 0) {
        missing++;
        continue;
      }
      idx[f++] = a;
      idx[f++] = b;
      idx[f++] = c;
    }
    I = idx.subarray(0, f);
  }
  const n = nv;
  for (let i = 0; i < n; i++) {
    const w = region[i * 4 + 1];
    if (w <= .001) continue;
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
    const wall = Math.pow(Math.max(0, 1 - Math.abs(normals[i * 3 + 1])), 2);
    const q = quiltHeight(S, x, y, z) * w * wall;
    P[i * 3] += normals[i * 3] * q;
    P[i * 3 + 1] += normals[i * 3 + 1] * q;
    P[i * 3 + 2] += normals[i * 3 + 2] * q;
  }
  const quilt = new Float32Array(n).fill(1);
  for (let i = 0; i < n; i++) {
    const w = region[i * 4 + 1];
    if (w > .001) quilt[i] = 1 - w * (1 - quiltHeight(S, P[i * 3], P[i * 3 + 1], P[i * 3 + 2], { panel: true }));
  }
  const mn = new Float32Array(n * 3);
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    if (region[I[t] * 4 + 1] + region[I[t + 1] * 4 + 1] + region[I[t + 2] * 4 + 1] <= 0) continue;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const k of [
      a,
      b,
      c
    ]) {
      mn[k] += nx;
      mn[k + 1] += ny;
      mn[k + 2] += nz;
    }
  }
  for (let i = 0; i < n; i++) {
    const w = region[i * 4 + 1];
    if (w <= .001) continue;
    const l = Math.hypot(mn[i * 3], mn[i * 3 + 1], mn[i * 3 + 2]) || 1;
    for (let k = 0; k < 3; k++) normals[i * 3 + k] = mix(normals[i * 3 + k], mn[i * 3 + k] / l, Math.min(1, w * 1.5));
  }
  const fix = splitNonManifold({
    positions: P,
    indices: I
  }, [
    {
      array: normals,
      size: 3
    },
    {
      array: region,
      size: 4
    },
    {
      array: quilt,
      size: 1
    }
  ]);
  if (fix.split) return {
    positions: fix.mesh.positions,
    normals: fix.attrs[0],
    indices: fix.mesh.indices,
    region: fix.attrs[1],
    quilt: fix.attrs[2],
    missing,
    split: fix.split
  };
  return {
    positions: P,
    normals,
    indices: I,
    region,
    quilt,
    missing,
    split: 0
  };
}


export { makeSculpt, skinGrid, mergeSkin, norm3, curve1D, defaultTubes, BOUNDS };
