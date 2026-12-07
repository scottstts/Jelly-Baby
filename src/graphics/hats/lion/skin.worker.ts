import { mergeSkin, type Slab } from './form.ts';
import { lionSculpt } from './head-fit.ts';
import { skinBuffers } from '../kit/skin-merge.ts';

export type LionSkin=ReturnType<typeof mergeSkin>;

/** Merges the lion's skin slabs off the main thread (see kit/skin-merge.ts). */
self.onmessage=({data}:MessageEvent<{slabs:Slab[];mirrorX?:{nx:number}}>)=>{
  try {
    const skin=mergeSkin(lionSculpt(),data.slabs,data.mirrorX);
    self.postMessage({skin},{transfer:skinBuffers(skin)});
  } catch(error) {
    self.postMessage({error:error instanceof Error?error.stack??error.message:String(error)});
  }
};
