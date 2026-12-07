import * as THREE from 'three/webgpu';
import { WorkerPool } from '../kit/worker-pool.ts';
import { concatRoots, createStrands, type StrandRoots } from '../kit/strands.ts';
import type { HatBuild, Splay } from '../kit/hat-build.ts';
import type { LionSkin, ShadowProxy } from './skin.worker.ts';
import type { Slab } from './form.ts';
import type { Feature } from './embroidery.ts';
import { skinGrid, BOUNDS } from './form.ts';
import { PATCH_PLACEMENT, hoodFit, lionSculpt } from './head-fit.ts';
import { mergeInWorker } from '../kit/skin-merge.ts';
import { embroideryMaterial, geometryFromArrays } from './embroidery.ts';
import { lionSkinMaterial } from './skin-material.ts';
import { buildAccessories } from './accessories.ts';
import { HANG_POM, STATIC_POMS, type PomSeed } from './poms.ts';

/** The fur collision field's z-slab from one `sdf` job (x fastest, then y, then z). */
type SdfPart = { data: Float32Array; dims: number[]; min: number[]; size: number[]; voxel: number; k0: number };

/** Skin meshing resolution, hat units (0.59 mm edge; watertight x=0 seam, ~3.4× fewer tris than reference). */
const SKIN_RES = .24;
/** Coarse watertight shadow-proxy resolution, hat units (~18× fewer shadow tris, inset behind the fine skin). */
const SHADOW_PROXY_RES = .55;
const SHADOW_PROXY_INSET = .08;
/** Layer the main camera does not render: shadow-only stand-ins live here. */
const SHADOW_ONLY_LAYER = 1;
/**
 * The embroidered patches the build worker rasterises, in its own order: one job per
 * motif and one more for each mirrored one, then both eyes and the horn bead. Motifs on
 * cloth the fit moved carry their new placement.
 */
const FEATURE_JOBS = [
  { kind: 'patch', i: 0, mirror: false }, { kind: 'patch', i: 1, mirror: false },
  ...[2, 3, 4, 5, 6, 7].flatMap(i => [false, true].map(mirror => ({ kind: 'patch', i, mirror, at: PATCH_PLACEMENT[i] }))),
  { kind: 'eye', mirror: false }, { kind: 'eye', mirror: true }, { kind: 'bead' },
];

const yieldToPage = () => new Promise(resolve => setTimeout(resolve, 0));
const scaled = (list: readonly PomSeed[], density: number) => list.map(pom => ({ ...pom, n: Math.max(1, Math.round(pom.n * density)) }));

/**
 * Build the lion dance hat (refs/lion-hat.html, made deeper for her head: head-fit.ts)
 * in hat units, origin at the hood centre.
 * Heavy work runs in `workers` build workers; the page gets a turn between stages.
 * `furDensity` is the strand count relative to the reference; ribbons widen by its
 * inverse so the coat keeps its coverage.
 */
export async function buildLionHat(renderer: THREE.WebGPURenderer, { workers, furDensity }: { workers: number; furDensity: number }): Promise<HatBuild> {
  const fur = { widthScale: 1 / furDensity };
  const S = lionSculpt();
  const pool = new WorkerPool(() => new Worker(new URL('./build.worker.js', import.meta.url), { type: 'module', name: 'lion-hat' }), workers, { sculpt: hoodFit() });
  try {
    // The lion skin is X-symmetric: mesh the left half (0..halfNx+1 for the x=0 seam) and mirror.
    const G = skinGrid(SKIN_RES), halfNx = G.nx >> 1, nSlab = Math.max(workers, 4);
    const slabP = Array.from({ length: nSlab }, (_, k) => pool.run<Slab>('slab', {
      h: SKIN_RES, i0: Math.round(halfNx * k / nSlab), i1: k === nSlab - 1 ? halfNx + 1 : Math.round(halfNx * (k + 1) / nSlab),
    }));
    const PG = skinGrid(SHADOW_PROXY_RES), pHalfNx = PG.nx >> 1;
    const proxySlabP = pool.run<Slab>('slab', { h: SHADOW_PROXY_RES, i0: 0, i1: pHalfNx + 1 });
    const featP = FEATURE_JOBS.map(job => pool.run<Feature | null>('feature', { job }));
    const sdfVoxel = .25, sdfPad = 2.5, nzSdf = Math.ceil((BOUNDS.max[2] - BOUNDS.min[2] + 2 * sdfPad) / sdfVoxel) + 1, nSdf = 4;
    const sdfP = Array.from({ length: nSdf }, (_, k) => pool.run<SdfPart>('sdf', { voxel: sdfVoxel, pad: sdfPad, k0: Math.floor(nzSdf * k / nSdf), k1: Math.floor(nzSdf * (k + 1) / nSdf) }));
    const statics = scaled(STATIC_POMS, furDensity), hang = scaled(HANG_POM, furDensity);
    const pomP = [pool.run<StrandRoots>('pom', { list: statics, seed: 21 }), pool.run<StrandRoots>('pom', { list: hang, seed: 39 }), pool.run<StrandRoots>('pom', { list: hang, seed: 41 })];

    // Await slabs before spawning the skin worker so a slab failure cannot leak it.
    const [slabs, proxySlab] = await Promise.all([Promise.all(slabP), proxySlabP]);
    const { skin, proxy } = await mergeInWorker<{ skin: LionSkin; proxy: ShadowProxy }>(
      new Worker(new URL('./skin.worker.ts', import.meta.url), { type: 'module', name: 'lion-hat-skin' }),
      slabs, { mirrorX: { nx: G.nx }, proxy: { slabs: [proxySlab], nx: PG.nx, inset: SHADOW_PROXY_INSET } },
    );
    const featRes = (await Promise.all(featP)).filter((f): f is Feature => f !== null);
    const masks = featRes.filter(f => f.mask).map(f => f.mask);
    const opts = { densityWhite: 800 * furDensity, densityBlue: 600 * furDensity, maxWhite: Math.round(13e5 * furDensity), maxBlue: Math.round(9e5 * furDensity) };
    const parts = await Promise.all(Array.from({ length: workers }, (_, k) => pool.run<{ white: StrandRoots; blue: StrandRoots }>('roots', {
      positions: skin.positions, normals: skin.normals, indices: skin.indices, region: skin.region, masks, opts: { ...opts, split: [k, workers] },
    })));
    const roots = { white: concatRoots(parts.map(p => p.white)), blue: concatRoots(parts.map(p => p.blue)) };
    const sdParts = await Promise.all(sdfP), sd0 = sdParts[0], sl = sd0.dims[0] * sd0.dims[1];
    const volume = new Float32Array(sl * sd0.dims[2]);
    for(const p of sdParts)volume.set(p.data, p.k0 * sl);
    const field = { dims: sd0.dims, min: sd0.min, size: sd0.size, voxel: sd0.voxel, half: new Uint16Array(volume.length) };
    for(let i = 0; i < volume.length; i++)field.half[i] = THREE.DataUtils.toHalfFloat(volume[i]);
    await yieldToPage();

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(skin.positions, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(skin.normals, 3));
    g.setAttribute('region', new THREE.BufferAttribute(skin.region, 4));
    g.setAttribute('quilt', new THREE.BufferAttribute(skin.quilt, 1));
    g.setIndex(new THREE.BufferAttribute(skin.indices, 1));
    g.computeBoundingSphere();
    const root = new THREE.Group();root.name = 'lion-hat';
    const skinMesh = new THREE.Mesh(g, lionSkinMaterial(S));
    skinMesh.name = 'lion-hat-skin';skinMesh.userData.facilityShadowCaster = false;
    const shadowGeo = new THREE.BufferGeometry();
    shadowGeo.setAttribute('position', new THREE.BufferAttribute(proxy.positions, 3));
    shadowGeo.setIndex(new THREE.BufferAttribute(proxy.indices, 1));
    const shadowMesh = new THREE.Mesh(shadowGeo, new THREE.MeshBasicNodeMaterial());
    shadowMesh.name = 'lion-hat-shadow';shadowMesh.layers.set(SHADOW_ONLY_LAYER);
    shadowMesh.userData.groundReceiver = true;
    root.add(skinMesh, shadowMesh);
    const textures: THREE.Texture[] = [];
    featRes.forEach(f => {
      const built = embroideryMaterial(f.R);
      const m = new THREE.Mesh(geometryFromArrays(f.arrays), built.material);
      m.name = f.name;m.userData.facilityShadowCaster = false;
      root.add(m);textures.push(...built.textures);
    });

    const sdfTex = new THREE.Data3DTexture(field.half, field.dims[0], field.dims[1], field.dims[2]);
    sdfTex.format = THREE.RedFormat;sdfTex.type = THREE.HalfFloatType;
    sdfTex.minFilter = sdfTex.magFilter = THREE.LinearFilter;
    sdfTex.wrapS = sdfTex.wrapT = sdfTex.wrapR = THREE.ClampToEdgeWrapping;
    sdfTex.unpackAlignment = 1;sdfTex.needsUpdate = true;
    const sdf = { texture: sdfTex, min: field.min, size: field.size, voxel: field.voxel };
    const white = createStrands(renderer, roots.white, {
      name: 'lion-fur-white', ...fur, P: 5, width: .015, tipWidth: .2, wave: .32, waveFreq: 3.4, droop: .12,
      rootColor: [.88, .84, .87], tipColor: [.98, .945, .97], aoRoot: .72, aoPow: 1, visFloor: .5,
      spec1: [.035, 60], spec2: [.07, 10], diffSoft: .78, stiffRoot: .6, stiffTip: .25, backCull: -.65, sdf,
    });
    const blue = createStrands(renderer, roots.blue, {
      name: 'lion-fur-blue', ...fur, P: 3, width: .018, tipWidth: .35, wave: .12, waveFreq: 2, droop: .05,
      rootColor: [.003, .035, .3], tipColor: [.04, .24, .74], aoRoot: .2, aoPow: .75, rampPow: .9,
      spec1: [.14, 60], spec2: [.55, 12], diffSoft: .5, stiffRoot: .7, stiffTip: .4, backCull: -.45, sdf,
    });
    await yieldToPage();

    const [pStatic, pHangL, pHangR] = await Promise.all(pomP);
    const accessories = buildAccessories(S, renderer, { statics: pStatic, topCount: statics[0].n, 'hang-1': pHangL, hang1: pHangR }, fur);
    root.add(accessories.group);
    const systems = [white, blue, ...accessories.systems];
    for(const s of systems)root.add(s.mesh);
    return {
      root, systems, cloth: skinMesh,
      /**
       * Tassel pendulum and pompom frames. `gravity` is the effective gravity in the hat
       * frame (any length); `splay` the least outward hang angles [left, right], from what it is worn over.
       */
      update(dt: number, t: number, gravity: THREE.Vector3, splay?: Splay) {accessories.update(dt, t, gravity, splay);},
      settle(gravity: THREE.Vector3, splay?: Splay) {accessories.settle(gravity, splay);},
      cut() {accessories.cut();},
      dispose() {
        for(const s of systems)s.dispose();
        sdfTex.dispose();
        for(const t of textures)t.dispose();
        const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>();
        root.traverse(object => {
          if(object instanceof THREE.Mesh && !systems.some(s => s.mesh === object)) {
            geometries.add(object.geometry);
            for(const material of Array.isArray(object.material) ? object.material : [object.material])materials.add(material);
          }
        });
        geometries.forEach(geometry => geometry.dispose());
        materials.forEach(material => material.dispose());
      },
    };
  } finally {
    pool.dispose();
  }
}
