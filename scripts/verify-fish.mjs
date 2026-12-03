import assert from 'node:assert/strict';
import { SoftBody } from '../src/physics/soft-body.js';
import { PHYS } from '../src/physics/constants.js';
import { buildMeshCage, reinforceCage } from '../src/physics/mesh-cage.ts';
import { cageSkinWeights } from '../src/physics/pose-clips.ts';
import { Locomotion } from '../src/app/locomotion.ts';
import { loadModel } from './load-model.mjs';
import { readFishGLB } from './load-fish-model.mjs';

// The runtime builds the big fat fish's cage at load from the authored GLB.
const SPACING=.0075,HEIGHT=.08,BONES=5;
const glb=readFishGLB(),names=glb.json.skins[0].joints.map(joint=>glb.json.nodes[joint].name);
assert.deepEqual(glb.json.animations.map(clip=>clip.name).sort(),['jump','walk'],'the GLB carries the signed-off clips');
assert('_FACE' in glb.json.meshes[0].primitives[0].attributes,'the GLB marks the paintable head skin');
const start=performance.now();
const cage=buildMeshCage({positions:glb.positions.map(value=>value*HEIGHT),normals:glb.normals,indices:glb.indices},SPACING);
const buildMs=performance.now()-start;
const nodes=cage.pos.length/3;

// One connected lattice: a detached shell would fall away from the body.
const parent=Array.from({length:nodes},(_,i)=>i),find=a=>{while(parent[a]!==a)a=parent[a]=parent[parent[a]];return a;};
for(const tet of cage.tets)for(let k=1;k<4;k++)parent[find(tet[k])]=find(tet[0]);
assert.equal(new Set(parent.map((_,i)=>find(i))).size,1,'the cage is one connected piece');

// Every visible vertex is reproduced by its four-node embedding.
const {bindingIds,bindingWeights,positions}=cage.surface;
let embedError=0;
for(let v=0;v<positions.length/3;v++)for(let axis=0;axis<3;axis++) {
  let value=0;for(let k=0;k<4;k++)value+=cage.pos[bindingIds[v*4+k]*3+axis]*bindingWeights[v*4+k];
  embedError=Math.max(embedError,Math.abs(value-positions[v*3+axis]));
}
assert(embedError<2e-6,`surface embedding reproduces the mesh (${embedError})`);

// A node plane on the sagittal plane keeps left/right elements mirrored.
assert(cage.pos.some((x,i)=>i%3===0&&Math.abs(x)<1e-12),'a lattice plane lies on x = 0');

const weights=cageSkinWeights(cage,glb.joints,glb.weights,BONES);
for(let n=0;n<nodes;n++){let sum=0;for(let b=0;b<BONES;b++)sum+=weights[n*BONES+b];assert(Math.abs(sum-1)<1e-4,'cage skin weights are normalized');}
const legs=names.flatMap((name,index)=>name.startsWith('leg')?[index]:[]);
assert.equal(legs.length,2);
const legWeight=node=>legs.reduce((sum,bone)=>sum+weights[node*BONES+bone],0);
let left=0,right=0;
for(let n=0;n<nodes;n++){const w=legWeight(n);if(w>.9){if(cage.pos[n*3]>0)left++;else if(cage.pos[n*3]<0)right++;}}
assert(left>=4&&right>=4,`both legs own cage nodes (${left}/${right})`);
reinforceCage(cage,legWeight,SPACING,3);

// Comparable solver size to the jelly baby, so the same step budget holds.
const jelly=new SoftBody(loadModel());
assert(cage.tets.length<jelly.elements.length*1.1&&nodes<jelly.mass.length*1.1,'cage stays within the jelly solver budget');

const body=new SoftBody(cage),rig=new Locomotion(body);
let top=0;for(let v=0;v<positions.length/3;v++)if(positions[v*3+1]>positions[top*3+1])top=v;
const restTop=positions[top*3+1];
for(let i=0;i<240*4;i++){rig.step(PHYS.step);body.step(PHYS.step);assert(body.lastMinJacobian>=.12);}
body.updateSurface();
assert(body.isFinite());assert(body.sleeping,'she settles and sleeps');
const sag=restTop-body.surface.positions[top*3+1];
assert(sag<.0045,`her legs hold her up (${(sag*1000).toFixed(2)} mm sag)`);
assert(Math.abs(body.volumeRatio()-1)<.03,'resting volume is preserved');

// Walking covers ground; a hop leaves the floor and comes back.
rig.move.set(0,0,1);
for(let i=0;i<240*2;i++){rig.step(PHYS.step);body.step(PHYS.step);rig.afterStep();assert(body.lastMinJacobian>=.12);}
assert(body.center.z>.08,`she walks forward (${body.center.z.toFixed(3)} m in 2 s)`);
rig.move.set(0,0,0);
for(let i=0;i<240;i++){rig.step(PHYS.step);body.step(PHYS.step);}
const ground=body.center.y;let peak=ground,jumped=false;
rig.onJump=()=>{jumped=true;};rig.jump();
for(let i=0;i<240*2;i++){rig.step(PHYS.step);body.step(PHYS.step);peak=Math.max(peak,body.center.y);}
assert(jumped&&peak-ground>.02,`she hops (${((peak-ground)*1000).toFixed(1)} mm)`);
assert(body.isFinite()&&body.grounded);
console.log('fish cage',{nodes,elements:cage.tets.length,contacts:cage.contactBindings.length,buildMs:+buildMs.toFixed(1),sagMm:+(sag*1000).toFixed(2),hopMm:+((peak-ground)*1000).toFixed(1)});

// Handling mood: a small tug and release reads as gentle (she laughs), a hard yank or a
// long drag reads as rough (she sulks). Driven through the same target servo as the pointer.
const {surfaceGrab,advanceGrabTarget}=await import('../src/physics/grab.ts');
const {GrabRoughness}=await import('../src/app/grab-roughness.ts');
const {Vector3}=await import('three');
function handle(offset,seconds) {
  for(let i=0;i<240;i++){rig.step(PHYS.step);body.step(PHYS.step);}
  body.updateSurface();
  const {indices:ix}=body.surface;let face=0;
  for(let t=0;t<ix.length;t+=3)if(body.surface.positions[ix[t]*3+1]>body.surface.positions[ix[face]*3+1])face=t;
  const p=body.surface.positions,point=new Vector3().fromArray(p,ix[face]*3);
  const grab=surfaceGrab(body,{a:ix[face],b:ix[face+1],c:ix[face+2]},point);assert(grab);
  const mood=new GrabRoughness(),desired=grab.point.clone().add(offset);
  body.grabs.push(grab);
  for(let i=0;i<240*seconds;i++){advanceGrabTarget(grab.target,desired,PHYS.step,grab.point);rig.step(PHYS.step);body.step(PHYS.step);mood.sample(body.grabs);}
  body.grabs.length=0;mood.sample(body.grabs);
  for(let i=0;i<240;i++){rig.step(PHYS.step);body.step(PHYS.step);}
  return mood;
}
const tug=handle(new Vector3(.012,.006,0),.6),yank=handle(new Vector3(0,.12,.04),.8);
assert(!tug.rough,'a small tug is gentle');
assert(yank.rough,'a big yank is rough');
assert(body.isFinite());
console.log('handling',{tug:tug.rough,yank:yank.rough});

// A rough release sulks (eyes reopen narrowed, no laugh) and settles; a gentle one laughs.
const {FaceExpression}=await import('../src/graphics/character/face-expression.ts');
function release(rough) {
  const face=new FaceExpression();let peakAngry=0,peakLaugh=0;
  for(let t=0;t<1;t+=1/60)face.update(1/60,true,false,false,false,rough);
  for(let t=0;t<4;t+=1/60){face.update(1/60,false,false,false,false,rough);peakAngry=Math.max(peakAngry,face.angry);peakLaugh=Math.max(peakLaugh,face.laugh);}
  return {peakAngry,peakLaugh,settled:face.angry};
}
const sulk=release(true),giggle=release(false);
assert(sulk.peakAngry>.99&&sulk.peakLaugh<.01&&sulk.settled<.01,'a rough release sulks, then settles');
assert(giggle.peakAngry===0&&giggle.peakLaugh>.9,'a gentle release laughs');
