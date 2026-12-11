export type JellyColor = {
  readonly surface:string;
  readonly absorption:readonly [number,number,number];
};

export const JELLY_COLORS={
  white:{surface:'#ffffff',absorption:[48,3.2,85]},
  red:{surface:'#ff0000',absorption:[10,44,56]},
  yellow:{surface:'#ffff00',absorption:[14,8,3]},
  green:{surface:'#00ff00',absorption:[8,8,112]},
  cyan:{surface:'#00ffff',absorption:[10,44,56]},
  blue:{surface:'#0000ff',absorption:[14,8,3]},
  magenta:{surface:'#ff00ff',absorption:[8,8,112]},
} as const satisfies Record<string,JellyColors>;

export type JellyFlavorName=keyof typeof JELLY_COLORS;
export const DEFAULT_JELLY_COLOR:JellyColorName='green';
