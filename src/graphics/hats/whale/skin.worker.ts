import { makeShape, mergeSkin, type WhaleSlab } from './form.ts';
import { skinBuffers } from '../kit/skin-merge.ts';

export type WhaleSkin=ReturnType<typeof mergeSkin>;
export type WhaleEye=ReturnType<typeof makeShape>['EYE'];

/** Merges the whale's skin slabs off the main thread and reports its eye placement. */
self.onmessage=({data}:MessageEvent<{slabs:WhaleSlab[]}>)=>{
  try {
    const shape=makeShape(),skin=mergeSkin(shape,data.slabs);
    self.postMessage({skin,extra:{EYE:shape.EYE}},{transfer:skinBuffers(skin)});
  } catch(error) {
    self.postMessage({error:error instanceof Error?error.stack??error.message:String(error)});
  }
};
