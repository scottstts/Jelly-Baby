/**
 * The whale hat's shape: the signed-distance body (traced front/side profiles, fin,
 * cut-outs, belly grooves) and the merge of the worker-meshed skin slabs. Ported
 * unchanged from refs/whale-hat.html; units are the reference's, origin at the body centre.
 */
import { CUTS, FIN, PROFILES } from './shape-data.ts';
import { clamp, cross3, mix, splitNonManifold, sstep, vnoise3, type Vec } from '../kit/shape-math.ts';

/** One worker-meshed skin slab: vertex keys and data (two region channels), faces as keys. */
export type WhaleSlab = { keys: ArrayLike<number>; pos: Float32Array; nrm: Float32Array; regA: Float32Array; regB: Float32Array; faces: ArrayLike<number> };
export type WhaleShape = ReturnType<typeof makeShape>;

const smin = (a: number, b: number, k: number) => {
  let h = clamp(.5 + .5 * (b - a) / k, 0, 1);
  return mix(b, a, h) - k * h * (1 - h);
};
const smax = (a: number, b: number, k: number) => -smin(-a, -b, k);
const norm3 = (v: Vec) => {
  let l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [
    v[0] / l,
    v[1] / l,
    v[2] / l
  ];
};
const dot3 = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** The whale's eyes: centre (mirrored ±X), radius, and socket ellipsoid (hat units). */
const WHALE_EYE = {
  c: [
    4.9,
    3.85,
    5.05
  ],
  R: 1.85,
  socket: [
    4.9,
    3.85,
    6.75
  ],
  sr: [
    2.15,
    2.25,
    1.15
  ]
};
/** The hem curve y(z), needed by skin quilting without constructing the full shape. */
function makeHemY() {
  return pl(CUTS.hem.slice().sort((a, b) => a[0] - b[0]));
}
/** The skin meshing volume, hat units. */
const BOUNDS = { min: [-16.5, -9.6, -9.6], max: [16.5, 11, 9.6] };
const PARAMS = {
  pile: .27,
  shell: .55,
  crownT: 1.5,
  faceIn: 5,
  belly: {
    amp: .3,
    pitch: .155,
    grooveW: .09
  }
};
function table(y0: number, dy: number, arr: number[]) {
  let n = arr.length, at = (i: number) => arr[i < 0 ? 0 : i >= n ? n - 1 : i];
  return (y: number) => {
    let t = (y - y0) / dy;
    if (t <= 0) return arr[0];
    if (t >= n - 1) return arr[n - 1];
    let i = Math.floor(t), f = t - i, p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    return .5 * (2 * p1 + (-p0 + p2) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f + (-p0 + 3 * p1 - 3 * p2 + p3) * f * f * f);
  };
}
function pl(points: number[][]) {
  let xs = points.map((p: Vec) => p[0]), ys = points.map((p: Vec) => p[1]);
  return (x: number) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
    let lo = 0, hi = xs.length - 1;
    for (; hi - lo > 1;) {
      let m = lo + hi >> 1;
      xs[m] <= x ? lo = m : hi = m;
    }
    let f = (x - xs[lo]) / (xs[hi] - xs[lo] || 1);
    return ys[lo] + (ys[hi] - ys[lo]) * f;
  };
}
function sdEllipsoid(px: number, py: number, pz: number, rx: number, ry: number, rz: number) {
  let k0 = Math.hypot(px / rx, py / ry, pz / rz), k1 = Math.hypot(px / (rx * rx), py / (ry * ry), pz / (rz * rz));
  return k1 > 1e-9 ? k0 * (k0 - 1) / k1 : -Math.min(rx, ry, rz);
}
function sdTorusY(px: number, py: number, pz: number, R: number, r: number) {
  let q = Math.hypot(px, pz) - R;
  return Math.hypot(q, py) - r;
}
function toFrame(p: Vec, c: Vec, u: Vec, v: Vec, w: Vec) {
  let dx = p[0] - c[0], dy = p[1] - c[1], dz = p[2] - c[2];
  return [
    dx * u[0] + dy * u[1] + dz * u[2],
    dx * v[0] + dy * v[1] + dz * v[2],
    dx * w[0] + dy * w[1] + dz * w[2]
  ];
}
function frameFrom(uDir: Vec, vHint: Vec) {
  let u = norm3(uDir), w = norm3(cross3(u, vHint)), v = cross3(w, u);
  return {
    u,
    v,
    w
  };
}
function polyField(poly: number[][], h = .04, pad = 1.5) {
  let x0 = 1 / 0, y0 = 1 / 0, x1 = -1 / 0, y1 = -1 / 0;
  for (let [x, y] of poly) x0 = Math.min(x0, x), y0 = Math.min(y0, y), x1 = Math.max(x1, x), y1 = Math.max(y1, y);
  x0 -= pad, y0 -= pad, x1 += pad, y1 += pad;
  let nx = Math.ceil((x1 - x0) / h) + 1, ny = Math.ceil((y1 - y0) / h) + 1, g = new Float32Array(nx * ny), n = poly.length;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let px = x0 + i * h, py = y0 + j * h, best = 1e9, inside = !1;
    for (let a = 0, b = n - 1; a < n; b = a++) {
      let ax = poly[a][0], ay = poly[a][1], bx = poly[b][0], by = poly[b][1], ex = bx - ax, ey = by - ay, wx = px - ax, wy = py - ay, t = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey || 1), 0, 1), dx = wx - ex * t, dy = wy - ey * t, d2 = dx * dx + dy * dy;
      d2 < best && (best = d2), ay > py != by > py && px < ax + (bx - ax) * (py - ay) / (by - ay) && (inside = !inside);
    }
    g[i + nx * j] = (inside ? -1 : 1) * Math.sqrt(best);
  }
  return (x: number, y: number) => {
    let fx = (x - x0) / h, fy = (y - y0) / h;
    if (fx < 0 || fy < 0 || fx >= nx - 1 || fy >= ny - 1) {
      let cx = clamp(x, x0, x1 - 1e-6), cy = clamp(y, y0, y1 - 1e-6);
      return Math.hypot(x - cx, y - cy) + pad;
    }
    let i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, k = i + nx * j;
    return (g[k] * (1 - u) + g[k + 1] * u) * (1 - v) + (g[k + nx] * (1 - u) + g[k + nx + 1] * u) * v;
  };
}
function makeShape(P = PARAMS) {
  let Wt = table(PROFILES.y0, PROFILES.dy, PROFILES.W), zFt = table(PROFILES.y0, PROFILES.dy, PROFILES.zF), zBt = table(PROFILES.y0, PROFILES.dy, PROFILES.zB), nF = (y: number) => mix(2.4, mix(1.75, 1.95, sstep(6.5, 9.2, y)), sstep(-2.5, .5, y)), nB = (y: number) => mix(2.6, mix(2.3, 2.1, sstep(5, 9, y)), sstep(-3, .5, y));
  function rho(x: number, y: number, z: number, dW: number, dF: number, dB: number, zfCap?: number) {
    let W2 = Math.max(Wt(y) - dW, .001), zF = zFt(y) - dF, zB = zBt(y) + dB;
    zfCap !== void 0 && (zF = Math.min(zF, zfCap));
    let z0 = (zF + zB) * .5, front = z > z0, D = Math.max(front ? zF - z0 : z0 - zB, .001), n = front ? nF(y) : nB(y), a = Math.abs(x) / W2, b = Math.abs(z - z0) / D;
    return Math.pow(Math.pow(a, n) + Math.pow(b, n), 1 / n);
  }
  function loftDist(x: number, y: number, z: number, dW: number, dF: number, dB: number, zfCap?: number) {
    let r = rho(x, y, z, dW, dF, dB, zfCap), gx = (rho(x + .01, y, z, dW, dF, dB, zfCap) - r) / .01, gy = (rho(x, y + .01, z, dW, dF, dB, zfCap) - r) / .01, gz = (rho(x, y, z + .01, dW, dF, dB, zfCap) - r) / .01;
    return (r - 1) / Math.max(Math.hypot(gx, gy, gz), 1e-4);
  }
  let crownY = (x: number, z: number) => 9.98 - .011 * x * x - .016 * (z - .2) * (z - .2), outerLoft = (x: number, y: number, z: number) => {
    let d = loftDist(x, y, z, P.pile, P.pile, P.pile);
    return y > 6.5 ? smax(d, y - crownY(x, z) + P.pile, .9) : d;
  }, finFront = polyField(FIN.front), finSide = polyField(FIN.side), FL = {
    c: [
      9.2,
      1.9,
      2.4
    ],
    ...frameFrom([
      .72,
      -.28,
      -.64
    ], [
      .25,
      -.75,
      .6
    ]),
    r: [
      2.4,
      2.45,
      2.2
    ]
  };
  function flipperLocal(x: number, y: number, z: number) {
    return toFrame([
      Math.abs(x),
      y,
      z
    ], FL.c, FL.u, FL.v, FL.w);
  }
  let XB = 8.4, rowTable = (() => {
    let xf = new Float32Array(331), dm = new Float32Array(331);
    for (let k = 0; k < 331; k++) {
      let y = -2 + 6.6 * k / 330, best = 0;
      for (let x = 8; x <= 14.5; x += .02) finFront(x, y) < 0 && (best = x);
      xf[k] = best;
      let dmx = 0;
      for (let z = -3; z <= 3.5; z += .02) dmx = Math.max(dmx, -finSide(z, y));
      dm[k] = dmx;
    }
    return {
      y0: -2,
      y1: 4.6,
      n: 331,
      xf,
      dm
    };
  })(), rowAt = (arr: Float32Array, y: number) => {
    let t = clamp((y - rowTable.y0) / (rowTable.y1 - rowTable.y0), 0, 1) * (rowTable.n - 1), i = Math.min(rowTable.n - 2, Math.floor(t)), f = t - i;
    return arr[i] * (1 - f) + arr[i + 1] * f;
  };
  function flipper(x: number, y: number, z: number) {
    let ds = finSide(z, y), xf = rowAt(rowTable.xf, y), dm = Math.max(rowAt(rowTable.dm, y), .001), r = clamp(-ds / Math.min(dm, 1.25), 0, 1), dome = Math.sqrt(1 - (1 - r) * (1 - r)), X = XB + Math.max(0, xf - XB) * dome, dx = (Math.abs(x) - X) * .75;
    return smax(ds, dx, .3);
  }
  let pipeSide = pl(FIN.pipeSide.slice().sort((p, q) => p[0] - q[0]));
  function flipperUnder(x: number, y: number, z: number) {
    let ax = Math.abs(x), ys = pipeSide(clamp(z, FIN.pipeSide[FIN.pipeSide.length - 1][0], FIN.pipeSide[0][0])), yf = 1.5 + .11 * (13.2 - ax), w = sstep(.6, 2.2, z);
    return y - mix(ys, yf, w);
  }
  let EYE = WHALE_EYE;
  function socket(x: number, y: number, z: number) {
    let s = EYE.socket;
    return sdEllipsoid(Math.abs(x) - s[0], y - s[1], z - s[2], EYE.sr[0], EYE.sr[1], EYE.sr[2]);
  }
  let RING = {
    c: [
      0,
      9.85,
      .35
    ],
    R: 1.38,
    r: .42
  };
  function ring(x: number, y: number, z: number) {
    let px = x - RING.c[0], py = y - RING.c[1], pz = z - RING.c[2];
    return sdTorusY(px, py, pz, RING.R, RING.r);
  }
  let ringHole = (x: number, y: number, z: number) => Math.max(Math.hypot(x - RING.c[0], z - RING.c[2]) - (RING.R - .2), RING.c[1] - .55 - y), MO = {
    cx: 0,
    top: 3.1,
    bot: .95,
    hw: 2.02,
    depth: 1.55
  }, zFace = (y: number) => zFt(y) - P.pile;
  function mouth2D(x: number, y: number) {
    let yt = MO.top + .13 * (x / MO.hw) ** 2, a = Math.abs(x - MO.cx) / MO.hw, b = clamp((yt - y) / (yt - MO.bot), 0, 2), k = 2.3, lower = (Math.pow(Math.pow(a, k) + Math.pow(b, k), 1 / k) - 1) * Math.min(MO.hw, yt - MO.bot);
    return Math.max(lower, y - yt);
  }
  function mouthCut(x: number, y: number, z: number) {
    let floor = zFace(clamp(y, MO.bot, MO.top)) + .6 - MO.depth;
    return smax(mouth2D(x, y), floor - z, .5);
  }
  function tongue(x: number, y: number, z: number) {
    let c = [
      0,
      1.45,
      zFace(1.6) - .75
    ], d = sdEllipsoid(x - c[0], y - c[1], z - c[2], 1.42, .62, .95);
    return d += .06 * Math.exp(-(x * x) / .05) * sstep(.6, 2, y), d;
  }
  let bellyTop = (x: number) => .95 + .04 * x * x - 0 * Math.abs(x);
  function bellyMask(x: number, y: number, z: number) {
    let ax = Math.abs(x), top = sstep(.25, -.25, y - bellyTop(x)), side = sstep(8.6, 7.2, ax + .35 * Math.max(0, y - 0)), front = sstep(2, 4, z);
    return top * side * front;
  }
  function bellyRibs(x: number, _y: number, z: number) {
    let g = Math.atan2(x, z + 1.5) / P.belly.pitch + .5, f = g - Math.floor(g) - .5, groove = Math.exp(-(f * f) / (2 * P.belly.grooveW * P.belly.grooveW)), pillow = 1 - (2 * f) ** 2;
    return P.belly.amp * (groove * 1 - .25 * pillow);
  }
  function bellyRib(x: number, _y: number, z: number) {
    let zz = z + 1.5, r = Math.hypot(x, zz) || 1, g = Math.atan2(x, zz) / P.belly.pitch + .5, f = g - Math.floor(g) - .5;
    return {
      f,
      across: [
        zz / r,
        0,
        -x / r
      ],
      seamSide: Math.sign(f) || 1
    };
  }
  let FAN = {
    pivotU: -1.2,
    pitch: .2,
    amp: .12
  };
  function flipperRib(x: number, y: number, z: number) {
    let sx = Math.sign(x) || 1, [pu, pv] = flipperLocal(x, y, z), du = pu - FAN.pivotU, r = Math.hypot(du, pv) || 1, g = Math.atan2(pv, du) / FAN.pitch + .5, f = g - Math.floor(g) - .5, a = [-pv / r, du / r], toW = (cu: number, cv: number) => {
      let w = [
        FL.u[0] * cu + FL.v[0] * cv,
        FL.u[1] * cu + FL.v[1] * cv,
        FL.u[2] * cu + FL.v[2] * cv
      ];
      return [
        w[0] * sx,
        w[1],
        w[2]
      ];
    };
    return {
      f,
      across: toW(a[0], a[1]),
      along: toW(du / r, pv / r),
      seamSide: Math.sign(f) || 1
    };
  }
  function flipperRibs(x: number, y: number, z: number) {
    let { f } = flipperRib(x, y, z), groove = Math.exp(-(f * f) / (2 * .11 * .11));
    return FAN.amp * (groove - .25 * (1 - (2 * f) ** 2));
  }
  function outer(x: number, y: number, z: number) {
    let d = outerLoft(x, y, z);
    if (Math.abs(x) > 7.5 && y > -3 && y < 5.5 && z > -4 && z < 4.5) {
      let fd = flipper(x, y, z) + P.pile;
      if (fd < .8) {
        let u = sstep(.15, -.15, flipperUnder(x, y, z)) * sstep(9.6, 10.6, Math.abs(x));
        u > 0 && (fd += flipperRibs(x, y, z) * u * sstep(.8, .4, fd));
      }
      d = smin(d, fd, 1.4);
    }
    if (Math.abs(x) > 1.5 && Math.abs(x) < 8.5 && y > .5 && y < 7.5 && z > 3 && (d = smax(d, -socket(x, y, z), .7)), y > 8 && (d = smin(d, ring(x, y, z), .12), d = smax(d, -ringHole(x, y, z), .08)), z > 3 && y > -.5 && y < 4.5 && Math.abs(x) < 3.5 && (d = smax(d, -mouthCut(x, y, z), .22), d = smin(d, tongue(x, y, z), .25)), z > 1.5 && y < 4.5 && y > -3) {
      let m = bellyMask(x, y, z);
      m > 0 && (d += bellyRibs(x, y, z) * m);
    }
    return d;
  }
  function cavity(x: number, y: number, z: number) {
    let T = P.shell + P.pile, cap = mix(zFt(y) - T, P.faceIn, sstep(-.6, 2.2, y)), d = loftDist(x, y, z, T, T, T, cap);
    return d = smax(d, y - crownY(x, z) + P.pile + P.crownT, 1.2), d;
  }
  let archPts = CUTS.archTop.concat(CUTS.archFlap.filter((p) => p[0] > CUTS.archTop[CUTS.archTop.length - 1][0])), archY = pl(archPts), archX1 = archPts[archPts.length - 1][0], edgePts = CUTS.edge.slice().sort((a, b) => a[0] - b[0]), edgeZ = pl(edgePts), hemPts = CUTS.hem.slice().sort((a, b) => a[0] - b[0]), hemY = pl(hemPts), hemZ1 = hemPts[hemPts.length - 1][0], midWall = (x: number, y: number, z: number) => .5 * (outer(x, y, z) + cavity(x, y, z)), flapX = (y: number) => {
    let z = edgeZ(y), lo = 3, hi = 12;
    if (midWall(lo, y, z) > 0) return lo;
    for (let i = 0; i < 40; i++) {
      let m = .5 * (lo + hi);
      midWall(m, y, z) < 0 ? lo = m : hi = m;
    }
    return .5 * (lo + hi);
  }, outline = (() => {
    let side = [];
    for (let y = -12; y <= .5; y += .1) side.push([flapX(y), y]);
    let arch = [];
    for (let x = 0; x <= archX1; x += .05) arch.push([x, archY(x)]);
    let k = 0;
    for (; k < side.length - 1 && side[k + 1][1] < archY(Math.min(side[k + 1][0], archX1));) k++;
    let sx = side[k][0], archPart = arch.filter((p) => p[0] < sx - .02).reverse(), right = side.slice(0, k + 1).concat(archPart), left = right.slice().reverse().map((p) => [-p[0], p[1]]), poly = right.concat(left.slice(1));
    for (let it = 0; it < 4; it++) {
      let q = [];
      for (let i = 0; i < poly.length; i++) {
        let a = poly[i], b = poly[(i + 1) % poly.length];
        q.push([.75 * a[0] + .25 * b[0], .75 * a[1] + .25 * b[1]], [.25 * a[0] + .75 * b[0], .25 * a[1] + .75 * b[1]]);
      }
      poly = q;
    }
    let out = [poly[0]];
    for (let p of poly) {
      let l = out[out.length - 1];
      Math.hypot(p[0] - l[0], p[1] - l[1]) > .05 && out.push(p);
    }
    return out;
  })(), OG = {
    x0: -11,
    y0: -13,
    h: .04,
    nx: 551,
    ny: 376
  }, ogrid = (() => {
    let g = new Float32Array(OG.nx * OG.ny), n = outline.length;
    for (let j = 0; j < OG.ny; j++) for (let i = 0; i < OG.nx; i++) {
      let px = OG.x0 + i * OG.h, py = OG.y0 + j * OG.h, best = 1e9, inside = !1;
      for (let a = 0, b = n - 1; a < n; b = a++) {
        let ax = outline[a][0], ay = outline[a][1], bx = outline[b][0], by = outline[b][1], ex = bx - ax, ey = by - ay, wx = px - ax, wy = py - ay, t = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey || 1), 0, 1), dx = wx - ex * t, dy = wy - ey * t, d2 = dx * dx + dy * dy;
        d2 < best && (best = d2), ay > py != by > py && px < ax + (bx - ax) * (py - ay) / (by - ay) && (inside = !inside);
      }
      g[i + OG.nx * j] = (inside ? -1 : 1) * Math.sqrt(best);
    }
    return g;
  })();
  function outline2D(x: number, y: number) {
    let fx = (x - OG.x0) / OG.h, fy = (y - OG.y0) / OG.h;
    if (fx < 0 || fy < 0 || fx >= OG.nx - 1 || fy >= OG.ny - 1) return 3;
    let i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, k = i + OG.nx * j;
    return (ogrid[k] * (1 - u) + ogrid[k + 1] * u) * (1 - v) + (ogrid[k + OG.nx] * (1 - u) + ogrid[k + OG.nx + 1] * u) * v;
  }
  let opening = (x: number, y: number, z: number) => Math.max(outline2D(x, y), 1.5 - z);
  function hemCut(_x: number, y: number, z: number) {
    let yh = hemY(z);
    return z > hemZ1 && (yh = hemY(hemZ1) - (z - hemZ1) * 1.2), (y - yh) / (z > hemZ1 ? 1.56 : 1);
  }
  function cutRegion(x: number, y: number, z: number) {
    return smin(opening(x, y, z), hemCut(x, y, z), .7);
  }
  function skin(x: number, y: number, z: number) {
    let o = outer(x, y, z);
    if (o > 1.5) return o;
    let c = cavity(x, y, z), d = smax(o, -c, .12);
    return d = smax(d, -cutRegion(x, y, z), .32), d;
  }
  function classify(x: number, y: number, z: number) {
    let o = outer(x, y, z), c = -cavity(x, y, z), k = -cutRegion(x, y, z), m = Math.max(o, c, k), kind = m === o ? "outer" : m === c ? "lining" : "rim", res = {
      kind,
      belly: 0,
      flipper: 0,
      flipUnder: 0,
      mouth: 0,
      tongue: 0,
      ring: 0
    };
    if (kind === "outer") {
      if (res.belly = z > 1.5 && y < 4.5 ? bellyMask(x, y, z) : 0, Math.abs(x) > 7.5 && y > -3 && y < 5.5 && z > -4 && z < 4.5) {
        let fd = flipper(x, y, z) + P.pile, ld = outerLoft(x, y, z);
        res.flipper = sstep(.5, -.4, fd - ld), res.flipUnder = res.flipper * sstep(.12, -.12, flipperUnder(x, y, z));
      }
      z > 3 && y > -.5 && y < 4.5 && Math.abs(x) < 3.5 && (res.mouth = sstep(.3, .05, mouthCut(x, y, z)), res.tongue = sstep(.12, -.05, tongue(x, y, z))), y > 9 && (res.ring = sstep(.25, .05, ring(x, y, z) - .02) + (ringHole(x, y, z) < .15 ? 1 : 0));
    }
    return res;
  }
  return {
    P,
    EYE,
    mouth2D,
    bellyRib,
    flipperRib,
    crownY,
    outline,
    midWall,
    skin,
    outer,
    cavity,
    cutRegion,
    classify,
    outerLoft,
    flipper,
    flipperLocal,
    FL,
    RING,
    MO,
    zFace,
    archY,
    edgeZ,
    hemY,
    BOUNDS,
    Wt,
    zFt,
    zBt,
    rho
  };
}
function grid(S: { BOUNDS: { min: Vec; max: Vec } }, h: number) {
  let B = S.BOUNDS;
  return {
    h,
    nx: Math.ceil((B.max[0] - B.min[0]) / h),
    ny: Math.ceil((B.max[1] - B.min[1]) / h),
    nz: Math.ceil((B.max[2] - B.min[2]) / h)
  };
}
function quilt(S: Pick<WhaleShape, 'hemY'>, x: number, y: number, z: number) {
  let u = Math.atan2(x, z + .5) / .27 + .5, du = Math.abs(u - Math.round(u)), yh = S.hemY(Math.min(z, 4)), seamY = yh + 1.05, dv = Math.abs(y - seamY), pv = 1 - Math.exp(-(du * du) / .01), ph = 1 - Math.exp(-(dv * dv) / .012), band = y < seamY ? ph * (.85 + .15 * sstep(yh, yh + .5, y)) : pv * ph, wrinkle = .025 * vnoise3(x * 1.9, y * 2.1, z * 1.9);
  return .3 * Math.pow(band, .6) + wrinkle * band;
}
function mergeSkin(S: Pick<WhaleShape, 'hemY'>, slabs: WhaleSlab[], mirrorX?: { nx: number }) {
  let nv = 0, nf = 0;
  let P: Float32Array, N: Float32Array, RA: Float32Array, RB: Float32Array, I: Uint32Array, missing = 0;
  if (mirrorX) {
    const nx = mirrorX.nx, halfNx = nx >> 1;
    let nvHalf = 0;
    for (let s of slabs) for (let k = 0; k < s.keys.length; k++) if (s.keys[k] % nx < halfNx) nvHalf++;
    nv = nvHalf * 2;
    P = new Float32Array(nv * 3); N = new Float32Array(nv * 3); RA = new Float32Array(nv * 4); RB = new Float32Array(nv * 4);
    const map = new Map<number, number>();
    let o = 0;
    for (let s of slabs) {
      for (let k = 0; k < s.keys.length; k++) {
        const key = s.keys[k], i = key % nx;
        if (i >= halfNx) continue;
        const id = o, mid = o + nvHalf;
        map.set(key, id); map.set((nx - 1 - i) + (key - i), mid);
        P[id * 3] = s.pos[k * 3]; P[id * 3 + 1] = s.pos[k * 3 + 1]; P[id * 3 + 2] = s.pos[k * 3 + 2];
        N[id * 3] = s.nrm[k * 3]; N[id * 3 + 1] = s.nrm[k * 3 + 1]; N[id * 3 + 2] = s.nrm[k * 3 + 2];
        RA[id * 4] = s.regA[k * 4]; RA[id * 4 + 1] = s.regA[k * 4 + 1]; RA[id * 4 + 2] = s.regA[k * 4 + 2]; RA[id * 4 + 3] = s.regA[k * 4 + 3];
        RB[id * 4] = s.regB[k * 4]; RB[id * 4 + 1] = s.regB[k * 4 + 1]; RB[id * 4 + 2] = s.regB[k * 4 + 2]; RB[id * 4 + 3] = s.regB[k * 4 + 3];
        P[mid * 3] = -s.pos[k * 3]; P[mid * 3 + 1] = s.pos[k * 3 + 1]; P[mid * 3 + 2] = s.pos[k * 3 + 2];
        N[mid * 3] = -s.nrm[k * 3]; N[mid * 3 + 1] = s.nrm[k * 3 + 1]; N[mid * 3 + 2] = s.nrm[k * 3 + 2];
        RA[mid * 4] = s.regA[k * 4]; RA[mid * 4 + 1] = s.regA[k * 4 + 1]; RA[mid * 4 + 2] = s.regA[k * 4 + 2]; RA[mid * 4 + 3] = s.regA[k * 4 + 3];
        RB[mid * 4] = s.regB[k * 4]; RB[mid * 4 + 1] = s.regB[k * 4 + 1]; RB[mid * 4 + 2] = s.regB[k * 4 + 2]; RB[mid * 4 + 3] = s.regB[k * 4 + 3];
        o++;
      }
    }
    for (let s of slabs) nf += s.faces.length * 2;
    const idx = new Uint32Array(nf); let f = 0;
    for (let s of slabs) for (let k = 0; k < s.faces.length; k += 3) {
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
    for (let s of slabs) nv += s.keys.length, nf += s.faces.length;
    P = new Float32Array(nv * 3); N = new Float32Array(nv * 3); RA = new Float32Array(nv * 4); RB = new Float32Array(nv * 4);
    const map = new Map<number, number>();
    let o = 0;
    for (let s of slabs) {
      P.set(s.pos, o * 3), N.set(s.nrm, o * 3), RA.set(s.regA, o * 4), RB.set(s.regB, o * 4);
      for (let k = 0; k < s.keys.length; k++) map.set(s.keys[k], o + k);
      o += s.keys.length;
    }
    const idx = new Uint32Array(nf); let f = 0;
    for (let s of slabs) for (let k = 0; k < s.faces.length; k += 3) {
      let a = map.get(s.faces[k]), b = map.get(s.faces[k + 1]), c = map.get(s.faces[k + 2]);
      if (a === void 0 || b === void 0 || c === void 0) {
        missing++;
        continue;
      }
      idx[f++] = a, idx[f++] = b, idx[f++] = c;
    }
    I = idx.subarray(0, f);
  }
  for (let i = 0; i < nv; i++) {
    if (RA[i * 4 + 1] < .5) continue;
    let q = quilt(S, P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
    for (let k = 0; k < 3; k++) P[i * 3 + k] += N[i * 3 + k] * q;
  }
  let fn = faceNormalsAccum(P, I, nv);
  for (let i = 0; i < nv; i++) {
    if (RA[i * 4 + 1] < .5 && RB[i * 4 + 1] < .5) continue;
    let l = Math.hypot(fn[i * 3], fn[i * 3 + 1], fn[i * 3 + 2]) || 1;
    for (let k = 0; k < 3; k++) N[i * 3 + k] = fn[i * 3 + k] / l;
  }
  let fix = splitNonManifold({
    positions: P,
    indices: I
  }, [
    {
      array: N,
      size: 3
    },
    {
      array: RA,
      size: 4
    },
    {
      array: RB,
      size: 4
    }
  ]);
  return fix.split ? {
    positions: fix.mesh.positions,
    normals: fix.attrs[0],
    regA: fix.attrs[1],
    regB: fix.attrs[2],
    indices: fix.mesh.indices,
    missing,
    split: fix.split
  } : {
    positions: P,
    normals: N,
    regA: RA,
    regB: RB,
    indices: I,
    missing,
    split: 0
  };
}
function faceNormalsAccum(P: Float32Array, I: ArrayLike<number>, nv: number) {
  let fn = new Float32Array(nv * 3);
  for (let t = 0; t < I.length; t += 3) {
    let a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3, ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2], nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (let k of [
      a,
      b,
      c
    ]) fn[k] += nx, fn[k + 1] += ny, fn[k + 2] += nz;
  }
  return fn;
}

export { makeShape, makeHemY, WHALE_EYE, grid, mergeSkin, norm3, dot3, BOUNDS };
