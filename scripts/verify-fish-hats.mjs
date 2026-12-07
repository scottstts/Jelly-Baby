import assert from 'node:assert/strict';
import { SoftBody } from '../src/physics/soft-body.js';
import { PHYS } from '../src/physics/constants.js';
import { buildMeshCage } from '../src/physics/mesh-cage.ts';
import { readFishGLB } from './load-fish-model.mjs';
import { HatStandsPhysics } from '../src/worlds/fish/facilities/hat-stands/physics.ts';
import { FISH_HATS } from '../src/graphics/hats/catalog.ts';
import { HAT_STANDS } from '../src/worlds/fish/layout.ts';
import { makeSculpt } from '../src/graphics/hats/lion/form.ts';
import { HOOD_PROFILE, lionSculpt } from '../src/graphics/hats/lion/head-fit.ts';
import { makeShape } from '../src/graphics/hats/whale/form.ts';
import { STEEL_BOWL } from '../src/graphics/hats/steel-bowl.ts';
import { Object3D, Quaternion, Vector3 } from 'three';
import { Pendulum } from '../src/graphics/hats/kit/pendulum.ts';

const HEIGHT=.08,glb=readFishGLB();
const cage=buildMeshCage({positions:glb.positions.map(value=>value*HEIGHT),normals:glb.normals,indices:glb.indices},.0075);
const body=new SoftBody(cage);
const physics=new HatStandsPhysics(body);

// At rest each hat sits exactly on its fitted seat, upright and facing her front.
const position=new Vector3(),orientation=new Quaternion();
FISH_HATS.forEach((hat,i)=>{
  physics.wornPlacement(i,position,orientation);
  assert(position.distanceTo(new Vector3(...hat.worn))<1e-9,`${hat.id} rests on its fitted seat`);
  assert(orientation.angleTo(new Quaternion())<1e-9,`${hat.id} is upright on her rest head`);
});

// Worn means her head is inside the hat and never shows through its outside. Her head may
// pass the hat's inside surface (hidden); a point of her surface fails when hat material
// lies between it and her centre while nothing of the hat lies beyond it. Radial rays, not
// her normals: her hair is overlapping shells whose undersides face inward.
const head=[];
for(let i=0;i<glb.positions.length;i+=3)if(glb.positions[i+1]*HEIGHT>.02)head.push([glb.positions[i]*HEIGHT,glb.positions[i+1]*HEIGHT,glb.positions[i+2]*HEIGHT]);
const lion=lionSculpt(),whale=makeShape();
const fieldOf=(skin,hat)=>(x,y,z)=>skin(x/hat.unit,(y-hat.worn[1])/hat.unit,(z-hat.worn[2])/hat.unit)*hat.unit;
const march=(f,[x,y,z],[dx,dy,dz],reach)=>{
  for(let t=0;t<=reach;){const d=f(x+dx*t,y+dy*t,z+dz*t);if(d<0)return t;t+=Math.max(d,.0002);}
  return Infinity;
};
const showsThrough=f=>head.filter(p=>{
  const d=f(...p);if(d<0||d>.015)return false;
  const c=[0,Math.min(.056,Math.max(.025,p[1])),.006],v=[c[0]-p[0],c[1]-p[1],c[2]-p[2]],L=Math.hypot(...v);
  if(L<1e-9)return false;
  const inward=v.map(value=>value/L);
  return march(f,p,inward,Math.min(L,.015))<Infinity&&march(f,p,inward.map(value=>-value),.06)===Infinity;
}).length;
// Her eyes: the hat's front stays above them (nothing straight ahead of her upper lids).
const eyeTops=[-.008,.008].map(x=>{let z=-1;for(const p of head)if(Math.abs(p[0]-x)<.0015&&Math.abs(p[1]-.0485)<.0015)z=Math.max(z,p[2]);return [x,.0485,z];});
for(const [skin,hat] of [[lion.skin,FISH_HATS[0]],[whale.skin,FISH_HATS[1]]]) {
  const f=fieldOf(skin,hat);
  assert.equal(showsThrough(f),0,`her head does not show through the ${hat.id}`);
  for(const eye of eyeTops)assert.equal(march(f,eye,[0,0,1],.05),Infinity,`the ${hat.id} leaves her eyes clear`);
  // Covering her crown (2.5 cm: the whale's dome is tall), temples and the back of her head.
  // and coming down around it: behind her head at ear height and beside both cheeks.
  const probes=[[[0,.0725,.003],[0,1,0],.025],[[-.022,.065,.004],[-1,0,0],.015],[[.022,.065,.004],[1,0,0],.015],[[0,.066,-.012],[0,0,-1],.015],
    [[0,.05,-.012],[0,0,-1],.015],[[-.02,.047,.02],[-1,0,0],.015],[[.02,.047,.02],[1,0,0],.015]];
  for(const [from,direction,reach] of probes)assert(march(f,from,direction,reach)<=reach,`the ${hat.id} covers her head toward [${direction}]`);
  // Worn, not perched: the front edge of the opening is on her forehead, just above her eyes.
  let brim=Infinity;
  for(let y=.0485;y<.09&&brim===Infinity;y+=.0002)for(let z=.02;z<.05;z+=.0005)if(f(0,y,z)<0){brim=y;break;}
  assert(brim-.0485>.004&&brim-.0485<.013,`the ${hat.id}'s front edge sits on her forehead (${brim})`);
}
// The lion is made deeper behind its axis for her head (head-fit.ts); its face is the
// reference's, and its fur bands still lie on the cloth.
{
  const reference=makeSculpt();
  let seed=1,moved=0;
  const random=()=>(seed=seed*16807%2147483647)/2147483647;
  // Points on the reference's surface in front of the axis, from the jaw up.
  for(let i=0;i<400000;i++) {
    const x=(random()*2-1)*16,y=1+random()*16.5,z=-.5+random()*12;
    if(Math.abs(reference.skin(x,y,z))<.02)moved=Math.max(moved,Math.abs(lion.skin(x,y,z)));
  }
  assert(moved<.1,`the fitted lion keeps the reference's face (${moved})`);
  for(const tube of lion.tubes)for(const [x,y,z,r] of tube.f.pts)assert(Math.abs(lion.skin(x,y,z))<r,`the lion's ${tube.name} lies on its cloth`);
  // Its hem knots sit at the reference's angles about the axis (head-fit.ts HEM), on the section at y = -8.
  const zc=reference.P.zc,N=720;
  const lengths=sculpt=>{
    const s=[0];let previous=null;
    for(let i=0;i<=N;i++) {
      const angle=Math.PI*i/N,sx=Math.sin(angle),sz=Math.cos(angle);let r0=.2,r1=40;
      for(let k=0;k<40;k++){const r=(r0+r1)/2;if(sculpt.loft(sx*r,-8,zc+sz*r)<0)r0=r;else r1=r;}
      const point=[sx*r0,sz*r0];
      if(previous)s.push(s[i-1]+Math.hypot(point[0]-previous[0],point[1]-previous[1]));
      previous=point;
    }
    return s;
  };
  const from=lengths(reference),to=lengths(makeSculpt(HOOD_PROFILE));
  reference.P.ybotS.forEach(([fraction,y],knot)=>{
    const target=fraction*from[N];let i=0;while(i<N-1&&from[i+1]<target)i++;
    const at=i+(target-from[i])/(from[i+1]-from[i]),j=Math.min(N-1,Math.floor(at)),expected=(to[j]+(to[j+1]-to[j])*(at-j))/to[N];
    assert(Math.abs(lion.P.ybotS[knot][0]-expected)<2e-3&&Math.abs(lion.P.ybotS[knot][1]-y)<1e-3,`the lion's hem knot ${knot} keeps its angle (${expected})`);
  });
}
// The plush hats are the same size: the references frame them at 32 and 42.75 px per unit.
assert(Math.abs(FISH_HATS[0].unit/FISH_HATS[1].unit-32/42.75)<1e-12,'the lion and whale hats keep the sizes of their references');
const bowl=FISH_HATS[2],R=STEEL_BOWL.radius*bowl.unit,D=STEEL_BOWL.depth*bowl.unit,n=STEEL_BOWL.exponent;
let bowlDepth=0;
for(const [x,y,z] of head) {
  const r=Math.hypot(x,z-bowl.worn[2]),h=r<R?D*Math.pow(1-Math.pow(r/R,n),1/n):0;
  if(r<R)bowlDepth=Math.max(bowlDepth,y-(bowl.worn[1]+h));
  else bowlDepth=Math.max(bowlDepth,y-bowl.worn[1]);
}
assert(bowlDepth<.0005,`the bowl rests on her head (${bowlDepth} m)`);

// Hanging parts on the stands clear the floor: lion tassels and whale pompoms.
const lionTasselBottom=FISH_HATS[0].standHeight+FISH_HATS[0].stand[1]-(16.95+2.55)*FISH_HATS[0].unit;
const whalePomBottom=FISH_HATS[1].standHeight+FISH_HATS[1].stand[1]-(13.55+1.92)*FISH_HATS[1].unit;
assert(lionTasselBottom>.0035&&whalePomBottom>.0035,`tassels clear the floor (${lionTasselBottom}, ${whalePomBottom})`);

// Hanging pompoms: plumb at rest, swinging when the hat accelerates or turns, then at rest again.
{
  const hat=new Object3D(),pendulum=new Pendulum(new Vector3(7.45,-8.45,4.25)),gravity=new Vector3(0,-1,0),dt=1/60;
  hat.scale.setScalar(.0033);hat.updateMatrixWorld();
  pendulum.settle(gravity);
  const run=(seconds,each)=>{let peak=0;for(let t=0;t<seconds;t+=dt){each?.(t);hat.updateMatrixWorld();pendulum.update(dt,gravity,hat);peak=Math.max(peak,Math.abs(pendulum.swing),Math.abs(pendulum.tilt));}return peak;};
  assert(run(.5)<1e-6,'a still hat leaves its pompoms plumb');
  gravity.set(-.5,-1,0);
  const pushed=run(.3);gravity.set(0,-1,0);
  assert(pushed>.2,`pompoms swing when the hat accelerates (${pushed})`);
  run(2.5);
  assert(Math.abs(pendulum.swing)<.01&&Math.abs(pendulum.tilt)<.01,'and come back to rest');
  const turned=run(.4,t=>{hat.rotation.y=8*t;});
  assert(turned>.05,`pompoms fling when the head turns (${turned})`);
  pendulum.settle(gravity);gravity.set(.6,-1,0);
  run(1,()=>{});
  const limited=new Pendulum(new Vector3(7.45,-8.45,4.25));limited.settle(gravity,{swing:[-Infinity,0]});
  for(let t=0;t<1;t+=dt)limited.update(dt,gravity,hat,{swing:[-Infinity,0]});
  assert(limited.swing<=0,'a contact limit holds the pompom');
  // Teleporting the hat's orientation after cut() must not fling the pendulum.
  const tele=new Pendulum(new Vector3(7.45,-8.45,4.25));gravity.set(0,-1,0);
  hat.rotation.set(0,Math.PI/2,0);hat.updateMatrixWorld();
  tele.settle(gravity);tele.update(dt,gravity,hat);tele.update(dt,gravity,hat);
  hat.rotation.set(0,0,0);hat.updateMatrixWorld();
  tele.cut();
  let telePeak=0;
  for(let t=0;t<.5;t+=dt){tele.update(dt,gravity,hat);telePeak=Math.max(telePeak,Math.abs(tele.swing),Math.abs(tele.tilt));}
  assert(telePeak<1e-6,`cut() prevents orientation teleports from flinging pompoms (${telePeak})`);
}

// The jelly's rules: wear at the stands, swap there, take off away from them.
const stand=(x,z,grounded=true)=>{body.center.set(x,.03,z);body.grounded=grounded;physics.step(PHYS.step);physics.update();};
const front=HAT_STANDS.z+.075;
stand(0,0);
assert.equal(physics.availableIndex,-1,'no hat from her spawn point');
assert.equal(physics.interactionDistance,Infinity);
stand(HAT_STANDS.x[0],front);
assert.equal(physics.availableIndex,0,'the lion hat is nearest at the left stand');
assert(physics.wear(0)&&physics.wornIndex===0,'she wears the lion hat');
stand(HAT_STANDS.x[1],front);
assert.equal(physics.swapIndex,1,'at the stands, the next hat is offered as a swap');
assert.equal(physics.takeOff(),-1,'a worn hat is not taken off at the stands');
assert.equal(physics.swap(1),0,'the swap returns the lion hat');
assert.equal(physics.wornIndex,1);
stand(HAT_STANDS.x[1],front+.2);
assert(Number.isFinite(physics.interactionDistance),'away from the stands the hat can be taken off');
assert.equal(physics.takeOff(),1,'take off returns the whale hat home');
assert.equal(physics.wornIndex,null);

// Her contact flag flickers as she walks: a short airborne spell keeps the prompt.
stand(HAT_STANDS.x[2],front);
stand(HAT_STANDS.x[2],front,false);
assert.equal(physics.availableIndex,2,'a step between contacts keeps the prompt');
for(let t=0;t<.4;t+=PHYS.step)physics.step(PHYS.step);
assert.equal(physics.availableIndex,-1,'a real hop hides it');

// An ordinary jump lifts a worn hat a little off her head and lands it again.
stand(HAT_STANDS.x[2],front);
physics.wear(2);physics.jump();
let peak=0;
for(let t=0;t<.2;t+=PHYS.step) {
  physics.step(PHYS.step);physics.wornPlacement(2,position,orientation);peak=Math.max(peak,position.y-FISH_HATS[2].worn[1]);
}
physics.wornPlacement(2,position,orientation);
assert(peak>.005&&peak<.008,`the worn hat hops (${peak})`);
assert(Math.abs(position.y-FISH_HATS[2].worn[1])<1e-9,'and lands back on its seat');

console.log('Fish hat seats, fit, stand rules, walking grace and jump hop passed',{bowlDepth,lionTasselBottom,whalePomBottom});
