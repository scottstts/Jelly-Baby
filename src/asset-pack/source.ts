import { ASSET_ENTRIES, ASSET_PACK_FILE, REPO_ASSET_URLS, type AssetPath } from './manifest.generated.ts';

export type { AssetPath };

/**
 * Public bucket that holds the uploaded packs. A build may override it with
 * VITE_ASSET_PACK_BASE (absolute, or relative to the page), which also lifts the
 * loopback exclusion so the pack path can be exercised against `vite preview`.
 */
const ASSET_PACK_BASE='https://pub-09a46ed118c947db8fd4c225e4e034cc.r2.dev/';
/** A range response that delivers no bytes for this long is abandoned for the repo copy. */
const PACK_STALL_MS=15_000;

/** `null` means "not from the pack": the caller loads the repository copy instead. */
type Slot=Promise<ArrayBuffer|null>;
type Deferred={path:AssetPath;resolve:(value:ArrayBuffer|null)=>void;settled:boolean};

const slots=new Map<AssetPath,Slot>();
let queued:Deferred[]=[];
let packFailed=false;
let resolvedPackURL:string|null|undefined;

const received=new Map<AssetPath,number>();
const progressListeners=new Set<()=>void>();
let progressFrame=0;

function isLoopback(hostname:string) {
  return hostname==='localhost'||hostname.endsWith('.localhost')||hostname==='127.0.0.1'||hostname==='[::1]'||hostname==='::1';
}

/** The pack is used only by production builds served from a real host. */
function packURL() {
  if(resolvedPackURL!==undefined)return resolvedPackURL;
  const env=import.meta.env as ImportMetaEnv|undefined;
  const override=env?.VITE_ASSET_PACK_BASE as string|undefined;
  if(!env?.PROD||typeof location==='undefined'||(!override&&isLoopback(location.hostname))) {
    resolvedPackURL=null;
  } else {
    resolvedPackURL=new URL(ASSET_PACK_FILE,new URL(override||ASSET_PACK_BASE,location.href)).href;
  }
  return resolvedPackURL;
}

function usingPack() {return !packFailed&&packURL()!==null;}

function reportBytes(path:AssetPath,bytes:number) {
  received.set(path,bytes);
  if(progressFrame||progressListeners.size===0)return;
  progressFrame=requestAnimationFrame(()=>{progressFrame=0;for(const listener of progressListeners)listener();});
}

/** Fraction of the given assets' bytes that has arrived, from either source. */
export function assetProgress(paths:readonly AssetPath[]) {
  let total=0,done=0;
  for(const path of paths) {
    const size=ASSET_ENTRIES[path].size;
    total+=size;done+=Math.min(size,received.get(path)??0);
  }
  return total>0?done/total:1;
}

/** Calls back (at most once per frame) while asset bytes arrive. Returns an unsubscribe. */
export function onAssetProgress(listener:()=>void) {
  progressListeners.add(listener);
  return ()=>{progressListeners.delete(listener);};
}

/**
 * Starts the pack transfer for assets that will be requested shortly, so the
 * download overlaps module loading and renderer start. Repository loads are
 * left to the HTML preloads and the loaders themselves.
 */
export function prefetchAssets(paths:readonly AssetPath[]) {
  if(!usingPack())return;
  for(const path of paths)if(!slots.has(path))slots.set(path,enqueue(path));
}

function enqueue(path:AssetPath):Slot {
  let deferred!:Deferred;
  const slot=new Promise<ArrayBuffer|null>(resolve=>{deferred={path,resolve,settled:false};});
  if(queued.length===0)queueMicrotask(flush);
  queued.push(deferred);
  return slot;
}

/** Requests made in the same task share range requests: one per run of adjacent pack entries. */
function flush() {
  const batch=queued.sort((a,b)=>ASSET_ENTRIES[a.path].order-ASSET_ENTRIES[b.path].order);queued=[];
  let run:Deferred[]=[];
  for(const deferred of batch) {
    const previous=run.at(-1);
    if(previous&&ASSET_ENTRIES[deferred.path].order!==ASSET_ENTRIES[previous.path].order+1){void fetchRun(run);run=[];}
    run.push(deferred);
  }
  if(run.length)void fetchRun(run);
}

/**
 * Streams one byte range and splits it straight into an owned buffer per asset,
 * so no consumer pins the whole range and each asset resolves as soon as its
 * last byte lands. Any failure is final for the pack: every unfinished asset in
 * the run, and every later request, falls back to the repository copy. This
 * never rejects, so an early prefetch cannot surface as an unhandled rejection.
 */
async function fetchRun(run:Deferred[]) {
  const url=packURL();
  const entries:RunItem[]=run.map(deferred=>({deferred,entry:ASSET_ENTRIES[deferred.path],bytes:null,filled:0}));
  const start=entries[0].entry.offset,last=entries.at(-1)!.entry,end=last.offset+last.size;
  const abort=new AbortController();
  let stall=0;
  const armStall=()=>{clearTimeout(stall);stall=window.setTimeout(()=>abort.abort(),PACK_STALL_MS);};
  try {
    if(packFailed||!url)throw new Error('Asset pack unavailable');
    armStall();
    const response=await fetch(url,{headers:{Range:`bytes=${start}-${end-1}`},signal:abort.signal});
    // Anything but a partial response would be the whole pack or an error page.
    if(response.status!==206||!response.body)throw new Error(`Asset pack range returned ${response.status}`);
    const reader=response.body.getReader();
    let position=start,next=0;
    for(;;) {
      const {done,value}=await reader.read();
      if(done)break;
      armStall();
      const chunkStart=position;position+=value.byteLength;
      next=demux(entries,next,value,chunkStart);
      if(position>end)throw new Error('Asset pack range returned more bytes than requested');
    }
    if(position!==end)throw new Error(`Asset pack range ended after ${position-start} of ${end-start} bytes`);
  } catch(error) {
    if(!packFailed)console.warn('[Jelly Baby] Asset pack unavailable; loading repository copies.',error);
    packFailed=true;abort.abort();
    for(const item of entries)if(!item.deferred.settled){item.deferred.settled=true;received.delete(item.deferred.path);item.deferred.resolve(null);}
  } finally {
    clearTimeout(stall);
  }
}

export type RunItem={deferred:Deferred;entry:{offset:number;size:number};bytes:Uint8Array|null;filled:number};

/**
 * Copies one chunk of a range response (starting at absolute pack offset
 * `chunkStart`) into the entries it overlaps, resolving each entry as it
 * completes. Padding between entries is skipped. Returns the next unfinished entry.
 */
export function demux(entries:RunItem[],next:number,chunk:Uint8Array,chunkStart:number) {
  const chunkEnd=chunkStart+chunk.byteLength;
  let cursor=chunkStart;
  while(next<entries.length&&cursor<chunkEnd) {
    const item=entries[next],entryEnd=item.entry.offset+item.entry.size;
    if(item.entry.offset>=chunkEnd)break;
    const from=Math.max(cursor,item.entry.offset),to=Math.min(chunkEnd,entryEnd);
    item.bytes??=new Uint8Array(item.entry.size);
    item.bytes.set(chunk.subarray(from-chunkStart,to-chunkStart),from-item.entry.offset);
    item.filled+=to-from;reportBytes(item.deferred.path,item.filled);
    if(item.filled===item.entry.size) {
      item.deferred.settled=true;item.deferred.resolve(item.bytes.buffer as ArrayBuffer);item.bytes=null;next++;
    }
    cursor=to;
  }
  return next;
}

/** The pack copy of an asset, or `null` when the repository copy must be used. */
function packed(path:AssetPath):Slot {
  const slot=slots.get(path);
  if(slot){slots.delete(path);return slot;}
  return usingPack()?enqueue(path):Promise.resolve(null);
}

async function fetchRepository(path:AssetPath) {
  const response=await fetch(REPO_ASSET_URLS[path]);
  if(!response.ok)throw new Error(`Could not load ${path} (${response.status})`);
  if(!response.body){const buffer=await response.arrayBuffer();reportBytes(path,buffer.byteLength);return buffer;}
  // Stream into a buffer of the expected size so the loading bar can follow it.
  const reader=response.body.getReader();
  let bytes=new Uint8Array(ASSET_ENTRIES[path].size),length=0;
  for(;;) {
    const {done,value}=await reader.read();
    if(done)break;
    if(length+value.byteLength>bytes.length){const grown=new Uint8Array(Math.max(bytes.length*2,length+value.byteLength));grown.set(bytes.subarray(0,length));bytes=grown;}
    bytes.set(value,length);length+=value.byteLength;reportBytes(path,length);
  }
  return length===bytes.length?bytes.buffer as ArrayBuffer:bytes.buffer.slice(0,length) as ArrayBuffer;
}

/** The asset's bytes in a buffer the caller owns. */
export async function assetBuffer(path:AssetPath):Promise<ArrayBuffer> {
  return await packed(path)??fetchRepository(path);
}

/**
 * Runs a URL-based loader (images) against the asset. Pack bytes are exposed
 * through a temporary object URL that is revoked once the loader finishes.
 */
export async function withAssetURL<T>(path:AssetPath,load:(url:string)=>Promise<T>):Promise<T> {
  const buffer=await packed(path);
  if(!buffer) {
    const result=await load(REPO_ASSET_URLS[path]);
    reportBytes(path,ASSET_ENTRIES[path].size);
    return result;
  }
  const url=URL.createObjectURL(new Blob([buffer],{type:ASSET_ENTRIES[path].type}));
  try {return await load(url);} finally {URL.revokeObjectURL(url);}
}
