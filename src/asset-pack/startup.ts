import type { AssetPath } from './manifest.generated.ts';

/** The table maps for the startup-locked platform: mobile takes the 4K albedo. */
export function tableTexturePaths(mobile:boolean):AssetPath[] {
  return [mobile?'wood_texture/wood_base_4k.jpg':'wood_texture/wood_base.jpg','wood_texture/wood_normal.png','wood_texture/wood_roughness.jpg'];
}

/** Everything the first playable frame needs. The pack orders these as one contiguous range per platform. */
export function startupAssetPaths(mobile:boolean):AssetPath[] {
  return ['bg_room_studio.rgba16f','night.rgba16f','model/jelly-baby.bin','model/jelly-baby.json',...tableTexturePaths(mobile)];
}
