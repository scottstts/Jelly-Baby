import { attribute, color, float, mix, smoothstep, uniform, vec2 } from 'three/tsl';
import type Node from 'three/src/nodes/core/Node.js';

/**
 * Face layout, measured off refs/big-fat-fish-ref.webp in reference pixels and
 * placed on the rest-pose front projection (model units: she is one unit tall,
 * +X is her left and screen-right, +Z is forward). The generated bangs hang
 * lower than the reference, so the whole face is fitted to the skin they leave
 * bare rather than to the head's true proportions.
 */
const PX=.001067,CHIN=.4296;
const px=(value:number)=>value*PX;
/** Eye (sclera) centre, and the iris sitting toward the nose inside it. */
const EYE={x:px(101),y:CHIN+px(114),rx:px(44.7),ry:px(41.8)};
const IRIS={inward:px(8.6),rx:px(36),ry:px(41)};
const MOUTH={top:CHIN+px(63.5),bottom:CHIN+px(16.5),rx:px(28)};
const BLUSH={x:px(110),y:CHIN+px(46),rx:px(54),ry:px(29)};
/** Anything behind this depth is the back of the head shell. */
const FRONT_Z=.14;

export type FaceState={blink:number;laugh:number;sob:number;time:number};
type Float=Node<'float'>;
type Vec2=Node<'vec2'>;
type Vec3=Node<'vec3'>;

/**
 * The whole face is drawn in the material from the rest-pose projection, so it
 * stretches and squashes with the soft body for free and costs a handful of
 * uniform writes per frame.
 */
export function createFishFace(skin:Vec3) {
  const blink=uniform(0),laugh=uniform(0),sob=uniform(0),bounce=uniform(0),quiver=uniform(0);
  const rest=attribute('restPosition','vec3') as unknown as Vec3;
  const p=rest.xy,side=p.x.sign(),ax=p.x.abs();
  // One pixel-footprint estimate shared by every edge keeps the ink crisp at any zoom.
  const aa=p.fwidth().length().mul(.7).add(1e-5);
  const fill=(distance:Float)=>float(1).sub(smoothstep(aa.negate(),aa,distance)) as Float;
  const ellipse=(q:Vec2,rx:number|Float,ry:number|Float)=>{
    const r=vec2(rx,ry);return q.div(r).length().sub(1).mul(r.x.min(r.y)) as Float;
  };
  const over=(base:Vec3,ink:Vec3,alpha:Float)=>mix(base,ink,alpha.clamp(0,1)) as Vec3;
  const ink=(hex:string)=>color(hex) as unknown as Vec3;

  const happy=smoothstep(.25,.75,laugh),weepy=smoothstep(.25,.75,sob);
  // Expressions are sequenced, never cross-faded: the lids shut first, then the closed
  // shape grows out of the lid line, so no half-transparent eye is ever on screen.
  const arcIn=smoothstep(.4,.45,laugh),chevronIn=smoothstep(.36,.4,sob);
  const closed=blink.max(smoothstep(.05,.45,laugh)).max(smoothstep(.05,.4,sob)).clamp(0,1);
  // Eye space: x grows outward on both sides; the lids close onto a line just below centre.
  const eye=vec2(ax.sub(EYE.x),p.y.sub(EYE.y));
  const open=float(1).sub(closed).max(.05);
  const lid=px(-8);
  const squashed=vec2(eye.x,eye.y.sub(lid).div(open).add(lid)) as Vec2;
  const visible=float(1).sub(smoothstep(.7,.95,closed));

  const sclera=ellipse(squashed,EYE.rx,EYE.ry);
  const irisPoint=squashed.add(vec2(IRIS.inward,px(2))) as Vec2;
  const iris=ellipse(irisPoint,IRIS.rx,IRIS.ry);
  // Lower bowl of lighter blue, the pupil dipping into it, and a pale pool at the bottom.
  const bowl=ellipse(irisPoint.sub(vec2(px(-1),px(-33))),px(34),px(34)).max(iris.add(px(2.2)));
  const pupil=ellipse(irisPoint.sub(vec2(px(-1.7),px(-5.4))),px(8.5),px(10.7));
  const pool=ellipse(irisPoint.sub(vec2(px(-1.7),px(-31))),px(15.7),px(15.7)).max(iris.add(px(2.4)));
  const shade=smoothstep(px(-6),IRIS.ry,irisPoint.y);
  const irisColor=mix(ink('#172a7c'),ink('#0c1750'),shade) as Vec3;
  // Highlights are not mirrored: both eyes catch the same window, up and to screen-left.
  const glint=vec2(p.x.sub(side.mul(EYE.x-IRIS.inward)),irisPoint.y) as Vec2;
  const bigGlint=ellipse(glint.sub(vec2(px(-16.7),px(23))),px(10),px(10.4));
  const smallGlint=ellipse(glint.sub(vec2(px(3.7),px(27.3))),px(3.6),px(3.2));
  // The broad soft sheen the reference shows beside the highlight.
  const sheenSpot=float(1).sub(smoothstep(.3,1,glint.sub(vec2(px(11),px(31))).div(vec2(px(15),px(8))).length())) as Float;

  // Upper lash, traced from the reference: the band between the eye opening and a larger
  // ellipse on the same centre, 13 px thick over the top and 17 px down the outer side. A
  // diagonal from the pointed outer corner cuts it off into a tail; toward the nose it
  // tapers out into two red-brown wisps.
  const brim=ellipse(squashed,px(62),px(55));
  const tailCut=squashed.x.sub(px(64)).mul(.729).sub(squashed.y.sub(px(8)).mul(.685)) as Float;
  const innerCut=squashed.y.sub(px(34)).add(squashed.x.add(px(50)).mul(1.1)).div(-1.487) as Float;
  const band=brim.max(sclera.negate()).max(tailCut).max(innerCut);
  // A pointed triangle growing from `base` along a direction, in eye space.
  const point=(bx:number,by:number,dx:number,dy:number,halfWidth:number,length:number)=>{
    const n=Math.hypot(dx,dy),ux=dx/n,uy=dy/n,q=squashed.sub(vec2(px(bx),px(by)));
    const u=q.x.mul(ux).add(q.y.mul(uy)),v=q.x.mul(uy).sub(q.y.mul(ux));
    return v.abs().sub(float(px(halfWidth)).mul(float(1).sub(u.div(px(length))))).mul(.9).max(u.negate().sub(px(4))) as Float;
  };
  const spikes=point(22,53,.5,.87,3.6,8.5).min(point(39,42,.68,.73,3.6,8));
  const lash=fill(band.min(spikes));
  const wisps=fill(point(-38,41,-.8,-.6,3.2,15).min(point(-39,35,-.58,-.81,2.8,18)));
  // The thin red-brown lid line above the inner half of the eye, rising outward.
  const lidA=vec2(px(-52.4),px(48)),lidAB=vec2(px(31.4),px(14.4));
  const lidT=squashed.sub(lidA).dot(lidAB).div(lidAB.dot(lidAB)).clamp(0,1);
  const lidLine=fill(squashed.sub(lidA).sub(lidAB.mul(lidT)).length().sub(lidT.mul(float(1).sub(lidT)).mul(4).sqrt().mul(px(1.7)).add(px(.2))));

  // Closed lids, drawn in the lash ink: a resting curve for blinks, a raised arc for
  // laughing and the jelly baby's > < for crying.
  const unit=eye.x.div(EYE.rx),bow=float(1).sub(unit.mul(unit));
  const ends=float(1).sub(smoothstep(.96,1.1,unit.abs()));
  const taper=float(1).sub(unit.abs().mul(.35));
  const blinkLine=fill(eye.y.sub(lid).add(bow.mul(px(7))).abs().sub(taper.mul(px(4.6)))).mul(ends)
    .mul(smoothstep(.7,.95,closed)).mul(float(1).sub(arcIn)).mul(float(1).sub(chevronIn));
  const lift=smoothstep(.42,.9,laugh);
  const laughArc=fill(eye.y.sub(lid).sub(bow.mul(px(21)).sub(px(6)).mul(lift)).add(bow.mul(px(7)).mul(float(1).sub(lift))).sub(bounce.mul(px(2.5))).abs().sub(taper.mul(px(5.2)))).mul(ends).mul(arcIn);
  // The jelly baby's cry eye, reproduced: its dark oval squeezed thin and folded about its
  // waist so the two halves become the arms of > <, fat at the fold and rounding to a point.
  const fold=smoothstep(.38,1,sob),folded=eye.y.sub(lid).add(quiver.mul(.35));
  const ovalY=folded.div(mix(float(.12),float(.67),fold));
  const ovalX=eye.x.sub(ovalY.abs().div(EYE.ry).mul(px(73)).sub(px(37)).mul(fold)).div(mix(float(1),float(.38),fold));
  const squeezed=ellipse(vec2(ovalX,ovalY) as Vec2,EYE.rx,EYE.ry).mul(mix(float(1),float(.38),fold)) as Float;
  const chevron=fill(squeezed).mul(chevronIn) as Float;
  // A wet glint riding the upper arm, as on the jelly baby's glossy eye.
  const sheen=fill(ellipse(vec2(ovalX.add(px(10)),ovalY.sub(px(17))) as Vec2,px(9),px(8)).mul(.4)).mul(chevron) as Float;
  const browLine=eye.y.sub(px(55)).add(eye.x.mul(.42)).add(quiver.mul(.6)).abs().sub(mix(float(px(2.6)),float(px(1.1)),eye.x.abs().div(px(24)).clamp(0,1)));
  const brow=fill(browLine).mul(float(1).sub(smoothstep(px(20),px(25),eye.x.abs()))).mul(chevronIn) as Float;

  // Mouth: a soft rounded ᗜ. Laughing widens and bounces it; crying squeezes it and
  // bends the corners down into the jelly baby's wobbling frown.
  const wide=float(1).add(happy.mul(.26)).sub(weepy.mul(.22)),tall=float(1).add(happy.mul(.18).add(bounce.mul(happy).mul(.3))).sub(weepy.mul(.5));
  const middle=(MOUTH.top+MOUTH.bottom)/2;
  const mu=p.x.div(wide.mul(MOUTH.rx));
  const frown=mu.mul(mu).mul(px(13)).sub(px(5)).mul(weepy);
  const m=vec2(p.x.div(wide),p.y.sub(middle).add(frown).sub(quiver).div(tall).add(middle)) as Vec2;
  // A half ellipse hanging from the lip line: widest at the top like the reference.
  const cup=ellipse(m.sub(vec2(0,MOUTH.top-px(4))),MOUTH.rx,MOUTH.top-px(4)-MOUTH.bottom);
  const upperLip=m.y.sub(MOUTH.top).add(mu.mul(mu).mul(px(3)));
  // Smooth intersection rounds the two mouth corners.
  const k=px(9),blend=cup.sub(upperLip).div(k).mul(.5).add(.5).clamp(0,1);
  const mouth=mix(upperLip,cup,blend).add(blend.mul(float(1).sub(blend)).mul(k)) as Float;
  const depth=smoothstep(MOUTH.bottom,MOUTH.top,m.y);

  const blushShape=float(1).sub(smoothstep(.2,1,vec2(ax.sub(BLUSH.x),p.y.sub(BLUSH.y)).div(vec2(BLUSH.rx,BLUSH.ry)).length()));
  const blush=blushShape.mul(float(.62).add(happy.mul(.2)).add(weepy.mul(.24))) as Float;

  let face=over(skin,ink('#f88f92'),blush);
  face=over(face,ink('#eef1f6'),fill(sclera).mul(visible));
  // The iris, not the sclera, defines the bottom and inner edge of the eye.
  const inIris=fill(iris).mul(visible) as Float;
  face=over(face,irisColor,inIris);
  face=over(face,ink('#2f88cf'),fill(bowl).mul(inIris));
  face=over(face,ink('#1b2e92'),fill(pupil).mul(inIris));
  face=over(face,ink('#8ccaec'),fill(pool).mul(inIris));
  face=over(face,ink('#8f9cc8'),sheenSpot.mul(inIris).mul(.45));
  face=over(face,ink('#f3f6fb'),fill(bigGlint).mul(visible));
  face=over(face,ink('#cfd8f0'),fill(smallGlint).mul(inIris));
  const lashInk=ink('#2a1613');
  face=over(face,ink('#b5463c'),lidLine.mul(visible).mul(.85));
  face=over(face,ink('#8a2f24'),wisps.mul(visible));
  face=over(face,lashInk,lash.mul(visible));
  face=over(face,lashInk,blinkLine.max(laughArc).max(chevron));
  face=over(face,ink('#b9a49f'),sheen.mul(.8));
  face=over(face,ink('#6e332c'),brow);
  face=over(face,mix(ink('#f9aea6'),ink('#e2666e'),depth) as Vec3,fill(mouth));
  face=over(face,ink('#c4505c'),fill(mouth.abs().sub(px(1.1))).mul(.55));

  // Only the bare front of the head shell is paintable; hair in front hides it naturally.
  const paintable=(attribute('faceMask','float') as unknown as Float).mul(smoothstep(FRONT_Z,FRONT_Z+.04,rest.z));
  return {
    colorNode:mix(skin,face,paintable) as Vec3,
    /** 1 where the surface is a glossy eye: open, or squeezed shut in a sob. */
    glossNode:fill(sclera.min(iris)).mul(visible).max(chevron).mul(paintable) as Float,
    set(state:FaceState) {
      blink.value=state.blink;laugh.value=state.laugh;sob.value=state.sob;
      bounce.value=.5+.5*Math.sin(state.time*19);
      quiver.value=Math.sin(state.time*33)*px(3)*state.sob;
    },
  };
}
