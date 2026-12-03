import * as THREE from 'three/webgpu';
import { attribute, cos, positionLocal, sin, uniform, vec3 } from 'three/tsl';
import type Node from 'three/src/nodes/core/Node.js';

/** Rest-space point inside the skirt where the tail's sway is rooted (model units). */
const ROOT=new THREE.Vector3(.12,.08,-.15);
/** The sway grows from nothing at the root to full strength this far along the tail. */
const REACH_START=.05,REACH_END=.42;
/** Peak swing of the fluke, radians, and how far the wave lags from root to tip, seconds. */
const SWING=.32,LAG=.3;

/**
 * Per-vertex sway weight for the tail: the mesh component that holds the model's
 * outermost (+X) vertex, which is the fluke, welded by position so UV seams do not split
 * it. Everything else weighs zero.
 */
export function tailRig(rest:Float32Array,indices:Uint32Array) {
  const count=rest.length/3,canonical=new Int32Array(count),seen=new Map<string,number>();
  let tip=0;
  for(let i=0;i<count;i++) {
    const key=`${rest[i*3].toFixed(5)},${rest[i*3+1].toFixed(5)},${rest[i*3+2].toFixed(5)}`;
    let id=seen.get(key);if(id===undefined){id=i;seen.set(key,i);}canonical[i]=id;
    if(rest[i*3]>rest[tip*3])tip=i;
  }
  const parent=Int32Array.from({length:count},(_,i)=>i);
  const find=(a:number)=>{while(parent[a]!==a)a=parent[a]=parent[parent[a]];return a;};
  for(let t=0;t<indices.length;t+=3) {
    const a=find(canonical[indices[t]]);
    parent[find(canonical[indices[t+1]])]=a;parent[find(canonical[indices[t+2]])]=a;
  }
  const tail=find(canonical[tip]),weights=new Float32Array(count);
  let pivot=-1,closest=Infinity;
  for(let i=0;i<count;i++) {
    if(find(canonical[i])!==tail)continue;
    const distance=Math.hypot(rest[i*3]-ROOT.x,rest[i*3+1]-ROOT.y,rest[i*3+2]-ROOT.z);
    weights[i]=THREE.MathUtils.smootherstep(distance,REACH_START,REACH_END);
    if(distance<closest){closest=distance;pivot=i;}
  }
  return {weights,pivot};
}

/**
 * A casual left-right swish of the tail, drawn in the vertex stage: a progressive bend
 * about the vertical through the tail root, with the wave lagging toward the fluke. It
 * only moves what is rendered; the solver, picking and the floor shadow keep the rest
 * shape, which is invisible at this amplitude and keeps a resting body asleep.
 */
export class TailSway {
  readonly positionNode:Node<'vec3'>;
  private readonly pivot=uniform(new THREE.Vector3());
  private readonly time=uniform(0);
  private readonly amplitude=uniform(0);
  private readonly pivotVertex:number;
  private elapsed=Math.random()*40;
  private strength=0;
  constructor(pivotVertex:number) {
    this.pivotVertex=pivotVertex;
    const weight=attribute('tailWeight','float') as unknown as Node<'float'>;
    const t=this.time.sub(weight.mul(LAG));
    // Two incommensurate swishes, so it never reads as a metronome.
    const swing=sin(t.mul(2.8)).mul(.72).add(sin(t.mul(4.7).add(1.3)).mul(.28));
    const angle=this.amplitude.mul(weight).mul(swing);
    const offset=positionLocal.sub(this.pivot),c=cos(angle),s=sin(angle);
    this.positionNode=this.pivot.add(vec3(offset.x.mul(c).add(offset.z.mul(s)),offset.y,offset.z.mul(c).sub(offset.x.mul(s)))) as unknown as Node<'vec3'>;
  }
  /**
   * @param positions the deformed surface, for the root's current position.
   * @param active false while she is held or in the air: the tail settles.
   */
  update(dt:number,positions:ArrayLike<number>,active:boolean) {
    dt=Math.min(.05,Math.max(0,dt));this.elapsed+=dt;
    this.strength+=((active?1:0)-this.strength)*(1-Math.exp(-dt*(active?1.5:6)));
    // A slow, wandering envelope: some stretches lazy, some livelier.
    const e=this.elapsed,envelope=.74+.18*Math.sin(e*.37+1.1)+.08*Math.sin(e*.83);
    this.amplitude.value=SWING*envelope*this.strength;
    this.time.value=e;
    const v=this.pivotVertex*3;
    this.pivot.value.set(positions[v],positions[v+1],positions[v+2]);
  }
  reset() {this.strength=0;this.amplitude.value=0;}
}
