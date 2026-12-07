import * as THREE from 'three/webgpu';
import type { CollisionBox } from '../../../../facilities/collision.ts';
import { turned } from '../../../../graphics/shared/manufactured-geometry.ts';
import { makeSwingWoodMaterial } from '../../../../graphics/shared/wood-material.ts';
import { FISH_HATS, type FishHatIndex, type HatBuild } from '../../../../graphics/hats/catalog.ts';
import { HAT_STANDS } from '../../layout.ts';

/** Layer the main camera does not render: shadow-only stand-ins live here. */
const SHADOW_ONLY_LAYER=1;

/**
 * The turned stand's post for a dome centred `height` above the floor: a moulded foot,
 * a slim column and a collar under the dome, as one revolved profile [radius, height].
 */
function standProfile(height:number) {
  const s=HAT_STANDS,top=height-s.dome[1]*.35;
  return [
    [0,0],[s.foot,0],[s.foot,s.footHeight*.45],[s.foot*.9,s.footHeight*.85],[s.foot*.62,s.footHeight],
    [s.post*1.5,s.footHeight*1.35],[s.post,s.footHeight*2.2],[s.post*.92,top-.012],[s.post*1.25,top-.008],
    [s.post*1.6,top-.0055],[s.post*1.25,top-.0035],[s.post*1.1,top],[0,top],
  ];
}

const AXES={xAxis:{x:1,y:0,z:0},yAxis:{x:0,y:1,z:0},zAxis:{x:0,y:0,z:1}};

/** Three free-standing hat stands on the floor and the hats themselves, on them or worn. */
export class HatStands {
  readonly group=new THREE.Group();
  readonly hats:readonly HatBuild[];
  /** Every stand and hat box, for registering the broad phase once. */
  readonly collisionBoxes:CollisionBox[]=[];
  private readonly standBoxes:CollisionBox[][]=[];
  private readonly hatBoxes:CollisionBox[]=[];
  private readonly shadowBody=new THREE.SphereGeometry(1,16,12);
  private readonly shadowBodyMaterial=new THREE.MeshBasicNodeMaterial();
  private readonly shadowBodies:THREE.Mesh[]=[];
  private active:CollisionBox[]=[];

  constructor(hats:readonly HatBuild[]) {
    this.hats=hats;
    this.group.name='hat-stands';
    const timber=makeSwingWoodMaterial(),s=HAT_STANDS;
    const dome=new THREE.SphereGeometry(1,48,24,0,Math.PI*2,0,Math.PI*.62);
    dome.scale(s.dome[0],s.dome[1],s.dome[2]);
    hats.forEach((hat,i)=>{
      const spec=FISH_HATS[i],x=s.x[i],height=spec.standHeight;
      const stand=new THREE.Group();stand.name=`hat-stand-${spec.id}`;stand.position.set(x,0,s.z);
      const post=new THREE.Mesh(turned(standProfile(height),40),timber);post.name='hat-stand-post';
      const block=new THREE.Mesh(dome,timber);block.name='hat-stand-dome';block.position.y=height;
      stand.add(post,block);this.group.add(stand);

      // The stand: its foot, its post and dome. The hat: its cloth's own bounds, while on it.
      const at=(y:number)=>new THREE.Vector3(x,y,s.z);
      this.standBoxes.push([
        {center:at(s.footHeight/2),...AXES,halfSize:new THREE.Vector3(s.foot,s.footHeight/2,s.foot)},
        {center:at(height/2),...AXES,halfSize:new THREE.Vector3(s.post*1.6,height/2,s.post*1.6)},
        {center:at(height+s.dome[1]*.3),...AXES,halfSize:new THREE.Vector3(s.dome[0],s.dome[1]*.7,s.dome[2])},
      ]);
      hat.root.name=spec.id;hat.root.scale.setScalar(spec.unit);
      this.prepareFacilityShadows(hat);
      hat.cloth.geometry.computeBoundingBox();
      const bounds=hat.cloth.geometry.boundingBox!,centre=bounds.getCenter(new THREE.Vector3()),size=bounds.getSize(new THREE.Vector3());
      this.hatBoxes.push({
        center:new THREE.Vector3(x+spec.stand[0]+centre.x*spec.unit,height+spec.stand[1]+centre.y*spec.unit,s.z+spec.stand[2]+centre.z*spec.unit),
        ...AXES,halfSize:size.multiplyScalar(spec.unit/2),
      });
      this.group.add(hat.root);this.placeOnStand(i as FishHatIndex);
    });
    // Fish-world props never receive jelly caustics; opting out avoids compiling dead
    // caustic sampling into every hat material during pipeline warm-up.
    this.group.traverse(object=>{if(object instanceof THREE.Mesh)object.receiveCaustics=false;});
    this.collisionBoxes.push(...this.standBoxes.flat(),...this.hatBoxes);
    this.setWornCollision(null);
  }

  /**
   * The facility shadow proxies draw source geometry with their own material, which cannot
   * place GPU-simulated strands, so fur is left out of them. A fur-only pompom would then
   * cast just its small core: each core tagged with `furRadius` gets an unrendered sphere
   * of most of the fur's reach to cast for it, and the enclosed core itself is skipped.
   */
  private prepareFacilityShadows(hat:HatBuild) {
    for(const system of hat.systems)system.mesh.userData.facilityShadow=false;
    const cores:THREE.Mesh[]=[];
    hat.root.traverse(object=>{if(object instanceof THREE.Mesh&&object.userData.furRadius)cores.push(object);});
    for(const core of cores) {
      core.userData.facilityShadow=false;
      const body=new THREE.Mesh(this.shadowBody,this.shadowBodyMaterial);body.name='pompom-shadow';
      body.scale.setScalar(core.userData.furRadius*.85);body.layers.set(SHADOW_ONLY_LAYER);
      body.userData.groundReceiver=true;
      core.add(body);this.shadowBodies.push(body);
    }
  }

  /** The boxes she collides with now: every stand, and each hat that is on its stand. */
  get activeBoxes():readonly CollisionBox[] {return this.active;}

  setWornCollision(worn:FishHatIndex|null) {
    this.active=[...this.standBoxes.flat(),...this.hatBoxes.filter((_,i)=>i!==worn)];
  }

  placeOnStand(index:FishHatIndex) {
    const hat=this.hats[index],spec=FISH_HATS[index],seat=spec.stand;
    if(hat.root.parent!==this.group)this.group.attach(hat.root);
    hat.root.position.set(HAT_STANDS.x[index]+seat[0],spec.standHeight+seat[1],HAT_STANDS.z+seat[2]);
    hat.root.quaternion.identity();hat.root.scale.setScalar(spec.unit);
    hat.root.updateWorldMatrix(true,true);
  }

  /** A worn hat lives under `parent` (an untransformed root) and is placed in world space. */
  setWorn(index:FishHatIndex,parent:THREE.Object3D) {
    const hat=this.hats[index];
    if(hat.root.parent!==parent)parent.attach(hat.root);
  }

  updateWorn(index:FishHatIndex,position:THREE.Vector3,orientation:THREE.Quaternion) {
    const root=this.hats[index].root;
    root.position.copy(position);root.quaternion.copy(orientation);root.scale.setScalar(FISH_HATS[index].unit);
    root.updateWorldMatrix(true,true);
  }

  /** All three stands with their hats, for the shadow systems. */
  get bounds() {
    const s=HAT_STANDS,top=Math.max(...FISH_HATS.map(hat=>hat.standHeight))+.09;
    return new THREE.Box3(new THREE.Vector3(s.x[0]-.075,0,s.z-.06),new THREE.Vector3(s.x[2]+.075,top,s.z+.06));
  }

  dispose() {
    for(const body of this.shadowBodies)body.removeFromParent();
    this.shadowBodies.length=0;
    this.shadowBody.dispose();this.shadowBodyMaterial.dispose();
    for(const hat of this.hats){hat.root.removeFromParent();hat.dispose();}
    const geometries=new Set<THREE.BufferGeometry>(),materials=new Set<THREE.Material>();
    this.group.traverse(object=>{if(object instanceof THREE.Mesh){geometries.add(object.geometry);materials.add(object.material as THREE.Material);}});
    geometries.forEach(geometry=>geometry.dispose());materials.forEach(material=>material.dispose());this.group.removeFromParent();
  }
}
