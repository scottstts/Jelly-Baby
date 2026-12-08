/* global window, document */
import * as THREE from 'three/webgpu';
import { createWorld, probeCapabilities, SoftBodyPresets } from 'nedo-web-sim';
import { createThreeBinding, getWebGPUDevice } from 'nedo-web-sim/three';
import { loadBabyCage } from '../../src/physics/baby-cage.ts';
import { SoftBody } from '../../src/physics/soft-body.js';
import { PHYS } from '../../src/physics/constants.js';
import { Locomotion } from '../../src/app/locomotion.ts';
import { JELLY_FLAVORS } from '../../src/graphics/character/jelly-flavors.ts';
import {
  buildNedoCageArrays,
  cloneCageForWasm,
  jellyMatchedMaterial,
  measureTetMesh,
  statsSummary,
} from './nedo-metrics.mjs';

const MAX_PIXELS = 4_000_000;

function applyCanvasSize(renderer, container, camera) {
  const width = Math.max(1, container.clientWidth || window.innerWidth);
  const height = Math.max(1, container.clientHeight || window.innerHeight);
  const dpr = Math.min(window.devicePixelRatio || 1, 1.7, Math.sqrt(MAX_PIXELS / (width * height)));
  renderer.setDrawingBufferSize(width, height, Number.isFinite(dpr) && dpr > 0 ? dpr : 1);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}

function makeJellyMaterial(colorHex) {
  const look = JELLY_FLAVORS.lime;
  const distance = 0.035;
  const mat = new THREE.MeshPhysicalNodeMaterial({
    color: colorHex,
    roughness: 0.1,
    metalness: 0,
    transmission: 0.85,
    thickness: 0.035,
    ior: 1.35,
    attenuationDistance: distance,
    clearcoat: 0.45,
    clearcoatRoughness: 0.06,
  });
  mat.attenuationColor.setRGB(
    Math.exp(-look.absorption[0] * distance),
    Math.exp(-look.absorption[1] * distance),
    Math.exp(-look.absorption[2] * distance),
    THREE.LinearSRGBColorSpace,
  );
  return mat;
}

function createVisualMeshFromCage(cage, material) {
  const geom = new THREE.BufferGeometry();
  const pos = new Float32Array(cage.surface.positions);
  const norm = new Float32Array(cage.surface.restNormals);
  geom.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geom.setAttribute('normal', new THREE.BufferAttribute(norm, 3).setUsage(THREE.DynamicDrawUsage));
  geom.setIndex(new THREE.BufferAttribute(new Uint32Array(cage.surface.indices), 1));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  const mesh = new THREE.Mesh(geom, material);
  mesh.frustumCulled = false;
  return mesh;
}

function offsetPositions(src, dx, dy, dz) {
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    out[i] = src[i] + dx;
    out[i + 1] = src[i + 1] + dy;
    out[i + 2] = src[i + 2] + dz;
  }
  return out;
}

function buildBenchScene() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#e8d9c3');
  const hemi = new THREE.HemisphereLight('#fff8ee', '#b99c7b', 1.5);
  scene.add(hemi);
  const dir = new THREE.DirectionalLight('#ffffff', 2.4);
  dir.position.set(0.35, 0.7, 0.45);
  scene.add(dir);
  const rim = new THREE.DirectionalLight('#d8f0ff', 0.9);
  rim.position.set(-0.4, 0.3, -0.4);
  scene.add(rim);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: '#d5bea0', roughness: 0.75 }),
  );
  floor.position.y = PHYS.floor;
  scene.add(floor);
  return scene;
}

async function waitGpu(device) {
  await device.queue.onSubmittedWorkDone();
}

async function runBenchmarkSuite(renderer, device, cage, arrays, log) {
  const capabilities = await probeCapabilities();
  const matchedMat = jellyMatchedMaterial();
  const benchScene = buildBenchScene();
  const benchCam = new THREE.PerspectiveCamera(36, 16 / 9, 0.001, 20);
  benchCam.position.set(0, 0.11, 0.24);
  benchCam.lookAt(0, 0.035, 0);

  log('1/5 Measuring cold startup & initialization...');
  const tWasmInit0 = performance.now();
  const initWasmBody = new SoftBody(cloneCageForWasm(cage));
  initWasmBody.step(PHYS.step);
  initWasmBody.updateSurface();
  const wasmInitMs = +(performance.now() - tWasmInit0).toFixed(2);
  initWasmBody.surface.geometry.dispose();

  const tNedoInit0 = performance.now();
  const initWorld = await createWorld({
    device,
    precision: 'auto',
    gravity: [0, -PHYS.gravity, 0],
    fixedDt: PHYS.step,
    solverIterations: 5,
    contact: { selfContact: false, dat: false },
  });
  initWorld.addCollider({ type: 'plane', normal: [0, 1, 0], offset: PHYS.floor, friction: PHYS.dynamicFriction });
  initWorld.addSoftBody({
    positions: arrays.restPositions,
    tetrahedra: arrays.tets,
    tetDensity: arrays.tetDensity,
    tetStiffnessScale: arrays.tetStiffnessScale,
    material: matchedMat,
  });
  initWorld.step(1);
  await waitGpu(device);
  const nedoInitMs = +(performance.now() - tNedoInit0).toFixed(2);
  initWorld.dispose();

  // 2/5 Surface Skinning Isolation (72,234 verts / 144,464 tris)
  log('2/5 Benchmarking 72k-vertex surface skinning (WASM CPU vs NeDO GPU)...');
  const wasmSkinBody = new SoftBody(cloneCageForWasm(cage));
  const wasmSkinMesh = new THREE.Mesh(wasmSkinBody.surface.geometry, makeJellyMaterial('#84cc16'));
  wasmSkinMesh.frustumCulled = false;
  benchScene.add(wasmSkinMesh);
  for (let i = 0; i < 30; i++) wasmSkinBody.step(PHYS.step);
  wasmSkinBody.updateSurface();
  renderer.render(benchScene, benchCam);
  await waitGpu(device);

  const wasmSkinCpuSamples = [];
  const wasmSkinRenderSamples = [];
  for (let f = 0; f < 60; f++) {
    const t0 = performance.now();
    wasmSkinBody.updateSurface();
    const t1 = performance.now();
    renderer.render(benchScene, benchCam);
    await waitGpu(device);
    const t2 = performance.now();
    wasmSkinCpuSamples.push(t1 - t0);
    wasmSkinRenderSamples.push(t2 - t0);
  }
  benchScene.remove(wasmSkinMesh);
  wasmSkinBody.surface.geometry.dispose();

  const nedoSkinWorld = await createWorld({
    device,
    precision: 'auto',
    gravity: [0, -PHYS.gravity, 0],
    fixedDt: PHYS.step,
    solverIterations: 5,
    contact: { selfContact: false, dat: false },
  });
  nedoSkinWorld.addCollider({ type: 'plane', normal: [0, 1, 0], offset: PHYS.floor });
  const nedoSkinBody = nedoSkinWorld.addSoftBody({
    positions: arrays.restPositions,
    tetrahedra: arrays.tets,
    tetDensity: arrays.tetDensity,
    tetStiffnessScale: arrays.tetStiffnessScale,
    material: matchedMat,
  });
  const nedoSkinMesh = createVisualMeshFromCage(cage, makeJellyMaterial('#84cc16'));
  benchScene.add(nedoSkinMesh);
  renderer.render(benchScene, benchCam);
  await waitGpu(device);
  const nedoSkinBinding = createThreeBinding({
    renderer,
    world: nedoSkinWorld,
    body: nedoSkinBody,
    mesh: nedoSkinMesh,
    embedding: arrays.embedding,
  });
  for (let i = 0; i < 10; i++) {
    nedoSkinWorld.step(1);
    nedoSkinBinding.update();
    renderer.render(benchScene, benchCam);
    await waitGpu(device);
  }
  const skinBindingMode = nedoSkinBinding.mode;
  const nedoSkinCpuSamples = [];
  const nedoSkinGpuSamples = [];
  const nedoSkinRenderSamples = [];
  for (let f = 0; f < 60; f++) {
    const t0 = performance.now();
    nedoSkinBinding.update();
    const t1 = performance.now();
    await waitGpu(device);
    const t2 = performance.now();
    nedoSkinCpuSamples.push(t1 - t0);
    nedoSkinGpuSamples.push(t2 - t0);
  }
  for (let f = 0; f < 60; f++) {
    const t0 = performance.now();
    nedoSkinBinding.update();
    renderer.render(benchScene, benchCam);
    await waitGpu(device);
    nedoSkinRenderSamples.push(performance.now() - t0);
  }
  const readbackScratch = new Float32Array(arrays.restPositions.length);
  const readbackSamples = [];
  for (let f = 0; f < 30; f++) {
    nedoSkinWorld.step(1);
    await waitGpu(device);
    const t0 = performance.now();
    await nedoSkinBody.readPositions(readbackScratch);
    readbackSamples.push(performance.now() - t0);
  }
  nedoSkinBinding.dispose();
  benchScene.remove(nedoSkinMesh);
  nedoSkinMesh.geometry.dispose();
  nedoSkinWorld.dispose();

  // 3/5 Per-Frame Throughput (60 Hz frames)
  log('3/5 Benchmarking 60 Hz frame throughput (WASM vs NeDO configs)...');
  const throughput = [];

  for (const mode of ['walk', 'stretch']) {
    const body = new SoftBody(cloneCageForWasm(cage));
    const rig = new Locomotion(body);
    const mesh = new THREE.Mesh(body.surface.geometry, makeJellyMaterial('#84cc16'));
    mesh.frustumCulled = false;
    benchScene.add(mesh);
    for (let i = 0; i < 120; i++) {
      rig.step(PHYS.step);
      body.step(PHYS.step);
    }
    if (mode === 'walk') {
      rig.move.set(0, 0, 1);
    } else {
      const p = new THREE.Vector3().fromArray(body.x, arrays.crownVertex * 3);
      body.grab = {
        weights: [[arrays.crownVertex, 1]],
        point: p.clone(),
        target: p.clone().add(new THREE.Vector3(0.13, 0.12, 0)),
        lambda: new Float64Array(3),
      };
    }
    for (let f = 0; f < 10; f++) {
      for (let s = 0; s < 4; s++) {
        rig.step(PHYS.step);
        body.step(PHYS.step);
      }
      body.updateSurface();
      renderer.render(benchScene, benchCam);
      await waitGpu(device);
    }
    const cpuSamples = [];
    const gpuWaitSamples = [];
    const fullFrameSamples = [];
    for (let f = 0; f < 60; f++) {
      if (mode === 'stretch' && body.grab) {
        const phase = f * 0.25;
        body.grab.target.set(
          0.11 * Math.sin(phase),
          0.14 + 0.05 * Math.cos(phase * 1.3),
          0.04 * Math.sin(phase * 0.7),
        );
      }
      const t0 = performance.now();
      for (let s = 0; s < 4; s++) {
        rig.step(PHYS.step);
        body.step(PHYS.step);
      }
      body.updateSurface();
      const t1 = performance.now();
      renderer.render(benchScene, benchCam);
      await waitGpu(device);
      const t2 = performance.now();
      cpuSamples.push(t1 - t0);
      gpuWaitSamples.push(t1 - t0);
      fullFrameSamples.push(t2 - t0);
    }
    throughput.push({
      name: mode === 'walk' ? 'WASM XPBD (Walk + 72k Surface)' : 'WASM XPBD (Violent Grab + 72k Surface)',
      engine: 'WASM',
      precision: 'fp64',
      substepsPerFrame: 4,
      fixedDt: '1/240',
      iterations: 3,
      selfContact: false,
      cpuMs: statsSummary(cpuSamples),
      gpuWaitMs: statsSummary(gpuWaitSamples),
      fullFrameMs: statsSummary(fullFrameSamples),
      bindingMode: 'cpu-wasm-upload',
    });
    benchScene.remove(mesh);
    body.surface.geometry.dispose();
  }

  const nedoConfigs = [
    { name: 'NeDO WebGPU (Matched 1/240 × 4, 5 iters, No Self-Contact)', precision: 'auto', fixedDt: 1 / 240, dtLabel: '1/240', substeps: 4, iterations: 5, selfContact: false, dat: false },
    { name: 'NeDO WebGPU (Matched 1/240 × 4, 3 iters, No Self-Contact)', precision: 'auto', fixedDt: 1 / 240, dtLabel: '1/240', substeps: 4, iterations: 3, selfContact: false, dat: false },
    { name: 'NeDO WebGPU (Matched 1/240 × 4, 5 iters, Full Contact+DAT)', precision: 'auto', fixedDt: 1 / 240, dtLabel: '1/240', substeps: 4, iterations: 5, selfContact: true, dat: true },
    { name: 'NeDO WebGPU FP32 (1/240 × 4, 5 iters, No Self-Contact)', precision: 'fp32', fixedDt: 1 / 240, dtLabel: '1/240', substeps: 4, iterations: 5, selfContact: false, dat: false },
    { name: 'NeDO WebGPU Default (1/300 × 5, 5 iters, Full Contact+DAT)', precision: 'auto', fixedDt: 1 / 300, dtLabel: '1/300', substeps: 5, iterations: 5, selfContact: true, dat: true },
    { name: 'NeDO WebGPU Coarse (1/120 × 2, 5 iters, No Self-Contact)', precision: 'auto', fixedDt: 1 / 120, dtLabel: '1/120', substeps: 2, iterations: 5, selfContact: false, dat: false },
    { name: 'NeDO WebGPU Single-Step (1/60 × 1, 5 iters, No Self-Contact)', precision: 'auto', fixedDt: 1 / 60, dtLabel: '1/60', substeps: 1, iterations: 5, selfContact: false, dat: false },
    { name: 'NeDO WebGPU (1/240 × 4, 5 iters) + 980-Node CPU Readback', precision: 'auto', fixedDt: 1 / 240, dtLabel: '1/240', substeps: 4, iterations: 5, selfContact: false, dat: false, readbackCage: true },
  ];

  for (const cfg of nedoConfigs) {
    const world = await createWorld({
      device,
      precision: cfg.precision,
      gravity: [0, -PHYS.gravity, 0],
      fixedDt: cfg.fixedDt,
      solverIterations: cfg.iterations,
      contact: { selfContact: cfg.selfContact, dat: cfg.dat },
    });
    world.addCollider({ type: 'plane', normal: [0, 1, 0], offset: PHYS.floor, friction: PHYS.dynamicFriction });
    const body = world.addSoftBody({
      positions: arrays.restPositions,
      tetrahedra: arrays.tets,
      tetDensity: arrays.tetDensity,
      tetStiffnessScale: arrays.tetStiffnessScale,
      material: matchedMat,
    });
    const mesh = createVisualMeshFromCage(cage, makeJellyMaterial('#84cc16'));
    benchScene.add(mesh);
    renderer.render(benchScene, benchCam);
    await waitGpu(device);

    const binding = createThreeBinding({ renderer, world, body, mesh, embedding: arrays.embedding });
    const rbScratch = new Float32Array(arrays.restPositions.length);
    for (let f = 0; f < 10; f++) {
      world.step(cfg.substeps);
      binding.update();
      renderer.render(benchScene, benchCam);
      await waitGpu(device);
    }

    const cpuSamples = [];
    const gpuWaitSamples = [];
    const fullFrameSamples = [];
    for (let f = 0; f < 60; f++) {
      const t0 = performance.now();
      world.step(cfg.substeps);
      binding.update();
      const t1 = performance.now();
      await waitGpu(device);
      if (cfg.readbackCage) await body.readPositions(rbScratch);
      const t2 = performance.now();
      cpuSamples.push(t1 - t0);
      gpuWaitSamples.push(t2 - t0);
    }
    for (let f = 0; f < 60; f++) {
      const t0 = performance.now();
      world.step(cfg.substeps);
      binding.update();
      renderer.render(benchScene, benchCam);
      await waitGpu(device);
      if (cfg.readbackCage) await body.readPositions(rbScratch);
      fullFrameSamples.push(performance.now() - t0);
    }

    throughput.push({
      name: cfg.name,
      engine: 'NeDO',
      precision: world.precision,
      substepsPerFrame: cfg.substeps,
      fixedDt: cfg.dtLabel,
      iterations: cfg.iterations,
      selfContact: cfg.selfContact,
      cpuMs: statsSummary(cpuSamples),
      gpuWaitMs: statsSummary(gpuWaitSamples),
      fullFrameMs: statsSummary(fullFrameSamples),
      bindingMode: binding.mode,
    });

    binding.dispose();
    benchScene.remove(mesh);
    mesh.geometry.dispose();
    world.dispose();
  }

  // 4/5 Multi-Body Scaling (1, 2, 4, 8 Jelly Babies)
  log('4/5 Benchmarking multi-body scaling (1, 2, 4, 8 Jelly Babies)...');
  const scaling = [];
  for (const count of [1, 2, 4, 8]) {
    const wasmBodies = [];
    const wasmMeshes = [];
    for (let b = 0; b < count; b++) {
      const body = new SoftBody(cloneCageForWasm(cage));
      for (let i = 0; i < body.x.length; i += 3) body.x[i] += b * 0.14;
      const mesh = new THREE.Mesh(body.surface.geometry, makeJellyMaterial('#84cc16'));
      mesh.frustumCulled = false;
      benchScene.add(mesh);
      wasmBodies.push(body);
      wasmMeshes.push(mesh);
    }
    for (let f = 0; f < 5; f++) {
      for (const body of wasmBodies) {
        for (let s = 0; s < 4; s++) body.step(PHYS.step);
        body.updateSurface();
      }
      renderer.render(benchScene, benchCam);
      await waitGpu(device);
    }
    const wCpu = [];
    const wFull = [];
    for (let f = 0; f < 30; f++) {
      const t0 = performance.now();
      for (const body of wasmBodies) {
        for (let s = 0; s < 4; s++) body.step(PHYS.step);
        body.updateSurface();
      }
      const t1 = performance.now();
      renderer.render(benchScene, benchCam);
      await waitGpu(device);
      wCpu.push(t1 - t0);
      wFull.push(performance.now() - t0);
    }
    for (let b = 0; b < count; b++) {
      benchScene.remove(wasmMeshes[b]);
      wasmBodies[b].surface.geometry.dispose();
    }

    const runNedoScale = async selfContact => {
      const world = await createWorld({
        device,
        precision: 'auto',
        gravity: [0, -PHYS.gravity, 0],
        fixedDt: PHYS.step,
        solverIterations: 5,
        contact: { selfContact, dat: selfContact },
      });
      world.addCollider({ type: 'plane', normal: [0, 1, 0], offset: PHYS.floor });
      const bodies = [];
      const meshes = [];
      const bindings = [];
      for (let b = 0; b < count; b++) {
        const initPos = offsetPositions(arrays.restPositions, b * 0.14, 0, 0);
        const body = world.addSoftBody({
          positions: arrays.restPositions,
          initialPositions: initPos,
          tetrahedra: arrays.tets,
          tetDensity: arrays.tetDensity,
          tetStiffnessScale: arrays.tetStiffnessScale,
          material: matchedMat,
        });
        const mesh = createVisualMeshFromCage(cage, makeJellyMaterial('#84cc16'));
        benchScene.add(mesh);
        bodies.push(body);
        meshes.push(mesh);
      }
      renderer.render(benchScene, benchCam);
      await waitGpu(device);
      for (let b = 0; b < count; b++) {
        bindings.push(createThreeBinding({ renderer, world, body: bodies[b], mesh: meshes[b], embedding: arrays.embedding }));
      }
      for (let f = 0; f < 5; f++) {
        world.step(4);
        for (const bind of bindings) bind.update();
        await waitGpu(device);
      }
      const cpu = [];
      const gpu = [];
      for (let f = 0; f < 30; f++) {
        const t0 = performance.now();
        world.step(4);
        for (const bind of bindings) bind.update();
        const t1 = performance.now();
        await waitGpu(device);
        cpu.push(t1 - t0);
        gpu.push(performance.now() - t0);
      }
      for (let b = 0; b < count; b++) {
        bindings[b].dispose();
        benchScene.remove(meshes[b]);
        meshes[b].geometry.dispose();
      }
      world.dispose();
      return { cpuMean: statsSummary(cpu).mean, gpuMean: statsSummary(gpu).mean };
    };

    const nNoContact = await runNedoScale(false);
    const nContact = await runNedoScale(true);

    scaling.push({
      bodies: count,
      totalNodes: count * (arrays.restPositions.length / 3),
      totalTets: count * (arrays.tets.length / 4),
      wasmCpuMs: statsSummary(wCpu).mean,
      wasmFullFrameMs: statsSummary(wFull).mean,
      nedoNoContactCpuMs: nNoContact.cpuMean,
      nedoNoContactGpuMs: nNoContact.gpuMean,
      nedoContactCpuMs: nContact.cpuMean,
      nedoContactGpuMs: nContact.gpuMean,
    });
  }

  // 5/5 Physics Fidelity & Stability Tests
  log('5/5 Running physics fidelity & stability tests (Drop, Stretch, Shake)...');
  const fidelity = [];

  // Test A: Drop +4cm
  {
    const wasm = new SoftBody(cloneCageForWasm(cage));
    for (let i = 1; i < wasm.x.length; i += 3) {
      wasm.x[i] += 0.04;
      wasm.previous[i] += 0.04;
    }
    for (let s = 0; s < 360; s++) wasm.step(PHYS.step);
    fidelity.push({
      scenario: 'Drop (+4cm, 1.5s)',
      engine: 'WASM XPBD',
      config: 'mu=1200 K=65000, 1/240 × 3 iters',
      phase: 'settled (t=1.5s)',
      metrics: measureTetMesh(wasm.x, wasm.velocity, arrays),
    });
    wasm.surface.geometry.dispose();
  }

  const dropNedoCases = [
    { label: 'Matched Jelly (mu=1200 K=65000, damp=0.5), 1/240 × 5i', mat: { ...matchedMat, dampingRate: 0.5 }, dt: 1 / 240, iters: 5, steps: 360 },
    { label: 'Matched Jelly (mu=1200 K=65000, damp=0.5), 1/240 × 3i', mat: { ...matchedMat, dampingRate: 0.5 }, dt: 1 / 240, iters: 3, steps: 360 },
    { label: 'Matched Jelly (mu=1200 K=65000, damp=0.5), 1/120 × 5i', mat: { ...matchedMat, dampingRate: 0.5 }, dt: 1 / 120, iters: 5, steps: 180 },
    { label: 'Matched Jelly (mu=1200 K=65000, damp=0.5), 1/60 × 5i', mat: { ...matchedMat, dampingRate: 0.5 }, dt: 1 / 60, iters: 5, steps: 90 },
    { label: 'NeDO Preset jelly (E=30k nu=0.44, damp=0.5), 1/240 × 5i', mat: SoftBodyPresets.jelly, dt: 1 / 240, iters: 5, steps: 360 },
  ];
  for (const c of dropNedoCases) {
    const world = await createWorld({
      device,
      precision: 'auto',
      gravity: [0, -PHYS.gravity, 0],
      fixedDt: c.dt,
      solverIterations: c.iters,
      contact: { selfContact: true, dat: true },
    });
    world.addCollider({ type: 'plane', normal: [0, 1, 0], offset: PHYS.floor, friction: PHYS.dynamicFriction });
    const body = world.addSoftBody({
      positions: arrays.restPositions,
      initialPositions: offsetPositions(arrays.restPositions, 0, 0.04, 0),
      tetrahedra: arrays.tets,
      tetDensity: arrays.tetDensity,
      tetStiffnessScale: arrays.tetStiffnessScale,
      material: c.mat,
    });
    world.step(c.steps);
    const pos = await body.readPositions();
    const vel = await body.readVelocities();
    fidelity.push({
      scenario: 'Drop (+4cm, 1.5s)',
      engine: 'NeDO WebGPU',
      config: c.label,
      phase: 'settled (t=1.5s)',
      metrics: measureTetMesh(pos, vel, arrays),
    });
    world.dispose();
  }

  // Test B: Stretch & Release
  {
    const wasm = new SoftBody(cloneCageForWasm(cage));
    for (let s = 0; s < 60; s++) wasm.step(PHYS.step);
    const p0 = new THREE.Vector3().fromArray(wasm.x, arrays.crownVertex * 3);
    wasm.grab = {
      weights: [[arrays.crownVertex, 1]],
      point: p0.clone(),
      target: p0.clone().add(new THREE.Vector3(0.13, 0.12, 0)),
      lambda: new Float64Array(3),
    };
    for (let s = 0; s < 180; s++) wasm.step(PHYS.step);
    fidelity.push({
      scenario: 'Stretch (+13,+12cm) & Release',
      engine: 'WASM XPBD',
      config: 'mu=1200 K=65000, 1/240 × 3 iters',
      phase: 'peak stretch (t=0.75s)',
      metrics: measureTetMesh(wasm.x, wasm.velocity, arrays),
    });
    wasm.grab = null;
    for (let s = 0; s < 240; s++) wasm.step(PHYS.step);
    fidelity.push({
      scenario: 'Stretch (+13,+12cm) & Release',
      engine: 'WASM XPBD',
      config: 'mu=1200 K=65000, 1/240 × 3 iters',
      phase: 'recovered (t=1.75s)',
      metrics: measureTetMesh(wasm.x, wasm.velocity, arrays),
    });
    wasm.surface.geometry.dispose();
  }

  for (const c of [
    { label: 'Matched Jelly (mu=1200 K=65000), 1/240 × 5 iters', mat: matchedMat, stiffness: 90 },
    { label: 'NeDO Preset jelly (E=30k nu=0.44), 1/240 × 5 iters', mat: { ...SoftBodyPresets.jelly, dampingRate: 3 }, stiffness: 90 },
  ]) {
    const world = await createWorld({
      device,
      precision: 'auto',
      gravity: [0, -PHYS.gravity, 0],
      fixedDt: PHYS.step,
      solverIterations: 5,
      contact: { selfContact: true, dat: true },
    });
    world.addCollider({ type: 'plane', normal: [0, 1, 0], offset: PHYS.floor, friction: PHYS.dynamicFriction });
    const body = world.addSoftBody({
      positions: arrays.restPositions,
      tetrahedra: arrays.tets,
      tetDensity: arrays.tetDensity,
      tetStiffnessScale: arrays.tetStiffnessScale,
      material: c.mat,
    });
    world.step(60);
    const crownStart = [
      arrays.restPositions[arrays.crownVertex * 3] + 0.13,
      arrays.restPositions[arrays.crownVertex * 3 + 1] + 0.12,
      arrays.restPositions[arrays.crownVertex * 3 + 2],
    ];
    const grab = body.grab(arrays.crownVertex, crownStart, c.stiffness);
    world.step(180);
    const stretchPos = await body.readPositions();
    const stretchVel = await body.readVelocities();
    fidelity.push({
      scenario: 'Stretch (+13,+12cm) & Release',
      engine: 'NeDO WebGPU',
      config: c.label,
      phase: 'peak stretch (t=0.75s)',
      metrics: measureTetMesh(stretchPos, stretchVel, arrays),
    });
    grab.release();
    world.step(240);
    const recPos = await body.readPositions();
    const recVel = await body.readVelocities();
    fidelity.push({
      scenario: 'Stretch (+13,+12cm) & Release',
      engine: 'NeDO WebGPU',
      config: c.label,
      phase: 'recovered (t=1.75s)',
      metrics: measureTetMesh(recPos, recVel, arrays),
    });
    world.dispose();
  }

  // Test C: Violent 2-Grab Shake
  {
    const wasm = new SoftBody(cloneCageForWasm(cage));
    for (let s = 0; s < 60; s++) wasm.step(PHYS.step);
    const pL = new THREE.Vector3().fromArray(wasm.x, arrays.leftVertex * 3);
    const pR = new THREE.Vector3().fromArray(wasm.x, arrays.rightVertex * 3);
    wasm.grabs = [
      { weights: [[arrays.leftVertex, 1]], point: pL.clone(), target: pL.clone(), lambda: new Float64Array(3) },
      { weights: [[arrays.rightVertex, 1]], point: pR.clone(), target: pR.clone(), lambda: new Float64Array(3) },
    ];
    let worstPeakJ = Infinity;
    let peakInv = 0;
    for (let frame = 0; frame < 60; frame++) {
      const t = frame / 60;
      wasm.grabs[0].target.set(-0.04 + 0.08 * Math.sin(t * 35), 0.06 + 0.06 * Math.cos(t * 29), 0.03 * Math.sin(t * 21));
      wasm.grabs[1].target.set(0.04 - 0.08 * Math.sin(t * 35), 0.06 - 0.05 * Math.cos(t * 29), -0.03 * Math.sin(t * 21));
      for (let s = 0; s < 4; s++) wasm.step(PHYS.step);
      const m = measureTetMesh(wasm.x, wasm.velocity, arrays);
      if (m.minJacobian < worstPeakJ) worstPeakJ = m.minJacobian;
      if (m.invertedTets > peakInv) peakInv = m.invertedTets;
    }
    const peakMetrics = measureTetMesh(wasm.x, wasm.velocity, arrays);
    peakMetrics.minJacobian = worstPeakJ;
    peakMetrics.invertedTets = peakInv;
    fidelity.push({
      scenario: 'Violent 2-Grab Shake (1.0s)',
      engine: 'WASM XPBD',
      config: 'mu=1200 K=65000, 1/240 × 3 iters',
      phase: 'end of shake (worst J)',
      metrics: peakMetrics,
    });
    wasm.grabs = [];
    for (let s = 0; s < 240; s++) wasm.step(PHYS.step);
    fidelity.push({
      scenario: 'Violent 2-Grab Shake (1.0s)',
      engine: 'WASM XPBD',
      config: 'mu=1200 K=65000, 1/240 × 3 iters',
      phase: 'recovered (t=2.0s)',
      metrics: measureTetMesh(wasm.x, wasm.velocity, arrays),
    });
    wasm.surface.geometry.dispose();
  }

  for (const c of [
    { label: 'Matched Jelly (k=28 ~2.8N cap), 1/240 × 5i', mat: { ...matchedMat, dampingRate: 0.5 }, dt: 1 / 240, iters: 5, stepsPerFrame: 4, stiffness: 28 },
    { label: 'Matched Jelly (k=90 uncapped), 1/240 × 5i', mat: { ...matchedMat, dampingRate: 0.5 }, dt: 1 / 240, iters: 5, stepsPerFrame: 4, stiffness: 90 },
    { label: 'Matched Jelly (k=28), 1/120 × 5i', mat: { ...matchedMat, dampingRate: 0.5 }, dt: 1 / 120, iters: 5, stepsPerFrame: 2, stiffness: 28 },
    { label: 'Matched Jelly (k=28), 1/60 × 5i', mat: { ...matchedMat, dampingRate: 0.5 }, dt: 1 / 60, iters: 5, stepsPerFrame: 1, stiffness: 28 },
    { label: 'NeDO Preset jelly (k=28), 1/240 × 5i', mat: SoftBodyPresets.jelly, dt: 1 / 240, iters: 5, stepsPerFrame: 4, stiffness: 28 },
  ]) {
    const world = await createWorld({
      device,
      precision: 'auto',
      gravity: [0, -PHYS.gravity, 0],
      fixedDt: c.dt,
      solverIterations: c.iters,
      contact: { selfContact: true, dat: true },
    });
    world.addCollider({ type: 'plane', normal: [0, 1, 0], offset: PHYS.floor, friction: PHYS.dynamicFriction });
    const body = world.addSoftBody({
      positions: arrays.restPositions,
      tetrahedra: arrays.tets,
      tetDensity: arrays.tetDensity,
      tetStiffnessScale: arrays.tetStiffnessScale,
      material: c.mat,
    });
    world.step(Math.round(0.25 / c.dt));
    const gL = body.grab(arrays.leftVertex, [-0.04, 0.06, 0], c.stiffness);
    const gR = body.grab(arrays.rightVertex, [0.04, 0.06, 0], c.stiffness);
    for (let frame = 0; frame < 60; frame++) {
      const t = frame / 60;
      gL.setTarget([-0.04 + 0.08 * Math.sin(t * 35), 0.06 + 0.06 * Math.cos(t * 29), 0.03 * Math.sin(t * 21)]);
      gR.setTarget([0.04 - 0.08 * Math.sin(t * 35), 0.06 - 0.05 * Math.cos(t * 29), -0.03 * Math.sin(t * 21)]);
      world.step(c.stepsPerFrame);
    }
    const shakePos = await body.readPositions();
    const shakeVel = await body.readVelocities();
    fidelity.push({
      scenario: 'Violent 2-Grab Shake (1.0s)',
      engine: 'NeDO WebGPU',
      config: c.label,
      phase: 'end of shake (t=1.0s)',
      metrics: measureTetMesh(shakePos, shakeVel, arrays),
    });
    gL.release();
    gR.release();
    world.step(Math.round(1.0 / c.dt));
    const recPos = await body.readPositions();
    const recVel = await body.readVelocities();
    fidelity.push({
      scenario: 'Violent 2-Grab Shake (1.0s)',
      engine: 'NeDO WebGPU',
      config: c.label,
      phase: 'recovered (t=2.0s)',
      metrics: measureTetMesh(recPos, recVel, arrays),
    });
    world.dispose();
  }

  return {
    timestamp: new Date().toISOString(),
    capabilities,
    meshStats: {
      cageNodes: arrays.restPositions.length / 3,
      cageTets: arrays.tets.length / 4,
      surfaceVertices: cage.surface.positions.length / 3,
      surfaceTriangles: cage.surface.indices.length / 3,
      contactBindings: cage.contactBindings.length,
    },
    initMs: {
      wasmNewSoftBody: wasmInitMs,
      nedoCreateWorldAndFirstStep: nedoInitMs,
    },
    skinningMs: {
      wasmUpdateSurfaceCpu: statsSummary(wasmSkinCpuSamples),
      wasmUpdateSurfacePlusRender: statsSummary(wasmSkinRenderSamples),
      nedoGpuSkinCpu: statsSummary(nedoSkinCpuSamples),
      nedoGpuSkinGpuWait: statsSummary(nedoSkinGpuSamples),
      nedoGpuSkinPlusRender: statsSummary(nedoSkinRenderSamples),
      bindingMode: skinBindingMode,
    },
    readbackMs: {
      cage980NodesReadPositions: statsSummary(readbackSamples),
    },
    throughput,
    scaling,
    fidelity,
  };
}

function renderReportHtml(report) {
  const cap = report.capabilities;
  const gpuDesc = cap.adapterInfo
    ? `${cap.adapterInfo.vendor} / ${cap.adapterInfo.architecture} (${cap.adapterInfo.description || cap.adapterInfo.device})`
    : 'WebGPU adapter';

  const throughputRows = report.throughput.map(r => `
    <tr>
      <td>${r.name}</td>
      <td>${r.engine} (${r.precision})</td>
      <td>${r.substepsPerFrame} × ${r.fixedDt} (${r.iterations}i)</td>
      <td>${r.cpuMs.mean.toFixed(2)} / ${r.cpuMs.p95.toFixed(2)}</td>
      <td><b>${r.gpuWaitMs.mean.toFixed(2)}</b> / ${r.gpuWaitMs.p95.toFixed(2)}</td>
      <td><b>${r.fullFrameMs.mean.toFixed(2)}</b> / ${r.fullFrameMs.p95.toFixed(2)}</td>
    </tr>
  `).join('');

  const scalingRows = report.scaling.map(s => `
    <tr>
      <td>${s.bodies}</td>
      <td>${s.totalNodes.toLocaleString()} / ${s.totalTets.toLocaleString()}</td>
      <td>${s.wasmCpuMs.toFixed(2)} ms (${s.wasmFullFrameMs.toFixed(2)} full)</td>
      <td>${s.nedoNoContactGpuMs.toFixed(2)} ms (cpu ${s.nedoNoContactCpuMs.toFixed(2)})</td>
      <td>${s.nedoContactGpuMs.toFixed(2)} ms (cpu ${s.nedoContactCpuMs.toFixed(2)})</td>
    </tr>
  `).join('');

  const fidelityRows = report.fidelity.map(f => {
    const m = f.metrics;
    return `
      <tr>
        <td>${f.scenario}</td>
        <td>${f.engine}</td>
        <td>${f.config}</td>
        <td>${f.phase}</td>
        <td>${(m.height * 100).toFixed(2)} cm</td>
        <td>${m.volumeRatio.toFixed(4)}</td>
        <td>${Number.isFinite(m.minJacobian) ? m.minJacobian.toFixed(3) : 'NaN'}</td>
        <td>${m.invertedTets}</td>
        <td>${(m.rmsVelocity * 1000).toFixed(2)} mm/s</td>
        <td>${m.finite ? 'OK' : 'FAIL'}</td>
      </tr>
    `;
  }).join('');

  return `
    <div class="summary-bar">
      <b>Hardware:</b> ${gpuDesc} | <b>shader-f16:</b> ${cap.shaderF16} |
      <b>Mesh:</b> ${report.meshStats.cageNodes} nodes, ${report.meshStats.cageTets} tets, ${report.meshStats.surfaceVertices.toLocaleString()} surface verts |
      <b>Init:</b> WASM ${report.initMs.wasmNewSoftBody} ms vs NeDO ${report.initMs.nedoCreateWorldAndFirstStep} ms |
      <b>Skinning (72k):</b> WASM ${report.skinningMs.wasmUpdateSurfaceCpu.mean} ms CPU (${report.skinningMs.wasmUpdateSurfacePlusRender.mean} ms +render) vs NeDO ${report.skinningMs.nedoGpuSkinGpuWait.mean} ms GPU (${report.skinningMs.nedoGpuSkinPlusRender.mean} ms +render, mode=${report.skinningMs.bindingMode}) |
      <b>980-node Readback:</b> ${report.readbackMs.cage980NodesReadPositions.mean} ms
    </div>
    <h3>60 Hz Frame Throughput (mean / p95 ms)</h3>
    <table>
      <thead><tr><th>Configuration</th><th>Engine</th><th>Step</th><th>CPU ms</th><th>Physics Wait ms</th><th>Full Frame + Render ms</th></tr></thead>
      <tbody>${throughputRows}</tbody>
    </table>
    <h3>Multi-Body Scaling (4 substeps @ 1/240s + 72k skinning per body)</h3>
    <table>
      <thead><tr><th>Bodies</th><th>Nodes / Tets</th><th>WASM XPBD</th><th>NeDO (No Self-Contact)</th><th>NeDO (Self-Contact+DAT)</th></tr></thead>
      <tbody>${scalingRows}</tbody>
    </table>
    <h3>Physics Fidelity & Stability (Jelly Baby Cage)</h3>
    <table>
      <thead><tr><th>Scenario</th><th>Engine</th><th>Config</th><th>Phase</th><th>Height</th><th>Vol Ratio</th><th>Min J</th><th>Inv Tets</th><th>RMS Vel</th><th>Finite</th></tr></thead>
      <tbody>${fidelityRows}</tbody>
    </table>
  `;
}

async function main() {
  const statusEl = document.querySelector('#status');
  const reportEl = document.querySelector('#report');
  const viewportEl = document.querySelector('#viewport');
  const setStatus = msg => {
    statusEl.textContent = msg;
    window.__BENCH_STATUS__ = msg;
  };

  let fatalError = null;
  const fail = err => {
    fatalError = err;
    setStatus(`FATAL: ${err instanceof Error ? err.message : String(err)}`);
    console.error(err);
  };

  try {
    setStatus('Initializing WebGPURenderer...');
    const renderer = new THREE.WebGPURenderer({ antialias: true });
    const defaultDeviceLost = renderer.onDeviceLost;
    renderer.onDeviceLost = info => {
      defaultDeviceLost?.(info);
      fail(new Error(`WebGPU device lost: ${info.message}`));
    };
    await renderer.init();
    const device = getWebGPUDevice(renderer);
    if (!device) throw new Error('WebGPU device unavailable on WebGPURenderer');
    device.addEventListener('uncapturederror', event => {
      fail(event.error);
    });

    viewportEl.appendChild(renderer.domElement);

    const liveScene = buildBenchScene();
    const liveCamera = new THREE.PerspectiveCamera(32, 16 / 9, 0.001, 20);
    liveCamera.position.set(0, 0.085, 0.27);
    liveCamera.lookAt(0, 0.036, 0);
    applyCanvasSize(renderer, viewportEl, liveCamera);
    window.addEventListener('resize', () => applyCanvasSize(renderer, viewportEl, liveCamera));

    setStatus('Loading Jelly Baby cage asset...');
    const cage = await loadBabyCage();
    const arrays = buildNedoCageArrays(cage);

    const report = await runBenchmarkSuite(renderer, device, cage, arrays, setStatus);
    if (fatalError) return;
    window.__BENCH_RESULTS__ = report;
    reportEl.innerHTML = renderReportHtml(report);
    const pre = document.createElement('pre');
    pre.id = 'results-json';
    pre.style.display = 'none';
    pre.textContent = JSON.stringify(report);
    reportEl.appendChild(pre);
    setStatus('Benchmark complete! Running live side-by-side comparison (Left: WASM XPBD | Right: NeDO WebGPU)');

    const wasmBody = new SoftBody(cloneCageForWasm(cage));
    const wasmMesh = new THREE.Mesh(wasmBody.surface.geometry, makeJellyMaterial('#84cc16'));
    wasmMesh.position.x = -0.055;
    wasmMesh.frustumCulled = false;
    liveScene.add(wasmMesh);

    let materialMode = 'matched';
    let nedoWorld = null;
    let nedoBody = null;
    let nedoBinding = null;
    const nedoMesh = createVisualMeshFromCage(cage, makeJellyMaterial('#38bdf8'));
    nedoMesh.position.x = 0.055;
    liveScene.add(nedoMesh);

    renderer.render(liveScene, liveCamera);
    await waitGpu(device);

    const rebuildNedoLive = async () => {
      nedoBinding?.dispose();
      nedoWorld?.dispose();
      nedoWorld = await createWorld({
        device,
        precision: 'auto',
        gravity: [0, -PHYS.gravity, 0],
        fixedDt: PHYS.step,
        solverIterations: 5,
        contact: { selfContact: true, dat: true },
      });
      nedoWorld.addCollider({ type: 'plane', normal: [0, 1, 0], offset: PHYS.floor, friction: PHYS.dynamicFriction });
      nedoBody = nedoWorld.addSoftBody({
        positions: arrays.restPositions,
        tetrahedra: arrays.tets,
        tetDensity: arrays.tetDensity,
        tetStiffnessScale: arrays.tetStiffnessScale,
        material: materialMode === 'matched'
          ? { ...jellyMatchedMaterial(), dampingRate: 0.5 }
          : SoftBodyPresets.jelly,
      });
      nedoBinding = createThreeBinding({ renderer, world: nedoWorld, body: nedoBody, mesh: nedoMesh, embedding: arrays.embedding });
    };
    await rebuildNedoLive();

    let scenario = 'drop';
    let scenarioTime = 0;
    let nedoGrabA = null;
    let nedoGrabB = null;

    const releaseLiveGrabs = () => {
      wasmBody.grabs = [];
      nedoGrabA?.release();
      nedoGrabA = null;
      nedoGrabB?.release();
      nedoGrabB = null;
    };

    const startScenario = next => {
      releaseLiveGrabs();
      scenario = next;
      scenarioTime = 0;
      wasmBody.reset();
      if (next === 'drop') {
        for (let i = 1; i < wasmBody.x.length; i += 3) {
          wasmBody.x[i] += 0.04;
          wasmBody.previous[i] += 0.04;
        }
        nedoBody?.reset(offsetPositions(arrays.restPositions, 0, 0.04, 0));
      } else {
        nedoBody?.reset(arrays.restPositions);
      }
      if (next === 'stretch' && nedoBody) {
        const p = new THREE.Vector3().fromArray(wasmBody.x, arrays.crownVertex * 3);
        const target = p.clone().add(new THREE.Vector3(0.06, 0.08, 0));
        wasmBody.grab = {
          weights: [[arrays.crownVertex, 1]],
          point: p.clone(),
          target,
          lambda: new Float64Array(3),
        };
        nedoGrabA = nedoBody.grab(arrays.crownVertex, [target.x, target.y, target.z], 35);
      } else if (next === 'shake' && nedoBody) {
        const pL = new THREE.Vector3().fromArray(wasmBody.x, arrays.leftVertex * 3);
        const pR = new THREE.Vector3().fromArray(wasmBody.x, arrays.rightVertex * 3);
        wasmBody.grabs = [
          { weights: [[arrays.leftVertex, 1]], point: pL.clone(), target: pL.clone(), lambda: new Float64Array(3) },
          { weights: [[arrays.rightVertex, 1]], point: pR.clone(), target: pR.clone(), lambda: new Float64Array(3) },
        ];
        nedoGrabA = nedoBody.grab(arrays.leftVertex, [pL.x, pL.y, pL.z], 28);
        nedoGrabB = nedoBody.grab(arrays.rightVertex, [pR.x, pR.y, pR.z], 28);
      }
    };

    window.__SET_SCENARIO__ = startScenario;
    window.__SET_MATERIAL__ = mode => {
      materialMode = mode;
      void rebuildNedoLive().then(() => startScenario(scenario));
    };

    document.querySelectorAll('[data-scenario]').forEach(btn => {
      btn.addEventListener('click', () => startScenario(btn.dataset.scenario));
    });
    document.querySelectorAll('[data-material]').forEach(btn => {
      btn.addEventListener('click', () => {
        materialMode = btn.dataset.material;
        void rebuildNedoLive().then(() => startScenario(scenario));
      });
    });

    startScenario('drop');

    let lastTime = performance.now();
    let accum = 0;
    renderer.setAnimationLoop(now => {
      if (fatalError) return;
      const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;
      scenarioTime += dt;
      accum += dt;
      let steps = 0;
      while (accum >= PHYS.step && steps < 12) {
        accum -= PHYS.step;
        steps++;
      }
      if (scenario === 'stretch' && scenarioTime > 1.5) {
        releaseLiveGrabs();
      } else if (scenario === 'shake') {
        if (scenarioTime < 1.5 && wasmBody.grabs.length === 2 && nedoGrabA && nedoGrabB) {
          const t = scenarioTime;
          const lx = -0.035 + 0.055 * Math.sin(t * 28);
          const ly = 0.055 + 0.045 * Math.cos(t * 23);
          const lz = 0.02 * Math.sin(t * 17);
          const rx = 0.035 - 0.055 * Math.sin(t * 28);
          const ry = 0.055 - 0.035 * Math.cos(t * 23);
          const rz = -0.02 * Math.sin(t * 17);
          wasmBody.grabs[0].target.set(lx, ly, lz);
          wasmBody.grabs[1].target.set(rx, ry, rz);
          nedoGrabA.setTarget([lx, ly, lz]);
          nedoGrabB.setTarget([rx, ry, rz]);
        } else if (scenarioTime >= 1.5) {
          releaseLiveGrabs();
        }
      }

      if (steps > 0) {
        for (let s = 0; s < steps; s++) wasmBody.step(PHYS.step);
        if (wasmBody.surfaceDirty) wasmBody.updateSurface();
        nedoWorld?.step(steps);
        nedoBinding?.update();
      }
      renderer.render(liveScene, liveCamera);
    });
  } catch (err) {
    fail(err);
  }
}

void main();
