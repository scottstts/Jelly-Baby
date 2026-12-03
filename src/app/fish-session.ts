import type { PerspectiveCamera, Scene, Vector3, WebGPURenderer } from 'three/webgpu';
import { SoftBody } from '../physics/soft-body.js';
import { PHYS } from '../physics/constants.js';
import { buildMeshCage, reinforceCage } from '../physics/mesh-cage.ts';
import { bakePoseClips, cageSkinWeights } from '../physics/pose-clips.ts';
import { FISH_HEIGHT, loadFishModel, type FishModel } from '../graphics/character/fish/model.ts';
import { Fish } from '../graphics/character/fish/fish.ts';
import { OpaqueShadow } from '../graphics/character/fish/shadow.ts';
import type { RefractiveLightField } from '../graphics/optics/refractive-light.js';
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

export type FishHost={
  renderer:WebGPURenderer;scene:Scene;camera:PerspectiveCamera;
  input:Input;sound:JellySound;clock:FixedStepper;
  /** The shared ground shadow/contact field and light direction. */
  optics:RefractiveLightField;
  /** Move the floor under the character and draw the frame. */
  present:(center:Vector3)=>void;
  fail:(error:unknown)=>void;
};

/**
 * The big fat fish as a playable character: her own soft body, force rig,
 * renderer and shadow, driven by the shared input, sound, clock and floor.
 * Nothing here knows about worlds or facilities; she plays on the bare table.
 */
export class FishSession {
  readonly body:SoftBody;
  readonly rig:Locomotion;
  readonly fish:Fish;
  private readonly gait:FishGait;
  private readonly shadow:OpaqueShadow;
  private readonly host:FishHost;
  private readonly roughness=new GrabRoughness();
  static async load(host:FishHost) {return new FishSession(host,await loadFishModel());}
  private constructor(host:FishHost,model:FishModel) {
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
    this.rig.onJump=()=>this.gait.jump();
    this.rig.onContact=(speed,foot)=>host.sound.contact(speed,foot);
    this.fish=new Fish(this.body,model.map,model.tailPivot);
    this.fish.group.visible=false;host.scene.add(this.fish.group);
    this.shadow=new OpaqueShadow(host.optics,this.body,host.fail);
  }
  /** Show her at the table origin and take over the shared shadow field. */
  async enter() {
    this.fish.group.visible=true;this.place();
    this.host.input.setCharacter(this.body,this.fish.mesh,this.rig,true);
    await this.shadow.refresh(this.host.optics.lightDirection);
  }
  exit() {this.host.input.clear();this.fish.group.visible=false;}
  reset() {
    this.place();this.host.input.teleport();this.roughness.reset();
    void this.shadow.update().catch(this.host.fail);
  }
  refreshLighting(direction:Vector3) {return this.shadow.refresh(direction);}
  private place() {
    this.body.reset();this.rig.reset();this.gait.reset();this.fish.resetFace();
    // Let contact establish itself before she is seen.
    for(let i=0;i<SETTLE_STEPS;i++){this.rig.step(PHYS.step);this.body.step(PHYS.step);}
    this.body.updateSurface();
  }
  frame(dt:number) {
    const {input,sound,camera,clock}=this.host,body=this.body,rig=this.rig,h=PHYS.step;
    const steps=clock.advance(dt,()=>{
      rig.speedScale=WALK_SPEED_SCALE;rig.cadenceScale=WALK_CADENCE_SCALE;
      input.step(h);rig.step(h);body.step(h);this.roughness.sample(body.grabs);input.afterPhysicsStep();rig.afterStep();
    });
    if(steps&&body.surfaceDirty) {
      if(!body.isFinite())throw new Error('The soft-body simulation produced an invalid state');
      body.updateSurface();
    }
    this.fish.update(dt,this.gait.inFlight,this.roughness.rough);
    input.update(dt);
    sound.listen(camera,body.center);
    this.shadow.follow();
    void this.shadow.update().catch(this.host.fail);
    this.host.present(body.center);
  }
  dispose() {this.shadow.dispose();this.fish.group.removeFromParent();this.fish.dispose();}
}
