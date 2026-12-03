import * as THREE from 'three/webgpu';
import { attribute, color, float, mix, smoothstep, texture, uv } from 'three/tsl';
import type Node from 'three/src/nodes/core/Node.js';
import type { SoftBody } from '../../../physics/soft-body.js';
import { FaceExpression } from '../face-expression.ts';
import { createFishFace, type FaceState } from './face.ts';
import { TailSway } from './tail.ts';

/**
 * The outermost head-skin vertices at cheek height on each side, [her left (+X), her right],
 * found once from the rest pose (model units).
 */
function cheekAnchors(geometry:THREE.BufferGeometry):[number,number] {
  const rest=geometry.getAttribute('restPosition'),mask=geometry.getAttribute('faceMask');
  let left=-1,right=-1;
  for(let i=0;i<rest.count;i++) {
    if(mask.getX(i)<.5||rest.getZ(i)<.1||Math.abs(rest.getY(i)-.49)>.03)continue;
    if(left<0||rest.getX(i)>rest.getX(left))left=i;
    if(right<0||rest.getX(i)<rest.getX(right))right=i;
  }
  if(left<0||right<0||left===right)throw new Error('The big fat fish face has no cheek anchors');
  return [left,right];
}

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
  /** The outermost face-skin vertices at cheek height, right then left: her left-right axis. */
  private readonly cheeks:[number,number];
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
    material.positionNode=this.tail.positionNode.add(this.face.positionOffset);
    this.cheeks=cheekAnchors(body.surface.geometry);
    this.material=material;
    this.mesh=new THREE.Mesh(body.surface.geometry,material);
    this.mesh.frustumCulled=false;this.group.add(this.mesh);
    this.update(0,false,false);
  }
  /**
   * @param delighted holds the laughing face, e.g. for the airborne part of a hop.
   * @param rough the current grab is rough: releasing it sulks instead of laughing.
   * @param eating a mouthful is being chewed.
   */
  update(dt:number,delighted:boolean,rough:boolean,eating=false) {
    const held=this.body.grabs.length>0;
    this.expression.update(dt,held,delighted,false,false,rough,eating);
    this.face.set(this.expression);
    const positions=this.body.surface.positions;
    this.tail.update(dt,positions,!held&&!delighted&&this.body.grounded);
    // The eating cheeks widen along her current left-right axis, measured on the deformed surface.
    const left=this.cheeks[0]*3,right=this.cheeks[1]*3;
    const axis=this.face.lateral.value.set(positions[left]-positions[right],positions[left+1]-positions[right+1],positions[left+2]-positions[right+2]);
    if(axis.lengthSq()>1e-12)axis.normalize();
  }
  /** Hold an explicit expression (authoring tools); gameplay drives the face through update(). */
  pose(state:FaceState) {this.face.set(state);}
  resetFace() {this.expression.reset();this.face.set(this.expression);this.tail.reset();}
  dispose() {this.mesh.geometry.dispose();this.material.dispose();this.map.dispose();}
}
