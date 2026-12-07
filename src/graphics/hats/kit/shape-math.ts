/**
 * Small numeric helpers shared by the plush hats' shape code (ported from the references,
 * where each hat carried an identical copy): scalar blends, value noise, and the mesh
 * statistics and non-manifold vertex split used when merging worker-meshed skin slabs.
 */
export type Vec = number[];
export type MeshData = { positions: Float32Array; indices: Uint32Array };
export type ExtraAttrib = { array: Float32Array; size: number };

export const clamp = (x: number, a: number, b: number) => x < a ? a : x > b ? b : x;
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const sstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const cross3 = (a: Vec, b: Vec) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
];

export function hash3i(x: number, y: number, z: number) {
  let h = x * 374761393 + y * 668265263 + z * 2147483647 | 0;
  h = Math.imul(h ^ h >>> 13, 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
export function vnoise3(x: number, y: number, z: number) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = fade(xf), v = fade(yf), w = fade(zf);
  const L = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (i: number, j: number, k: number) => hash3i(xi + i, yi + j, zi + k);
  return L(L(L(c(0, 0, 0), c(1, 0, 0), u), L(c(0, 1, 0), c(1, 1, 0), u), v), L(L(c(0, 0, 1), c(1, 0, 1), u), L(c(0, 1, 1), c(1, 1, 1), u), v), w) * 2 - 1;
}
export function meshStats(mesh: MeshData) {
  const I = mesh.indices;
  const edges = /* @__PURE__ */ new Map();
  for (let t = 0; t < I.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = I[t + k], b = I[t + (k + 1) % 3];
      const key = a < b ? a * 4294967296 + b : b * 4294967296 + a;
      edges.set(key, (edges.get(key) || 0) + 1);
    }
  }
  let nonManifold = 0, boundary = 0;
  for (const c of edges.values()) {
    if (c === 1) boundary++;
    else if (c > 2) nonManifold++;
  }
  const V = mesh.positions.length / 3, E = edges.size, F = I.length / 3;
  return {
    V,
    E,
    F,
    euler: V - E + F,
    boundary,
    nonManifold
  };
}
export function splitNonManifold(mesh: MeshData, extraAttribs: ExtraAttrib[] = []) {
  const I = mesh.indices, P = mesh.positions;
  const ek = (a: number, b: number) => a < b ? a * 4294967296 + b : b * 4294967296 + a;
  const edgeCount = new Map<number, number>();
  for (let t = 0; t < I.length; t += 3) for (let k = 0; k < 3; k++) {
    const e = ek(I[t + k], I[t + (k + 1) % 3]);
    edgeCount.set(e, (edgeCount.get(e) || 0) + 1);
  }
  const bad = new Set<number>();
  for (const [e, c] of edgeCount) if (c > 2) {
    bad.add(Math.floor(e / 4294967296));
    bad.add(e % 4294967296);
  }
  const vf = new Map<number, number[]>();
  for (let t = 0; t < I.length / 3; t++) for (let k = 0; k < 3; k++) {
    const v = I[t * 3 + k];
    if (!vf.has(v)) vf.set(v, []);
    vf.get(v)!.push(t);
  }
  const candidates = new Set(bad);
  if (!candidates.size) return {
    mesh,
    attrs: extraAttribs.map((a) => a.array),
    split: 0
  };
  let nV = P.length / 3;
  const newPos: number[] = [], newAttr: number[][] = extraAttribs.map(() => []), newIdx = I.slice();
  let split = 0;
  for (const v of candidates) {
    const faces = vf.get(v) || [];
    const parent = new Map<number, number>(faces.map((f: number) => [f, f]));
    const find = (f: number) => {
      while (parent.get(f) !== f) {
        parent.set(f, parent.get(parent.get(f)!)!);
        f = parent.get(f)!;
      }
      return f;
    };
    const byOther = /* @__PURE__ */ new Map();
    for (const f of faces) for (let k = 0; k < 3; k++) {
      const w = I[f * 3 + k];
      if (w === v) continue;
      if ((edgeCount.get(ek(v, w)) || 0) !== 2) continue;
      if (byOther.has(w)) parent.set(find(f), find(byOther.get(w)));
      else byOther.set(w, f);
    }
    const groups = /* @__PURE__ */ new Map();
    for (const f of faces) {
      const r = find(f);
      if (!groups.has(r)) groups.set(r, []);
      groups.get(r).push(f);
    }
    if (groups.size < 2) continue;
    let first = true;
    for (const g of groups.values()) {
      if (first) {
        first = false;
        continue;
      }
      const nv = nV++;
      newPos.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
      extraAttribs.forEach((a, i) => {
        for (let c = 0; c < a.size; c++) newAttr[i].push(a.array[v * a.size + c]);
      });
      for (const f of g) for (let k = 0; k < 3; k++) if (newIdx[f * 3 + k] === v) newIdx[f * 3 + k] = nv;
      split++;
    }
  }
  const pos = new Float32Array(P.length + newPos.length);
  pos.set(P);
  pos.set(newPos, P.length);
  const attrs = extraAttribs.map((a, i) => {
    const arr = new Float32Array(a.array.length + newAttr[i].length);
    arr.set(a.array);
    arr.set(newAttr[i], a.array.length);
    return arr;
  });
  return {
    mesh: {
      positions: pos,
      indices: newIdx
    },
    attrs,
    split
  };
}
