// Writes the deployable asset pack to dev-assets/deployed_pack/ and the runtime
// manifest to src/asset-pack/manifest.generated.ts. See scripts/asset-pack.mjs.
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assetManifestSource, buildAssetPack, manifestPath, packOutputDir } from './asset-pack.mjs';

const pack=buildAssetPack();
mkdirSync(packOutputDir,{recursive:true});
for(const name of readdirSync(packOutputDir))if(name.endsWith('.pak')&&name!==pack.fileName)rmSync(join(packOutputDir,name));
writeFileSync(join(packOutputDir,pack.fileName),pack.pak);
writeFileSync(manifestPath,assetManifestSource(pack));

const mb=bytes=>`${(bytes/1048576).toFixed(2)} MB`;
console.log(`Wrote dev-assets/deployed_pack/${pack.fileName} (${mb(pack.pak.length)}, ${pack.entries.length} entries, data at ${pack.dataStart})`);
for(const entry of pack.entries)console.log(`  ${String(entry.offset).padStart(10)}  ${mb(entry.size).padStart(9)}  ${entry.path}`);
console.log('Upload the pack to the asset CDN if its name changed.');
