/**
 * The lion re-cut to the big fat fish's head (docs/fish-hats.md, "The lion's depth").
 * The reference is a shallow cap under a stuffed head; hers has to go down over a head as
 * deep as it is wide. The whole hat behind its axis is made deeper by one factor, head,
 * ears, bands and hood together, so it stays one shape with the reference's stacking.
 * Only the sculpt's own parameters change: cloth, quilting, trim and fur are generated on
 * the new shape rather than stretched, and everything in front of the axis (the lion's
 * face) is the reference's.
 */
import { FITTED } from './fitted.ts';
import { curve1D, defaultTubes, makeSculpt } from './form.ts';

/** The hood's axis (the sculpt's `zc`): the face is in front of it. */
const AXIS = -1.6;
/** Depth behind the axis, relative to the reference. */
const DEPTH = 1.9;
const deepen = (z: number) => z < AXIS ? AXIS + (z - AXIS) * DEPTH : z;

/**
 * Back profile [y, z]. Below the lower band the reference tucks under the nape; her head
 * is still full depth there, so the wall hangs straight to the hem.
 */
const zb = FITTED.zb.map(([y, z]) => [y, deepen(y < -1 ? FITTED.zb.find(q => q[0] === -1)![1] : z)]);
/**
 * Half-width [y, a] below the jaw: the flaps keep the lower band's width down to her fins,
 * the widest part of her head, instead of narrowing; the reference's from the band up.
 */
const a = [[-11.5, 13.5], [-10.2, 13.8], [-9.4, 14.1], [-8.4, 14.5], [-6.5, 14.9], [-5.2, 14.6], [-4, 14], [-2.5, 13.6], ...FITTED.a.filter(([y]) => y > -2)];
/**
 * The hem [arclength fraction, y]: the reference's knots at the same angles about the
 * axis, on the longer section.
 */
const HEM = [[0, -6.148], [.1571, -7.534], [.2145, -8.45], [.2266, -8.65], [.2517, -8.996], [.2992, -9.386], [.3538, -9.39], [.4217, -7.888], [.4717, -7.26], [.5228, -6.98], [.5755, -6.45], [.6435, -6.05], [.7491, -5.85], [.8716, -5.7], [1, -5.6]];

const widen = (() => {
  const from = curve1D(FITTED.a), to = curve1D(a);
  return (y: number) => to(y) / from(y);
})();
const patchPoint = (px: number, py: number, pz: number) => [(px - 629.5) / 32, (627 - py) / 32, deepen((pz - 640) / 32)];

/**
 * Embroidered patches that sit on moved cloth, as overrides of the build worker's own
 * placement: the ear's spiral rides the ear back, the flap's cloud moves out with the flap.
 */
export const PATCH_PLACEMENT: Record<number, { p3?: number[]; px?: number[] }> = {
  4: { p3: patchPoint(323, 205, 453) },
  7: { px: [629.5 + (255 - 629.5) * widen((627 - 800) / 32), 800] },
};
/** The tassels hang from the flaps' hems, this far from the centre. */
export const TASSEL_X = 10 * widen(-9.4);
export const HOOD_PROFILE = { zb, a };

/** Sculpt parameters of the fitted lion. Plain data: the build workers take it as a message. */
export function hoodFit() {
  const ear = { ...FITTED.ear, c: [FITTED.ear.c[0], FITTED.ear.c[1], deepen(FITTED.ear.c[2])] };
  // The fur bands' control points ride the wall they are snapped to.
  const tubes = defaultTubes().map(tube => ({ ...tube, pts: tube.pts.map(([x, y, z, r]) => [x * widen(y), y, deepen(z), r]) }));
  return { zb, a, ybotS: HEM, ear, tubes };
}

export const lionSculpt = () => makeSculpt(hoodFit());
