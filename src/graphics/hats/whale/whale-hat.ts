import * as THREE from 'three/webgpu';
import { WorkerPool } from '../kit/worker-pool.ts';
import { concatRoots, createStrands, type StrandRoots } from '../kit/strands.ts';
import type { HatBuild, Splay } from '../kit/hat-build.ts';
import { outward, type PendulumLimits } from '../kit/pendulum.ts';
import type { WhaleSlab } from './form.ts';
import type { WhaleEye, WhaleSkin } from './skin.worker.ts';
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
type Trim = TubeArrays & { centre: Float32Array; T: Float32Array; E1: Float32Array; E2: Float32Array; length: number; m: number };

/** Skin meshing resolution, hat units (the reference's). */
const SKIN_RES = .11;
/** The bound trim's tube radius, hat units. */
const TRIM_RADIUS = .36;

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
    const G = grid({ BOUNDS }, SKIN_RES), nSlab = Math.max(workers * 2, 8);
    const slabs = await Promise.all(Array.from({ length: nSlab }, (_, k) => pool.run<WhaleSlab>('slab', { h: SKIN_RES, i0: Math.round(G.nx * k / nSlab), i1: Math.round(G.nx * (k + 1) / nSlab) })));
    const patchesP = pool.run<number>('artCount', {}).then(n => Promise.all(Array.from({ length: n }, (_, i) => pool.run<WhalePatch>('patch', { i }))));
    const trimP = pool.run<Trim>('trim', {}), spoutP = pool.run<{ mesh: TubeArrays; roots: StrandRoots }>('spout', { density: dens });
    const merged = await mergeInWorker<{ skin: WhaleSkin; extra: { EYE: WhaleEye } }>(new Worker(new URL('./skin.worker.ts', import.meta.url), { type: 'module', name: 'whale-hat-skin' }), slabs);
    const skin = merged.skin, S = merged.extra;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(skin.positions, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(skin.normals, 3));
    g.setAttribute('regA', new THREE.BufferAttribute(skin.regA, 4));
    g.setAttribute('regB', new THREE.BufferAttribute(skin.regB, 4));
    g.setIndex(new THREE.BufferAttribute(skin.indices, 1));
    g.computeBoundingSphere();
    const root = new THREE.Group();root.name = 'whale-hat';
    const skinMesh = new THREE.Mesh(g, whaleSkinMaterial());skinMesh.name = 'whale-hat-skin';
    root.add(skinMesh, buildEyes(S));
    await yieldToPage();

    const patches = await patchesP;
    const masks = patches.map(p => ({ view: p.view, mirror: p.mirror, ...p.mask }));
    for(const p of patches)root.add(patchMesh(p));
    const trim = await trimP;
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(trim.positions, 3));
    tg.setAttribute('normal', new THREE.BufferAttribute(trim.normals, 3));
    tg.setIndex(new THREE.BufferAttribute(trim.indices, 1));
    const trimMesh = new THREE.Mesh(tg, new THREE.MeshStandardNodeMaterial({ color: 14210262, roughness: .9 }));trimMesh.name = 'whale-hat-trim';
    const spout = await spoutP;
    const hanging = buildHanging();
    root.add(trimMesh, spoutMesh(spout.mesh), hanging.group);
    await yieldToPage();

    const skinArgs = { positions: skin.positions, normals: skin.normals, indices: skin.indices, regA: skin.regA, regB: skin.regB };
    const sr = await Promise.all(Array.from({ length: workers }, (_, k) => pool.run<{ blue: StrandRoots; white: StrandRoots }>('skinRoots', {
      skin: skinArgs, masks, opts: { densityBlue: 900 * dens, densityWhite: 1100 * dens, split: [k, workers] },
    })));
    const trTrim = { centre: trim.centre, T: trim.T, E1: trim.E1, E2: trim.E2, length: trim.length, m: trim.m };
    const tr = await Promise.all(Array.from({ length: workers }, (_, k) => pool.run<StrandRoots>('trimRoots', {
      trim: trTrim, opts: { density: 3600 * dens, r: TRIM_RADIUS, split: [k, workers] },
    })));
    const poms = await Promise.all([-1, 1].map((sx, k) => pool.run<StrandRoots>('pom', { sx, n: Math.round(6e4 * dens), seed: 31 + k })));
    const blue = concatRoots(sr.map(r => r.blue)), white = concatRoots(sr.map(r => r.white)), trimR = concatRoots(tr);
    const systems = [
      createStrands(renderer, blue, {
        name: 'whale-fur-blue', ...fur, P: 4, width: .011, tipWidth: .25, wave: .1, waveFreq: 2, droop: .05,
        rootColor: [.01, .1, .58], tipColor: [.07, .36, .97], aoRoot: .55, aoPow: .8, rampPow: .9,
        spec1: [.12, 50], spec2: [.25, 10], diffSoft: .6, stiffRoot: .7, stiffTip: .4,
      }),
      createStrands(renderer, white, {
        name: 'whale-fur-white', ...fur, P: 4, width: .011, tipWidth: .25, wave: .12, waveFreq: 2, droop: .05,
        rootColor: [.86, .84, .87], tipColor: [.97, .95, .97], aoRoot: .88, aoPow: .9, visFloor: .78,
        spec1: [.03, 60], spec2: [.05, 10], diffSoft: .85, stiffRoot: .7, stiffTip: .4,
      }),
      createStrands(renderer, trimR, {
        name: 'whale-fur-trim', ...fur, P: 6, width: .0095, tipWidth: .2, wave: .07, waveFreq: 1.6, droop: .04,
        rootColor: [.86, .84, .88], tipColor: [.98, .96, .99], aoRoot: .85, aoPow: .9, visFloor: .8,
        spec1: [.03, 60], spec2: [.05, 10], diffSoft: .85, stiffRoot: .7, stiffTip: .35,
      }),
      createStrands(renderer, spout.roots, {
        name: 'whale-fur-spout', ...fur, P: 6, width: .012, tipWidth: .2, wave: .2, waveFreq: 2.5, droop: .02,
        rootColor: [.3, .6, .96], tipColor: [.6, .82, 1], tipWhite: [.97, .98, 1], aoRoot: .85, aoPow: .9, visFloor: .75,
        spec1: [.04, 60], spec2: [.1, 12], diffSoft: .7, stiffRoot: .75, stiffTip: .35,
      }),
      ...poms.map((pr, k) => createStrands(renderer, pr, {
        name: `whale-fur-pom-${k}`, ...fur, P: 6, width: .013, tipWidth: .2, wave: .15, waveFreq: 2.5, droop: .04,
        rootColor: [.22, .5, .92], tipColor: [.42, .68, .98], tipWhite: [.8, .9, 1], aoRoot: .75, aoPow: .8, visFloor: .7,
        spec1: [.05, 60], spec2: [.12, 12], diffSoft: .7, stiffRoot: .8, stiffTip: .45,
      })),
    ];
    for(const s of systems)root.add(s.mesh);
    // The pompoms' strands are rooted in the hat's frame at rest: they follow their hinge's pose.
    const pomSystems = systems.slice(-2), hinge = new THREE.Matrix4(), unhinge = new THREE.Matrix4();
    const pose = (h: WhaleHanger, k: number) => {
      h.pivot.rotation.set(h.pendulum.tilt, 0, h.pendulum.swing);
      h.pivot.updateMatrix();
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
      dispose() {
        for(const s of systems)s.dispose();
        root.traverse(object => {
          if(object instanceof THREE.Mesh && !systems.some(s => s.mesh === object)) {
            object.geometry.dispose();
            for(const material of Array.isArray(object.material) ? object.material : [object.material])material.dispose();
          }
        });
      },
    };
  } finally {
    pool.dispose();
  }
}
