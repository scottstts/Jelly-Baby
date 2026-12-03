import * as THREE from 'three/webgpu';
import { attribute, color, float, mix, smoothstep, texture, uv } from 'three/tsl';
import type Node from 'three/src/nodes/core/Node.js';
import type { SoftBody } from '../../../physics/soft-body.js';
import { FaceExpression } from '../face-expression.ts';
import { createFishFace, type FaceState } from './face.ts';
import { TailSway } from './tail.ts';

/** Opaque soft-vinyl rendering of the big fat fish over the shared soft-body surface. */
export class Fish {
  readonly mesh:THREE.Mesh;
  readonly group=new THREE.Group();
  private readonly expression=new FaceExpression();
  private readonly face:ReturnType<typeof createFishFace>;
  private readonly material:THREE.MeshPhysicalNodeMaterial;
  private readonly map:THREE.Texture;
  private readonly body:SoftBody;
  private readonly tail:TailSway;
  constructor(body:SoftBody,map:THREE.Texture,tailPivot:number) {
    this.body=body;this.map=map;
    map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=8;
    // The generated shells are open in places; both sides must shade.
    const material=new THREE.MeshPhysicalNodeMaterial({metalness:0,roughness:.5,clearcoat:.22,clearcoatRoughness:.38,side:THREE.DoubleSide});
    // The generated texture's skin is tanner than the reference's porcelain peach. Lift it
    // wherever the texel is skin (warm, bright, neither gold trim nor white cloth) and across
    // the whole head shell, so face, hands and legs keep one complexion.
    const base=texture(map,uv()).rgb as unknown as Node<'vec3'>;
    const skinTexel=smoothstep(.27,.36,base.z.div(base.x.max(1e-4))).mul(smoothstep(.1,.2,base.x.sub(base.z))).mul(smoothstep(.3,.5,base.x));
    const complexion=mix(base,color('#fbdcd3'),skinTexel.max(attribute('faceMask','float')).mul(.62)) as unknown as Node<'vec3'>;
    this.face=createFishFace(complexion);
    material.colorNode=this.face.colorNode;
    material.roughnessNode=mix(float(.5),float(.12),this.face.glossNode);
    material.clearcoatNode=mix(float(.22),float(1),this.face.glossNode);
    this.tail=new TailSway(tailPivot);
    material.positionNode=this.tail.positionNode;
    this.material=material;
    this.mesh=new THREE.Mesh(body.surface.geometry,material);
    this.mesh.frustumCulled=false;this.group.add(this.mesh);
    this.update(0,false,false);
  }
  /**
   * @param delighted holds the laughing face, e.g. for the airborne part of a hop.
   * @param rough the current grab is rough: releasing it sulks instead of laughing.
   */
  update(dt:number,delighted:boolean,rough:boolean) {
    const held=this.body.grabs.length>0;
    this.expression.update(dt,held,delighted,false,false,rough);
    this.face.set(this.expression);
    this.tail.update(dt,this.body.surface.positions,!held&&!delighted&&this.body.grounded);
  }
  /** Hold an explicit expression (authoring tools); gameplay drives the face through update(). */
  pose(state:FaceState) {this.face.set(state);}
  resetFace() {this.expression.reset();this.face.set(this.expression);this.tail.reset();}
  dispose() {this.mesh.geometry.dispose();this.material.dispose();this.map.dispose();}
}
