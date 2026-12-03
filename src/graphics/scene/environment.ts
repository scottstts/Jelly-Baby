import * as THREE from 'three/webgpu';
import { NIGHT_ENVIRONMENT } from './night-environment.generated.ts';
import { STUDIO_ENVIRONMENT } from './studio-environment.generated.ts';
import { assetBuffer, type AssetPath } from '../../asset-pack/source.ts';


type BakedEnvironmentMetadata={
  readonly width:number;
  readonly height:number;
  readonly incoming:readonly [number,number,number];
  readonly color:readonly [number,number,number];
  readonly sourceSpread:readonly [number,number,number];
  readonly windowFraction:number;
  readonly irradiance:number;
};

async function loadBakedEnvironment(path:AssetPath,metadata:BakedEnvironmentMetadata,label:string) {
  const bytes=await assetBuffer(path),expected=metadata.width*metadata.height*4*2;
  if(bytes.byteLength!==expected)throw new Error(`${label} environment has ${bytes.byteLength} bytes; expected ${expected}`);
  const source=new THREE.DataTexture(new Uint16Array(bytes),metadata.width,metadata.height,THREE.RGBAFormat,THREE.HalfFloatType);
  source.minFilter=source.magFilter=THREE.LinearFilter;source.generateMipmaps=false;source.flipY=false;source.needsUpdate=true;
  return {
    source,
    lighting:{
      incoming:new THREE.Vector3(...metadata.incoming),
      color:new THREE.Color().setRGB(...metadata.color,THREE.LinearSRGBColorSpace),
      sourceSpread:new THREE.Vector3(...metadata.sourceSpread),
      windowFraction:metadata.windowFraction,irradiance:metadata.irradiance,
    },
  };
}

export async function loadEnvironment(renderer:THREE.WebGPURenderer,scene:THREE.Scene,night=false) {
  const metadata=night?NIGHT_ENVIRONMENT:STUDIO_ENVIRONMENT;
  const {source,lighting}=await loadBakedEnvironment(night?'night.rgba16f':'bg_room_studio.rgba16f',metadata,night?'night':'studio');
  source.mapping=THREE.EquirectangularReflectionMapping;
  source.colorSpace=THREE.LinearSRGBColorSpace;
  const intensity=night?.45:.9;
  lighting.irradiance*=intensity/.9;
  const pmrem=new THREE.PMREMGenerator(renderer);
  const target=pmrem.fromEquirectangular(source);pmrem.dispose();
  const apply=()=>{scene.environment=target.texture;scene.environmentIntensity=intensity;};
  if(!night)apply();
  return {...lighting,intensity,reflectionTexture:source,apply,dispose:()=>{target.dispose();source.dispose();}};
}
