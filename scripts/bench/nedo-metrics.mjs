import { PHYS } from '../../src/physics/constants.js';

/**
 * Exact Neo-Hookean Lamé parameter match for Jelly Baby's PHYS constants:
 *   W = mu/2 (||F||^2 - 3) + K/2 (J - 1 - mu/K)^2 - mu^2/(2K)
 * With lameShift=false in nedo-web-sim:
 *   mu  = E / (2 (1 + nu))                = PHYS.shear (1200 Pa)
 *   lam = E * nu / ((1 + nu)(1 - 2 nu))   = PHYS.bulk  (65000 Pa)
 */
export function jellyMatchedMaterial() {
  const mu = PHYS.shear;
  const lam = PHYS.bulk;
  const poissonRatio = lam / (2 * (lam + mu));
  const youngModulus = 2 * mu * (1 + poissonRatio);
  return {
    density: PHYS.density,
    youngModulus,
    poissonRatio,
    friction: PHYS.dynamicFriction,
    clothFriction: PHYS.dynamicFriction,
    lameShift: false,
    dampingRate: PHYS.damping,
  };
}

export function tetDet6(pos, i0, i1, i2, i3) {
  const x0 = pos[i0 * 3];
  const y0 = pos[i0 * 3 + 1];
  const z0 = pos[i0 * 3 + 2];
  const ax = pos[i1 * 3] - x0;
  const ay = pos[i1 * 3 + 1] - y0;
  const az = pos[i1 * 3 + 2] - z0;
  const bx = pos[i2 * 3] - x0;
  const by = pos[i2 * 3 + 1] - y0;
  const bz = pos[i2 * 3 + 2] - z0;
  const cx = pos[i3 * 3] - x0;
  const cy = pos[i3 * 3 + 1] - y0;
  const cz = pos[i3 * 3 + 2] - z0;
  return ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
}

export function buildNedoCageArrays(cage) {
  const nodeCount = cage.pos.length / 3;
  const tetCount = cage.tets.length;
  const restPositions = new Float32Array(cage.pos);
  const tets = new Uint32Array(tetCount * 4);
  const tetDensity = new Float32Array(tetCount);
  const tetStiffnessScale = new Float32Array(tetCount);
  const restDet6 = new Float64Array(tetCount);

  for (let t = 0; t < tetCount; t++) {
    const [i0, i1, i2, i3] = cage.tets[t];
    tets[t * 4] = i0;
    tets[t * 4 + 1] = i1;
    tets[t * 4 + 2] = i2;
    tets[t * 4 + 3] = i3;
    const det6 = tetDet6(cage.pos, i0, i1, i2, i3);
    restDet6[t] = det6;
    const geomVol = det6 / 6;
    const scale = Math.max(0.01, cage.volumes[t] / geomVol);
    tetDensity[t] = PHYS.density * scale;
    tetStiffnessScale[t] = scale;
  }

  let crownVertex = 0;
  let leftVertex = 0;
  let rightVertex = 0;
  for (let i = 1; i < nodeCount; i++) {
    const x = cage.pos[i * 3];
    const y = cage.pos[i * 3 + 1];
    if (y > cage.pos[crownVertex * 3 + 1]) crownVertex = i;
    if (y > 0.03 && y < 0.055 && x < cage.pos[leftVertex * 3]) leftVertex = i;
    if (y > 0.03 && y < 0.055 && x > cage.pos[rightVertex * 3]) rightVertex = i;
  }

  return {
    restPositions,
    tets,
    tetDensity,
    tetStiffnessScale,
    restDet6,
    cageVolumes: cage.volumes,
    totalCageVolume: cage.totalVolume,
    embedding: {
      tetIds: new Uint32Array(cage.surface.tetIds),
      weights: new Float32Array(cage.surface.bindingWeights),
      exteriorCount: 0,
    },
    crownVertex,
    leftVertex,
    rightVertex,
  };
}

export function measureTetMesh(positions, velocities, arrays) {
  const nodeCount = positions.length / 3;
  let minY = Infinity;
  let maxY = -Infinity;
  let finite = true;
  let sumV2 = 0;

  for (let i = 0; i < nodeCount; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    const vx = velocities[i * 3];
    const vy = velocities[i * 3 + 1];
    const vz = velocities[i * 3 + 2];
    if (
      !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) ||
      !Number.isFinite(vx) || !Number.isFinite(vy) || !Number.isFinite(vz) ||
      Math.abs(x) > 1e4 || Math.abs(y) > 1e4 || Math.abs(z) > 1e4
    ) {
      finite = false;
    }
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    sumV2 += vx * vx + vy * vy + vz * vz;
  }

  let minJacobian = Infinity;
  let invertedTets = 0;
  let weightedVol = 0;
  const tetCount = arrays.restDet6.length;
  const tets = arrays.tets;
  for (let t = 0; t < tetCount; t++) {
    const det = tetDet6(positions, tets[t * 4], tets[t * 4 + 1], tets[t * 4 + 2], tets[t * 4 + 3]);
    const J = det / arrays.restDet6[t];
    if (!Number.isFinite(J)) {
      finite = false;
      invertedTets++;
      minJacobian = -Infinity;
      continue;
    }
    if (J < minJacobian) minJacobian = J;
    if (J <= 0) invertedTets++;
    weightedVol += J * arrays.cageVolumes[t];
  }

  return {
    minY,
    maxY,
    height: maxY - minY,
    volumeRatio: weightedVol / arrays.totalCageVolume,
    minJacobian,
    invertedTets,
    rmsVelocity: Math.sqrt(sumV2 / Math.max(1, nodeCount)),
    finite,
  };
}

export function cloneCageForWasm(cage) {
  const surfaceGeometry = cage.surface.geometry.clone();
  const surfacePositions = new Float32Array(cage.surface.positions);
  surfaceGeometry.setAttribute('position', surfaceGeometry.getAttribute('position').clone());
  surfaceGeometry.setAttribute('normal', surfaceGeometry.getAttribute('normal').clone());
  const opticalGeometry = cage.opticalSurface.geometry.clone();
  return {
    ...cage,
    pos: new Float64Array(cage.pos),
    volumes: new Float64Array(cage.volumes),
    surface: {
      ...cage.surface,
      geometry: surfaceGeometry,
      positions: surfacePositions,
    },
    opticalSurface: {
      ...cage.opticalSurface,
      geometry: opticalGeometry,
      positions: new Float32Array(cage.opticalSurface.positions),
    },
  };
}

export function statsSummary(samples) {
  if (samples.length === 0) return { mean: 0, p50: 0, p95: 0, max: 0 };
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);
  return {
    mean: +(sum / sorted.length).toFixed(3),
    p50: +sorted[Math.floor(sorted.length * 0.5)].toFixed(3),
    p95: +sorted[Math.floor(sorted.length * 0.95)].toFixed(3),
    max: +sorted[sorted.length - 1].toFixed(3),
  };
}
