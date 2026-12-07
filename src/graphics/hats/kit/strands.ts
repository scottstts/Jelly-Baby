import * as THREE from 'three/webgpu';
import {
  Fn, If, Loop, abs, attribute, clamp, cos, cross, diffuseColor, dot, float, fract, instanceIndex,
  instancedArray, int, length, max, min, mix, modelViewMatrix, normalize,
  positionViewDirection, pow, saturate, select, sin, smoothstep, sqrt, step, storage, texture3D, time,
  transformNormalToView, uniform, varying, vec2, vec3, vec4,
} from 'three/tsl';
import type Node from 'three/src/nodes/core/Node.js';
import type NodeBuilder from 'three/src/nodes/core/NodeBuilder.js';
import type { LightingModelDirectInput } from 'three/src/nodes/core/LightingModel.js';
import type PhysicalLightingModel from 'three/src/nodes/functions/PhysicalLightingModel.js';
import { strandLight, syncStrandLightView } from './strand-lighting.ts';

const tmpInvMatrix = new THREE.Matrix4();
const tmpCamWorld = new THREE.Vector3();
const tmpHatWorld = new THREE.Vector3();
/** Reference desktop half-FOV tangent (36° vertical FOV), used to normalise LOD across portrait/mobile FOVs. */
const REF_TAN_HALF_FOV = Math.tan(18 * Math.PI / 180);
/** Camera distance (m, at 36° FOV) within which 100% of strands draw; beyond this, count scales down smoothly. */
const LOD_REF_DIST = .18;
/** Floor on distance-LOD strand fraction so distant hats keep soft silhouette density. */
const LOD_MIN = .28;
/** Fraction of total strands over which newly entering/leaving strands taper smoothly through width 0. */
const LOD_FADE = .12;
/** Deadband on LOD changes so head-bobbing while walking never churns strand instances. */
const LOD_DEADBAND = .03;
/** Sub-linear width compensation keeps coat coverage solid while ribbons stay finer in screen pixels than close-up. */
const LOD_WIDTH_EXP = .85;

/** Length-guarded normalize so a degenerate zero vector can never produce NaN into HDR bloom. */
const safeNorm = (v:Vec3) => v.div(max(length(v), 1e-5));

/** Deterministic in-place Fisher-Yates shuffle so any prefix [0..k) is spatially uniform for continuous LOD. */
function shuffleRoots(roots:StrandRoots) {
  const n = roots.count;
  if(n <= 1)return;
  const arrays = roots.cen ? [roots.root, roots.nrm, roots.dir, roots.col, roots.cen] : [roots.root, roots.nrm, roots.dir, roots.col];
  let seed = (n * 2654435761 ^ 0x9e3779b9) >>> 0;
  for(let i = n - 1; i > 0; i--) {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const j = (((t ^ (t >>> 14)) >>> 0) % (i + 1));
    if(j === i)continue;
    const a = i * 4, b = j * 4;
    for(const arr of arrays) {
      const x = arr[a], y = arr[a + 1], z = arr[a + 2], w = arr[a + 3];
      arr[a] = arr[b];arr[a + 1] = arr[b + 1];arr[a + 2] = arr[b + 2];arr[a + 3] = arr[b + 3];
      arr[b] = x;arr[b + 1] = y;arr[b + 2] = z;arr[b + 3] = w;
    }
  }
}

type Float=Node<'float'>;
type Vec3=Node<'vec3'>;
/** The lighting model's accumulators (three types them as untyped nodes). */
type Reflected={directDiffuse:Vec3;directSpecular:Vec3;indirectDiffuse:Vec3};

/** Strand roots from a build worker: one vec4 per strand in each array. */
export type StrandRoots={
  count:number;
  /** xyz root (hat units), w strand length. */
  root:Float32Array;
  /** xyz skin normal, w wave phase. */
  nrm:Float32Array;
  /** xyz growth direction, w lock id. */
  dir:Float32Array;
  /** x shade, w tip-white weight. */
  col:Float32Array;
  /** Pompom strands: xyz pompom centre, w how much the normal bends radially. */
  cen?:Float32Array;
};

/** A reference strand system's options (kit unit: hat units). */
export type StrandOptions={
  name?:string;
  /** Points per strand. */
  P:number;
  width:number;tipWidth?:number;
  /** Ribbon widening for a lower strand count (see FUR_DENSITY). */
  widthScale?:number;
  wave:number;waveFreq:number;droop:number;
  rootColor:readonly [number,number,number];tipColor:readonly [number,number,number];
  tipWhite?:readonly [number,number,number];whitePow?:number;
  aoRoot:number;aoPow?:number;rampPow?:number;visFloor?:number;
  spec1?:readonly [number,number];spec2?:readonly [number,number];diffSoft?:number;
  stiffRoot?:number;stiffTip?:number;damping?:number;gravity?:number;wind?:number;
  volumeNormal?:number;alphaCoverage?:boolean;
  /** Back-hemisphere cull dot threshold against camera view at strand root (<= -1 disables). */
  backCull?:number;
  model?:THREE.Matrix4;
  /** The hat's collision field for the strands (hat units). */
  sdf?:{texture:THREE.Data3DTexture;min:number[];size:number[];voxel:number};
};

type StrandLighting={
  tanView:Vec3;nrmView:Vec3;along:Float;rnd:Float;
  spec1:readonly [number,number];spec2:readonly [number,number];shift1:number;shift2:number;specTint:number;
  diffSoft:number;depthAtt:Float;aoNode:Float;visFloor:number;
};

/**
 * Shared plush-hat fur: one camera-facing ribbon per strand, P points each, driven by a
 * position-based GPU simulation. The lighting model, simulation and shading are the
 * reference hats' kernel unchanged; three things differ for the game:
 *
 * - Strands live in the hat's local frame (hat units), so the hat can be scaled, carried
 *   and reparented. The camera is brought into that frame for the ribbon facing; gravity
 *   and inertial impulses are supplied in it by the owner (`uGravity`, `uImpulse`).
 * - The rest pose is written by a one-off compute pass rather than a CPU loop.
 * - The game's light is its environment; the measured window is the key light here
 *   (see strand-lighting.ts).
 * - `widthScale` widens every ribbon to keep the fur's coverage when the owner lowers the
 *   strand count for the hat's on-screen size (see docs/fish-hats.md).
 */
class StrandLightingModel extends THREE.LightingModel {
  private readonly p:StrandLighting;
  constructor(params:StrandLighting) {
    super();
    this.p = params;
  }

  override direct(input:LightingModelDirectInput) {
    const { lightDirection, lightColor, reflectedLight } = input as unknown as {lightDirection:Vec3;lightColor:Vec3;reflectedLight:Reflected};
    const { tanView, nrmView, along, rnd, spec1, spec2, shift1, shift2, specTint, diffSoft, depthAtt, visFloor } = this.p;
    const T = tanView, L = lightDirection, V = positionViewDirection, albedo = diffuseColor.rgb;
    const TL = dot(T, L), sinTL = sqrt(saturate(float(1).sub(TL.mul(TL)))), NL = dot(nrmView, L);
    const vis = mix(float(visFloor), float(1), smoothstep(float(-.45), float(.6), NL))
      .mul(mix(float(.55), float(1), along).mul(float(1).sub(visFloor)).add(visFloor));
    const diff = albedo.mul(mix(float(diffSoft), float(1), sinTL)).mul(vis).mul(depthAtt);
    const H = safeNorm(L.add(V));
    const T1 = safeNorm(T.add(nrmView.mul(shift1))), T2 = safeNorm(T.add(nrmView.mul(shift2)));
    const th1 = dot(T1, H), th2 = dot(T2, H);
    const s1 = pow(saturate(float(1).sub(th1.mul(th1))), float(spec1[1])).mul(spec1[0]);
    const s2 = pow(saturate(float(1).sub(th2.mul(th2))), float(spec2[1])).mul(spec2[0]);
    const spec = vec3(s1).add(albedo.mul(specTint).mul(s2)).mul(mix(float(.5), float(1), rnd)).mul(vis).mul(depthAtt);
    const back = saturate(dot(V.negate(), L)), b2 = back.mul(back);
    const trans = albedo.mul(b2.mul(b2).mul(along).mul(.35));
    reflectedLight.directDiffuse.addAssign(lightColor.mul(diff.add(trans)).mul(1 / Math.PI));
    reflectedLight.directSpecular.addAssign(lightColor.mul(spec).mul(1 / Math.PI));
  }

  override indirect(builder:NodeBuilder) {
    const { irradiance, reflectedLight } = builder.context as {irradiance:Vec3;reflectedLight:Reflected};
    reflectedLight.indirectDiffuse.addAssign(irradiance.mul(diffuseColor.rgb).mul(this.p.aoNode).mul(strandLight.ambient).mul(1 / Math.PI));
    // The environment's window, through the strand model as the reference's key light was.
    this.direct({ lightDirection: strandLight.viewDirection, lightColor: strandLight.color, reflectedLight } as unknown as LightingModelDirectInput);
  }
}

/**
 * The reference keeps the standard material's setup (colour, normal and position stages)
 * and swaps only its lighting model, so the override returns a model typed as the base's.
 */
class StrandMaterial extends THREE.MeshStandardNodeMaterial {
  private readonly lp:StrandLighting;
  constructor(lp:StrandLighting) {
    super();
    this.lp = lp;
  }

  override setupLightingModel() {return new StrandLightingModel(this.lp) as unknown as PhysicalLightingModel;}
}

/** The reference rest direction of point t along a strand (also the simulation's target). */
function restDirection(D:Vec3, E1:Vec3, E2:Vec3, Gp:Vec3, phase:Float, t:Float, uWave:Float, uWaveFreq:Float, uDroop:Float) {
  const ph = phase.mul(6.283).add(t.mul(uWaveFreq)), w = uWave.mul(t);
  return normalize(D.add(E1.mul(cos(ph)).add(E2.mul(sin(ph))).mul(w)).add(Gp.mul(uDroop.mul(t).mul(t))));
}

/** Per-strand frame shared by the rest-pose pass and the simulation. */
function strandFrame(uModel:Node<'mat4'>, rd:Node<'vec4'>, nd:Node<'vec4'>, dd:Node<'vec4'>) {
  const root = uModel.mul(vec4(rd.xyz, 1)).xyz.toVar();
  const N = normalize(uModel.mul(vec4(nd.xyz, 0)).xyz).toVar();
  const D = normalize(uModel.mul(vec4(dd.xyz, 0)).xyz).toVar();
  const up = mix(vec3(0, 1, 0), vec3(1, 0, 0), step(float(.9), abs(D.y)));
  const E1 = normalize(cross(D, up)).toVar(), E2 = cross(D, E1).toVar();
  const G = vec3(0, -1, 0), Gp = G.sub(D.mul(dot(G, D))).toVar();
  return { root, N, D, E1, E2, Gp };
}

/** One strand system: its mesh, simulation passes and the uniforms its owner drives. */
export function createStrands(renderer:THREE.WebGPURenderer, roots:StrandRoots, o:StrandOptions) {
  shuffleRoots(roots);
  const S = roots.count, P = o.P;
  const rootBuf = instancedArray(roots.root, 'vec4'), nrmBuf = instancedArray(roots.nrm, 'vec4'), dirBuf = instancedArray(roots.dir, 'vec4');
  const posBuf = instancedArray(S * P, 'vec4'), prevBuf = instancedArray(S * P, 'vec4');
  const uModel = uniform(o.model ?? new THREE.Matrix4());
  const uDamping = uniform(o.damping ?? .86);
  const uGravity = uniform(new THREE.Vector3(0, -(o.gravity ?? 6e-4), 0));
  const uStiffRoot = uniform(o.stiffRoot ?? .55), uStiffTip = uniform(o.stiffTip ?? .2);
  const uWind = uniform(o.wind ?? 6e-4);
  const uWave = uniform(o.wave), uWaveFreq = uniform(o.waveFreq), uDroop = uniform(o.droop);
  const uImpulse = uniform(new THREE.Vector3());
  const uSettleSteps = uniform(0, 'int');
  const sdf = o.sdf ?? null;
  let sdfAt:((p:Vec3)=>Float)|null = null, sdfE = 0;
  if(sdf) {
    const uSdfMin = uniform(new THREE.Vector3(...sdf.min)), uSdfSize = uniform(new THREE.Vector3(...sdf.size));
    sdfE = sdf.voxel;
    sdfAt = (p:Vec3) => texture3D(sdf.texture, p.sub(uSdfMin).div(uSdfSize)).level(float(0)).r;
  }

  const stepStrand = (base:Node<'int'>, root:Vec3, N:Vec3, D:Vec3, E1:Vec3, E2:Vec3, Gp:Vec3, phase:Float, segLen:Float, gust:Float) => {
    posBuf.element(base).assign(vec4(root, 1));prevBuf.element(base).assign(vec4(root, 1));
    const parent = root.toVar();
    Loop({ start: 1, end: P, type: 'int', condition: '<' }, ({ i }) => {
      const idx = base.add(i), t = float(i).div(P - 1);
      const p = posBuf.element(idx).xyz.toVar(), pp = prevBuf.element(idx).xyz;
      const newP = p.add(p.sub(pp).mul(uDamping)).add(uGravity.mul(t)).add(uImpulse.mul(t)).toVar();
      newP.addAssign(vec3(.6, .15, .4).mul(uWind.mul(gust).mul(t)));
      const target = parent.add(restDirection(D, E1, E2, Gp, phase, t, uWave, uWaveFreq, uDroop).mul(segLen));
      newP.assign(mix(newP, target, mix(uStiffRoot, uStiffTip, t)));
      const hgt = dot(newP.sub(root), N), minH = segLen.mul(float(i)).mul(.18);
      If(hgt.lessThan(minH), () => {newP.addAssign(N.mul(minH.sub(hgt)));});
      const dv = newP.sub(parent);
      newP.assign(parent.add(dv.div(max(length(dv), 1e-6)).mul(segLen)));
      if(sdfAt) {
        const margin = float(.02).add(t.mul(.03)), dd2 = sdfAt(newP);
        If(dd2.lessThan(margin), () => {
          const ex = vec3(sdfE, 0, 0), ey = vec3(0, sdfE, 0), ez = vec3(0, 0, sdfE);
          const gr = vec3(
            sdfAt(newP.add(ex)).sub(sdfAt(newP.sub(ex))),
            sdfAt(newP.add(ey)).sub(sdfAt(newP.sub(ey))),
            sdfAt(newP.add(ez)).sub(sdfAt(newP.sub(ez))),
          );
          newP.addAssign(gr.div(max(length(gr), 1e-6)).mul(margin.sub(dd2)));
        });
      }
      prevBuf.element(idx).assign(vec4(p, 1));posBuf.element(idx).assign(vec4(newP, 1));parent.assign(newP);
    });
  };

  /** Write rest pose and run `uSettleSteps` Verlet steps in one compute dispatch. */
  const settleNode = Fn(() => {
    const s = int(instanceIndex), base = s.mul(P);
    const rd = rootBuf.element(s), nd = nrmBuf.element(s), dd = dirBuf.element(s);
    const { root, N, D, E1, E2, Gp } = strandFrame(uModel, rd, nd, dd);
    const segLen = rd.w.div(P - 1).toVar(), point = root.toVar();
    posBuf.element(base).assign(vec4(root, 1));prevBuf.element(base).assign(vec4(root, 1));
    Loop({ start: 1, end: P, type: 'int', condition: '<' }, ({ i }) => {
      const t = float(i).div(P - 1);
      point.addAssign(restDirection(D, E1, E2, Gp, nd.w, t, uWave, uWaveFreq, uDroop).mul(segLen));
      posBuf.element(base.add(i)).assign(vec4(point, 1));prevBuf.element(base.add(i)).assign(vec4(point, 1));
    });
    const gust = sin(time.mul(.9).add(root.x.mul(.35)).add(root.y.mul(.21))).mul(.5).add(.5)
      .mul(sin(time.mul(.31).add(root.z.mul(.27))).mul(.5).add(.5));
    Loop({ start: 0, end: uSettleSteps, type: 'int', condition: '<' }, () => {
      stepStrand(base, root, N, D, E1, E2, Gp, nd.w, segLen, gust);
    });
  })().compute(S);

  const simNode = Fn(() => {
    const s = int(instanceIndex), base = s.mul(P);
    const rd = rootBuf.element(s), nd = nrmBuf.element(s), dd = dirBuf.element(s);
    const { root, N, D, E1, E2, Gp } = strandFrame(uModel, rd, nd, dd);
    const segLen = rd.w.div(P - 1).toVar();
    const gust = sin(time.mul(.9).add(root.x.mul(.35)).add(root.y.mul(.21))).mul(.5).add(.5)
      .mul(sin(time.mul(.31).add(root.z.mul(.27))).mul(.5).add(.5));
    stepStrand(base, root, N, D, E1, E2, Gp, nd.w, segLen, gust);
  })().compute(S);

  // Pointed-tip ribbon: (P - 1) levels of 2 vertices + 1 tip vertex (side = 0) = 2*P - 3 triangles per strand.
  const geo = new THREE.InstancedBufferGeometry(), vcount = P * 2 - 1;
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vcount * 3), 3));
  const segA = new Float32Array(vcount), sideA = new Float32Array(vcount);
  for(let i = 0; i < P - 1; i++) {segA[i * 2] = segA[i * 2 + 1] = i;sideA[i * 2] = -1;sideA[i * 2 + 1] = 1;}
  segA[vcount - 1] = P - 1;sideA[vcount - 1] = 0;
  geo.setAttribute('seg', new THREE.BufferAttribute(segA, 1));
  geo.setAttribute('side', new THREE.BufferAttribute(sideA, 1));
  const idx:number[] = [];
  for(let i = 0; i < P - 2; i++) {const a = i * 2;idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);}
  const tipBase = (P - 2) * 2;
  idx.push(tipBase, tipBase + 1, vcount - 1);
  geo.setIndex(idx);
  geo.setAttribute('aNrm', new THREE.InstancedBufferAttribute(roots.nrm, 4));
  geo.setAttribute('aCol', new THREE.InstancedBufferAttribute(roots.col, 4));
  if(roots.cen) geo.setAttribute('aCen', new THREE.InstancedBufferAttribute(roots.cen, 4));
  geo.instanceCount = S;
  // Conservative bound of every strand in hat units (the reference's own), so the fur is
  // frustum-culled with the rest of the hat.
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2, 0), 40);

  const posRead = storage(posBuf.value, 'vec4', S * P).toReadOnly();
  const baseWidth = o.width * (o.widthScale ?? 1);
  const uWidth = uniform(baseWidth), uTipWidth = uniform(o.tipWidth ?? .2);
  const uLodCutoff = uniform(1 + LOD_FADE);
  const uCameraLocal = uniform(new THREE.Vector3(0, 0, 100));
  const sA = attribute<'float'>('seg', 'float'), sdA = attribute<'float'>('side', 'float');
  const hBase = int(instanceIndex).mul(P);
  const pRoot = posRead.element(hBase).xyz;
  const pCur = posRead.element(hBase.add(int(sA))).xyz;
  const pNext = posRead.element(hBase.add(int(min(sA.add(1), float(P - 1))))).xyz;
  const pPrev = posRead.element(hBase.add(int(max(sA.sub(1), float(0))))).xyz;
  const aN = attribute<'vec4'>('aNrm', 'vec4');
  const nSkin = safeNorm(uModel.mul(vec4(aN.xyz, 0)).xyz);
  let nLocal:Vec3 = nSkin, nRoot:Vec3 = nSkin;
  if(roots.cen) {
    const aCen = attribute<'vec4'>('aCen', 'vec4'), volW = aCen.w.mul(o.volumeNormal ?? .85);
    const cenW = uModel.mul(vec4(aCen.xyz, 1)).xyz, radial = pCur.sub(cenW), radialRoot = pRoot.sub(cenW);
    nLocal = safeNorm(mix(nSkin, radial.div(max(length(radial), 1e-4)), volW));
    nRoot = safeNorm(mix(nSkin, radialRoot.div(max(length(radialRoot), 1e-4)), volW));
  }
  const tv = pNext.sub(pPrev), tvLen = length(tv);
  // Fall back to nLocal if a compressed strand ever folds onto itself, preventing zero tangents.
  const hT = select(tvLen.greaterThan(1e-5), tv.div(max(tvLen, 1e-5)), nLocal);
  // The camera, brought into the hat's frame once per draw in onBeforeRender: ribbons face it whatever carries the hat.
  const toCam = safeNorm(uCameraLocal.sub(pCur)), sc = cross(hT, toCam), sideDir = sc.div(max(length(sc), 1e-4));
  const along = sA.div(P - 1), safeAlong = max(along, float(1e-6));
  const wTaper = mix(float(1), uTipWidth, pow(safeAlong, float(.8)));
  const lodFade = saturate(uLodCutoff.sub(float(instanceIndex).div(S)).div(LOD_FADE));
  let hLocal:Vec3 = pCur.add(sideDir.mul(sdA.mul(uWidth.mul(wTaper).mul(lodFade))));
  // Skip rasterising ultra-thin fade-tail slivers once width shrinks below 5%.
  hLocal = select(lodFade.lessThan(.05), pRoot, hLocal);
  const backCull = o.backCull ?? -.45;
  if(backCull > -1) {
    // Collapse far-side strands to a degenerate zero-area ribbon at their root (identical for all vertices of the strand).
    const toCamRoot = safeNorm(uCameraLocal.sub(pRoot));
    hLocal = select(dot(nRoot, toCamRoot).lessThan(float(backCull)), pRoot, hLocal);
  }
  // Hoist view-space tangent/normal, colour ramp, AO and per-strand random to the vertex stage.
  const aC = attribute<'vec4'>('aCol', 'vec4');
  const occV = mix(float(o.aoRoot), float(1), pow(safeAlong, float(o.aoPow ?? .9)));
  const rampV = pow(safeAlong, float(o.rampPow ?? .8));
  let baseColV = mix(vec3(...o.rootColor), vec3(...o.tipColor), rampV).mul(aC.x);
  if(o.tipWhite) baseColV = mix(baseColV, vec3(...o.tipWhite), aC.w.mul(pow(safeAlong, float(o.whitePow ?? .7))));
  const vTanView = varying(safeNorm(modelViewMatrix.mul(vec4(hT, 0)).xyz), 'vTanV');
  const vNrmView = varying(transformNormalToView(nLocal), 'vNrmV');
  const vColOcc = varying(vec4(baseColV, occV), 'vColOcc');
  const vAlongRnd = varying(vec2(along, fract(aN.w.mul(7.31))), 'vAlongRnd');
  // Clamp interpolated varyings to their physical domain: under 4x MSAA, pixel-center
  // evaluation on sub-pixel sliver triangles (pointed tips / grazing ribbons) can otherwise
  // extrapolate colour, AO and along to huge values that explode into HDR bloom orbs.
  const tanView = safeNorm(vTanView), nrmView = safeNorm(vNrmView);
  const fragCol = clamp(vColOcc.xyz, float(0), float(1.3));
  const fragOcc = saturate(vColOcc.w);
  const fragAlong = saturate(vAlongRnd.x), fragRnd = saturate(vAlongRnd.y);
  const mat = new StrandMaterial({
    tanView, nrmView, along: fragAlong, rnd: fragRnd,
    spec1: o.spec1 ?? [.18, 80], spec2: o.spec2 ?? [.35, 18], shift1: -.12, shift2: .16, specTint: 1,
    diffSoft: o.diffSoft ?? .55, depthAtt: fragOcc, aoNode: fragOcc, visFloor: o.visFloor ?? 0,
  });
  mat.colorNode = fragCol;
  mat.normalNode = nrmView;
  mat.roughness = 1;mat.metalness = 0;
  mat.positionNode = hLocal;
  if(o.alphaCoverage) {
    const vSide = varying(sdA, 'vSide');
    mat.opacityNode = float(1).sub(smoothstep(float(.82), float(1), fragAlong).mul(.85)).mul(float(1).sub(pow(saturate(abs(vSide)), float(4))));
    mat.alphaToCoverage = true;
  }
  // Keep DoubleSide: strands curving across the view ray can twist sideDir between segments.
  mat.side = THREE.DoubleSide;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = o.name ?? 'fur';
  let currentLod = -1;
  mesh.onBeforeRender = (_renderer, _scene, camera) => {
    tmpCamWorld.setFromMatrixPosition(camera.matrixWorld);
    tmpHatWorld.setFromMatrixPosition(mesh.matrixWorld);
    uCameraLocal.value.copy(tmpCamWorld).applyMatrix4(tmpInvMatrix.copy(mesh.matrixWorld).invert());
    syncStrandLightView(camera);
    const fovScale = camera instanceof THREE.PerspectiveCamera ? Math.tan(camera.fov * Math.PI / 360) / REF_TAN_HALF_FOV : 1;
    const effDist = tmpCamWorld.distanceTo(tmpHatWorld) * fovScale;
    const targetLod = THREE.MathUtils.clamp(LOD_REF_DIST / Math.max(effDist, LOD_REF_DIST), LOD_MIN, 1);
    if(currentLod < 0) currentLod = targetLod;
    else if(Math.abs(targetLod - currentLod) > LOD_DEADBAND) currentLod += (targetLod - currentLod) * .18;
    // Near lod = 1, push the fade band past 1.0 so 100% of strands stay full width up close.
    const closeBoost = THREE.MathUtils.smoothstep(currentLod, 1 - LOD_FADE, 1);
    const cutoff = currentLod + LOD_FADE * closeBoost;
    uLodCutoff.value = cutoff;
    geo.instanceCount = Math.min(S, Math.max(1, Math.ceil(S * cutoff)));
    uWidth.value = baseWidth * Math.pow(1 / currentLod, LOD_WIDTH_EXP);
  };
  return {
    mesh, count: S, renderer, simNode, settleNode,
    uniforms: { uModel, uDamping, uGravity, uStiffRoot, uStiffTip, uWind, uImpulse, uWidth, uSettleSteps },
    /** Lay every strand along its rest pose and run `steps` settle iterations in one dispatch. */
    rest(steps = 0) {uSettleSteps.value = steps;renderer.compute(settleNode);},
    step(n = 1) {for(let k = 0; k < n; k++)renderer.compute(simNode);},
    dispose() {
      settleNode.dispose();simNode.dispose();geo.dispose();mat.dispose();
      const attributes = (renderer as unknown as { _attributes?: { delete(a:THREE.BufferAttribute):void } })._attributes;
      if(attributes)for(const buf of [rootBuf, nrmBuf, dirBuf, posBuf, prevBuf])attributes.delete(buf.value);
    },
  };
}

/** Dispatch one compute submit for a batch of strand systems' single-step passes. */
export function stepStrandBatch(systems:readonly StrandSystem[], nodes?:THREE.ComputeNode[]) {
  if(!systems.length)return;
  const list = nodes ?? systems.map(s => s.simNode);
  systems[0].renderer.compute(list);
}

/** Settle multiple strand systems (each with its own step count) in a single GPU submit. */
export function settleStrandBatch(groups:readonly { systems:readonly StrandSystem[]; steps:number }[]) {
  const nodes:THREE.ComputeNode[] = [];
  let renderer:THREE.WebGPURenderer | null = null;
  for(const { systems, steps } of groups) {
    for(const system of systems) {
      system.uniforms.uSettleSteps.value = steps;
      nodes.push(system.settleNode);
      renderer ??= system.renderer;
    }
  }
  if(renderer && nodes.length)renderer.compute(nodes);
}

/** Concatenate the worker's per-split strand roots into one set. */
export function concatRoots(list:readonly StrandRoots[]):StrandRoots {
  const count = list.reduce((s, r) => s + r.count, 0), withCen = list.every(r => r.cen);
  const join = (pick:(r:StrandRoots)=>Float32Array) => {
    const out = new Float32Array(count * 4);let o = 0;
    for(const r of list){out.set(pick(r), o * 4);o += r.count;}
    return out;
  };
  return {
    count, root: join(r => r.root), nrm: join(r => r.nrm), dir: join(r => r.dir), col: join(r => r.col),
    ...(withCen ? { cen: join(r => r.cen!) } : {}),
  };
}

export type StrandSystem=ReturnType<typeof createStrands>;
