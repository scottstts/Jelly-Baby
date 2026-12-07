import * as THREE from 'three/webgpu';
import type { Sculpt } from './form.ts';
import {
  abs, attribute, cos, float, fwidth, max, mix, mx_noise_float, positionLocal, pow, saturate, sin, smoothstep, vec3,
} from 'three/tsl';

/**
 * The lion hood's cloth under the fur: blue and white plush ground, the quilted navy
 * lining and the red satin mouth with its recess shading. The reference's material,
 * evaluated in hat units (its world space was the hat's own frame).
 */
export function lionSkinMaterial(S: Sculpt) {
  const reg = attribute<'vec4'>('region', 'vec4');
  const material = new THREE.MeshPhysicalNodeMaterial({ side: THREE.FrontSide });
  const blueUnder = vec3(.005, .035, .2), whiteUnder = vec3(.3, .29, .31);
  const qAO = mix(float(.5), float(1), pow(attribute<'float'>('quilt', 'float'), float(.7)));
  const pm = positionLocal;
  const upperShade = mix(float(1), float(.6), smoothstep(float(-3.5), float(0), pm.y));
  const lining = vec3(.007, .022, .083).mul(qAO).mul(upperShade).mul(float(.9).add(mx_noise_float(pm.mul(9)).mul(.08)));
  const ang = float(1.05).add(mx_noise_float(pm.mul(.45)).mul(.45));
  const rowC = pm.x.mul(cos(ang)).add(pm.y.mul(sin(ang))).add(mx_noise_float(pm.mul(2.6)).mul(.05)).add(mx_noise_float(pm.mul(7)).mul(.012)).mul(16);
  const rowFade = saturate(float(1).sub(fwidth(rowC).mul(1.6)));
  const rows = sin(rowC.mul(6.2832)).mul(.5).add(.5).mul(rowFade).add(float(.5).mul(float(1).sub(rowFade)));
  const MS = S.P.mouthShape, qx = pm.x.div(MS.xc), q2 = max(float(0), float(1).sub(qx.mul(qx)));
  const dTop = float(MS.yc).add(q2.mul(MS.top)).sub(pm.y), dBot = pm.y.sub(float(MS.yc).sub(pow(q2, float(MS.botPow)).mul(MS.bot)));
  const recess = mix(float(.5), float(1), smoothstep(float(0), float(1.1), dTop))
    .mul(mix(float(.78), float(1), smoothstep(float(0), float(.45), dBot)))
    .mul(mix(float(1), float(.72), smoothstep(float(2.4), float(3.9), abs(pm.x))));
  const mouthCol = vec3(.37, .024, .021).mul(mix(float(.86), float(1.04), rows)).mul(float(.94).add(mx_noise_float(pm.mul(1.3)).mul(.08))).mul(recess);
  let c = mix(blueUnder, whiteUnder, reg.x);
  c = mix(c, lining, reg.y);
  c = mix(c, mouthCol, reg.z);
  material.colorNode = c;
  material.roughnessNode = mix(float(.9), float(.95), reg.y);
  material.specularIntensityNode = mix(mix(float(1), float(.25), reg.y), float(.45), reg.z);
  material.sheenNode = reg.y.mul(.12);
  material.sheenRoughnessNode = float(.35);
  return material;
}
