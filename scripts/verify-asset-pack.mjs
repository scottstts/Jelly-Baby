import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assetRoot, buildAssetPack } from './asset-pack.mjs';
import { ASSET_ENTRIES, ASSET_PACK_FILE } from '../src/asset-pack/manifest.generated.ts';
import { demux } from '../src/asset-pack/source.ts';
import { startupAssetPaths } from '../src/asset-pack/startup.ts';

const pack=buildAssetPack();
assert.equal(pack.fileName,ASSET_PACK_FILE,'the generated manifest names the pack built from src/assets');
for(const entry of pack.entries) {
  const manifest=ASSET_ENTRIES[entry.path];
  assert(manifest,`${entry.path} is in the manifest`);
  assert.equal(manifest.offset,entry.offset);assert.equal(manifest.size,entry.size);
}

// Each load group must be one contiguous run, so it costs exactly one range request.
const orders=paths=>paths.map(path=>ASSET_ENTRIES[path].order).sort((a,b)=>a-b);
const contiguous=values=>values.every((value,i)=>i===0||value===values[i-1]+1);
for(const mobile of [false,true])assert(contiguous(orders(startupAssetPaths(mobile))),`${mobile?'mobile':'desktop'} startup assets are one range`);
const grass=Object.keys(ASSET_ENTRIES).filter(path=>path.startsWith('grass_texture/'));
assert.equal(grass.length,4);assert(contiguous(orders(grass)),'the Soccer turf maps are one range');

// Stream every group through the splitter with awkward chunk boundaries and
// compare each delivered buffer with the source file.
let seed=0x9e3779b9;
const random=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)/4294967296;};
const groups={
  desktop:startupAssetPaths(false),mobile:startupAssetPaths(true),fish:['model/big-fat-fish.glb'],grass,
  everything:Object.keys(ASSET_ENTRIES),
};
for(const [name,paths] of Object.entries(groups)) {
  for(const chunking of ['tiny','mixed','large']) {
    const sorted=[...paths].sort((a,b)=>ASSET_ENTRIES[a].order-ASSET_ENTRIES[b].order);
    const delivered=new Map();
    const items=sorted.map(path=>({
      deferred:{path,settled:false,resolve:buffer=>delivered.set(path,buffer)},
      entry:ASSET_ENTRIES[path],bytes:null,filled:0,
    }));
    const start=items[0].entry.offset,last=items.at(-1).entry,end=last.offset+last.size;
    const range=new Uint8Array(pack.pak.buffer,pack.pak.byteOffset+start,end-start);
    let position=0,next=0;
    while(position<range.length) {
      const size=chunking==='tiny'?1+Math.floor(random()*97):chunking==='mixed'?1+Math.floor(random()**3*3_000_000):8_388_608;
      const chunk=range.subarray(position,Math.min(range.length,position+size));
      // Copy so the splitter cannot rely on the chunk sharing the pack's memory.
      next=demux(items,next,chunk.slice(),start+position);position+=chunk.length;
      if(chunking==='tiny'&&position>4_000_000)break;
    }
    if(chunking==='tiny'&&position<range.length) {
      next=demux(items,next,range.subarray(position).slice(),start+position);
    }
    assert.equal(next,items.length,`${name}/${chunking}: every entry completes`);
    for(const path of sorted) {
      const expected=readFileSync(join(assetRoot,path)),buffer=delivered.get(path);
      assert(buffer instanceof ArrayBuffer,`${name}/${chunking}: ${path} resolved`);
      assert.equal(buffer.byteLength,expected.length,`${name}/${chunking}: ${path} owns an exact-size buffer`);
      assert(Buffer.from(buffer).equals(expected),`${name}/${chunking}: ${path} bytes match the source`);
    }
  }
}
console.log(`Asset pack ${ASSET_PACK_FILE} matches src/assets; every load group is one range and splits back into its exact files.`);
