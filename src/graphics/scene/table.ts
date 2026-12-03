import * as THREE from 'three/webgpu';
import { texture, positionWorld, vec2, normalMap, uniform } from 'three/tsl';
import type { RefractiveLightField } from '../optics/refractive-light.js';
import type { CausticReceivers } from '../optics/caustic-receivers.ts';
import type { FacilityShadows } from '../../facilities/shadows.ts';
import { withAssetURL } from '../../asset-pack/source.ts';
import { tableTexturePaths } from '../../asset-pack/startup.ts';

export type TableTextures={base:THREE.Texture;normal:THREE.Texture;roughness:THREE.Texture};

export async function loadTableTextures(mobile=false):Promise<TableTextures> {
  const loader=new THREE.TextureLoader();
  const [base,normal,roughness]=await Promise.all(tableTexturePaths(mobile).map(path=>withAssetURL(path,url=>loader.loadAsync(url))));
  base.colorSpace=THREE.SRGBColorSpace;
  for(const t of [base,normal,roughness]) {t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=8;}
  return {base,normal,roughness};
}

export function makeTable(_optics:RefractiveLightField,light:{color:THREE.Color;windowFraction:number;irradiance:number},facilities:FacilityShadows,caustics:CausticReceivers,textures:TableTextures) {
  const fraction=uniform(light.windowFraction);
  const {base,normal,roughness}=textures;
  const uv=positionWorld.xz.div(2.5).add(.5);
  const albedo=texture(base,uv).rgb;
  const material=new THREE.MeshPhysicalNodeMaterial({metalness:0,roughness:.26,clearcoat:.38,clearcoatRoughness:.23});
  // Plane UV-v points toward -Z; the metre-scaled world UV points toward +Z.
  material.normalNode=normalMap(texture(normal,uv),vec2(.27,-.27));
  material.roughnessNode=texture(roughness,uv).r.mul(.30).add(.12);
  // Nothing in any world lies below the tabletop and the orbit never goes
  // under it, so the floor never legitimately hides anything. Letting it
  // write depth made every foot, base and curb compete with it over a
  // near-tangent band only micrometres apart; that band won or lost for
  // single frames while moving. Draw the tabletop first without depth writes
  // so whatever rests on it always owns the contact edge.
  material.depthWrite=false;
  const mesh=new THREE.Mesh(new THREE.PlaneGeometry(200,200),material);
  mesh.renderOrder=-1;
  mesh.rotation.x=-Math.PI/2;mesh.position.y=-.00005;mesh.receiveCaustics=true;
  // Keep the table's established facility-shadow mask while moving the actual
  // caustic sampling into the same reusable receiver path as scene objects.
  caustics.registerGround(mesh,albedo,facilities,fraction);
  return {mesh,setLighting:(light:{windowFraction:number})=>{fraction.value=light.windowFraction;},dispose:()=>{mesh.geometry.dispose();material.dispose();[base,normal,roughness].forEach(t=>t.dispose());}};
}
