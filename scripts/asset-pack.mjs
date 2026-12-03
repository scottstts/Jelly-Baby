// Builds the uncompressed, content-addressed asset pack for the deployed CDN
// copy of src/assets/, and the TypeScript manifest the runtime reads it with.
//
// Layout (little-endian):
//   0  "JBPK"           magic
//   4  u32 version      PAK_VERSION
//   8  u32 indexBytes   UTF-8 JSON index length
//   12 u32 dataStart    absolute offset of the first entry
//   16 JSON index       {version,alignment,entries:[{path,type,offset,size,sha256}]}
//   .. zero padding to ALIGNMENT, then entries, each starting on ALIGNMENT.
//
// Entry offsets are absolute and every entry is ALIGNMENT-aligned. Entries are
// ordered by load group so each group is one contiguous byte range: mobile
// startup = [wood_base_4k .. shared], desktop startup = [shared .. wood_base],
// then the lazily loaded fish and Soccer turf.
//
// The pack bytes are what is uploaded; changing ORDER, ALIGNMENT or the header
// changes the hash, the file name and requires a new upload.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath, URL } from 'node:url';

const PAK_VERSION=1;
const ALIGNMENT=64;
const MAGIC='JBPK';
export const assetRoot=fileURLToPath(new URL('../src/assets/',import.meta.url));
export const packOutputDir=fileURLToPath(new URL('../dev-assets/deployed_pack/',import.meta.url));
export const manifestPath=fileURLToPath(new URL('../src/asset-pack/manifest.generated.ts',import.meta.url));

const ORDER=[
  'wood_texture/wood_base_4k.jpg',
  'bg_room_studio.rgba16f',
  'night.rgba16f',
  'model/jelly-baby.bin',
  'model/jelly-baby.json',
  'wood_texture/wood_normal.png',
  'wood_texture/wood_roughness.jpg',
  'wood_texture/wood_base.jpg',
  'model/big-fat-fish.glb',
  'grass_texture/grass_base.jpg',
  'grass_texture/grass_normal.jpg',
  'grass_texture/grass_roughness.jpg',
  'grass_texture/grass_displacement.jpg',
];

const MIME={
  '.jpg':'image/jpeg',
  '.png':'image/png',
  '.json':'application/json',
  '.glb':'model/gltf-binary',
  '.bin':'application/octet-stream',
  '.rgba16f':'application/octet-stream',
};

function listAssets(dir) {
  const files=[];
  for(const name of readdirSync(dir)) {
    if(name.startsWith('.'))continue;
    const path=join(dir,name);
    if(statSync(path).isDirectory())files.push(...listAssets(path));
    else files.push(relative(assetRoot,path).split(sep).join('/'));
  }
  return files;
}

const align=value=>Math.ceil(value/ALIGNMENT)*ALIGNMENT;
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');

/** Deterministically builds and self-checks the pack in memory. */
export function buildAssetPack() {
  const present=listAssets(assetRoot).sort();
  const unordered=present.filter(path=>!ORDER.includes(path));
  const missing=ORDER.filter(path=>!present.includes(path));
  if(unordered.length)throw new Error(`Assets without a pack position (add them to ORDER in scripts/asset-pack.mjs): ${unordered.join(', ')}`);
  if(missing.length)throw new Error(`Ordered assets missing from src/assets: ${missing.join(', ')}`);

  const sources=ORDER.map(path=>{
    const type=MIME[path.slice(path.lastIndexOf('.'))];
    if(!type)throw new Error(`No MIME type for ${path}`);
    const bytes=readFileSync(join(assetRoot,path));
    return {path,type,bytes,sha256:sha256(bytes)};
  });

  // Offsets are written into the index, whose length moves the data start;
  // settle the fixed point (it converges in one or two passes).
  let dataStart=ALIGNMENT,indexBytes;
  for(let pass=0;;pass++) {
    let cursor=dataStart;
    const entries=sources.map(({path,type,bytes,sha256})=>{
      const entry={path,type,offset:cursor,size:bytes.length,sha256};
      cursor=align(cursor+bytes.length);
      return entry;
    });
    indexBytes=Buffer.from(JSON.stringify({version:PAK_VERSION,alignment:ALIGNMENT,entries}),'utf8');
    const required=align(16+indexBytes.length);
    if(required===dataStart)break;
    if(pass>8)throw new Error('Pack index offsets did not converge');
    dataStart=required;
  }

  const index=JSON.parse(indexBytes.toString('utf8'));
  const last=index.entries.at(-1);
  const pak=Buffer.alloc(last.offset+last.size);
  pak.write(MAGIC,0,'ascii');
  pak.writeUInt32LE(PAK_VERSION,4);
  pak.writeUInt32LE(indexBytes.length,8);
  pak.writeUInt32LE(dataStart,12);
  indexBytes.copy(pak,16);
  index.entries.forEach((entry,i)=>sources[i].bytes.copy(pak,entry.offset));

  // Re-parse the written header and compare every entry byte-for-byte.
  if(pak.toString('ascii',0,4)!==MAGIC||pak.readUInt32LE(4)!==PAK_VERSION||pak.readUInt32LE(12)!==dataStart)throw new Error('Pack header mismatch');
  const reread=JSON.parse(pak.toString('utf8',16,16+pak.readUInt32LE(8)));
  reread.entries.forEach((entry,i)=>{
    const slice=pak.subarray(entry.offset,entry.offset+entry.size);
    if(entry.offset%ALIGNMENT!==0)throw new Error(`${entry.path} is not ${ALIGNMENT}-byte aligned`);
    if(!slice.equals(sources[i].bytes)||sha256(slice)!==entry.sha256)throw new Error(`${entry.path} does not round-trip`);
  });

  const fileName=`jelly-assets-${sha256(pak).slice(0,16)}.pak`;
  return {fileName,pak,entries:index.entries,dataStart};
}

/** The runtime manifest: pack file name, entry ranges and the repo fallback URLs Vite emits. */
export function assetManifestSource({fileName,entries}) {
  const q=JSON.stringify;
  return `// Generated by scripts/pack-assets.mjs from src/assets/. Do not edit.
// Re-run \`npm run pack:assets\` after changing any runtime asset, then upload
// the new pack from dev-assets/deployed_pack/ to the asset CDN.

export const ASSET_PACK_FILE=${q(fileName)};

export type AssetPath=
${entries.map(entry=>`  |${q(entry.path)}`).join('\n')};

export type AssetEntry={readonly offset:number;readonly size:number;readonly type:string;readonly order:number};

/** Byte ranges inside ASSET_PACK_FILE, in pack order. */
export const ASSET_ENTRIES:Readonly<Record<AssetPath,AssetEntry>>={
${entries.map((entry,order)=>`  ${q(entry.path)}:{offset:${entry.offset},size:${entry.size},type:${q(entry.type)},order:${order}},`).join('\n')}
};

/** Repository copies Vite emits into dist/: the local source and the CDN fallback. */
export const REPO_ASSET_URLS:Readonly<Record<AssetPath,string>>={
${entries.map(entry=>`  ${q(entry.path)}:new URL(${q(`../assets/${entry.path}`)},import.meta.url).href,`).join('\n')}
};
`;
}
