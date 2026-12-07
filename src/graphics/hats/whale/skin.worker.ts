import { makeHemY, mergeSkin, WHALE_EYE, type WhaleSlab } from './form.ts';
import { skinBuffers } from '../kit/skin-merge.ts';

export type WhaleSkin=ReturnType<typeof mergeSkin>;
export type WhaleEye=typeof WHALE_EYE;

/** Merges the whale's skin slabs off the main thread without constructing the full SDF shape. */
self.onmessage=({data}:MessageEvent<{slabs:WhaleSlab[];mirrorX?:{nx:number}}>)=>{
  try {
    const skin=mergeSkin({hemY:makeHemY()},data.slabs,data.mirrorX);
    self.postMessage({skin,extra:{EYE:WHALE_EYE}},{transfer:skinBuffers(skin)});
  } catch(error) {
    self.postMessage({error:error instanceof Error?error.stack??error.message:String(error)});
  }
};
