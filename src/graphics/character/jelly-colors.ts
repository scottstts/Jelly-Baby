export type JellyColor = {
  readonly surface:string;
  readonly absorption:readonly [number,number,number];
};

export const JELLY_COLORS={
  White:{surface:'#ffffff',absorption:[6,6,6]},
  Red:{surface:'#ff0000',absorption:[6,64,64]},
  Yellow:{surface:'#ffff00',absorption:[6,6,64]},
  Green:{surface:'#00ff00',absorption:[64,6,64]},
  Cyan:{surface:'#00ffff',absorption:[64,6,6]},
  Blue:{surface:'#0000ff',absorption:[64,64,6]},
  Magenta:{surface:'#ff00ff',absorption:[6,64,6]},
} as const satisfies Record<string,JellyColor>;

export type JellyColorName=keyof typeof JELLY_COLORS;
export const DEFAULT_JELLY_COLOR:JellyColorName='Green';
