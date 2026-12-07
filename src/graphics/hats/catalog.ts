import type { WebGPURenderer } from 'three/webgpu';
import type { HatBuild, Splay } from './kit/hat-build.ts';

export type { HatBuild, Splay };
import { buildLionHat } from './lion/lion-hat.ts';
import { buildWhaleHat } from './whale/whale-hat.ts';
import { buildSteelBowl } from './steel-bowl.ts';
import { buildWorkerCount } from './kit/worker-pool.ts';

export type HatSpec={
  id:string;label:string;
  /** Metres per hat unit. */
  unit:number;
  /**
   * Where the hat's origin sits on the big fat fish, in her rest space (metres), upright.
   * Every hat is seated by one rule (docs/fish-hats.md): lowered straight down as far as
   * it goes without her head showing through its outside or its front covering her eyes,
   * at the front-to-back position where that is lowest while it covers her crown, sides
   * and back.
   */
  worn:readonly [number,number,number];
  /** The hat's origin relative to its stand's dome centre (metres), upright, found the same way. */
  stand:readonly [number,number,number];
  /** Dome centre above the floor (m): the lowest at which its hanging parts clear the floor by 4 mm. */
  standHeight:number;
  /** Least outward hang of its hanging parts while worn: where they rest against her. */
  wornSplay?:Splay;
  /** Fur simulation steps that settle a fresh coat (the reference's own count). */
  settleSteps:number;
};

/**
 * Strand count relative to the references, which were authored to fill a 1254 px frame.
 * Worn or on their stands the hats cover a fraction of that, so a quarter of the strands at
 * four times the ribbon width keeps the same coat coverage and pixel-scale grain, with a
 * quarter of the geometry, simulation and memory.
 */
export const FUR_DENSITY=.25;

/**
 * The plush hats are the same size: each reference frames its own hat to fill the same
 * 1254 px image, the lion at 32 px per unit and the whale at 42.75, so a lion unit is
 * 32/42.75 of a whale unit. The whale's 0.33 cm per unit sets the size.
 */
export const WHALE_UNIT=.0033;
export const LION_UNIT=WHALE_UNIT*32/42.75;

/** The fish world's three hats, left to right on their stands. */
export const FISH_HATS:readonly HatSpec[]=[
  {id:'lion-hat',label:'Lion Hat',unit:LION_UNIT,worn:[0,.058,.019],
    stand:[0,.0116,.008],standHeight:.041,wornSplay:[.51,.19],settleSteps:90},
  {id:'whale-hat',label:'Whale Hat',unit:WHALE_UNIT,worn:[0,.0619,.006],
    stand:[0,-.0132,-.004],standHeight:.069,wornSplay:[0,0],settleSteps:60},
  {id:'steel-bowl',label:'Steel Bowl',unit:.01,worn:[0,.0575,.0065],
    stand:[0,-.0075,0],standHeight:.046,settleSteps:0},
];

export type FishHatIndex=0|1|2;

/**
 * Build all three hats. The two plush hats build concurrently, each on half the spare
 * cores; their main-thread stages yield between steps so the loading card keeps drawing.
 */
export async function buildFishHats(renderer:WebGPURenderer):Promise<HatBuild[]> {
  const workers=Math.max(2,Math.floor(buildWorkerCount()/2));
  const [lion,whale]=await Promise.all([
    buildLionHat(renderer,{workers,furDensity:FUR_DENSITY}),
    buildWhaleHat(renderer,{workers,furDensity:FUR_DENSITY}),
  ]);
  return [lion,whale,buildSteelBowl()];
}
