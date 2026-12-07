/** A pompom seed in hat units: centre, core and outer radius, reference strand count. */
export type PomSeed = { c: number[]; rCore: number; rOuter: number; n: number; colorScale: number[] };

/** Lion pompom seeds. */
export const STATIC_POMS: PomSeed[] = [
  { c: [0, 17.7, .72], rCore: .8, rOuter: 1.95, n: 4e4, colorScale: [1, 1, 1] },
  ...[[-2.78, 6.05, 9.35], [2.78, 6.05, 9.35]].map(c => ({ c, rCore: .75, rOuter: 1.74, n: 38e3, colorScale: [1, 1, 1] })),
];
/** One hanging tassel pompom, in its own pivot frame. */
export const HANG_POM: PomSeed[] = [{ c: [0, -7.15, 0], rCore: 1.05, rOuter: 2.55, n: 64e3, colorScale: [1, 1, 1] }];
