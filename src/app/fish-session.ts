import { Group, type PerspectiveCamera, type Scene, type Vector3, type WebGPURenderer } from 'three/webgpu';
import { SoftBody } from '../physics/soft-body.js';
import { PHYS } from '../physics/constants.js';
import { buildMeshCage, reinforceCage } from '../physics/mesh-cage.ts';
import { bakePoseClips, cageSkinWeights } from '../physics/pose-clips.ts';
import { FISH_HEIGHT, loadFishModel, type FishModel } from '../graphics/character/fish/model.ts';
import { Fish } from '../graphics/character/fish/fish.ts';
import { OpaqueShadow } from '../graphics/character/fish/shadow.ts';
import { HeartPop } from '../graphics/character/fish/heart.ts';
import type { RefractiveLightField } from '../graphics/optics/refractive-light.js';
import { Facilities } from '../facilities/manager.ts';
import type { FacilityShadows } from '../facilities/shadows.ts';
import { RiceTableFacility } from '../worlds/fish/facilities/rice-table/facility.ts';
import { HatStandsFacility } from '../worlds/fish/facilities/hat-stands/facility.ts';
import { buildFishHats, type HatBuild } from '../graphics/hats/catalog.ts';
import { Locomotion } from './locomotion.ts';
import { FishGait } from './fish-gait.ts';
import { GrabRoughness } from './grab-roughness.ts';
import type { Input } from './input.ts';
import type { JellySound } from './sound.ts';
import type { FixedStepper } from './fixed-step.ts';

/** Same lattice pitch as the jelly: comparable node count and solver cost. */
const CAGE_SPACING=.0075;
/** Baby steps: she covers less ground per second and takes more steps doing it. */
const WALK_SPEED_SCALE=.62,WALK_CADENCE_SCALE=1.25;
const SETTLE_STEPS=80;
/** Her stub legs carry a head far larger than the uniform jelly material can hold up. */
const LEG_SOLIDITY=3;
/**
 * Her default view: down at the grazing limit, nearly face-on and turned a little toward
 * her left (screen-right). Phones (the renderer's narrow layout) frame her closer.
 */
const VIEW_AZIMUTH=.17,VIEW_DISTANCE=.222,VIEW_DISTANCE_NARROW=.2;

export type FishHost={
  renderer:WebGPURenderer;scene:Scene;camera:PerspectiveCamera;
  input:Input;sound:JellySound;clock:FixedStepper;
  /** The shared ground shadow/contact field and light direction. */
  optics:RefractiveLightField;
  /** Floor and raised-surface shadows of opaque props. */
  facilityShadows:FacilityShadows;
  /** Move the floor under the character and draw the frame. */
  present:(center:Vector3)=>void;
  fail:(error:unknown)=>void;
};

/**
 * The big fat fish as a playable character: her own soft body, force rig,
 * renderer and shadow, driven by the shared input, sound, clock and floor.
 * Her play area is the bare table plus her own props (the rice table and the hat
 * stands), which live under one root shown only while she plays.
 */
export class FishSession {
  readonly body:SoftBody;
  readonly rig:Locomotion;
  readonly fish:Fish;
  private readonly gait:FishGait;
  private readonly shadow:OpaqueShadow;
  private readonly host:FishHost;
  private readonly roughness=new GrabRoughness();
  private readonly room=new Group();
  private readonly facilities:Facilities;
  private readonly rice:RiceTableFacility;
  private readonly hats:HatStandsFacility;
  private readonly heart=new HeartPop();
  /** Her model and the three hats (built in workers) load together behind the loading card. */
  static async load(host:FishHost) {
    const [model,hats]=await Promise.all([loadFishModel(),buildFishHats(host.renderer)]);
    return new FishSession(host,model,hats);
  }
  private constructor(host:FishHost,model:FishModel,hats:HatBuild[]) {
    this.host=host;
    host.renderer.initTexture(model.map);
    const cage=buildMeshCage(model,CAGE_SPACING);
    const bones=model.skeleton.bones,weights=cageSkinWeights(cage,model.skinIndex,model.skinWeight,bones.length);
    const legs=bones.flatMap((bone,index)=>bone.name.startsWith('leg')?[index]:[]);
    reinforceCage(cage,node=>legs.reduce((sum,bone)=>sum+weights[node*bones.length+bone],0),CAGE_SPACING,LEG_SOLIDITY);
    this.body=new SoftBody(cage);
    const clips=bakePoseClips(model.root,model.skeleton,[model.clips.walk,model.clips.jump],weights,this.body.rest,FISH_HEIGHT,model.rootBone);
    model.disposeSource();
    this.gait=new FishGait(this.body.rest,{walk:clips.walk,jump:clips.jump});
    this.rig=new Locomotion(this.body);
    this.rig.pose=this.gait.pose;
    this.rig.onJump=()=>{this.gait.jump();this.hats.jump();};
    this.rig.onContact=(speed,foot)=>host.sound.contact(speed,foot);
    this.fish=new Fish(this.body,model.map,model.tailPivot);
    this.fish.group.visible=false;host.scene.add(this.fish.group);
    // She shades and is shaded by her props through the same raised-surface maps as the jelly.
    host.facilityShadows.surfaces.addBaby(this.fish.mesh);
    this.shadow=new OpaqueShadow(host.optics,this.body,host.fail);
    this.room.name='fish-room';this.room.visible=false;host.scene.add(this.room);
    this.facilities=new Facilities(this.body);this.facilities.enabled=false;
    this.rice=new RiceTableFacility(this.room,this.body,host.facilityShadows);
    this.hats=new HatStandsFacility(this.room,this.body,host.facilityShadows,hats);
    this.facilities.add(this.rice);this.facilities.add(this.hats);
    // A finished mouthful sends a heart up over her head. It lives in her room, so the
    // first-visit warm-up compiles it while hidden.
    this.room.add(this.heart.mesh);
    this.rice.onFinished=()=>this.heart.pop(this.crownHeight());
    this.facilities.onInteract=()=>{void host.sound.unlock().catch(()=>{});};
    this.facilities.warmupCollisions();
  }
  /** Show her at the table origin in her default view and take over the shared shadow field. */
  async enter() {
    this.fish.group.visible=this.room.visible=true;this.facilities.enabled=true;this.place();
    this.host.input.setCharacter(this.body,this.fish.mesh,this.rig,true);
    this.frameView();this.syncPropShadows();
    await this.shadow.refresh(this.host.optics.lightDirection);
  }
  exit() {
    this.host.input.clear();this.heart.stop();this.fish.group.visible=this.room.visible=false;
    this.facilities.enabled=false;this.facilities.update();
  }
  reset() {
    this.place();this.host.input.teleport();this.frameView();this.roughness.reset();
    void this.shadow.update().catch(this.host.fail);
  }
  refreshLighting(direction:Vector3) {return this.shadow.refresh(direction);}
  private frameView() {
    this.host.input.frameCharacter(VIEW_AZIMUTH,window.innerWidth<700?VIEW_DISTANCE_NARROW:VIEW_DISTANCE);
  }
  private syncPropShadows() {
    const shadows=this.host.facilityShadows,revision=shadows.update(this.host.renderer);
    shadows.surfaces.update(this.host.renderer,revision);
  }
  /** How far her highest surface point is above her centre right now, metres. */
  private crownHeight() {
    const positions=this.body.surface.positions;let top=-Infinity;
    for(let i=1;i<positions.length;i+=3)if(positions[i]>top)top=positions[i];
    return top-this.body.center.y;
  }
  private place() {
    this.heart.stop();
    this.body.reset();this.rig.reset();this.gait.reset();this.fish.resetFace();this.facilities.reset();
    // Let contact establish itself before she is seen.
    for(let i=0;i<SETTLE_STEPS;i++){this.rig.step(PHYS.step);this.body.step(PHYS.step);}
    this.body.updateSurface();
  }
  frame(dt:number) {
    const {input,sound,camera,clock}=this.host,body=this.body,rig=this.rig,facilities=this.facilities,h=PHYS.step;
    const steps=clock.advance(dt,()=>{
      rig.speedScale=WALK_SPEED_SCALE;rig.cadenceScale=WALK_CADENCE_SCALE;
      input.step(h);facilities.step(h);rig.step(h);body.step(h);facilities.afterStep();this.roughness.sample(body.grabs);input.afterPhysicsStep();rig.afterStep();
    });
    if(steps&&body.surfaceDirty) {
      if(!body.isFinite())throw new Error('The soft-body simulation produced an invalid state');
      body.updateSurface();
    }
    facilities.update();
    this.hats.animate(dt);
    this.fish.update(dt,this.gait.inFlight,this.roughness.rough,this.rice.chewing);
    this.heart.update(dt,body.center,camera);
    this.syncPropShadows();
    input.update(dt);
    sound.listen(camera,body.center);
    this.shadow.follow();
    void this.shadow.update().catch(this.host.fail);
    this.host.present(body.center);
  }
  dispose() {
    this.shadow.dispose();this.facilities.dispose();this.heart.dispose();this.room.removeFromParent();
    this.fish.group.removeFromParent();this.fish.dispose();
  }
}
