import { makeHemY, mergeSkin, WHALE_EYE, type WhaleSlab } from './form.ts';
import { insetPositions, skinBuffers } from '../kit/skin-merge.ts';

export type WhaleSkin=ReturnType<typeof mergeSkin>;
export type WhaleEye=typeof WHALE_EYE;
export type WhaleShadowProxy={positions:Float32Array;indices:Uint32Array};

type SkinRequest={slabs:WhaleSlab[];mirrorX?:{nx:number};proxy?:{slabs:WhaleSlab[];nx:number;inset:number}};

/** Merges the whale's skin slabs (and optional coarse shadow proxy) without constructing the full SDF shape. */
self.onmessage=({data}:MessageEvent<SkinRequest>)=>{
  try {
    const shape={hemY:makeHemY()};
    const skin=mergeSkin(shape,data.slabs,data.mirrorX);
    const transfer=skinBuffers(skin);
    let proxy:WhaleShadowProxy|undefined;
    if(data.proxy) {
      const coarse=mergeSkin(shape,data.proxy.slabs,{nx:data.proxy.nx});
      proxy={positions:insetPositions(coarse.positions,coarse.normals,data.proxy.inset),indices:coarse.indices};
      transfer.push(...skinBuffers(proxy));
    }
    self.postMessage({skin,proxy,extra:{EYE:WHALE_EYE}},{transfer});
  } catch(error) {
    self.postMessage({error:error instanceof Error?error.stack??error.message:String(error)});
  }
};
