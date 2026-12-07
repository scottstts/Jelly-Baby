import { Quaternion, Vector3, type ComputeNode } from 'three/webgpu';
import type { HatBuild, Splay } from './kit/hat-build.ts';
import { settleStrandBatch, stepStrandBatch } from './kit/strands.ts';

/** The references' per-step gravity on a strand, in hat units. */
const STRAND_GRAVITY=6e-4;
const GRAVITY=9.81;
/** Head accelerations are smoothed over this long (s); single-frame spikes are noise. */
const ACCEL_SMOOTHING=.05;
/** Effective gravity is limited to this many g, so a teleport cannot fling the coat. */
const MAX_G=3;
/** Seconds the fur and hanging parts keep moving after a hat stops being carried: long enough for a swing to die out at any display refresh rate. */
const SETTLE_SECONDS=2;

/**
 * Drives one hat's fur and hanging parts from how its root actually moves. Strands are
 * simulated in the hat's frame, so carrying the hat needs no re-simulation; what does
 * reach them is the effective gravity there: world gravity less the hat's own
 * acceleration, turned into the hat's frame. A hat that is not carried simulates only
 * until it has settled, then costs nothing.
 */
export class HatMotion {
  private readonly hat:HatBuild;
  private readonly simNodes:ComputeNode[];
  private readonly position=new Vector3();
  private readonly previous=new Vector3();
  private readonly velocity=new Vector3();
  private readonly acceleration=new Vector3();
  private readonly gravity=new Vector3();
  private readonly inverse=new Quaternion();
  private readonly scale=new Vector3();
  private history=0;
  private settling=0;
  private time=0;

  constructor(hat:HatBuild) {
    this.hat=hat;
    this.simNodes=hat.systems.map(system=>system.simNode);
  }

  /** True while this hat still has an active settle timer on its stand. */
  get isSettling() {return this.settling>0;}

  /** Prepare upright rest uniforms/hangers without dispatching GPU work yet (for batched initial settle). */
  prepareSettle(splay?:Splay) {
    this.gravity.set(0,-1,0);this.apply();
    this.hat.settle(this.gravity,splay);
    this.cut();this.settling=0;
    return this.hat.systems;
  }

  /** Lay the coat at rest for an upright hat in one batched compute submit (reset). */
  settle(steps:number,splay?:Splay) {
    const systems=this.prepareSettle(splay);
    settleStrandBatch([{systems,steps}]);
  }

  /** The hat was put somewhere new: forget its motion (and pendulum history) and let it come to rest there. */
  moved() {this.cut();this.hat.cut();this.settling=SETTLE_SECONDS;}

  /**
   * After the hat's world matrix is current. `carried` keeps it simulating every frame;
   * `splay` is passed on to its hanging parts.
   */
  update(dt:number,carried:boolean,splay?:Splay) {
    if(!carried&&this.settling<=0)return;
    if(!carried)this.settling=Math.max(0,this.settling-dt);
    this.time+=dt;
    const root=this.hat.root;
    root.matrixWorld.decompose(this.position,this.inverse,this.scale);
    this.inverse.invert();
    if(dt>0&&this.history>=1) {
      const vx=(this.position.x-this.previous.x)/dt,vy=(this.position.y-this.previous.y)/dt,vz=(this.position.z-this.previous.z)/dt;
      if(this.history>=2) {
        const k=1-Math.exp(-dt/ACCEL_SMOOTHING);
        this.acceleration.x+=((vx-this.velocity.x)/dt-this.acceleration.x)*k;
        this.acceleration.y+=((vy-this.velocity.y)/dt-this.acceleration.y)*k;
        this.acceleration.z+=((vz-this.velocity.z)/dt-this.acceleration.z)*k;
      }
      this.velocity.set(vx,vy,vz);
    }
    this.previous.copy(this.position);this.history=Math.min(2,this.history+1);
    this.gravity.set(0,-1,0).addScaledVector(this.acceleration,-1/GRAVITY);
    if(this.gravity.length()>MAX_G)this.gravity.setLength(MAX_G);
    this.gravity.applyQuaternion(this.inverse);
    this.apply();
    this.hat.update(dt,this.time,this.gravity,splay);
    stepStrandBatch(this.hat.systems,this.simNodes);
  }

  private apply() {
    for(const system of this.hat.systems)system.uniforms.uGravity.value.copy(this.gravity).multiplyScalar(STRAND_GRAVITY);
  }

  private cut() {this.history=0;this.velocity.set(0,0,0);this.acceleration.set(0,0,0);}
}
