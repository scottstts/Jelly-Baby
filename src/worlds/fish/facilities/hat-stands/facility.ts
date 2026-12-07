import { Box3, Quaternion, Vector3, type Group } from 'three/webgpu';
import type { Facility } from '../../../../facilities/manager.ts';
import type { FacilityShadows } from '../../../../facilities/shadows.ts';
import { FacilityCollision } from '../../../../facilities/collision.ts';
import type { SoftBody } from '../../../../physics/soft-body.js';
import { FISH_HATS, type FishHatIndex, type HatBuild } from '../../../../graphics/hats/catalog.ts';
import { HatMotion } from '../../../../graphics/hats/hat-motion.ts';
import { settleStrandBatch } from '../../../../graphics/hats/kit/strands.ts';
import { HatStandsPhysics } from './physics.ts';
import { HatStands } from './graphics.ts';

/**
 * Worn hats travel with her, so their shadow envelope is her usual play area (spawn, the
 * rice table and the stands) rather than the stands alone.
 */
const PLAY_ENVELOPE=new Box3(new Vector3(-.2,0,-.12),new Vector3(.38,.17,.14));

/**
 * The fish world's hat stands: three hats, each on its own stand on the floor, worn with
 * the jelly's rules (Wear / Swap to / Take off). It never owns the body.
 */
export class HatStandsFacility implements Facility {
  readonly id='hat-stands';
  readonly label='Hats';
  readonly physics:HatStandsPhysics;
  readonly visual:HatStands;
  readonly collision:FacilityCollision;
  private readonly room:Group;
  private readonly motions:HatMotion[];
  private readonly position=new Vector3();
  private readonly orientation=new Quaternion();

  constructor(room:Group,body:SoftBody,shadows:FacilityShadows,hats:readonly HatBuild[]) {
    this.room=room;
    this.physics=new HatStandsPhysics(body);
    this.visual=new HatStands(hats);
    this.collision=new FacilityCollision(body);this.collision.registerBoxes(this.visual.collisionBoxes);
    room.add(this.visual.group);
    shadows.add(this.visual.group,PLAY_ENVELOPE.clone().union(this.visual.bounds));
    this.motions=hats.map(hat=>new HatMotion(hat));
    settleStrandBatch(this.motions.map((motion,i)=>({systems:motion.prepareSettle(),steps:FISH_HATS[i].settleSteps})));
  }

  get active() {return false;}
  get interactionDistance() {return this.physics.interactionDistance;}

  get action() {
    const worn=this.physics.wornIndex;
    if(worn!==null) {
      const swap=this.physics.swapIndex;
      return swap===-1?`Take off ${FISH_HATS[worn].label}`:`Swap to ${FISH_HATS[swap].label}`;
    }
    const index=this.physics.availableIndex;
    return index===-1?'Wear':`Wear ${FISH_HATS[index].label}`;
  }

  get mobileAction() {return this.action;}

  interact() {
    const physics=this.physics;
    if(physics.wornIndex!==null) {
      const swap=physics.swapIndex;
      if(swap!==-1) {
        const previous=physics.swap(swap);
        if(previous===-1)return false;
        this.toStand(previous);this.toHead(swap);return true;
      }
      const index=physics.takeOff();
      if(index===-1)return false;
      this.toStand(index);return true;
    }
    const index=physics.availableIndex;
    if(index===-1||!physics.wear(index))return false;
    this.toHead(index);return true;
  }

  step(h:number) {this.physics.step(h);}
  afterStep() {this.collision.resolveBoxes(this.visual.activeBoxes);}
  warmupCollision() {this.collision.warmupBoxes(this.visual.collisionBoxes);}

  /** Reach, and the worn hat onto her live head frame. */
  update() {
    this.physics.update();
    const index=this.physics.wornIndex;
    if(index===null)return;
    this.physics.wornPlacement(index,this.position,this.orientation);
    this.visual.updateWorn(index,this.position,this.orientation);
  }

  /** Fur and tassels: every frame for the worn hat, briefly after any hat is moved. */
  animate(dt:number) {
    const worn=this.physics.wornIndex;
    this.motions.forEach((motion,i)=>motion.update(dt,i===worn,i===worn?FISH_HATS[i].wornSplay:undefined));
  }

  /** Ordinary locomotion calls this only for its own Space jump. */
  jump() {this.physics.jump();}

  reset() {
    const worn=this.physics.wornIndex;
    this.physics.reset();
    if(worn!==null){this.visual.placeOnStand(worn);this.visual.setWornCollision(null);}
    const toSettle=this.motions.flatMap((motion,i)=>i===worn||motion.isSettling?[{systems:motion.prepareSettle(),steps:FISH_HATS[i].settleSteps}]:[]);
    settleStrandBatch(toSettle);
  }

  dispose() {this.collision.dispose();this.visual.dispose();}

  private toHead(index:FishHatIndex) {
    this.visual.setWorn(index,this.room);this.visual.setWornCollision(index);
    this.physics.wornPlacement(index,this.position,this.orientation);
    this.visual.updateWorn(index,this.position,this.orientation);
    this.motions[index].moved();
  }

  private toStand(index:FishHatIndex) {
    this.visual.placeOnStand(index);this.visual.setWornCollision(this.physics.wornIndex);
    this.motions[index].moved();
  }
}
