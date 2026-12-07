/**
 * Merging a hat's skin slabs (quilting, normals, non-manifold repair) costs a few hundred
 * milliseconds and needs the hat's whole shape, so it runs in a worker of its own. The
 * worker answers one `{slabs}` message with `T` (its merged skin and extras) or `{error}`.
 */
export function mergeInWorker<T>(worker:Worker,slabs:readonly object[],extra?:Record<string,unknown>):Promise<T> {
  return new Promise<T>((resolve,reject)=>{
    worker.onmessage=(event:MessageEvent<T&{error?:string}>)=>{
      worker.terminate();
      if(event.data.error)reject(new Error(event.data.error)); else resolve(event.data);
    };
    worker.onerror=event=>{worker.terminate();reject(new Error(event.message||'A hat skin worker failed'));};
    worker.onmessageerror=()=>{worker.terminate();reject(new Error('A hat skin worker returned an unreadable message'));};
    const transfer:ArrayBuffer[]=[];
    const collect=(value:unknown)=>{
      if(!value||typeof value!=='object')return;
      if(Array.isArray(value)){for(const item of value)collect(item);return;}
      for(const buffer of skinBuffers(value))if(!transfer.includes(buffer))transfer.push(buffer);
    };
    collect(slabs);
    if(extra)for(const value of Object.values(extra))collect(value);
    worker.postMessage({...extra,slabs},transfer);
  });
}

/** Shift mesh positions inward along unit normals so a coarse shadow proxy stays behind the fine skin. */
export function insetPositions(positions:Float32Array,normals:Float32Array,inset:number) {
  for(let i=0;i<positions.length;i++)positions[i]-=normals[i]*inset;
  return positions;
}

/** Typed-array buffers of a merged skin, for transfer. */
export function skinBuffers(skin:object):ArrayBuffer[] {
  const seen=new Set<ArrayBuffer>(),buffers:ArrayBuffer[]=[];
  for(const value of Object.values(skin)) {
    if(ArrayBuffer.isView(value)&&!seen.has(value.buffer as ArrayBuffer)) {
      seen.add(value.buffer as ArrayBuffer);buffers.push(value.buffer as ArrayBuffer);
    }
  }
  return buffers;
}
