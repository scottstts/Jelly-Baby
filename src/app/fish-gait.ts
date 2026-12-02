import type { Locomotion } from './locomotion.ts';
import { addPose, type PoseClip } from '../physics/pose-clips.ts';

/** Frames of the authored jump clip: crouch | airborne tuck | landing squash. */
const JUMP_LAUNCH=6,JUMP_LAND=22;
/** The clip's 16 airborne frames cover a longer flight than the solver's hop. */
const JUMP_RATE=1.4;
/** Give the launch impulse this long to break contact before treating ground as a landing. */
const LIFTOFF_GRACE=.12;

/**
 * Turns the signed-off skeletal clips into posture targets for the force rig.
 * The walk is scrubbed by the rig's own stride phase and faded by its gait
 * weight; the jump follows the real flight, holding its tuck until the solver
 * reports a landing instead of trusting clip time.
 */
export class FishGait {
  private readonly out:Float64Array;
  private readonly rest:Float64Array;
  private readonly walk:PoseClip;
  private readonly jumpClip:PoseClip;
  private jumpFrame=-1;
  private sinceLaunch=0;
  private airborne=false;
  constructor(rest:Float64Array,clips:{walk:PoseClip;jump:PoseClip}) {
    this.rest=rest;this.out=new Float64Array(rest.length);this.walk=clips.walk;this.jumpClip=clips.jump;
  }
  /** The solver launches immediately, so the clip's anticipation crouch is skipped. */
  jump() {this.jumpFrame=JUMP_LAUNCH;this.sinceLaunch=0;this.airborne=false;}
  reset() {this.jumpFrame=-1;}
  get inFlight() {return this.jumpFrame>=0&&this.jumpFrame<JUMP_LAND;}
  readonly pose=(rig:Locomotion,h:number)=>{
    if(this.jumpFrame>=0) {
      this.sinceLaunch+=h;
      if(this.jumpFrame<JUMP_LAND) {
        if(!rig.grounded)this.airborne=true;
        const landed=rig.grounded&&(this.airborne||this.sinceLaunch>LIFTOFF_GRACE);
        this.jumpFrame=landed?JUMP_LAND:Math.min(JUMP_LAND-.001,this.jumpFrame+h*this.jumpClip.fps*JUMP_RATE);
      } else {
        this.jumpFrame+=h*this.jumpClip.fps;
        if(this.jumpFrame>=this.jumpClip.frames-1)this.jumpFrame=-1;
      }
    }
    const gait=rig.gait;
    if(gait===0&&this.jumpFrame<0)return this.rest;
    this.out.set(this.rest);
    if(gait>0) {
      const cycle=rig.phase/(Math.PI*2);
      addPose(this.out,this.rest,this.walk,(cycle-Math.floor(cycle))*(this.walk.frames-1),gait);
    }
    if(this.jumpFrame>=0)addPose(this.out,this.rest,this.jumpClip,this.jumpFrame,1);
    return this.out;
  };
}
