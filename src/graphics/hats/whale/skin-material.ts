import * as THREE from 'three/webgpu';
import type Node from 'three/src/nodes/core/Node.js';
import { attribute, float, mix, mx_noise_float, positionLocal, smoothstep, vec3 } from 'three/tsl';

/**
 * The whale's cloth under the fur: blue plush, white belly, navy lining, red mouth and
 * pink crinkled tongue, bright blue fin edge and the grey seam. The reference's
 * material, evaluated in hat units (its world space was the hat's own frame).
 */
export function whaleSkinMaterial() {
  const rA = attribute<'vec4'>('regA', 'vec4'), rB = attribute<'vec4'>('regB', 'vec4');
  const material = new THREE.MeshPhysicalNodeMaterial({ roughness: .75 });
  const pw = positionLocal, crinkle = mx_noise_float(pw.mul(vec3(9, 14, 9))).mul(.5).add(.5);
  let col: Node<'vec3'> = vec3(.006, .08, .5);
  col = mix(col, vec3(.72, .7, .73), rA.x);
  col = mix(col, vec3(.004, .022, .13).mul(mx_noise_float(pw.mul(6)).mul(.08).add(.95)), rA.y);
  col = mix(col, mix(vec3(.42, .012, .025), vec3(.62, .03, .05), smoothstep(1.2, 2.8, pw.y)), rA.z);
  col = mix(col, mix(vec3(.92, .24, .27), vec3(.98, .36, .38), crinkle), rA.w);
  col = mix(col, vec3(.012, .13, .7), rB.x);
  col = mix(col, vec3(.6, .58, .6), rB.y);
  material.colorNode = col;
  material.roughnessNode = mix(mix(float(.85), float(.55), rA.y.add(rB.x).min(1)), float(.5), rA.w);
  material.sheenNode = rA.y.mul(.35).add(rB.x.mul(.8)).min(1);
  material.sheenRoughnessNode = float(.4);
  return material;
}
