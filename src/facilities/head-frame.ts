import { Matrix4, Quaternion, Vector3 } from 'three/webgpu';
import type { SoftBody } from '../physics/soft-body.js';

type HeadBinding={ids:Uint32Array;weights:Float64Array};

/** Surface vertices (indices into `body.surface.positions`) that define a head frame. */
export type HeadFrameVertices={crown:number;front:number;back:number;left:number;right:number};

/**
 * A live local frame on a soft body's head, for anything worn on it. Five surface
 * bindings (crown, front, back, left, right) are sampled from the solver's nodes: the
 * frame's origin is the crown, X runs left to right, Z back to front and Y is their
 * normal, turned toward the crown. It follows translation, deformation and full tilt.
 */
export class HeadFrame {
  readonly origin=new Vector3();
  readonly xAxis=new Vector3();
  readonly yAxis=new Vector3();
  readonly zAxis=new Vector3();
  readonly quaternion=new Quaternion();
  private readonly body:SoftBody;
  private readonly bindings:{crown:HeadBinding;front:HeadBinding;back:HeadBinding;left:HeadBinding;right:HeadBinding};
  private readonly front=new Vector3();
  private readonly back=new Vector3();
  private readonly left=new Vector3();
  private readonly right=new Vector3();
  private readonly planeCenter=new Vector3();
  private readonly crownOffset=new Vector3();
  private readonly basis=new Matrix4();

  constructor(body:SoftBody,vertices:HeadFrameVertices) {
    this.body=body;
    this.bindings={
      crown:this.capture(vertices.crown),front:this.capture(vertices.front),back:this.capture(vertices.back),
      left:this.capture(vertices.left),right:this.capture(vertices.right),
    };
  }

  /** The surface vertex nearest `target` among those `accept` admits, or -1. */
  static findSurfaceVertex(positions:Float32Array,target:Vector3,accept:(x:number,y:number,z:number)=>boolean) {
    let vertex=-1,best=Infinity;
    for(let i=0;i<positions.length;i+=3) {
      const x=positions[i],y=positions[i+1],z=positions[i+2];
      if(!accept(x,y,z))continue;
      const score=(x-target.x)**2+(y-target.y)**2+(z-target.z)**2;
      if(score<best){best=score;vertex=i/3;}
    }
    return vertex;
  }

  get crownVertex() {return this.bindings.crown.ids[0];}

  /** The crown point alone, from the live nodes. */
  crown(out:Vector3) {return this.sample(this.bindings.crown,out,this.body.x);}

  /** Sample the frame from the live nodes (or the rest nodes) into origin, axes and quaternion. */
  update(nodes:ArrayLike<number>=this.body.x) {
    const b=this.bindings;
    this.sample(b.crown,this.origin,nodes);
    this.sample(b.front,this.front,nodes);this.sample(b.back,this.back,nodes);
    this.sample(b.left,this.left,nodes);this.sample(b.right,this.right,nodes);
    this.planeCenter.copy(this.front).add(this.back).add(this.left).add(this.right).multiplyScalar(.25);

    this.xAxis.copy(this.right).sub(this.left);
    if(this.xAxis.lengthSq()<1e-10)this.xAxis.set(1,0,0); else this.xAxis.normalize();

    this.zAxis.copy(this.front).sub(this.back);
    this.zAxis.addScaledVector(this.xAxis,-this.zAxis.dot(this.xAxis));
    if(this.zAxis.lengthSq()<1e-10)this.zAxis.set(0,0,1); else this.zAxis.normalize();

    this.yAxis.crossVectors(this.zAxis,this.xAxis);
    if(this.yAxis.lengthSq()<1e-10)this.yAxis.set(0,1,0); else this.yAxis.normalize();

    this.crownOffset.copy(this.origin).sub(this.planeCenter);
    if(this.yAxis.dot(this.crownOffset)<0){this.yAxis.negate();this.zAxis.negate();}
    this.zAxis.crossVectors(this.xAxis,this.yAxis).normalize();

    this.basis.makeBasis(this.xAxis,this.yAxis,this.zAxis);
    this.quaternion.setFromRotationMatrix(this.basis);
    return this;
  }

  /** Express a point given in the body's rest space as an offset in the rest head frame. */
  restOffset(point:Vector3,out=new Vector3()) {
    this.update(this.body.rest);
    out.copy(point).sub(this.origin);
    out.set(out.dot(this.xAxis),out.dot(this.yAxis),out.dot(this.zAxis));
    this.update();
    return out;
  }

  /** The rest head frame's orientation, so a rest-space pose can be carried by the live one. */
  restQuaternion(out=new Quaternion()) {
    out.copy(this.update(this.body.rest).quaternion);
    this.update();
    return out;
  }

  /** origin + x·X + y·Y + z·Z for a frame-local offset, from the last update. */
  place(offset:Vector3,out:Vector3) {
    return out.copy(this.origin).addScaledVector(this.xAxis,offset.x).addScaledVector(this.yAxis,offset.y).addScaledVector(this.zAxis,offset.z);
  }

  private capture(vertex:number):HeadBinding {
    if(vertex<0)throw new Error('Unable to find a head anchor on the character surface');
    const ids=new Uint32Array(4),weights=new Float64Array(4),offset=vertex*4;
    for(let k=0;k<4;k++) {
      ids[k]=this.body.surface.bindingIds[offset+k];
      weights[k]=this.body.surface.bindingWeights[offset+k];
    }
    return {ids,weights};
  }

  private sample(binding:HeadBinding,out:Vector3,nodes:ArrayLike<number>) {
    let px=0,py=0,pz=0;
    for(let k=0;k<4;k++) {
      const id=binding.ids[k],weight=binding.weights[k],offset=id*3;
      px+=nodes[offset]*weight;py+=nodes[offset+1]*weight;pz+=nodes[offset+2]*weight;
    }
    return out.set(px,py,pz);
  }
}
