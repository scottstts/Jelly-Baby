import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, URL } from 'node:url';
import { assetManifestSource, buildAssetPack, manifestPath } from './asset-pack.mjs';

const required=[
  new URL('../src/assets/bg_room_studio.rgba16f',import.meta.url),
  new URL('../src/graphics/scene/studio-environment.generated.ts',import.meta.url),
  new URL('../src/assets/night.rgba16f',import.meta.url),
  new URL('../src/graphics/scene/night-environment.generated.ts',import.meta.url),
];
const missing=required.filter(url=>!existsSync(url));
if(missing.length>0) {
  console.log(`Missing ${missing.length} prebaked environment asset${missing.length===1?'':'s'}; generating them before the production build.`);
  const script=fileURLToPath(new URL('./build-studio-environment.mjs',import.meta.url));
  const result=spawnSync(process.execPath,['--experimental-strip-types',script],{stdio:'inherit'});
  if(result.error)throw result.error;
  if(result.status!==0)process.exit(result.status??1);
  for(const url of required) {
    if(!existsSync(url))throw new Error(`Environment generation did not create ${fileURLToPath(url)}`);
  }
}

// A deployed build reads byte ranges of the named pack. If src/assets changed
// since the pack was made, those ranges would describe different bytes, so the
// build refuses to ship a stale manifest.
const pack=buildAssetPack();
const current=existsSync(manifestPath)?readFileSync(manifestPath,'utf8'):'';
if(current!==assetManifestSource(pack)) {
  console.error(`src/assets no longer matches the asset pack manifest (expected ${pack.fileName}).\nRun \`npm run pack:assets\`, upload the new pack from dev-assets/deployed_pack/ to the asset CDN, then build again.`);
  process.exit(1);
}
