import * as THREE from 'three/webgpu';
import { WorkerPool } from '../kit/worker-pool.ts';
import { concatRoots, createStrands, type StrandRoots } from '../kit/strands.ts';
import type { HatBuild, Splay } from '../kit/hat-build.ts';
import { outward, type PendulumLimits } from '../kit/pendulum.ts';
import type { WhaleSlab } from './form.ts';
import type { WhaleEye, WhaleShadowProxy, WhaleSkin } from './skin.worker.ts';
import type { WhalePatch } from './embroidery.ts';
import { BOUNDS, grid } from './form.ts';
import { mergeInWorker } from '../kit/skin-merge.ts';
import { whaleSkinMaterial } from './skin-material.ts';
import { buildEyes } from './eyes.ts';
import { patchMesh } from './embroidery.ts';
import { buildHanging, spoutMesh, type TubeArrays, type WhaleHanger } from './hanging.ts';

/** Worn, the cords may swing this far back (rad) before they meet her cheeks. */
const WORN_BACK = .12;

/** The bound trim around the face from the `trim` job: its tube and the frame fur roots grow along. */
type Vec3Tuple = readonly [number, number, number];
type Trim = TubeArrays & { centre: readonly Vec3Tuple[]; T: readonly Vec3Tuple[]; E1: readonly Vec3Tuple[]; E2: readonly Vec3Tuple[]; length: number; m: number };

/** Skin meshing resolution, hat units (0.59 mm edge; watertight x=0 seam, ~2.7× fewer tris than reference). */
const SKIN_RES = .18;
/** Coarse watertight shadow-proxy resolution, hat units (~43× fewer shadow tris, inset behind the fine skin). */
const SHADOW_PROXY_RES = .70;
const SHADOW_PROXY_INSET = .08;
/** Layer the main camera does not render: shadow-only stand-ins live here. */
const SHADOW_ONLY_LAYER = 1;
/** The bound trim's tube radius, hat units. */
const TRIM_RADIUS = .36;

/** Low-poly core tube for the trim (buried under 139k trim fur strands), built from the full-res centreline. */
function trimCoreGeometry(trim: Trim, stride = 4, radial = 10) {
  const rings: number[] = [];
  for(let i = 0; i < trim.m; i += stride)rings.push(i);
  const n = rings.length, pos = new Float32Array(n * radial * 3), nrm = new Float32Array(n * radial * 3);
  const idx = new Uint32Array(n * radial * 6);
  for(let r = 0; r < n; r++) {
    const k = rings[r], c = trim.centre[k], e1 = trim.E1[k], e2 = trim.E2[k];
    for(let j = 0; j < radial; j++) {
      const a = j / radial * Math.PI * 2, cs = Math.cos(a), sn = Math.sin(a);
      const nx = e1[0] * cs + e2[0] * sn, ny = e1[1] * cs + e2[1] * sn, nz = e1[2] * cs + e2[2] * sn;
      const o = (r * radial + j) * 3;
      pos[o] = c[0] + nx * TRIM_RADIUS;pos[o + 1] = c[1] + ny * TRIM_RADIUS;pos[o + 2] = c[2] + nz * TRIM_RADIUS;
      nrm[o] = nx;nrm[o + 1] = ny;nrm[o + 2] = nz;
    }
  }
  let p = 0;
  for(let r = 0; r < n; r++) {
    const r1 = (r + 1) % n;
    for(let j = 0; j < radial; j++) {
      const j1 = (j + 1) % radial, a = r * radial + j, b = r1 * radial + j, c = r1 * radial + j1, d = r * radial + j1;
      idx[p++] = a;idx[p++] = b;idx[p++] = c;idx[p++] = a;idx[p++] = c;idx[p++] = d;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

const yieldToPage = () => new Promise(resolve => setTimeout(resolve, 0));

/**
 * Build the whale hat (refs/whale-hat.html) in hat units, origin at the body centre.
 * Heavy work runs in `workers` build workers; the page gets a turn between stages.
 * `furDensity` is the strand count relative to the reference; ribbons widen by its
 * inverse so the coat keeps its coverage.
 */
export async function buildWhaleHat(renderer: THREE.WebGPURenderer, { workers, furDensity }: { workers: number; furDensity: number }): Promise<HatBuild> {
  const fur = { widthScale: 1 / furDensity }, dens = furDensity;
  const pool = new WorkerPool(() => new Worker(new URL('./build.worker.js', import.meta.url), { type: 'module', name: 'whale-hat' }), workers);
  try {
    // Queue all independent work upfront (longest indivisible job first) so workers never
    // sit idle between stages. The whale skin is X-symmetric: mesh the left half and mirror.
    const G = grid({ BOUNDS }, SKIN_RES), halfNx = G.nx >> 1, nSlab = Math.max(workers, 4);
    const PG = grid({ BOUNDS }, SHADOW_PROXY_RES), pHalfNx = PG.nx >> 1;
    const spoutP = pool.run<{ mesh: TubeArrays; roots: StrandRoots }>('spout', { density: dens });
    const slabsP = Promise.all(Array.from({ length: nSlab }, (_, k) => pool.run<WhaleSlab>('slab', {
      h: SKIN_RES, i0: Math.round(halfNx * k / nSlab), i1: k === nSlab - 1 ? halfNx + 1 : Math.round(halfNx * (k + 1) / nSlab),
    })));
    const proxySlabP = pool.run<WhaleSlab>('slab', { h: SHADOW_PROXY_RES, i0: 0, i1: pHalfNx + 1 });
    const trimP = pool.run<Trim>('trim', {});
    const patchesP = pool.run<number>('artCount', {}).then(n => Promise.all(Array.from({ length: n }, (_, i) => pool.run<WhalePatch>('patch', { i }))));
    const pomsP = Promise.all([-1, 1].map((sx, k) => pool.run<StrandRoots>('pom', { sx, n: Math.round(6e4 * dens), seed: 31 + k })));
    const trimRootsP = trimP.then(trim => {
      const trTrim = { centre: trim.centre, T: trim.T, E1: trim.E1, E2: trim.E2, length: trim.length, m: trim.m };
      return Promise.all(Array.from({ length: workers }, (_, k) => pool.run<StrandRoots>('trimRoots', {
        trim: trTrim, opts: { density: 1800 * dens, r: TRIM_RADIUS, split: [k, workers] },
      })));
    });
    const mergedP = Promise.all([slabsP, proxySlabP]).then(([slabs, proxySlab]) => mergeInWorker<{ skin: WhaleSkin; proxy: WhaleShadowProxy; extra: { EYE: WhaleEye } }>(
      new Worker(new URL('./skin.worker.ts', import.meta.url), { type: 'module', name: 'whale-hat-skin' }),
      slabs, { mirrorX: { nx: G.nx }, proxy: { slabs: [proxySlab], nx: PG.nx, inset: SHADOW_PROXY_INSET } },
    ));
    const [merged, patches] = await Promise.all([mergedP, patchesP]);
    const skin = merged.skin, proxy = merged.proxy, S = merged.extra;
    const masks = patches.map(p => ({ view: p.view, mirror: p.mirror, ...p.mask }));
    const skinArgs = { positions: skin.positions, normals: skin.normals, indices: skin.indices, regA: skin.regA, regB: skin.regB };
    const srP = Promise.all(Array.from({ length: workers }, (_, k) => pool.run<{ blue: StrandRoots; white: StrandRoots }>('skinRoots', {
      skin: skinArgs, masks, opts: { densityBlue: 900 * dens, densityWhite: 1100 * dens, split: [k, workers] },
    })));

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(skin.positions, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(skin.normals, 3));
    g.setAttribute('regA', new THREE.BufferAttribute(skin.regA, 4));
    g.setAttribute('regB', new THREE.BufferAttribute(skin.regB, 4));
    g.setIndex(new THREE.BufferAttribute(skin.indices, 1));
    g.computeBoundingSphere();
    const root = new THREE.Group();root.name = 'whale-hat';
    const skinMesh = new THREE.Mesh(g, whaleSkinMaterial());
    skinMesh.name = 'whale-hat-skin';skinMesh.userData.facilityShadowCaster = false;
    const shadowGeo = new THREE.BufferGeometry();
    shadowGeo.setAttribute('position', new THREE.BufferAttribute(proxy.positions, 3));
    shadowGeo.setIndex(new THREE.BufferAttribute(proxy.indices, 1));
    const shadowMesh = new THREE.Mesh(shadowGeo, new THREE.MeshBasicNodeMaterial());
    shadowMesh.name = 'whale-hat-shadow';shadowMesh.layers.set(SHADOW_ONLY_LAYER);
    shadowMesh.userData.groundReceiver = true;
    const textures: THREE.Texture[] = [];
    root.add(skinMesh, shadowMesh, buildEyes(S));
    for(const p of patches) {
      const built = patchMesh(p);
      root.add(built.group);textures.push(...built.textures);
    }
    await yieldToPage();

    const [trim, spout] = await Promise.all([trimP, spoutP]);
    const trimMesh = new THREE.Mesh(trimCoreGeometry(trim), new THREE.MeshStandardNodeMaterial({ color: 14210262, roughness: .9 }));trimMesh.name = 'whale-hat-trim';
    const hanging = buildHanging();
    root.add(trimMesh, spoutMesh(spout.mesh), hanging.group);
    await yieldToPage();

    const [sr, tr, poms] = await Promise.all([srP, trimRootsP, pomsP]);
    const blue = concatRoots(sr.map(r => r.blue)), white = concatRoots(sr.map(r => r.white)), trimR = concatRoots(tr);
    const systems = [
      createStrands(renderer, blue, {
        name: 'whale-fur-blue', ...fur, P: 3, width: .011, tipWidth: .25, wave: .1, waveFreq: 2, droop: .05,
        rootColor: [.01, .1, .58], tipColor: [.07, .36, .97], aoRoot: .55, aoPow: .8, rampPow: .9,
        spec1: [.12, 50], spec2: [.25, 10], diffSoft: .6, stiffRoot: .7, stiffTip: .4, backCull: -.45,
      }),
      createStrands(renderer, white, {
        name: 'whale-fur-white', ...fur, P: 3, width: .011, tipWidth: .25, wave: .12, waveFreq: 2, droop: .05,
        rootColor: [.86, .84, .87], tipColor: [.97, .95, .97], aoRoot: .88, aoPow: .9, visFloor: .78,
        spec1: [.03, 60], spec2: [.05, 10], diffSoft: .85, stiffRoot: .7, stiffTip: .4, backCull: -.45,
      }),
      createStrands(renderer, trimR, {
        name: 'whale-fur-trim', ...fur, P: 3, width: .015, tipWidth: .2, wave: .07, waveFreq: 1.6, droop: .04,
        rootColor: [.86, .84, .88], tipColor: [.98, .96, .99], aoRoot: .85, aoPow: .9, visFloor: .8,
        spec1: [.03, 60], spec2: [.05, 10], diffSoft: .85, stiffRoot: .7, stiffTip: .35, backCull: -2,
      }),
      createStrands(renderer, spout.roots, {
        name: 'whale-fur-spout', ...fur, P: 4, width: .012, tipWidth: .2, wave: .2, waveFreq: 2.5, droop: .02,
        rootColor: [.3, .6, .96], tipColor: [.6, .82, 1], tipWhite: [.97, .98, 1], aoRoot: .85, aoPow: .9, visFloor: .75,
        spec1: [.04, 60], spec2: [.1, 12], diffSoft: .7, stiffRoot: .75, stiffTip: .35, backCull: -2,
      }),
      ...poms.map((pr, k) => createStrands(renderer, pr, {
        name: `whale-fur-pom-${k}`, ...fur, P: 4, width: .013, tipWidth: .2, wave: .15, waveFreq: 2.5, droop: .04,
        rootColor: [.22, .5, .92], tipColor: [.42, .68, .98], tipWhite: [.8, .9, 1], aoRoot: .75, aoPow: .8, visFloor: .7,
        spec1: [.05, 60], spec2: [.12, 12], diffSoft: .7, stiffRoot: .8, stiffTip: .45, backCull: -2,
      })),
    ];
    for(const s of systems)root.add(s.mesh);
    // The pompoms' strands are rooted in the hat's frame at rest: they follow their hinge's pose.
    const pomSystems = systems.slice(-2), hinge = new THREE.Matrix4(), unhinge = new THREE.Matrix4();
    const pose = (h: WhaleHanger, k: number) => {
      h.pivot.rotation.set(h.pendulum.tilt, 0, h.pendulum.swing);
      h.pivot.updateMatrix();
      h.pivot.updateWorldMatrix(false, true);
      const p = h.pivot.position;
      pomSystems[k].uniforms.uModel.value.multiplyMatrices(hinge.copy(h.pivot.matrix), unhinge.makeTranslation(-p.x, -p.y, -p.z));
    };
    const worn = hanging.hangers.map((h): PendulumLimits & { swing: [number, number] } => ({ swing: outward(h.sx, 0), back: WORN_BACK }));
    const limits = (h: WhaleHanger, k: number, splay?: Splay) => {
      if(!splay)return undefined;
      outward(h.sx, splay[h.sx < 0 ? 0 : 1], worn[k].swing);
      return worn[k];
    };
    return {
      root, systems, cloth: skinMesh,
      /**
       * The cords are pendulums under the effective gravity in the hat's frame. Worn
       * (`splay` given), they stop against her: no further inward than `splay`, and only
       * a little back toward her cheeks.
       */
      update(dt: number, _time: number, gravity: THREE.Vector3, splay?: Splay) {
        hanging.hangers.forEach((h, k) => {h.pendulum.update(dt, gravity, root, limits(h, k, splay));pose(h, k);});
      },
      settle(gravity: THREE.Vector3, splay?: Splay) {
        hanging.hangers.forEach((h, k) => {h.pendulum.settle(gravity, limits(h, k, splay));pose(h, k);});
      },
      cut() {
        for(const h of hanging.hangers)h.pendulum.cut();
      },
      dispose() {
        for(const s of systems)s.dispose();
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
