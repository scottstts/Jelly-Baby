import { Vector3 } from 'three/webgpu';
import { attribute, color, float, mix, smoothstep, uniform, vec2 } from 'three/tsl';
import type Node from 'three/src/nodes/core/Node.js';

/**
 * Face layout in reference pixels of refs/big-fat-fish-ref.webp, placed on the rest-pose
 * front projection (model units: she is one unit tall, +X is her left and screen-right,
 * +Z is forward). PX and CHIN are the face-contour calibration of the overlay lab; with
 * them every feature keeps its measured reference offset.
 */
const PX=.001067,CHIN=.4296;
const px=(value:number)=>value*PX;
const DEG=Math.PI/180;
/**
 * Iris centre. The reference head is rolled ~4° (the screen-right eye sits 13 px higher), so each
 * eye was measured about its own iris, de-rolled, mirrored and averaged; the pair sits at
 * the levelled height.
 */
const EYE={x:px(92),y:CHIN+px(118)};
/** Taller than wide, its top leaning toward the temple. */
const IRIS={rx:px(33.5),ry:px(41),lean:4*DEG};
/** The eye opening: an ellipse drooping toward the outer corner (fits both eyes within 1 px). */
const OPENING={u:px(9.2),v:px(1.7),rx:px(44.9),ry:px(38.8),angle:-23.1*DEG};
/**
 * Upper lash edge, v=Σ c·(u/50)^k in reference px from the iris centre (fits within 1 px).
 * Outer half: both eyes averaged. Inner half: the screen-right eye, whose inner corner is the one
 * the bangs leave visible on the model.
 */
const LASH_TOP=[55.2601,5.2448,-15.5557,13.5357,-16.7699,-10.703,8.1445];
/** Toward the nose the lash lifts off the eye opening along this lower edge. */
const LASH_INNER_BOTTOM=[37.32,-19,-50];
/**
 * The resting brows: thin navy arcs high on the forehead, drawn across the bangs as the
 * reference draws them (both brows de-rolled, mirrored and averaged).
 */
const BROW=[119.456,-5.262,-13.316,-1.765];
/**
 * The angry face's lowered lid, same form, measured on refs/big-fat-fish-angry-ref.webp
 * levelled (its head is rolled 8.5°) and scaled by iris width: low beside the nose, level
 * over the outer half. Past the outer corner the lash follows the eye opening down into
 * the usual wing.
 */
const ANGRY_LID=[24.058,16.468,-14.485];
/*
 * The eating face, measured on refs/big-fat-fish-eating-ref.png levelled (its head is rolled
 * 6.9°). Eye-interior features were measured about each iris (.62 across, .695 up: the
 * sticker's iris is rounder than ours); everything else in the face frame, where inter-iris
 * width and iris line to chin agree at .668.
 */
/**
 * In the face frame the sticker's eye is ~10% wider than ours (iris 73.5 vs 67 px, corners
 * likewise) at the same height, so the eating eye is stretched across about its iris.
 */
const EAT_EYE_WIDTH=1.1;
/**
 * Puffed cheeks push the lower lid up to the iris equator, so only the upper half of the eye
 * shows. The upper lid and lash stay the resting ones (they measure the same).
 */
const EAT_LID=[1.25,0,-9.5];
/** The lit bowl fills the lower third of the visible half as a wide arc, palest at the lid. */
const EAT_BOWL={x:1,y:-43.3,r:59.3};
/** A wide dark pupil holding a white teardrop, under one round highlight and a small dot. */
const EAT_PUPIL={x:0,y:18.5,rx:13,ry:8};
/** The pale band along the lid at the bottom of the bowl. */
const EAT_POOL={x:-.6,y:4.8,rx:17,ry:3.6};
/**
 * The ω mouth is exactly two circular arcs (fit within .15 px) and the bracket of the food-
 * filled cheek a third: centre, radius and end points as [x, y above the chin] in face-frame
 * px. Shifted +10.4 px so the ω's middle peak sits on the centreline (the sticker's head is
 * turned slightly toward screen-left).
 */
const OMEGA_LEFT={c:[-11.44,80.48],r:14.98,a:[-25.3,74.8],b:[0,70.8]};
const OMEGA_RIGHT={c:[13.23,84.65],r:19.15,a:[0,70.8],b:[28.8,73.5]};
const CHEEK={c:[54.12,70.68],r:25.33,a:[34.1,86.2],b:[33.4,56.1]};
/** Ink half-width of the ω and bracket; the free ends taper to a point. */
const MOUTH_LINE=.85;
/** Rice grains stuck beside the mouth: [x, y above the chin, radius]. */
const GRAINS=[[-42.3,56.7,5],[45.2,58.2,5],[50.8,48.8,2.1]];
/** The eating blush sits higher, hatched with five thin "/" strokes on each cheek. */
const EAT_BLUSH={x:px(108),y:CHIN+px(88),rx:px(64),ry:px(44)};
const HATCH={x:102,y:93,spacing:14,length:30,width:.6,angle:49*DEG};
/**
 * Stuffed cheeks while eating (vertex stage). The sticker does not push the cheeks forward:
 * it widens the lower face. At mouth height its face is ~7% wider against the eye spacing
 * than the resting reference, the cheek outline bulges sideways past the jaw and the bottom
 * contour turns broad and flat (a mochi shape). So the face skin moves sideways only, along
 * her own left-right axis, growing from nothing on the centreline (`across`) to full at the
 * outline. Vertically it covers the bottom of the face up (`bottom`) and fades out under the
 * eyes (`eyes`). Pairs are [zero, full] in face-frame px (x from the centreline, y above the
 * chin); the mouth and grains near the centre barely move. Widths in metres, per side; the
 * food cheek (her left, where the sticker draws the bracket) is a little fuller, and each
 * chew presses the food out a little further.
 */
const STUFFED={food:.0011,other:.0009,across:[5,150],bottom:[-15,20],eyes:[118,75],chew:.2};
/** The closed-eye shapes keep the sclera frame they were drawn in. */
const SHUT={u:px(8.6),v:px(2),rx:px(44.7),ry:px(41.8)};
const MOUTH={top:CHIN+px(63.5),bottom:CHIN+px(16.5),rx:px(28)};
/** Broad and soft: from just under the eye down past the mouth, centred under its outer half. */
const BLUSH={x:px(120),y:CHIN+px(46),rx:px(62),ry:px(50)};
/** Anything behind this depth is the back of the head shell. */
const FRONT_Z=.14;

export type FaceState={blink:number;laugh:number;sob:number;angry:number;eat:number;chew:number;time:number};
type Float=Node<'float'>;
type Vec2=Node<'vec2'>;
type Vec3=Node<'vec3'>;

/**
 * The whole face is drawn in the material from the rest-pose projection, so it
 * stretches and squashes with the soft body for free and costs a handful of
 * uniform writes per frame.
 */
export function createFishFace(skin:Vec3) {
  const blink=uniform(0),laugh=uniform(0),sob=uniform(0),angry=uniform(0),eat=uniform(0),chew=uniform(0),bounce=uniform(0),quiver=uniform(0);
  const lateral=uniform(new Vector3(1,0,0));
  const rest=attribute('restPosition','vec3') as unknown as Vec3;
  const p=rest.xy,side=p.x.sign(),ax=p.x.abs();
  // One pixel-footprint estimate shared by every edge keeps the ink crisp at any zoom.
  const aa=p.fwidth().length().mul(.7).add(1e-5);
  const fill=(distance:Float)=>float(1).sub(smoothstep(aa.negate(),aa,distance)) as Float;
  const ellipse=(q:Vec2,rx:number|Float,ry:number|Float)=>{
    const r=vec2(rx,ry);return q.div(r).length().sub(1).mul(r.x.min(r.y)) as Float;
  };
  /** Coordinates along an axis turned `angle` from +u (counter-clockwise, v up). */
  const turn=(q:Vec2,angle:number)=>{
    const c=Math.cos(angle),s=Math.sin(angle);
    return vec2(q.x.mul(c).add(q.y.mul(s)),q.y.mul(c).sub(q.x.mul(s))) as Vec2;
  };
  /** Signed distance above a curve v=Σ c·(u/50)^k given in reference px. */
  const aboveCurve=(q:Vec2,coefficients:number[])=>{
    const t=q.x.div(px(50)),n=coefficients.length-1;
    let value=float(coefficients[n]) as Float,slope=float(coefficients[n]*n) as Float;
    for(let k=n-1;k>=0;k--)value=value.mul(t).add(coefficients[k]) as Float;
    for(let k=n-1;k>=1;k--)slope=slope.mul(t).add(coefficients[k]*k) as Float;
    const gradient=slope.div(50);
    return q.y.sub(value.mul(PX)).div(gradient.mul(gradient).add(1).sqrt()) as Float;
  };
  /** Distance to the segment a→b, its half-width tapering from wa to wb (reference px). */
  const stroke=(q:Vec2,a:[number,number],b:[number,number],wa:number,wb:number)=>{
    const A=vec2(px(a[0]),px(a[1])),AB=vec2(px(b[0]-a[0]),px(b[1]-a[1]));
    const t=q.sub(A).dot(AB).div(AB.dot(AB)).clamp(0,1);
    return q.sub(A).sub(AB.mul(t)).length().sub(mix(float(px(wa)),float(px(wb)),t)) as Float;
  };
  const over=(base:Vec3,ink:Vec3,alpha:Float)=>mix(base,ink,alpha.clamp(0,1)) as Vec3;
  const ink=(hex:string)=>color(hex) as unknown as Vec3;
  /**
   * Distance to a circular ink arc (shorter than a half turn) from a to b, reference px; ends
   * flagged in `taper` thin to a point.
   */
  const arc=(q:Vec2,{c,r,a,b}:{c:number[];r:number;a:number[];b:number[]},taper:[boolean,boolean])=>{
    const v=q.sub(vec2(px(c[0]),px(c[1])));
    const ax=a[0]-c[0],ay=a[1]-c[1],bx=b[0]-c[0],by=b[1]-c[1],turnSign=Math.sign(ax*by-ay*bx);
    // Inside the wedge the ring is nearest; outside it, the nearer end point.
    const inside=v.y.mul(ax).sub(v.x.mul(ay)).mul(turnSign).min(v.x.mul(by).sub(v.y.mul(bx)).mul(turnSign)).greaterThanEqual(0);
    const toA=q.sub(vec2(px(a[0]),px(a[1]))).length(),toB=q.sub(vec2(px(b[0]),px(b[1]))).length();
    let width=float(px(MOUTH_LINE)) as Float;
    if(taper[0])width=width.mul(smoothstep(0,px(7),toA).mul(.8).add(.2)) as Float;
    if(taper[1])width=width.mul(smoothstep(0,px(7),toB).mul(.8).add(.2)) as Float;
    return inside.select(v.length().sub(px(r)).abs(),toA.min(toB)).sub(width) as Float;
  };

  const happy=smoothstep(.25,.75,laugh),weepy=smoothstep(.25,.75,sob),cross=smoothstep(.1,.45,angry);
  // Expressions are sequenced, never cross-faded: the lids shut first, then the next shape
  // grows out of the lid line, so no half-transparent eye is ever on screen. The angry and
  // eating eyes are swapped in while the lids are shut and then open.
  const arcIn=smoothstep(.4,.45,laugh),chevronIn=smoothstep(.36,.4,sob),angryIn=smoothstep(.4,.45,angry),eatIn=smoothstep(.4,.45,eat);
  const angryShut=smoothstep(.05,.3,angry).mul(float(1).sub(smoothstep(.5,.85,angry)));
  const eatShut=smoothstep(.05,.3,eat).mul(float(1).sub(smoothstep(.5,.85,eat)));
  // Blush and mouth slide over while the eyes swap; the ω and grains appear once the old mouth is gone.
  const munch=smoothstep(.1,.45,eat),munchIn=smoothstep(.45,.55,eat);
  // No blinks through the content half-lidded eating eye.
  const closed=blink.mul(float(1).sub(eatIn)).max(smoothstep(.05,.45,laugh)).max(smoothstep(.05,.4,sob)).max(angryShut).max(eatShut).clamp(0,1);
  // Iris-centred eye space: u grows outward on both sides, v up. Lids close onto v=-6 px.
  const q=vec2(ax.sub(EYE.x),p.y.sub(EYE.y)) as Vec2;
  const open=float(1).sub(closed).max(.05);
  const lid=px(-6);
  const widen=mix(float(1),float(EAT_EYE_WIDTH),eatIn);
  const squashed=vec2(q.x.div(widen),q.y.sub(lid).div(open).add(lid)) as Vec2;
  const visible=float(1).sub(smoothstep(.7,.95,closed));

  const opening=ellipse(turn(squashed.sub(vec2(OPENING.u,OPENING.v)) as Vec2,OPENING.angle),OPENING.rx,OPENING.ry);
  const angryLid=aboveCurve(squashed,ANGRY_LID);
  // Positive below the eating lid; pushed a metre away while not eating.
  const eatLid=aboveCurve(squashed,EAT_LID);
  const eatCut=eatLid.negate().sub(float(1).sub(eatIn)) as Float;
  const sclera=(mix(opening,opening.max(angryLid),angryIn) as Float).max(eatCut);
  const iris=ellipse(turn(squashed,-IRIS.lean),IRIS.rx,IRIS.ry);
  // Inside the iris the light is shared, not mirrored: both eyes catch the same window up
  // and to screen-left, and the lit lower bowl leans the same way.
  const glint=vec2(p.x.sub(side.mul(EYE.x)).div(widen),squashed.y) as Vec2;
  const at=(rest:[number,number],eating:[number,number])=>mix(vec2(px(rest[0]),px(rest[1])),vec2(px(eating[0]),px(eating[1])),eatIn) as Vec2;
  const bowlRadius=mix(float(px(40)),float(px(EAT_BOWL.r)),eatIn) as Float;
  const bowl=ellipse(glint.sub(at([3,-40],[EAT_BOWL.x,EAT_BOWL.y])) as Vec2,bowlRadius,bowlRadius).max(iris.add(px(2.2)));
  // The pupil is a notch of the dark upper iris dropping into the bowl; eating, a wide dark oval.
  const pupilSize=at([8,10.5],[EAT_PUPIL.rx,EAT_PUPIL.ry]);
  const pupil=ellipse(glint.sub(at([.5,-6],[EAT_PUPIL.x,EAT_PUPIL.y])) as Vec2,pupilSize.x,pupilSize.y);
  const poolSize=at([15.6,15.6],[EAT_POOL.rx,EAT_POOL.ry]);
  const pool=ellipse(glint.sub(at([1.4,-29.8],[EAT_POOL.x,EAT_POOL.y])) as Vec2,poolSize.x,poolSize.y).max(iris.add(px(2.4)));
  const shade=smoothstep(px(-6),IRIS.ry,squashed.y);
  const navy=ink('#1d3170');
  // The sticker's eating iris is a lighter, purpler navy.
  const irisColor=mix(mix(navy,ink('#0d1639'),shade),mix(ink('#2d3a88'),ink('#161d50'),shade),eatIn) as Vec3;
  // Narrowed, only a small highlight shows under the lowered lid; eating, one round highlight
  // high in the middle.
  const glintAt=mix(mix(vec2(px(-13.1),px(22.5)),vec2(px(-3),px(10)),angryIn),vec2(px(-1),px(30)),eatIn) as Vec2;
  const glintSize=mix(mix(float(px(10)),float(px(5.8)),angryIn),float(px(6.2)),eatIn) as Float;
  const bigGlint=ellipse(glint.sub(glintAt) as Vec2,glintSize.mul(.98),glintSize);
  const smallSize=at([3.9,3.4],[1.6,1.6]);
  const smallGlint=ellipse(glint.sub(at([6.3,25.8],[12.4,24.4])) as Vec2,smallSize.x,smallSize.y);
  // The broad soft sheen the reference shows beside the highlight (not in the eating eye).
  const sheenSpot=float(1).sub(smoothstep(.3,1,glint.sub(vec2(px(9),px(31))).div(vec2(px(15),px(8))).length())).mul(float(1).sub(eatIn)) as Float;
  // Eating: a white teardrop standing in the pupil, a sparkle tick and two specks in the bowl.
  const tear=fill(stroke(glint,[.2,14],[.2,21.8],2.6,.35)).mul(eatIn) as Float;
  const specks=fill(stroke(glint,[-16.8,17.4],[-16.8,21],.7,.7).min(ellipse(glint.sub(vec2(px(-15),px(8.2))) as Vec2,px(1),px(1)))
    .min(ellipse(glint.sub(vec2(px(16.4),px(8.8))) as Vec2,px(1),px(1)))).mul(eatIn) as Float;

  // Upper lash, traced from both reference eyes: from the eye opening up to a fitted top edge,
  // thickening toward the outer shoulder, then a wing hugging the sclera down to a point at
  // the temple. Its lower edge is the line from (50,-20.5) to the wing tip at (73,3.5).
  const wingCut=squashed.sub(vec2(px(50),px(-20.5))).dot(vec2(.722,-.692)) as Float;
  // Below the eye's middle only the wing may carry lash.
  const below=squashed.y.negate().min(float(px(179)).sub(squashed.x.mul(4)).sub(squashed.y).div(4.123)) as Float;
  // Toward the nose the lash lifts off the opening and ends in a slanted cut, from where two
  // red-brown strands carry on to the inner corner. The angry band tapers on its own.
  const innerEnd=mix(aboveCurve(squashed,LASH_INNER_BOTTOM).negate().max(float(px(-31)).add(squashed.y.sub(px(33)).mul(.286)).sub(squashed.x).div(1.04)),float(-1),angryIn) as Float;
  // Thins to below nothing past the inner corner, so no hairline is left along the lid.
  const thick=float(px(14)).mul(smoothstep(px(-35),px(-25),squashed.x)).sub(px(2));
  const lashTop=aboveCurve(squashed,LASH_TOP);
  // The angry band rides the lowered lid; a smooth maximum hands it on to the wing.
  const angryTop=angryLid.sub(thick),k=px(3);
  const handoff=lashTop.sub(angryTop).div(k).mul(.5).add(.5).clamp(0,1);
  const angryOuter=mix(angryTop,lashTop,handoff).add(handoff.mul(float(1).sub(handoff)).mul(k));
  const top=mix(lashTop,angryOuter,angryIn) as Float;
  // The angry band sits on the lowered lid everywhere, not only where it crosses the eye.
  const onLid=mix(float(-1),angryLid.negate().min(opening.negate().max(float(px(30)).sub(squashed.x))),angryIn) as Float;
  const band=top.max(sclera.negate()).max(wingCut).max(below).max(innerEnd).max(onLid);
  // A pointed spike growing from `base` along a direction, in eye space.
  const point=(bx:number,by:number,dx:number,dy:number,halfWidth:number,length:number)=>{
    const n=Math.hypot(dx,dy),ux=dx/n,uy=dy/n,o=squashed.sub(vec2(px(bx),px(by)));
    const u=o.x.mul(ux).add(o.y.mul(uy)),v=o.x.mul(uy).sub(o.y.mul(ux));
    return v.abs().sub(float(px(halfWidth)).mul(float(1).sub(u.div(px(length))))).mul(.9).max(u.negate().sub(px(4))) as Float;
  };
  const spikes=point(26,53.5,.47,.88,3.4,7.5).min(point(44.5,44,.62,.78,3.4,8.5)).add(angryIn.mul(1e3));
  const lash=fill(band.min(spikes));
  const strands=float(1).sub(angryIn);
  const upperStrand=fill(stroke(squashed,[-29,39.5],[-38.5,36.5],1,.35)).mul(strands);
  const lowerStrand=fill(stroke(squashed,[-29,34.5],[-38.5,29],2,.5)).mul(strands);
  // The soft red-brown crease above the inner half of the eye, rising outward.
  const crease=fill(stroke(squashed,[-38.5,55.5],[-23,61],.4,1.4).min(stroke(squashed,[-23,61],[-8,64.5],1.4,.3))).mul(strands);

  // Closed lids, drawn in the lash ink: a resting curve for blinks, a raised arc for
  // laughing and the jelly baby's > < for crying.
  const eye=q.sub(vec2(SHUT.u,SHUT.v)) as Vec2;
  const unit=eye.x.div(SHUT.rx),bow=float(1).sub(unit.mul(unit));
  const shutLid=px(-8);
  const ends=float(1).sub(smoothstep(.96,1.1,unit.abs()));
  const taper=float(1).sub(unit.abs().mul(.35));
  const blinkLine=fill(eye.y.sub(shutLid).add(bow.mul(px(7))).abs().sub(taper.mul(px(4.6)))).mul(ends)
    .mul(smoothstep(.7,.95,closed)).mul(float(1).sub(arcIn)).mul(float(1).sub(chevronIn));
  const lift=smoothstep(.42,.9,laugh);
  const laughArc=fill(eye.y.sub(shutLid).sub(bow.mul(px(21)).sub(px(6)).mul(lift)).add(bow.mul(px(7)).mul(float(1).sub(lift))).sub(bounce.mul(px(2.5))).abs().sub(taper.mul(px(5.2)))).mul(ends).mul(arcIn);
  // The jelly baby's cry eye, reproduced: its dark oval squeezed thin and folded about its
  // waist so the two halves become the arms of > <, fat at the fold and rounding to a point.
  const fold=smoothstep(.38,1,sob),folded=eye.y.sub(shutLid).add(quiver.mul(.35));
  const ovalY=folded.div(mix(float(.12),float(.67),fold));
  const ovalX=eye.x.sub(ovalY.abs().div(SHUT.ry).mul(px(73)).sub(px(37)).mul(fold)).div(mix(float(1),float(.38),fold));
  const squeezed=ellipse(vec2(ovalX,ovalY) as Vec2,SHUT.rx,SHUT.ry).mul(mix(float(1),float(.38),fold)) as Float;
  const chevron=fill(squeezed).mul(chevronIn) as Float;
  // A wet glint riding the upper arm, as on the jelly baby's glossy eye.
  const sheen=fill(ellipse(vec2(ovalX.add(px(10)),ovalY.sub(px(17))) as Vec2,px(9),px(8)).mul(.4)).mul(chevron) as Float;
  const browLine=eye.y.sub(px(55)).add(eye.x.mul(.42)).add(quiver.mul(.6)).abs().sub(mix(float(px(2.6)),float(px(1.1)),eye.x.abs().div(px(24)).clamp(0,1)));
  const brow=fill(browLine).mul(float(1).sub(smoothstep(px(20),px(25),eye.x.abs()))).mul(chevronIn) as Float;
  // The resting brows hide while another expression supplies its own.
  const browEnds=smoothstep(px(-29),px(-20),q.x).min(smoothstep(px(52),px(40),q.x));
  const calm=fill(aboveCurve(q,BROW).abs().sub(browEnds.mul(px(1.3)).add(px(.15)))).mul(browEnds.ceil()).mul(float(1).sub(angryIn).sub(chevronIn).clamp(0,1)) as Float;
  // Angry brows, after the angry reference's slope: a thin line over each eye, low above
  // the inner corner and rising outward.
  const frown=fill(stroke(q,[-44,42],[-26,49],.6,1.6).min(stroke(q,[-26,49],[0,61],1.6,1.8)).min(stroke(q,[0,61],[18,71],1.8,.5))).mul(angryIn) as Float;

  // Mouth: a soft rounded ᗜ. Laughing widens and bounces it; crying squeezes it and bends
  // the corners down into the jelly baby's wobbling frown. Anger shrinks it to nothing, and
  // the pout appears in its place.
  const shut=cross.max(munch);
  const wide=float(1).add(happy.mul(.26)).sub(weepy.mul(.22)).mul(float(1).sub(shut.mul(.6)));
  const tall=float(1).add(happy.mul(.18).add(bounce.mul(happy).mul(.3))).sub(weepy.mul(.5)).mul(float(1).sub(shut)).max(.02);
  const middle=(MOUTH.top+MOUTH.bottom)/2;
  const mu=p.x.div(wide.mul(MOUTH.rx));
  const sag=mu.mul(mu).mul(px(13)).sub(px(5)).mul(weepy);
  const m=vec2(p.x.div(wide),p.y.sub(middle).add(sag).sub(quiver).div(tall).add(middle)) as Vec2;
  // A rounded cup hanging from the lip line, full at the bottom like the reference.
  const cupR=vec2(MOUTH.rx,MOUTH.top-px(4)-MOUTH.bottom);
  const cupQ=m.sub(vec2(0,MOUTH.top-px(4))).div(cupR).abs();
  const cup=cupQ.x.pow(2.4).add(cupQ.y.pow(2.4)).pow(1/2.4).sub(1).mul(MOUTH.rx) as Float;
  const upperLip=m.y.sub(MOUTH.top).add(mu.mul(mu).mul(px(3)));
  // Smooth intersection rounds the two mouth corners.
  const corners=px(9),blend=cup.sub(upperLip).div(corners).mul(.5).add(.5).clamp(0,1);
  const mouth=mix(upperLip,cup,blend).add(blend.mul(float(1).sub(blend)).mul(corners)) as Float;
  // A darker throat band under the lip line over a flat, light tongue.
  const throat=smoothstep(MOUTH.bottom+(MOUTH.top-MOUTH.bottom)*.62,MOUTH.bottom+(MOUTH.top-MOUTH.bottom)*.8,m.y);
  const mouthShown=float(1).sub(smoothstep(.35,.45,angry.max(eat)));
  // The pout, from the angry reference: a little flat-topped arch with a tick rising from
  // each shoulder, like a puckered "3" turned on its side.
  const poutIn=smoothstep(.45,.55,angry);
  const pq=vec2(ax,p.y.sub(CHIN)).sub(vec2(0,px(40))).div(mix(float(.6),float(1),poutIn)).add(vec2(0,px(40))) as Vec2;
  const pout=fill(stroke(pq,[0,43.5],[6.5,44.5],1.2,1.3).min(stroke(pq,[6.5,44.5],[13.5,34],1.3,.55)).min(stroke(pq,[6.5,44.5],[9,51.5],1,.35))).mul(poutIn) as Float;

  // Eating: the ω, worked up and down by each chew (lobes deepen as the jaw closes), and the
  // cheek bracket swelling outward with the food.
  const chewY=p.y.sub(CHIN).sub(px(66)).add(chew.mul(px(1.6))).div(chew.mul(.22).add(1)).add(px(66));
  const chewQ=vec2(p.x,chewY) as Vec2;
  const omega=arc(chewQ,OMEGA_LEFT,[true,false]).min(arc(chewQ,OMEGA_RIGHT,[false,false]));
  const cheek=arc(vec2(p.x.sub(chew.mul(px(1.3))),p.y.sub(CHIN)) as Vec2,CHEEK,[true,true]);
  const munchMouth=fill(omega.min(cheek)).mul(munchIn) as Float;
  let grains=float(1) as Float;
  for(const [x,y,r] of GRAINS)grains=grains.min(ellipse(vec2(p.x.sub(px(x)),p.y.sub(CHIN+px(y))) as Vec2,px(r),px(r))) as Float;

  const blushAt=mix(vec2(BLUSH.x,BLUSH.y),vec2(EAT_BLUSH.x,EAT_BLUSH.y),munch) as Vec2;
  const blushSize=mix(vec2(BLUSH.rx,BLUSH.ry),vec2(EAT_BLUSH.rx,EAT_BLUSH.ry),munch) as Vec2;
  const blushShape=float(1).sub(smoothstep(.2,1,vec2(ax.sub(blushAt.x),p.y.sub(blushAt.y)).div(blushSize).length()));
  const blush=blushShape.mul(float(.62).add(happy.mul(.2)).add(weepy.mul(.24)).add(cross.mul(.3)).add(munch.mul(.06))) as Float;
  // The hatching runs "/" on both cheeks (screen space, not mirrored), five strokes each.
  const hatchQ=vec2(p.x.sub(side.mul(px(HATCH.x))),p.y.sub(CHIN+px(HATCH.y)));
  const hc=Math.cos(HATCH.angle),hs=Math.sin(HATCH.angle);
  const across=hatchQ.x.mul(hs).sub(hatchQ.y.mul(hc)),along=hatchQ.x.mul(hc).add(hatchQ.y.mul(hs));
  const strokeIndex=across.div(px(HATCH.spacing*hs)).round().clamp(-2,2);
  const strokeHalf=float(px(HATCH.length/2-HATCH.width)).mul(float(1).sub(strokeIndex.abs().mul(.12)));
  const hatch=fill(vec2(along.sub(strokeIndex.mul(px(HATCH.spacing*hc))).abs().sub(strokeHalf).max(0),across.sub(strokeIndex.mul(px(HATCH.spacing*hs)))).length().sub(px(HATCH.width))).mul(munchIn) as Float;

  // The sticker's eating blush is a softer peach than the resting rose.
  let face=over(skin,mix(ink('#f88f92'),ink('#f7a097'),munch) as Vec3,blush);
  face=over(face,ink('#ec7473'),hatch.mul(.5));
  // The whites sit in the lash's shadow at the top, as on the reference.
  const lashShadow=float(1).sub(smoothstep(0,px(14),sclera.negate())).mul(smoothstep(px(-10),px(12),squashed.y));
  const white=mix(ink('#e3dee1'),ink('#9d9599'),lashShadow) as Vec3;
  // The iris, not the sclera, defines the bottom and inner edge of the eye, rimmed by a hairline of white.
  const irisMask=(mix(iris,iris.max(angryLid),angryIn) as Float).max(eatCut);
  face=over(face,ink('#e3dee1'),fill(irisMask.sub(px(1.6))).mul(visible).mul(.7));
  face=over(face,white,fill(sclera).mul(visible));
  const inIris=fill(irisMask).mul(visible) as Float;
  face=over(face,irisColor,inIris);
  const eatBowl=mix(ink('#57a5ee'),ink('#a6ecff'),smoothstep(px(14),px(2),squashed.y)) as Vec3;
  face=over(face,mix(ink('#2188be'),eatBowl,eatIn) as Vec3,fill(bowl).mul(inIris));
  face=over(face,mix(navy,ink('#0f1640'),eatIn) as Vec3,fill(pupil).mul(inIris));
  face=over(face,mix(ink('#8ccade'),ink('#e6faff'),eatIn) as Vec3,fill(pool).mul(inIris));
  face=over(face,ink('#8f9cc8'),sheenSpot.mul(inIris).mul(.45));
  face=over(face,ink('#eceef4'),fill(bigGlint).mul(inIris));
  face=over(face,ink('#cfd8f0'),fill(smallGlint).mul(inIris));
  face=over(face,ink('#f4f7fc'),tear.max(specks).mul(inIris));
  // A dark rim along the eating lid where it crosses the iris.
  face=over(face,ink('#1a2152'),fill(eatLid.sub(px(1.4))).mul(inIris).mul(eatIn));
  const lashInk=ink('#2a1613');
  face=over(face,ink('#c06a5e'),crease.mul(visible).mul(.8));
  face=over(face,ink('#b0574d'),upperStrand.mul(visible));
  face=over(face,ink('#963c36'),lowerStrand.mul(visible));
  // The lash warms to red-brown where it thins toward the nose and on the wing's lower half.
  const warm=smoothstep(px(-20),px(-31),squashed.x).max(smoothstep(px(2),px(-12),squashed.y).mul(smoothstep(px(44),px(50),squashed.x)));
  face=over(face,mix(lashInk,ink('#5a1d16'),warm) as Vec3,lash.mul(visible));
  face=over(face,lashInk,blinkLine.max(laughArc).max(chevron));
  face=over(face,ink('#b9a49f'),sheen.mul(.8));
  face=over(face,ink('#6e332c'),brow);
  face=over(face,mix(ink('#ffacaa'),ink('#d5615a'),throat) as Vec3,fill(mouth).mul(mouthShown));
  face=over(face,ink('#c4505c'),fill(mouth.abs().sub(px(1.1))).mul(.3).mul(mouthShown));
  face=over(face,ink('#a0706a'),pout.mul(.85));
  face=over(face,ink('#561c1a'),munchMouth);
  face=over(face,ink('#e3a050'),fill(grains).mul(munchIn));
  face=over(face,ink('#fbd189'),fill(grains.add(px(1))).mul(munchIn));

  // Only the bare front of the head shell is paintable; hair in front hides it naturally.
  const front=smoothstep(FRONT_Z,FRONT_Z+.04,rest.z);
  const paintable=(attribute('faceMask','float') as unknown as Float).mul(front);
  const painted=mix(skin,face,paintable) as Vec3;

  // Eating is animation, so it deforms only the rendered mesh, never the playable cage. Like
  // the tail sway, picking and the floor shadow keep the solver's surface; at about a
  // millimetre the difference is invisible, and a resting body stays asleep.
  const cheekRamp=(value:Float,[zero,full]:number[],origin=0)=>smoothstep(origin+px(zero),origin+px(full),value) as Float;
  const cheekSpread=cheekRamp(ax,STUFFED.across).mul(cheekRamp(p.y,STUFFED.bottom,CHIN)).mul(cheekRamp(p.y,STUFFED.eyes,CHIN))
    .mul(mix(float(STUFFED.other),float(STUFFED.food),smoothstep(px(-10),px(10),p.x)))
    .mul(munch).mul(chew.mul(STUFFED.chew).add(1))
    // The head-skin shell only, and only its front half (not the back of the head at cheek height).
    .mul(attribute('faceMask','float')).mul(smoothstep(.02,.12,rest.z)) as Float;
  return {
    /**
     * World-space offset added to the vertex position (metres): the lower face widening
     * sideways along her current left-right axis (`lateral`, kept up to date by the caller).
     */
    positionOffset:lateral.mul(side.mul(cheekSpread)) as Vec3,
    /** Her current left-right axis (+X, toward her left), world space, unit length. */
    lateral,
    // Brows are painted over the bangs in front of the forehead too.
    colorNode:over(over(painted,ink('#1c2556'),calm.mul(front).mul(.9)),ink('#3e3346'),frown.mul(front).mul(.85)),
    /** 1 where the surface is a glossy eye: open, or squeezed shut in a sob. */
    glossNode:fill(sclera.min(irisMask)).mul(visible).max(chevron).mul(paintable) as Float,
    set(state:FaceState) {
      blink.value=state.blink;laugh.value=state.laugh;sob.value=state.sob;angry.value=state.angry;eat.value=state.eat;chew.value=state.chew;
      bounce.value=.5+.5*Math.sin(state.time*19);
      quiver.value=Math.sin(state.time*33)*px(3)*state.sob;
    },
  };
}
