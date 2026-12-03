import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { tailRig } from './tail.ts';
import { assetBuffer } from '../../../asset-pack/source.ts';

/** Standing height in metres. The authored model is one unit tall. */
export const FISH_HEIGHT=.08;

export type FishModel=Awaited<ReturnType<typeof loadFishModel>>;

/** The one authored GLB: mesh, texture, five-bone rig and its walk/jump clips. */
export async function loadFishModel() {
  const gltf=await new GLTFLoader().parseAsync(await assetBuffer('model/big-fat-fish.glb'),'');
  let skinned:THREE.SkinnedMesh|undefined;
  gltf.scene.traverse(object=>{if(object instanceof THREE.SkinnedMesh)skinned=object;});
  if(!skinned)throw new Error('The big fat fish model has no skinned mesh');
  const geometry=skinned.geometry,material=skinned.material as THREE.MeshStandardMaterial;
  const attribute=(name:string)=>{
    const value=geometry.getAttribute(name);
    if(!value)throw new Error(`The big fat fish model is missing its ${name} attribute`);
    return value as THREE.BufferAttribute;
  };
  const source=attribute('position'),rest=new Float32Array(source.count*3),positions=new Float32Array(source.count*3);
  for(let i=0;i<source.count;i++) {
    rest[i*3]=source.getX(i);rest[i*3+1]=source.getY(i);rest[i*3+2]=source.getZ(i);
  }
  for(let i=0;i<rest.length;i++)positions[i]=rest[i]*FISH_HEIGHT;
  const index=geometry.getIndex();
  if(!index||!material.map)throw new Error('The big fat fish model is missing its index or texture');
  const indices=new Uint32Array(index.array),tail=tailRig(rest,indices);
  const skinIndex=attribute('skinIndex'),skinWeight=attribute('skinWeight');
  const walk=gltf.animations.find(clip=>clip.name==='walk'),jump=gltf.animations.find(clip=>clip.name==='jump');
  const rootBone=skinned.skeleton.bones.findIndex(bone=>bone.name==='root');
  if(!walk||!jump||rootBone<0)throw new Error('The big fat fish model is missing its rig or clips');
  return {
    positions,normals:new Float32Array(attribute('normal').array),indices,
    /** Static per-vertex data for the material; rest positions stay in model units. */
    attributes:{
      uv:new THREE.BufferAttribute(new Float32Array(attribute('uv').array),2),
      restPosition:new THREE.BufferAttribute(rest,3),
      faceMask:new THREE.BufferAttribute(new Float32Array(attribute('_face').array),1),
      tailWeight:new THREE.BufferAttribute(tail.weights,1),
    },
    /** The tail vertex its sway pivots about. */
    tailPivot:tail.pivot,
    skinIndex:skinIndex.array,skinWeight:skinWeight.array,
    map:material.map,root:gltf.scene,skeleton:skinned.skeleton,rootBone,clips:{walk,jump},
    /** The skinned source is only needed while baking cage poses. */
    disposeSource:()=>{geometry.dispose();material.dispose();skinned!.skeleton.dispose();},
  };
}
