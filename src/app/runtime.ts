import * as THREE from 'three/webgpu';
import { SoftBody } from '../physics/soft-body.js';
import { PHYS } from '../physics/constants.js';
import { loadBabyCage } from '../physics/baby-cage.ts';
import { RefractiveLightField } from '../graphics/optics/refractive-light.js';
import { CausticReceivers } from '../graphics/optics/caustic-receivers.ts';
import { Baby, ABSORPTION } from '../graphics/character/baby.ts';
import { loadEnvironment } from '../graphics/scene/environment.ts';
import { setStrandLighting } from '../graphics/hats/kit/strand-lighting.ts';
import { loadTableTextures, makeTable } from '../graphics/scene/table.ts';
import { Locomotion } from './locomotion.ts';
import { Input } from './input.ts';
import { JellySound } from './sound.ts';
import { createRenderer, FLOOR_FOG, resizeView } from '../graphics/scene/renderer.ts';
import { OpticalTransport } from '../graphics/optics/transport.ts';
import { createComposite } from '../graphics/scene/composite.ts';
import { FixedStepper } from './fixed-step.ts';
import { JELLY_FLAVORS } from '../graphics/character/jelly-flavors.ts';
import { FlavorPicker } from './flavor-picker.ts';
import { Facilities } from '../facilities/manager.ts';
import { SwingFacility } from '../worlds/main/facilities/swing/facility.ts';
import { FacilityShadows } from '../facilities/shadows.ts';
import { LightingMode } from './lighting-mode.ts';
import { BedFacility } from '../worlds/main/facilities/bed/facility.ts';
import { TrampolineFacility } from '../worlds/main/facilities/trampoline/facility.ts';
import { CarriedWearableFacility, WearableFacility } from '../worlds/main/facilities/wearable/facility.ts';
import { warmMainScenePipelines } from '../graphics/scene/render-warmup.ts';
import { WorldTravel } from '../worlds/travel.ts';
import { SOCCER_RUN_CADENCE_SCALE, SOCCER_RUN_SPEED_SCALE } from '../worlds/soccer/layout.ts';
import { LocalReflectionProbe } from '../graphics/scene/local-reflections.ts';
import { startupPlatformProfile } from './platform-profile.ts';
import { CharacterSwitch } from './character-switch.ts';

export async function startGame(stage:(s:string)=>void,fail:(e:unknown)=>void) {
  const profile=startupPlatformProfile();
  stage('Starting WebGPU');
  const renderer=await createRenderer(fail);
  document.querySelector('#viewport')!.appendChild(renderer.domElement);
  // Construct audio before the remaining async scene work so the first mobile
  // gesture can unlock Web Audio even while assets and shaders are settling.
  const sound=new JellySound();
  const scene=new THREE.Scene();
  scene.background=new THREE.Color('#e8d9c3');scene.fog=new THREE.Fog('#e8d9c3',FLOOR_FOG.near,FLOOR_FOG.far);
  const camera=new THREE.PerspectiveCamera(36,1,.001,40);
  camera.position.set(.111,.170,.256);
  stage('Loading the little room');
  const [environment,nightEnvironment,cage,tableTextures]=await Promise.all([
    loadEnvironment(renderer,scene),loadEnvironment(renderer,scene,true),loadBabyCage(),loadTableTextures(profile.mobile),
  ]);
  // Start the large table uploads before CPU-side world construction so the
  // backend can overlap transfer work with geometry/physics setup.
  for(const texture of Object.values(tableTextures))renderer.initTexture(texture);
  stage('Making a little jelly');
  const body=new SoftBody(cage);
  const baby=new Baby(body);scene.add(baby.group);
  const localReflections=new LocalReflectionProbe(scene,baby.group,environment.reflectionTexture,profile.reflectionFacesPerFrame);
  baby.setReflectionMap(localReflections.texture,environment.intensity);
  const optics=new RefractiveLightField(body.cage.opticalSurface,environment.incoming,ABSORPTION);
  optics.setCamera(camera);
  // Worker BVH construction is independent of the remaining scene setup. Start
  // it here so that cold worker initialization runs in parallel with facilities.
  const transport=new OpticalTransport(optics,body,camera,environment.incoming,fail,profile.cameraOnlyOpticalHz);
  const caustics=new CausticReceivers(optics,environment);
  const facilityShadows=new FacilityShadows(environment.incoming,environment.windowFraction,caustics,-.00005,profile.surfaceShadowSize);
  facilityShadows.surfaces.addBaby(baby.mesh);
  const table=makeTable(optics,environment,facilityShadows,caustics,tableTextures);scene.add(table.mesh);
  const composite=createComposite(renderer,scene,camera,profile.bloomResolutionScale);
  const rig=new Locomotion(body);
  const facilities=new Facilities(body);
  const worlds=new WorldTravel(scene,body,facilityShadows,facilities,renderer,camera,stage,fail,profile.cameraOnlyOpticalHz);
  const wearableTable=new WearableFacility(worlds.home,body,baby.group,rig,facilityShadows);
  const bed=new BedFacility(worlds.home,body,facilityShadows);
  rig.onJump=()=>{
    wearableTable.jumpFromNormalLocomotion();
    if(worlds.inSoccer&&(worlds.soccer?.physics.onField??false))sound.soccerGrassContact('takeoff');
  };
  facilities.add(wearableTable);
  worlds.toyFacilities.add(new CarriedWearableFacility(wearableTable));
  worlds.soccerFacilities.add(new CarriedWearableFacility(wearableTable));
  facilities.add(new SwingFacility(worlds.home,body,facilityShadows,sound.facility));
  facilities.add(new TrampolineFacility(worlds.home,body,facilityShadows,sound.facility));
  facilities.add(bed);
  const flavorPicker=new FlavorPicker(flavor=>{
    baby.setFlavor(flavor);optics.setAbsorption(JELLY_FLAVORS[flavor].absorption);
  });
  rig.onContact=(speed,foot)=>{
    const soccerField=worlds.inSoccer&&(worlds.soccer?.physics.onField??false);
    if(soccerField){if(!foot)sound.soccerGrassContact('land');return;}
    sound.contact(speed,foot);
  };
  const physicsClock=new FixedStepper(PHYS.step);
  let lastTime=0,disposed=false;
  const reset=()=>{
    if(worlds.loading||characters.switching)return;
    if(characters.fish){characters.fish.reset();physicsClock.reset();return;}
    sound.stopFacilities();worlds.reset();input.teleport();rig.yaw=worlds.arrivalYaw;baby.resetFace();physicsClock.reset();
  };
  const input=new Input(camera,renderer.domElement,body,baby.mesh,rig,sound);
  input.bodyControlled=()=>worlds.loading||worlds.menu.opened||!!worlds.facilities.active;
  input.menuOpen=()=>worlds.menu.opened;
  input.soccerOnField=()=>worlds.inSoccer&&(worlds.soccer?.physics.onField??false);
  input.soccerCameraObstacles=()=>worlds.inSoccer&&(worlds.soccer?.physics.onField??false)?worlds.soccer?.stadium.cameraObstacles??[]:[];
  input.facilityCameraDistance=()=>worlds.facilities.active?.cameraDistance;
  input.vehicleInput=(throttle,turn)=>{const p=worlds.tricycle?.physics;if(p&&worlds.inToys){p.throttle=p.riding?throttle:0;p.turn=p.riding?turn:0;}};
  input.ridingVehicle=()=>worlds.inToys&&(worlds.tricycle?.physics.riding??false);
  input.vehicleHeading=()=>worlds.tricycle?.physics.yaw;
  facilities.onInteract=()=>{input.clear();rig.reset();void sound.unlock().catch(()=>{});};
  worlds.toyFacilities.onInteract=facilities.onInteract;
  worlds.soccerFacilities.onInteract=facilities.onInteract;
  worlds.onMenuClose=()=>input.clear();
  worlds.onMove=()=>{input.clear();sound.stopFacilities();physicsClock.reset();};
  worlds.onMenuOpen=worlds.onMove;
  worlds.onReady=async()=>{
    input.teleport();rig.yaw=worlds.arrivalYaw;baby.resetFace();physicsClock.reset();
    sound.prepareWorld(worlds.current);
    if(worlds.tricycle){
      worlds.tricycle.physics.onCrash=speed=>sound.contact(speed,false);
      worlds.tricycle.onWalkCurbImpact=speed=>rig.surfaceImpact(speed);
    }
    if(worlds.soccer)worlds.soccer.physics.onEvent=(kind,strength,p)=>sound.soccerEvent(kind,strength,p);
    baby.update();optics.update(renderer,body,true);transport.follow();await transport.update();
    localReflections.captureNow(renderer,body.center);
  };
  let light=environment;
  setStrandLighting(light);
  // Everything derived from the light that only the jelly baby and its worlds use.
  const refreshJellyLighting=async(signal?:AbortSignal)=>{
    localReflections.setEnvironment(light.reflectionTexture);baby.setReflectionMap(localReflections.texture,light.intensity);
    // Refresh every visible derivative while the animation loop holds the last
    // coherent frame. Worker and GPU work overlap where their dependencies allow.
    const transportReady=transport.refreshLighting(light.incoming);
    const shadowSyncRevision=facilityShadows.update(renderer);
    facilityShadows.surfaces.update(renderer,shadowSyncRevision);
    optics.update(renderer,body,true);
    const soccerReady=worlds.soccer?.prepareLighting(renderer,worlds.inSoccer)??Promise.resolve();
    await Promise.all([transportReady,soccerReady]);
    if(signal?.aborted)return;
    transport.follow();localReflections.captureNow(renderer,body.center);
  };
  const present=(center:THREE.Vector3)=>{table.mesh.position.x=center.x;table.mesh.position.z=center.z;composite.render();};
  const worldRoots=[worlds.home,worlds.toys,worlds.soccerWorld],worldFacilities=[facilities,worlds.toyFacilities,worlds.soccerFacilities];
  let paused:{roots:boolean[];facilities:boolean[];input:Pick<Input,'bodyControlled'|'menuOpen'|'soccerOnField'|'soccerCameraObstacles'|'facilityCameraDistance'|'vehicleInput'|'ridingVehicle'|'vehicleHeading'>}|undefined;
  const characters=new CharacterSwitch({
    fish:{renderer,scene,camera,input,sound,clock:physicsClock,optics,facilityShadows,present,fail},
    stage,
    busy:()=>worlds.loading||worlds.menu.opened||lightingMode.switching,
    pauseJelly:()=>{
      input.clear();sound.stopFacilities();
      const {bodyControlled,menuOpen,soccerOnField,soccerCameraObstacles,facilityCameraDistance,vehicleInput,ridingVehicle,vehicleHeading}=input;
      paused={roots:worldRoots.map(root=>root.visible),facilities:worldFacilities.map(manager=>manager.enabled),
        input:{bodyControlled,menuOpen,soccerOnField,soccerCameraObstacles,facilityCameraDistance,vehicleInput,ridingVehicle,vehicleHeading}};
      // The paused world must not steer, block or reframe the other character.
      input.bodyControlled=()=>characters.switching;input.menuOpen=input.soccerOnField=input.ridingVehicle=()=>false;
      input.soccerCameraObstacles=()=>[];input.facilityCameraDistance=input.vehicleHeading=()=>undefined;input.vehicleInput=undefined;
      for(const root of worldRoots)root.visible=false;
      for(const manager of worldFacilities){manager.enabled=false;manager.update();}
      baby.group.visible=false;
      // An opaque body refracts nothing: no caustics, and no jelly shadow left on the floor.
      caustics.enabledNode.value=0;worlds.soccer?.updateOptics(renderer,false);
      const shadowSyncRevision=facilityShadows.update(renderer);
      facilityShadows.surfaces.update(renderer,shadowSyncRevision);
    },
    resumeJelly:async()=>{
      if(!paused)return;
      worldRoots.forEach((root,i)=>{root.visible=paused!.roots[i];});
      worldFacilities.forEach((manager,i)=>{manager.enabled=paused!.facilities[i];});
      Object.assign(input,paused.input);paused=undefined;
      baby.group.visible=true;caustics.enabledNode.value=1;
      input.setCharacter(body,baby.mesh,rig);
      // The light may have changed while the jelly was away, and the fish borrowed its floor shadow.
      await refreshJellyLighting();
      physicsClock.reset();
    },
    commit:async warm=>{
      // Hidden roots (paused worlds, the other character) stay out of the compile.
      if(warm)await warmMainScenePipelines(renderer,scene,camera,{preserveVisibility:new Set(scene.children.filter(child=>!child.visible))});
      physicsClock.reset();composite.render();
      await (renderer.backend as unknown as {device:GPUDevice}).device.queue.onSubmittedWorkDone();
    },
  });
  const lightingMode=new LightingMode(renderer,scene,camera,environment,nightEnvironment,async(next,signal)=>{
    light=next;setStrandLighting(light);
    optics.setLightDirection(light.incoming);
    facilityShadows.setLighting(light.incoming,light.windowFraction);caustics.setLighting(light);table.setLighting(light);
    if(characters.fish){await characters.fish.refreshLighting(light.incoming);return;}
    await refreshJellyLighting(signal);
  },()=>composite.render(),fail);
  const resize=()=>resizeView(renderer,camera,input.controls,profile.maxDpr);
  let resizeFrame=0;
  const resizeObserver=new ResizeObserver(()=>{
    cancelAnimationFrame(resizeFrame);resizeFrame=requestAnimationFrame(resize);
  });
  resizeObserver.observe(document.querySelector('#viewport')!);resize();
  document.querySelector('#reset')!.addEventListener('click',event=>{
    reset();if((event as MouseEvent).detail>0)(event.currentTarget as HTMLButtonElement).blur();
  });
  document.querySelector('#sound')!.addEventListener('click',event=>{
    const muted=sound.toggle(),button=document.querySelector('#sound')!;
    button.setAttribute('aria-pressed',String(muted));button.setAttribute('aria-label',muted?'Enable sound':'Mute sound');
    button.classList.toggle('muted',muted);void sound.unlock().catch(()=>{});
    if((event as MouseEvent).detail>0)(event.currentTarget as HTMLButtonElement).blur();
  });
  stage('Settling in');
  // Let contact establish itself before displaying the first frame.
  for(let i=0;i<80;i++){rig.step(PHYS.step);body.step(PHYS.step);}
  body.updateSurface();
  stage('Warming collisions');
  facilities.warmupCollisions();
  baby.update();input.update(1);
  const shadowSyncRevision=facilityShadows.update(renderer);
  facilityShadows.surfaces.update(renderer,shadowSyncRevision);
  optics.update(renderer,body,true);
  await transport.update();
  localReflections.captureNow(renderer,body.center);
  stage('Compiling the material');
  await warmMainScenePipelines(renderer,scene,camera);
  stage('Drawing the first frame');
  composite.render();
  // Fence first-frame GPU work so validation/OOM cannot masquerade as a successful boot.
  const backend=renderer.backend as unknown as {device:GPUDevice};
  await backend.device.queue.onSubmittedWorkDone();
  const frame=(time:number)=>{
    if(disposed)return;
    try {
      const dt=Math.min(.05,Math.max(0,(time-lastTime)/1000));lastTime=time;
      if(document.hidden){physicsClock.reset();return;}
      if(lightingMode.switching||characters.switching){physicsClock.reset();return;}
      if(characters.fish){if(!worlds.loading)characters.fish.frame(dt);return;}
      if(worlds.loading||worlds.menu.opened){physicsClock.reset();return;}
      const steps=physicsClock.advance(dt,()=>{
        if(worlds.loading)return;
        const current=worlds.facilities;
        const soccerField=worlds.inSoccer&&(worlds.soccer?.physics.onField??false);
        rig.speedScale=soccerField?SOCCER_RUN_SPEED_SCALE:1;rig.cadenceScale=soccerField?SOCCER_RUN_CADENCE_SCALE:1;
        input.step(PHYS.step);current.step(PHYS.step);
        if(!current.active)rig.step(PHYS.step);
        body.step(PHYS.step);wearableTable.syncBedOccupancy(bed.active);current.afterStep();input.afterPhysicsStep();
        if(!current.active)rig.afterStep();
        worlds.step(PHYS.step);
      });
      if(steps&&body.surfaceDirty) {
        if(!body.isFinite())throw new Error('The soft-body simulation produced an invalid state');
        body.updateSurface();
      }
      if(worlds.loading)return;
      worlds.facilities.update();worlds.update(dt);
      baby.update(dt,worlds.facilities.active?.laughing??false,worlds.facilities.active?.sleeping??false,worlds.facilities.crying);
      const shadowSyncRevision=facilityShadows.update(renderer);
      facilityShadows.surfaces.update(renderer,shadowSyncRevision);
      input.update(dt);
      const tricycle=worlds.inToys?worlds.tricycle?.physics:undefined;
      if(tricycle)sound.tricycleMotion(tricycle.riding?tricycle.rollingSpeed:0,tricycle.position.x,tricycle.position.y+.025,tricycle.position.z);
      const soccer=worlds.inSoccer?worlds.soccer?.physics:undefined;
      if(soccer)sound.soccerMotion(soccer.onField&&rig.grounded&&rig.move.lengthSq()>.01?Math.hypot(rig.velocity.x,rig.velocity.z):0);
      sound.listen(camera,body.center);
      transport.follow();
      optics.update(renderer,body);
      localReflections.update(renderer,body.center);
      void transport.update().catch(fail);
      present(body.center);
    }catch(error){fail(error);}
  };
  // The loop starts only once the player enters: a ready-but-unentered game
  // neither simulates nor renders behind the entry screen.
  let started=false;
  const start=async()=>{
    if(started||disposed)return;started=true;
    input.clear();physicsClock.reset();void sound.unlock().catch(()=>{});
    lastTime=performance.now();
    await renderer.setAnimationLoop(frame);
  };
  const dispose=()=>{
    if(disposed)return;disposed=true;
    lightingMode.dispose();characters.dispose();void renderer.setAnimationLoop(null);input.dispose();sound.dispose();transport.dispose();resizeObserver.disconnect();cancelAnimationFrame(resizeFrame);
    worlds.dispose();facilities.dispose();facilityShadows.dispose();caustics.dispose();flavorPicker.dispose();composite.dispose();localReflections.dispose();baby.dispose();table.dispose();environment.dispose();optics.dispose();void renderer.dispose();
  };
  window.addEventListener('pagehide',event=>{if(!event.persisted)dispose();});
  if(import.meta.hot)import.meta.hot.dispose(dispose);
  return {start,stop:()=>{disposed=true;characters.dispose();worlds.dispose();lightingMode.dispose();input.clear();facilities.dispose();facilityShadows.dispose();caustics.dispose();flavorPicker.dispose();sound.dispose();transport.dispose();localReflections.dispose();void renderer.setAnimationLoop(null);}};
}
