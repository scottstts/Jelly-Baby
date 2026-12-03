import type { Group } from 'three/webgpu';
import type { Facility } from '../../../../facilities/manager.ts';
import type { FacilityShadows } from '../../../../facilities/shadows.ts';
import { FacilityCollision } from '../../../../facilities/collision.ts';
import type { SoftBody } from '../../../../physics/soft-body.js';
import { RICE_BOWLS, RICE_TABLE } from '../../layout.ts';
import { RiceTable } from './graphics.ts';

/** How long one mouthful is chewed. A new bite restarts it. */
export const BITE_SECONDS=2.6;
/**
 * Her contact flag drops between steps of the walk and for a moment on every hop, so the
 * table only goes away after she has been off the floor this long.
 */
const AIRBORNE_GRACE=.35;

/**
 * Press E beside the table to eat a bowl: it vanishes and she chews. When the last
 * bowl's mouthful is finished all four are served again. She keeps walking freely;
 * the table never owns the body.
 */
export class RiceTableFacility implements Facility {
  readonly id='rice-table';
  readonly label='Rice';
  readonly action='Eat Rice';
  readonly mobileAction='Eat Rice';
  readonly visual=new RiceTable();
  readonly collision:FacilityCollision;
  private readonly body:SoftBody;
  private remaining=RICE_BOWLS;
  private chewLeft=0;
  private airborne=0;
  private inReach=false;
  private distance=Infinity;
  /** Called when a mouthful is finished (not when it is interrupted). */
  onFinished:()=>void=()=>{};
  constructor(root:Group,body:SoftBody,shadows:FacilityShadows) {
    this.body=body;
    this.collision=new FacilityCollision(body);this.collision.registerBoxes(this.visual.collisionBoxes);
    root.add(this.visual.group);
    shadows.add(this.visual.group,this.visual.bounds);
  }
  get active() {return false;}
  /** True while a mouthful is being chewed. */
  get chewing() {return this.chewLeft>0;}
  /** Settled once per frame in update(), so the prompt and the E key always agree. */
  get interactionDistance() {
    return this.inReach&&this.remaining>0&&!this.body.grab&&this.airborne<AIRBORNE_GRACE?this.distance:Infinity;
  }
  interact() {
    if(!Number.isFinite(this.interactionDistance))return false;
    this.remaining--;this.visual.setBowls(this.remaining);this.chewLeft=BITE_SECONDS;
    return true;
  }
  step(h:number) {
    this.airborne=this.body.grounded?0:this.airborne+h;
    if(this.chewLeft<=0)return;
    // Being picked up interrupts the meal.
    const interrupted=!!this.body.grab;
    this.chewLeft=interrupted?0:this.chewLeft-h;
    if(this.chewLeft<=0) {
      this.chewLeft=0;
      if(this.remaining===0){this.remaining=RICE_BOWLS;this.visual.setBowls(RICE_BOWLS);}
      if(!interrupted)this.onFinished();
    }
  }
  afterStep() {this.collision.resolveBoxes(this.visual.collisionBoxes);}
  warmupCollision() {this.collision.warmupBoxes(this.visual.collisionBoxes);}
  update() {
    // Distance from the body centre to the tabletop's footprint, in the table's frame.
    const t=RICE_TABLE,c=Math.cos(t.yaw),s=Math.sin(t.yaw);
    const dx=this.body.center.x-t.x,dz=this.body.center.z-t.z;
    const u=Math.max(0,Math.abs(dx*c-dz*s)-t.length/2),v=Math.max(0,Math.abs(dx*s+dz*c)-t.depth/2);
    this.distance=Math.hypot(u,v);
    this.inReach=this.distance<=(this.inReach?t.leave:t.reach);
  }
  reset() {
    this.remaining=RICE_BOWLS;this.chewLeft=0;this.airborne=0;this.inReach=false;this.distance=Infinity;
    this.visual.setBowls(RICE_BOWLS);
  }
  dispose() {this.collision.dispose();this.visual.dispose();}
}
