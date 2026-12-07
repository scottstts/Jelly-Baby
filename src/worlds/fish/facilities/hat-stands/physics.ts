import { Quaternion, Vector3 } from 'three/webgpu';
import type { SoftBody } from '../../../../physics/soft-body.js';
import { PHYS } from '../../../../physics/constants.js';
import { HeadFrame } from '../../../../facilities/head-frame.ts';
import { FISH_HATS, type FishHatIndex } from '../../../../graphics/hats/catalog.ts';
import { HAT_STANDS } from '../../layout.ts';

/** Apex of the small hop a worn hat makes off her head on an ordinary jump (m). */
const HOP_HEIGHT=.0065;
/** Her contact flag drops between walking steps; the stands only go away after this long. */
const AIRBORNE_GRACE=.35;

/** Her head frame's anchors in her rest space (metres): crown, forehead, nape and temples. */
const CROWN=new Vector3(0,.0726,.002);
const FRONT=new Vector3(0,.06,.031);
const BACK=new Vector3(0,.06,-.016);
const LEFT=new Vector3(-.023,.06,.007);
const RIGHT=new Vector3(.023,.06,.007);
const band=(y:number)=>y>.055&&y<.065;

/**
 * The jelly's wearing rules on the fish: wear the nearest hat at the stands, swap there
 * while wearing one, take it off (back to its stand) away from them, and a small hop off
 * her head on an ordinary jump. Reach is measured to the nearest stand's axis with
 * hysteresis and the rice table's airborne grace, because her contact flag flickers as
 * she walks.
 */
export class HatStandsPhysics {
  readonly body:SoftBody;
  readonly head:HeadFrame;
  wornIndex:FishHatIndex|null=null;
  private readonly seats:Vector3[];
  private readonly restInverse:Quaternion;
  private hopHeight=0;
  private hopVelocity=0;
  private hopActive=false;
  private airborne=0;
  private inReach=false;

  constructor(body:SoftBody) {
    this.body=body;
    const p=body.surface.positions,find=HeadFrame.findSurfaceVertex;
    this.head=new HeadFrame(body,{
      crown:find(p,CROWN,(x,y,z)=>Math.abs(x)<.006&&z>-.004&&z<.008&&y>.068),
      front:find(p,FRONT,(x,y,z)=>band(y)&&z>.02&&Math.abs(x)<.01),
      back:find(p,BACK,(x,y,z)=>band(y)&&z<-.008&&Math.abs(x)<.01),
      left:find(p,LEFT,(x,y,z)=>band(y)&&x<-.015&&Math.abs(z-.007)<.012),
      right:find(p,RIGHT,(x,y,z)=>band(y)&&x>.015&&Math.abs(z-.007)<.012),
    });
    // Each hat's fitted seat, as an offset in her rest head frame. Hats were fitted upright
    // in her rest space, so her rest frame's own lean is undone.
    this.seats=FISH_HATS.map(hat=>this.head.restOffset(new Vector3(...hat.worn)));
    this.restInverse=this.head.restQuaternion().invert();
  }

  private get ready() {return this.inReach&&!this.body.grab&&this.airborne<AIRBORNE_GRACE;}

  /** The nearest hat while bare-headed at the stands, or -1. */
  get availableIndex():FishHatIndex|-1 {return this.wornIndex===null&&this.ready?this.nearestStand(null):-1;}

  /** The nearest other hat while wearing one at the stands, or -1. */
  get swapIndex():FishHatIndex|-1 {return this.wornIndex!==null&&this.ready?this.nearestStand(this.wornIndex):-1;}

  /** The shared manager's distance for the current affordance. */
  get interactionDistance() {
    if(this.body.grab||this.airborne>=AIRBORNE_GRACE)return Infinity;
    if(this.wornIndex!==null) {
      const swap=this.swapIndex;
      if(swap!==-1)return this.distanceToStand(swap);
      // Away from the stands the worn hat can be taken off (it goes home to its stand), but
      // only when nothing else is in reach: the rice table always wins.
      return this.inReach?Infinity:Number.MAX_SAFE_INTEGER;
    }
    const index=this.availableIndex;
    return index===-1?Infinity:this.distanceToStand(index);
  }

  wear(index:FishHatIndex) {
    if(this.availableIndex!==index)return false;
    this.wornIndex=index;this.clearHop();return true;
  }

  swap(index:FishHatIndex):FishHatIndex|-1 {
    if(this.wornIndex===null||this.swapIndex!==index)return -1;
    const previous=this.wornIndex;this.wornIndex=index;this.clearHop();return previous;
  }

  takeOff():FishHatIndex|-1 {
    if(this.wornIndex===null||this.swapIndex!==-1||!Number.isFinite(this.interactionDistance))return -1;
    const index=this.wornIndex;this.wornIndex=null;this.clearHop();return index;
  }

  /** Called only by her ordinary jump, never by a facility. */
  jump() {
    if(this.wornIndex===null||this.hopActive)return;
    this.hopHeight=0;this.hopVelocity=Math.sqrt(2*PHYS.gravity*HOP_HEIGHT);this.hopActive=true;
  }

  step(h:number) {
    this.airborne=this.body.grounded?0:this.airborne+h;
    if(!this.hopActive)return;
    this.hopVelocity-=PHYS.gravity*h;this.hopHeight+=this.hopVelocity*h;
    if(this.hopHeight<=0&&this.hopVelocity<0)this.clearHop();
  }

  /** Settle reach once per frame, so the prompt and the E key always agree. */
  update() {
    let nearest=Infinity;
    for(let i=0;i<FISH_HATS.length;i++)nearest=Math.min(nearest,this.distanceToStand(i as FishHatIndex));
    this.inReach=nearest<=(this.inReach?HAT_STANDS.leave:HAT_STANDS.reach);
  }

  /**
   * The worn hat's world placement: its rest-space seat carried by her live head frame
   * (relative to her rest frame), plus the jump hop.
   */
  wornPlacement(index:FishHatIndex,outPosition:Vector3,outOrientation:Quaternion) {
    const head=this.head.update();
    head.place(this.seats[index],outPosition).addScaledVector(head.yAxis,this.hopHeight);
    outOrientation.copy(head.quaternion).multiply(this.restInverse);
    return outPosition;
  }

  reset() {this.wornIndex=null;this.clearHop();this.airborne=0;this.inReach=false;}

  private clearHop() {this.hopHeight=0;this.hopVelocity=0;this.hopActive=false;}

  private nearestStand(exclude:FishHatIndex|null) {
    let best:FishHatIndex|-1=-1,bestDistance=Infinity;
    for(let i=0;i<FISH_HATS.length;i++) {
      if(i===exclude)continue;
      const distance=this.distanceToStand(i as FishHatIndex);
      if(distance<bestDistance){bestDistance=distance;best=i as FishHatIndex;}
    }
    return best;
  }

  private distanceToStand(index:FishHatIndex) {
    return Math.hypot(this.body.center.x-HAT_STANDS.x[index],this.body.center.z-HAT_STANDS.z);
  }
}
