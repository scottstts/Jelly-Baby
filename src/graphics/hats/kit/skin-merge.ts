/**
 * Merging a hat's skin slabs (quilting, normals, non-manifold repair) costs a few hundred
 * milliseconds and needs the hat's whole shape, so it runs in a worker of its own. The
 * worker answers one `{slabs}` message with `T` (its merged skin and extras) or `{error}`.
 */
export function mergeInWorker<T>(worker:Worker,slabs:unknown[]):Promise<T> {
  return new Promise<T>((resolve,reject)=>{
    worker.onmessage=(event:MessageEvent<T&{error?:string}>)=>{
      worker.terminate();
      if(event.data.error)reject(new Error(event.data.error)); else resolve(event.data);
    };
    worker.onerror=event=>{worker.terminate();reject(new Error(event.message||'A hat skin worker failed'));};
    worker.postMessage({slabs});
  });
}

/** Typed-array buffers of a merged skin, for transfer. */
export function skinBuffers(skin:object):ArrayBuffer[] {
  return Object.values(skin).filter(ArrayBuffer.isView).map(view=>view.buffer as ArrayBuffer);
}
