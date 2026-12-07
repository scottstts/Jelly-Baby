import { mergeSkin, type Slab } from './form.ts';
import { lionSculpt } from './head-fit.ts';
import { insetPositions, skinBuffers } from '../kit/skin-merge.ts';

export type LionSkin=ReturnType<typeof mergeSkin>;
export type ShadowProxy={positions:Float32Array;indices:Uint32Array};

type SkinRequest={slabs:Slab[];mirrorX?:{nx:number};proxy?:{slabs:Slab[];nx:number;inset:number}};

/** Merges the lion's skin slabs (and optional coarse shadow proxy) off the main thread. */
self.onmessage=({data}:MessageEvent<SkinRequest>)=>{
  try {
    const sculpt=lionSculpt();
    const skin=mergeSkin(sculpt,data.slabs,data.mirrorX);
    const transfer=skinBuffers(skin);
    let proxy:ShadowProxy|undefined;
    if(data.proxy) {
      const coarse=mergeSkin(sculpt,data.proxy.slabs,{nx:data.proxy.nx});
      proxy={positions:insetPositions(coarse.positions,coarse.normals,data.proxy.inset),indices:coarse.indices};
      transfer.push(...skinBuffers(proxy));
    }
    self.postMessage({skin,proxy},{transfer});
  } catch(error) {
    self.postMessage({error:error instanceof Error?error.stack??error.message:String(error)});
  }
};
