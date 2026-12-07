import type { Group, Mesh, Vector3 } from 'three/webgpu';
import type { StrandSystem } from './strands.ts';

/** Least outward hang (rad) of a hat's left (-X) and right (+X) hanging parts. */
export type Splay=readonly [number,number];

/** A built hat, in its own units (`root` carries the unit scale once placed). */
export type HatBuild={
  root:Group;
  /** The hat's main cloth (or metal) body, for its bounds. */
  cloth:Mesh;
  /** Its fur, simulated in the hat's frame. */
  systems:readonly StrandSystem[];
  /** Hanging parts; `gravity` is the effective gravity in the hat's frame. */
  update(dt:number,time:number,gravity:Vector3,splay?:Splay):void;
  settle(gravity:Vector3,splay?:Splay):void;
  /** Forget prior pivot motion when the hat teleports between head and stand. */
  cut():void;
  dispose():void;
};
