/**
 * The whale's embroidered patches: a material-id/height/stitch-angle raster from the build
 * worker, shaded as satin, couched gold and pearl. Ported unchanged from refs/whale-hat.html.
 */
import * as THREE from 'three/webgpu';
import { attribute, cos, cross, dot, float, fwidth, max, mix, normalize, sin, smoothstep, texture, transformNormalToView, uniform, uv, vec2, vec3 } from 'three/tsl';

const HMAX = .5;
/** One `patch` job's result: the conformed mesh (hat units) and its material-id/height/angle raster. */
export type WhalePatch = {
  name: string; view?: string; mirror: boolean; mask?: object;
  texW: number; texH: number; texCm: number; tex: Uint8Array;
  positions: Float32Array; normals: Float32Array; tangents: Float32Array; uv: Float32Array; index: Uint32Array;
};

const PALETTE: Record<number, number[]> = {
  0: [
    0,
    0,
    0
  ],
  1: [
    112,
    186,
    242
  ],
  2: [
    204,
    232,
    252
  ],
  3: [
    246,
    239,
    228
  ],
  4: [
    244,
    128,
    140
  ],
  5: [
    232,
    168,
    52
  ],
  6: [
    242,
    234,
    218
  ]
};
function patchMesh(P: WhalePatch) {
  let W2 = P.texW, H = P.texH, col = new Uint8Array(W2 * H * 4);
  for (let i = 0; i < W2 * H; i++) {
    let m = Math.round(P.tex[i * 4] / 36), c2 = PALETTE[m] ?? PALETTE[3];
    col[i * 4] = c2[0], col[i * 4 + 1] = c2[1], col[i * 4 + 2] = c2[2], col[i * 4 + 3] = P.tex[i * 4 + 3];
  }
  let colT = new THREE.DataTexture(col, W2, H, THREE.RGBAFormat);
  colT.colorSpace = THREE.SRGBColorSpace, colT.generateMipmaps = !0, colT.minFilter = THREE.LinearMipmapLinearFilter, colT.magFilter = THREE.LinearFilter, colT.anisotropy = 8, colT.needsUpdate = !0;
  let datT = new THREE.DataTexture(P.tex, W2, H, THREE.RGBAFormat);
  datT.generateMipmaps = !1, datT.minFilter = THREE.LinearFilter, datT.magFilter = THREE.LinearFilter, datT.needsUpdate = !0;
  let g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(P.positions, 3)), g.setAttribute("normal", new THREE.BufferAttribute(P.normals, 3)), g.setAttribute("tangentU", new THREE.BufferAttribute(P.tangents, 3)), g.setAttribute("uv", new THREE.BufferAttribute(P.uv, 2)), g.setIndex(new THREE.BufferAttribute(P.index, 1));
  let mat = new THREE.MeshPhysicalNodeMaterial(), UV = uv(), c = texture(colT, UV), d = texture(datT, UV), tx = uniform(1 / W2), ty = uniform(1 / H), hx = texture(datT, UV.add(vec2(tx, 0))).g.sub(texture(datT, UV.sub(vec2(tx, 0))).g), hy = texture(datT, UV.add(vec2(0, ty))).g.sub(texture(datT, UV.sub(vec2(0, ty))).g), k = uniform(HMAX / (2 * P.texCm)), mid = d.r.mul(255 / 36), isGold = smoothstep(4.5, 4.9, mid).mul(float(1).sub(smoothstep(5.1, 5.5, mid))), isPearl = smoothstep(5.5, 5.9, mid), isSatin = float(1).sub(isGold).sub(isPearl).max(0), ang = d.b.mul(2).sub(1).mul(Math.PI), across = vec2(cos(ang), sin(ang)), perp = vec2(sin(ang).negate(), cos(ang)), pcm = UV.mul(uniform(new THREE.Vector2(W2 * P.texCm, H * P.texCm))), lane = dot(pcm, perp).div(.028), twist = dot(pcm, perp.add(across.mul(.8))).div(.022), fw = max(fwidth(lane), fwidth(twist)), micro = float(1).sub(smoothstep(.35, .9, fw)), sat = sin(lane.mul(Math.PI * 2)).mul(.35).mul(isSatin), cord = sin(twist.mul(Math.PI * 2)).mul(.5).mul(isGold), slopeX = hx.mul(k).negate().add(perp.x.mul(sat.add(cord)).mul(micro)), slopeY = hy.mul(k).negate().add(perp.y.mul(sat.add(cord)).mul(micro)), nT = normalize(vec3(slopeX, slopeY, float(1))), N = normalize(attribute<'vec3'>('normal', 'vec3')), T02 = attribute<'vec3'>('tangentU', 'vec3'), T = normalize(T02.sub(N.mul(dot(T02, N)))), B = cross(N, T);
  mat.normalNode = transformNormalToView(normalize(T.mul(nT.x).add(B.mul(nT.y)).add(N.mul(nT.z))));
  let shade = mix(float(1), mix(float(.9), float(1), sin(lane.mul(Math.PI * 2)).mul(.5).add(.5)), micro.mul(isSatin));
  mat.colorNode = c.rgb.mul(shade), mat.opacityNode = c.a, mat.alphaTest = .5, mat.metalnessNode = isGold.mul(.85), mat.roughnessNode = isSatin.mul(.5).add(isGold.mul(.32)).add(isPearl.mul(.3)), mat.sheenNode = isSatin.mul(.6), mat.sheenRoughnessNode = float(.35), mat.clearcoatNode = isPearl.mul(.6), mat.clearcoatRoughnessNode = float(.15);
  let group = new THREE.Group(), m1 = new THREE.Mesh(g, mat);
  m1.userData.facilityShadowCaster = false;
  if (m1.castShadow = m1.receiveShadow = !0, m1.name = P.name, group.add(m1), P.mirror) {
    let m2 = new THREE.Mesh(g, mat);
    m2.scale.x = -1, m2.castShadow = m2.receiveShadow = !0, m2.userData.facilityShadowCaster = false, m2.name = P.name + "M", group.add(m2);
  }
  return { group, textures: [colT, datT] as THREE.DataTexture[] };
}

export { patchMesh };
