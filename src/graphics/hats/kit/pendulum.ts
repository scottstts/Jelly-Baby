import { Vector3, type Object3D } from 'three/webgpu';

const GRAVITY=9.81;
/** Pivot accelerations are smoothed over this long (s), like the hat's own. */
const ACCEL_SMOOTHING=.05;
const MAX_G=3;
/** Integration step (s): the pendulum's period is about half a second. */
const STEP=1/120;

export type PendulumLimits={
  /** Least and greatest swing (rad, about the hat's Z; positive carries the bob toward +X). */
  swing?:readonly [number,number];
  /** Greatest tilt (rad, about the hat's X; positive carries the bob backward). */
  back?:number;
};

/**
 * One hanging part of a hat (a corded pompom) as a damped pendulum in the hat's frame,
 * hinged at `pivot` (hat units). It falls toward the effective gravity at its own pivot:
 * the hat's (world gravity less the root's acceleration, from HatMotion) less the pivot's
 * acceleration about the root, so it also lags and flings out when the head turns.
 * Limits are contacts: the bob stops there and loses its speed into them.
 */
export class Pendulum {
  swing=0;
  tilt=0;
  private swingVelocity=0;
  private tiltVelocity=0;
  private readonly pivot:Vector3;
  private readonly rate:number;
  private readonly damping:number;
  private readonly offset=new Vector3();
  private readonly previous=new Vector3();
  private readonly velocity=new Vector3();
  private readonly acceleration=new Vector3();
  private readonly pull=new Vector3();
  private history=0;

  /** `frequency` in rad/s; `damping` is the fraction of critical (cord and fur drag). */
  constructor(pivot:Vector3,frequency=12,damping=.16) {
    this.pivot=pivot;this.rate=frequency*frequency;this.damping=2*damping*frequency;
  }

  /** `gravity`: effective gravity at the hat's root, in its frame, in g. `root`: world matrix current. */
  update(dt:number,gravity:Vector3,root:Object3D,limits?:PendulumLimits) {
    const m=root.matrixWorld.elements,o=this.offset.copy(this.pivot).transformDirection(root.matrixWorld);
    const scale=Math.hypot(m[0],m[1],m[2]);
    o.multiplyScalar(this.pivot.length()*scale);
    if(dt>0&&this.history>=1) {
      const vx=(o.x-this.previous.x)/dt,vy=(o.y-this.previous.y)/dt,vz=(o.z-this.previous.z)/dt;
      if(this.history>=2) {
        const k=1-Math.exp(-dt/ACCEL_SMOOTHING),a=this.acceleration;
        a.x+=((vx-this.velocity.x)/dt-a.x)*k;a.y+=((vy-this.velocity.y)/dt-a.y)*k;a.z+=((vz-this.velocity.z)/dt-a.z)*k;
      }
      this.velocity.set(vx,vy,vz);
    }
    this.previous.copy(o);this.history=Math.min(2,this.history+1);
    // The pivot's own acceleration, turned into the hat's frame (the matrix's rotation, transposed).
    const a=this.acceleration,g=this.pull;
    g.set(m[0]*a.x+m[1]*a.y+m[2]*a.z,m[4]*a.x+m[5]*a.y+m[6]*a.z,m[8]*a.x+m[9]*a.y+m[10]*a.z).multiplyScalar(-1/(scale*GRAVITY)).add(gravity);
    if(g.length()>MAX_G)g.setLength(MAX_G);
    const steps=Math.max(1,Math.ceil(dt/STEP)),h=dt/steps;
    for(let i=0;i<steps;i++) {
      this.swingVelocity+=(this.rate*(g.x*Math.cos(this.swing)+g.y*Math.sin(this.swing))-this.damping*this.swingVelocity)*h;
      this.tiltVelocity+=(this.rate*(g.y*Math.sin(this.tilt)-g.z*Math.cos(this.tilt))-this.damping*this.tiltVelocity)*h;
      this.swing+=this.swingVelocity*h;this.tilt+=this.tiltVelocity*h;
      if(!limits)continue;
      if(limits.swing) {
        if(this.swing<limits.swing[0]){this.swing=limits.swing[0];this.swingVelocity=Math.max(0,this.swingVelocity);}
        else if(this.swing>limits.swing[1]){this.swing=limits.swing[1];this.swingVelocity=Math.min(0,this.swingVelocity);}
      }
      if(limits.back!==undefined&&this.tilt>limits.back){this.tilt=limits.back;this.tiltVelocity=Math.min(0,this.tiltVelocity);}
    }
  }

  /** Hang at rest under `gravity` (hat frame), within the limits, with no memory of motion. */
  settle(gravity:Vector3,limits?:PendulumLimits) {
    const down=Math.max(1e-3,-gravity.y);
    this.swing=Math.atan2(gravity.x,down);this.tilt=Math.atan2(-gravity.z,down);
    if(limits?.swing)this.swing=Math.min(limits.swing[1],Math.max(limits.swing[0],this.swing));
    if(limits?.back!==undefined)this.tilt=Math.min(limits.back,this.tilt);
    this.swingVelocity=this.tiltVelocity=0;this.cut();
  }

  /** Forget prior pivot motion (on a teleport), keeping the current hang angle and swing. */
  cut() {this.history=0;this.velocity.set(0,0,0);this.acceleration.set(0,0,0);}
}

/**
 * Swing limits of a hanging part on side `sx` (-1 left, +1 right) that may not hang inward
 * of `least` (rad), written into `into`.
 */
export function outward(sx:number,least:number,into:[number,number]=[0,0]):[number,number] {
  if(sx<0){into[0]=-Infinity;into[1]=-least;} else {into[0]=least;into[1]=Infinity;}
  return into;
}
