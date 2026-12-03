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
/** The closed-eye shapes keep the sclera frame they were drawn in. */
const SHUT={u:px(8.6),v:px(2),rx:px(44.7),ry:px(41.8)};
const MOUTH={top:CHIN+px(63.5),bottom:CHIN+px(16.5),rx:px(28)};
/** Broad and soft: from just under the eye down past the mouth, centred under its outer half. */
const BLUSH={x:px(120),y:CHIN+px(46),rx:px(62),ry:px(50)};
/** Anything behind this depth is the back of the head shell. */
const FRONT_Z=.14;

export type FaceState={blink:number;laugh:number;sob:number;angry:number;time:number};
type Float=Node<'float'>;
type Vec2=Node<'vec2'>;
type Vec3=Node<'vec3'>;

/**
 * The whole face is drawn in the material from the rest-pose projection, so it
 * stretches and squashes with the soft body for free and costs a handful of
 * uniform writes per frame.
 */
export function createFishFace(skin:Vec3) {
  const blink=uniform(0),laugh=uniform(0),sob=uniform(0),angry=uniform(0),bounce=uniform(0),quiver=uniform(0);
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

  const happy=smoothstep(.25,.75,laugh),weepy=smoothstep(.25,.75,sob),cross=smoothstep(.1,.45,angry);
  // Expressions are sequenced, never cross-faded: the lids shut first, then the next shape
  // grows out of the lid line, so no half-transparent eye is ever on screen. The angry eye is
  // swapped in while the lids are shut and then opens narrowed.
  const arcIn=smoothstep(.4,.45,laugh),chevronIn=smoothstep(.36,.4,sob),angryIn=smoothstep(.4,.45,angry);
  const angryShut=smoothstep(.05,.3,angry).mul(float(1).sub(smoothstep(.5,.85,angry)));
  const closed=blink.max(smoothstep(.05,.45,laugh)).max(smoothstep(.05,.4,sob)).max(angryShut).clamp(0,1);
  // Iris-centred eye space: u grows outward on both sides, v up. Lids close onto v=-6 px.
  const q=vec2(ax.sub(EYE.x),p.y.sub(EYE.y)) as Vec2;
  const open=float(1).sub(closed).max(.05);
  const lid=px(-6);
  const squashed=vec2(q.x,q.y.sub(lid).div(open).add(lid)) as Vec2;
  const visible=float(1).sub(smoothstep(.7,.95,closed));

  const opening=ellipse(turn(squashed.sub(vec2(OPENING.u,OPENING.v)) as Vec2,OPENING.angle),OPENING.rx,OPENING.ry);
  const angryLid=aboveCurve(squashed,ANGRY_LID);
  const sclera=mix(opening,opening.max(angryLid),angryIn) as Float;
  const iris=ellipse(turn(squashed,-IRIS.lean),IRIS.rx,IRIS.ry);
  // Inside the iris the light is shared, not mirrored: both eyes catch the same window up
  // and to screen-left, and the lit lower bowl leans the same way.
  const glint=vec2(p.x.sub(side.mul(EYE.x)),squashed.y) as Vec2;
  const bowl=ellipse(glint.sub(vec2(px(3),px(-40))),px(40),px(40)).max(iris.add(px(2.2)));
  // The pupil is a notch of the dark upper iris dropping into the bowl.
  const pupil=ellipse(glint.sub(vec2(px(.5),px(-6))),px(8),px(10.5));
  const pool=ellipse(glint.sub(vec2(px(1.4),px(-29.8))),px(15.6),px(15.6)).max(iris.add(px(2.4)));
  const shade=smoothstep(px(-6),IRIS.ry,squashed.y);
  const navy=ink('#1d3170');
  const irisColor=mix(navy,ink('#0d1639'),shade) as Vec3;
  // Narrowed, only a small highlight shows under the lowered lid.
  const glintAt=mix(vec2(px(-13.1),px(22.5)),vec2(px(-3),px(10)),angryIn) as Vec2;
  const glintSize=mix(float(px(10)),float(px(5.8)),angryIn) as Float;
  const bigGlint=ellipse(glint.sub(glintAt) as Vec2,glintSize.mul(.98),glintSize);
  const smallGlint=ellipse(glint.sub(vec2(px(6.3),px(25.8))),px(3.9),px(3.4));
  // The broad soft sheen the reference shows beside the highlight.
  const sheenSpot=float(1).sub(smoothstep(.3,1,glint.sub(vec2(px(9),px(31))).div(vec2(px(15),px(8))).length())) as Float;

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
  const wide=float(1).add(happy.mul(.26)).sub(weepy.mul(.22)).mul(float(1).sub(cross.mul(.6)));
  const tall=float(1).add(happy.mul(.18).add(bounce.mul(happy).mul(.3))).sub(weepy.mul(.5)).mul(float(1).sub(cross)).max(.02);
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
  const mouthShown=float(1).sub(smoothstep(.35,.45,angry));
  // The pout, from the angry reference: a little flat-topped arch with a tick rising from
  // each shoulder, like a puckered "3" turned on its side.
  const poutIn=smoothstep(.45,.55,angry);
  const pq=vec2(ax,p.y.sub(CHIN)).sub(vec2(0,px(40))).div(mix(float(.6),float(1),poutIn)).add(vec2(0,px(40))) as Vec2;
  const pout=fill(stroke(pq,[0,43.5],[6.5,44.5],1.2,1.3).min(stroke(pq,[6.5,44.5],[13.5,34],1.3,.55)).min(stroke(pq,[6.5,44.5],[9,51.5],1,.35))).mul(poutIn) as Float;

  const blushShape=float(1).sub(smoothstep(.2,1,vec2(ax.sub(BLUSH.x),p.y.sub(BLUSH.y)).div(vec2(BLUSH.rx,BLUSH.ry)).length()));
  const blush=blushShape.mul(float(.62).add(happy.mul(.2)).add(weepy.mul(.24)).add(cross.mul(.3))) as Float;

  let face=over(skin,ink('#f88f92'),blush);
  // The whites sit in the lash's shadow at the top, as on the reference.
  const lashShadow=float(1).sub(smoothstep(0,px(14),sclera.negate())).mul(smoothstep(px(-10),px(12),squashed.y));
  const white=mix(ink('#e3dee1'),ink('#9d9599'),lashShadow) as Vec3;
  // The iris, not the sclera, defines the bottom and inner edge of the eye, rimmed by a hairline of white.
  const irisMask=mix(iris,iris.max(angryLid),angryIn) as Float;
  face=over(face,ink('#e3dee1'),fill(irisMask.sub(px(1.6))).mul(visible).mul(.7));
  face=over(face,white,fill(sclera).mul(visible));
  const inIris=fill(irisMask).mul(visible) as Float;
  face=over(face,irisColor,inIris);
  face=over(face,ink('#2188be'),fill(bowl).mul(inIris));
  face=over(face,navy,fill(pupil).mul(inIris));
  face=over(face,ink('#8ccade'),fill(pool).mul(inIris));
  face=over(face,ink('#8f9cc8'),sheenSpot.mul(inIris).mul(.45));
  face=over(face,ink('#eceef4'),fill(bigGlint).mul(inIris));
  face=over(face,ink('#cfd8f0'),fill(smallGlint).mul(inIris));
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

  // Only the bare front of the head shell is paintable; hair in front hides it naturally.
  const front=smoothstep(FRONT_Z,FRONT_Z+.04,rest.z);
  const paintable=(attribute('faceMask','float') as unknown as Float).mul(front);
  const painted=mix(skin,face,paintable) as Vec3;
  return {
    // Brows are painted over the bangs in front of the forehead too.
    colorNode:over(over(painted,ink('#1c2556'),calm.mul(front).mul(.9)),ink('#3e3346'),frown.mul(front).mul(.85)),
    /** 1 where the surface is a glossy eye: open, or squeezed shut in a sob. */
    glossNode:fill(sclera.min(irisMask)).mul(visible).max(chevron).mul(paintable) as Float,
    set(state:FaceState) {
      blink.value=state.blink;laugh.value=state.laugh;sob.value=state.sob;angry.value=state.angry;
      bounce.value=.5+.5*Math.sin(state.time*19);
      quiver.value=Math.sin(state.time*33)*px(3)*state.sob;
    },
  };
}
