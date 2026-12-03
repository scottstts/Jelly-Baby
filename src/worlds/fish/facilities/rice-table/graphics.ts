import * as THREE from 'three/webgpu';
import { attribute, color, float, mix, mx_noise_float, normalLocal, positionLocal, smoothstep } from 'three/tsl';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { CollisionBox } from '../../../../facilities/collision.ts';
import { turned } from '../../../../graphics/shared/manufactured-geometry.ts';
import { makeSwingWoodMaterial } from '../../../../graphics/shared/wood-material.ts';
import { RICE_BOWLS, RICE_TABLE } from '../../layout.ts';

/**
 * Rice bowl section (radius, height) in metres: a glazed foot ring, a rounded wall
 * that flares to a rolled lip, and the inner wall back down to the well.
 */
const BOWL_PROFILE=[
  [0,0],[.0041,0],[.0046,.0003],[.0048,.0012],[.0052,.0013],[.0061,.0018],[.0072,.0031],[.0082,.0049],
  [.0089,.0070],[.0094,.0091],[.0096,.0103],[.0094,.0107],[.0090,.0106],[.0087,.0098],[.0083,.0080],
  [.0075,.0059],[.0063,.0040],[.0047,.0028],[.0025,.0022],[0,.0021],
];
/** The heaped rice: a flat bottom hidden in the bowl, meeting the inner wall, domed well above the lip. */
const RICE={base:.0062,wall:.0088,rim:.0089,top:.0142};
/**
 * Toy grains, about 1.6× real scale against the bowl: length, width and thickness (metres).
 * Spread evenly by surface area, this many overlap about twice over, so the whole heap,
 * steep sides included, is grains; what little filler shows reads as rice deeper in.
 */
const GRAIN={length:.0013,width:.00058,thickness:.0005,count:1000};

function bowlMaterial() {
  const material=new THREE.MeshPhysicalNodeMaterial({roughness:.2,clearcoat:.85,clearcoatRoughness:.12});
  const y=positionLocal.y,outside=normalLocal.xz.dot(positionLocal.xz).greaterThan(0);
  // Cobalt underglaze: a band below the lip and a fine line above the foot, outside only.
  const band=smoothstep(.0076,.00775,y).mul(smoothstep(.0091,.00895,y));
  const line=smoothstep(.0029,.00305,y).mul(smoothstep(.0036,.00345,y));
  const ink=band.max(line).mul(float(outside));
  const glaze=color('#f6f2ea').mul(mx_noise_float(positionLocal.mul(2600)).mul(.012).add(.995));
  // The unglazed foot ring is warm biscuit.
  const foot=smoothstep(.0014,.0009,y).mul(float(outside));
  material.colorNode=mix(mix(glaze,color('#3557a3'),ink),color('#d9c6a5'),foot);
  material.roughnessNode=mix(float(.2),float(.72),foot);
  material.clearcoatNode=float(.85).mul(foot.oneMinus());
  return material;
}

/** Height of the heap's surface above the bowl's base at radius r (an ellipse dome). */
function heapHeight(r:number) {return RICE.rim+(RICE.top-RICE.rim)*Math.sqrt(Math.max(0,1-(r/RICE.wall)**2));}

/**
 * The heap under the grains, a little lower so it only shows in the gaps between them:
 * the shadowed rice deeper in the pile.
 */
function fillerGeometry() {
  const sink=GRAIN.thickness*.6,profile:number[][]=[[0,RICE.base],[RICE.wall-.0012,RICE.base]];
  const steps=16;
  for(let i=0;i<=steps;i++) {
    const r=RICE.wall*Math.cos(i/steps*Math.PI/2);
    profile.push([i===steps?0:r,heapHeight(r)-sink]);
  }
  return turned(profile,48);
}

function fillerMaterial() {
  const material=new THREE.MeshPhysicalNodeMaterial({roughness:.75});
  // Shadowed cooked rice, not a grey base: the few gaps must still read as rice.
  material.colorNode=color('#ece5d4').mul(mx_noise_float(positionLocal.mul(1400)).mul(.04).add(1));
  return material;
}

function mulberry32(seed:number) {
  let a=seed>>>0;
  return ()=>{
    a=a+0x6D2B79F5|0;
    let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;
    return ((t^t>>>14)>>>0)/4294967296;
  };
}

/**
 * Individual grains baked into one static geometry shared by every bowl: each a small
 * ellipsoid lying along the heap's surface at a random heading, tipped up a little at a
 * random angle as loose cooked rice sits, with a per-grain tint.
 */
function grainGeometry() {
  // Long axis along the sphere's poles, so the grain's outline from above is smooth.
  const template=new THREE.SphereGeometry(1,6,5);
  const tp=template.getAttribute('position'),tn=template.getAttribute('normal'),ti=template.getIndex()!;
  const vertsPer=tp.count,count=GRAIN.count;
  const positions=new Float32Array(vertsPer*count*3),normals=new Float32Array(vertsPer*count*3),tints=new Float32Array(vertsPer*count);
  const index=new Uint32Array(ti.count*count);
  const random=mulberry32(20261203),golden=Math.PI*(3-Math.sqrt(5));
  const n=new THREE.Vector3(),t=new THREE.Vector3(),b=new THREE.Vector3(),v=new THREE.Vector3(),basis=new THREE.Matrix4();
  const tilt=new THREE.Quaternion(),half={x:GRAIN.thickness/2,y:GRAIN.length/2,z:GRAIN.width/2};
  const a2=RICE.wall**2,b2=(RICE.top-RICE.rim)**2;
  // Cumulative surface area of the dome by radius, out to where it tucks under the lip, so
  // grains are spread evenly over the real surface: the steep sides get their share.
  const steps=256,reach=RICE.wall*.995,area=new Float64Array(steps+1);
  for(let i=1;i<=steps;i++) {
    const r0=reach*(i-1)/steps,r1=reach*i/steps;
    area[i]=area[i-1]+Math.PI*(r0+r1)*Math.hypot(r1-r0,heapHeight(r1)-heapHeight(r0));
  }
  const radiusAt=(fraction:number)=>{
    const target=fraction*area[steps];let i=1;
    while(i<steps&&area[i]<target)i++;
    return reach*(i-1+(target-area[i-1])/Math.max(1e-12,area[i]-area[i-1]))/steps;
  };
  for(let g=0;g<count;g++) {
    // Golden-angle spiral over equal areas, jittered so no pattern shows.
    const r=radiusAt(Math.min(1,Math.max(0,(g+.5+(random()-.5)*.9)/count))),angle=g*golden+(random()-.5)*.6;
    const x=r*Math.cos(angle),z=r*Math.sin(angle),y=heapHeight(r);
    n.set(x/a2,(y-RICE.rim)/b2,z/a2).normalize();
    // A random heading in the tangent plane, then a random tip about the grain's own width.
    t.set(Math.cos(random()*Math.PI*2),0,Math.sin(random()*Math.PI*2));
    t.addScaledVector(n,-t.dot(n)).normalize();b.crossVectors(n,t);
    tilt.setFromAxisAngle(b,(random()-.5)*.9);
    t.applyQuaternion(tilt);n.applyQuaternion(tilt);
    // Template x: thickness (surface normal), y: length, z: width (right-handed).
    basis.makeBasis(n,t,b).setPosition(x,y+GRAIN.thickness*(.05+random()*.25),z);
    const scale=.9+random()*.3,tint=.9+random()*.1,o=g*vertsPer;
    for(let i=0;i<vertsPer;i++) {
      v.set(tp.getX(i)*half.x*scale,tp.getY(i)*half.y*scale,tp.getZ(i)*half.z*scale).applyMatrix4(basis);
      const k=(o+i)*3;positions[k]=v.x;positions[k+1]=v.y;positions[k+2]=v.z;
      // Normals of a scaled sphere: divide by the scale, then turn with the grain.
      v.set(tn.getX(i)/half.x,tn.getY(i)/half.y,tn.getZ(i)/half.z).transformDirection(basis);
      normals[k]=v.x;normals[k+1]=v.y;normals[k+2]=v.z;
      tints[o+i]=tint;
    }
    for(let i=0;i<ti.count;i++)index[g*ti.count+i]=o+ti.getX(i);
  }
  template.dispose();
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));
  geometry.setAttribute('normal',new THREE.BufferAttribute(normals,3));
  geometry.setAttribute('grainTint',new THREE.BufferAttribute(tints,1));
  geometry.setIndex(new THREE.BufferAttribute(index,1));
  geometry.computeBoundingSphere();
  return geometry;
}

function grainMaterial() {
  // Cooked rice: near-white, a soft moist sheen and a faint gloss, each grain a shade apart.
  const material=new THREE.MeshPhysicalNodeMaterial({roughness:.36,clearcoat:.3,clearcoatRoughness:.3,sheen:.5,sheenRoughness:.4,sheenColor:new THREE.Color('#fffaf0')});
  material.colorNode=color('#fbf8ef').mul(attribute('grainTint','float'));
  return material;
}

/**
 * A low joiner's table in the shared timber finish with four porcelain bowls of
 * steamed rice. Bowls are separate draws sharing two geometries so eating only
 * toggles visibility.
 */
export class RiceTable {
  readonly group=new THREE.Group();
  readonly collisionBoxes:CollisionBox[]=[];
  private readonly bowls:THREE.Group[]=[];
  constructor() {
    const t=RICE_TABLE;
    this.group.name='rice-table';this.group.position.set(t.x,0,t.z);this.group.rotation.y=t.yaw;
    const timber=makeSwingWoodMaterial();
    const box=(name:string,width:number,height:number,depth:number,x:number,y:number,z:number,radius=.0014)=>{
      const mesh=new THREE.Mesh(new RoundedBoxGeometry(width,height,depth,3,radius),timber);
      mesh.name=name;mesh.position.set(x,y,z);mesh.castShadow=mesh.receiveShadow=true;this.group.add(mesh);return mesh;
    };
    const legHeight=t.height-t.topThickness+.0005,inset=t.legWidth/2+.004;
    const legX=t.length/2-inset,legZ=t.depth/2-inset;
    box('rice-tabletop',t.length,t.topThickness,t.depth,0,t.height-t.topThickness/2,0,.0018);
    for(const x of [-1,1])for(const z of [-1,1])box('rice-table-leg',t.legWidth,legHeight,t.legWidth,x*legX,legHeight/2,z*legZ,.0012);
    const apronY=t.height-t.topThickness-.0045;
    for(const z of [-1,1])box('rice-table-apron',t.length-2*inset,.009,.005,0,apronY,z*legZ);
    for(const x of [-1,1])box('rice-table-apron',.005,.009,t.depth-2*inset,x*legX,apronY,0);

    const bowlGeometry=turned(BOWL_PROFILE,48),filler=fillerGeometry(),grains=grainGeometry();
    const porcelain=bowlMaterial(),heap=fillerMaterial(),rice=grainMaterial();
    for(let i=0;i<RICE_BOWLS;i++) {
      const bowl=new THREE.Group();bowl.name='rice-bowl';
      bowl.position.set((i-(RICE_BOWLS-1)/2)*t.bowlSpacing,t.height,0);
      // Each heap is turned a little so the four do not read as copies.
      bowl.rotation.y=i*2.1;
      for(const [geometry,material] of [[bowlGeometry,porcelain],[filler,heap],[grains,rice]] as const) {
        const mesh=new THREE.Mesh(geometry,material);mesh.castShadow=mesh.receiveShadow=true;bowl.add(mesh);
      }
      this.bowls.push(bowl);this.group.add(bowl);
    }

    // World-space collision: one tabletop slab and one box per leg.
    const c=Math.cos(t.yaw),s=Math.sin(t.yaw);
    const xAxis={x:c,y:0,z:-s},yAxis={x:0,y:1,z:0},zAxis={x:s,y:0,z:c};
    const at=(x:number,y:number,z:number)=>new THREE.Vector3(t.x+x*c+z*s,y,t.z-x*s+z*c);
    this.collisionBoxes.push({center:at(0,t.height-t.topThickness/2,0),xAxis,yAxis,zAxis,halfSize:new THREE.Vector3(t.length/2,t.topThickness/2,t.depth/2)});
    for(const x of [-1,1])for(const z of [-1,1])this.collisionBoxes.push({
      center:at(x*legX,legHeight/2,z*legZ),xAxis,yAxis,zAxis,halfSize:new THREE.Vector3(t.legWidth/2,legHeight/2,t.legWidth/2),
    });
  }
  /** Show the first `count` bowls; eaten bowls are simply hidden. */
  setBowls(count:number) {this.bowls.forEach((bowl,i)=>{bowl.visible=i<count;});}
  /** Whole table envelope (with bowls) for the shadow systems. */
  get bounds() {
    const t=RICE_TABLE,r=Math.hypot(t.length,t.depth)/2+.002;
    return new THREE.Box3(new THREE.Vector3(t.x-r,0,t.z-r),new THREE.Vector3(t.x+r,t.height+.015,t.z+r));
  }
  dispose() {
    const geometries=new Set<THREE.BufferGeometry>(),materials=new Set<THREE.Material>();
    this.group.traverse(object=>{if(object instanceof THREE.Mesh){geometries.add(object.geometry);materials.add(object.material as THREE.Material);}});
    geometries.forEach(geometry=>geometry.dispose());materials.forEach(material=>material.dispose());this.group.removeFromParent();
  }
}
