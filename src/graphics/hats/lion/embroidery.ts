/**
 * The lion hat's embroidered appliqué: a colour/height/stitch-direction raster from the
 * build worker shaded as satin, couched gold cord and print, with thread-scale relief
 * that fades out by screen footprint. Ported unchanged from refs/lion-hat.html.
 */
import * as THREE from 'three/webgpu';
import { attribute, cross, dot, float, floor, fract, fwidth, hash, length, max, mix, normalize, sin, smoothstep, texture, transformNormalToView, uniform, uv, vec2, vec3 } from 'three/tsl';

/** A rasterised appliqué from the build worker: sRGB colour and height/stitch/kind data. */
export type EmbroideryRaster = { col: Uint8Array; dat: Uint8Array; res: number; half: number };
/** An appliqué patch's mesh, conformed to the hood by the build worker (hat units). */
export type FeatureArrays = { position: Float32Array; normal: Float32Array; tangentW: Float32Array; uv: Float32Array; index: Uint32Array };
/** One `feature` job's result. `mask` keeps fur off the patch. */
export type Feature = { name: string; arrays: FeatureArrays; R: EmbroideryRaster; mask?: unknown };

const HMAX = .45;
function embroideryMaterial(R: EmbroideryRaster, { stitch = .065 } = {}) {
  const colT = new THREE.DataTexture(R.col, R.res, R.res, THREE.RGBAFormat);
  colT.colorSpace = THREE.SRGBColorSpace;
  colT.generateMipmaps = true;
  colT.minFilter = THREE.LinearMipmapLinearFilter;
  colT.magFilter = THREE.LinearFilter;
  colT.anisotropy = 8;
  colT.needsUpdate = true;
  const datT = new THREE.DataTexture(R.dat, R.res, R.res, THREE.RGBAFormat);
  datT.generateMipmaps = true;
  datT.minFilter = THREE.LinearMipmapLinearFilter;
  datT.magFilter = THREE.LinearFilter;
  datT.needsUpdate = true;
  const mat = new THREE.MeshPhysicalNodeMaterial({ side: THREE.FrontSide });
  const UV = uv();
  const c = texture(colT, UV);
  const dat = texture(datT, UV);
  const texel = uniform(1 / R.res);
  const hx = texture(datT, UV.add(vec2(texel, 0))).r.sub(texture(datT, UV.sub(vec2(texel, 0))).r);
  const hy = texture(datT, UV.add(vec2(0, texel))).r.sub(texture(datT, UV.sub(vec2(0, texel))).r);
  const kindF = dat.a.mul(255).sub(15).div(60).round();
  const isGold = smoothstep(.5, .6, kindF).mul(float(1).sub(smoothstep(1.4, 1.5, kindF)));
  const isSatin = float(1).sub(smoothstep(.4, .5, kindF));
  const isPrint = smoothstep(1.5, 1.6, kindF).mul(float(1).sub(smoothstep(2.4, 2.5, kindF)));
  const isGloss = smoothstep(2.5, 2.6, kindF);
  const dir = normalize(dat.gb.mul(2).sub(1).add(vec2(1e-4, 0)));
  const perp = vec2(dir.y.negate(), dir.x);
  const pcm = UV.sub(.5).mul(uniform(2 * R.half));
  const sAcross = dot(pcm, perp).div(stitch);
  const lane = floor(sAcross);
  const sAlong = dot(pcm, dir).div(mix(float(.42), float(.22), isGold)).add(hash(lane).mul(.73));
  const across = fract(sAcross).sub(.5);
  const alongF = fract(sAlong);
  const thread = sin(across.mul(Math.PI)).mul(.6);
  const endDip = smoothstep(0, .08, alongF).mul(smoothstep(1, .92, alongF));
  const fw = fwidth(sAcross);
  const micro = float(1).sub(smoothstep(.35, .9, fw)).mul(float(1).sub(isPrint).mul(float(1).sub(isGloss)));
  const k = uniform(R.res * HMAX / (2 * R.half));
  let nx = hx.mul(k).mul(-.5).add(perp.x.mul(across.mul(2.2)).mul(micro).mul(.55));
  let ny = hy.mul(k).mul(-.5).add(perp.y.mul(across.mul(2.2)).mul(micro).mul(.55));
  const nT = normalize(vec3(nx, ny, float(1)));
  const Nw = normalize(attribute<'vec3'>('normal', 'vec3'));
  const Tw0 = attribute<'vec3'>('tangentW', 'vec3');
  const tProj = Tw0.sub(Nw.mul(dot(Tw0, Nw)));
  const Tw = tProj.div(max(length(tProj), 1e-5));
  const Bw = cross(Nw, Tw);
  const nWorld = normalize(Tw.mul(nT.x).add(Bw.mul(nT.y)).add(Nw.mul(nT.z)));
  mat.normalNode = transformNormalToView(nWorld);
  const groove = mix(float(1), mix(float(.82), float(1), thread.add(.4).clamp(0, 1)).mul(endDip.mul(.15).add(.85)), micro);
  mat.colorNode = c.rgb.mul(groove);
  mat.opacityNode = c.a;
  mat.alphaTest = .5;
  mat.metalnessNode = isGold.mul(.7);
  mat.roughnessNode = isSatin.mul(.48).add(isGold.mul(.4)).add(isPrint.mul(.8)).add(isGloss.mul(.35));
  mat.sheenNode = isSatin.mul(.35).add(isPrint.mul(.15));
  mat.sheenRoughnessNode = float(.4);
  mat.clearcoatNode = isGloss.mul(.2);
  mat.clearcoatRoughnessNode = float(.08);
  return { material: mat, textures: [colT, datT] as THREE.DataTexture[] };
}
function geometryFromArrays(a: FeatureArrays) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(a.position, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(a.normal, 3));
  g.setAttribute("tangentW", new THREE.BufferAttribute(a.tangentW, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(a.uv, 2));
  g.setIndex(new THREE.BufferAttribute(a.index, 1));
  return g;
}

export { embroideryMaterial, geometryFromArrays };
