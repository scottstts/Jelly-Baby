import * as THREE from 'three/webgpu';
import { float, fwidth, mix, normalize, sin, smoothstep, transformNormalToView, uv, vec3, normalLocal, tangentLocal } from 'three/tsl';

/**
 * A plain spun stainless-steel mixing bowl, worn upside down. Built in hat units of one
 * centimetre with its rim plane at the origin and the dome up (+Y): a superellipse wall
 * (flat-ish base, steep sides), 0.5 mm sheet and a rolled bead at the rim.
 */
export const STEEL_BOWL={
  /** Inner rim radius, inner depth (cm) and the wall's superellipse exponent. */
  radius:2.65,depth:2.2,exponent:2.4,
  thickness:.05,bead:.075,
} as const;

function profile() {
  const {radius:R,depth:D,exponent:n,thickness:t,bead}=STEEL_BOWL;
  const wall=(r:number,R0:number,D0:number)=>D0*Math.pow(Math.max(0,1-Math.pow(r/R0,n)),1/n);
  const points:THREE.Vector2[]=[];
  // Outer surface, from the centre of the (upturned) base out to where it meets the bead.
  // Sampled by angle so the steep wall near the rim gets its share of rings.
  const samples=72,centreR=R+t+bead*.55,centreY=bead*.35;
  const aStart=Math.acos((R+t-centreR)/bead),yJoin=centreY+Math.sin(aStart)*bead;
  const maxA=Math.asin(Math.min(1,Math.pow(Math.max(0,1-Math.pow(yJoin/(D+t),n)),.5)));
  for(let i=0;i<=samples;i++) {
    const a=i/samples*maxA,r=(R+t)*Math.pow(Math.sin(a),2/n);
    points.push(new THREE.Vector2(Math.max(1e-4,r),wall(r,R+t,D+t)));
  }
  // The rolled bead: a tube of the sheet curled outward and under at the rim.
  const aEnd=-Math.PI*.85;
  for(let i=1;i<=24;i++) {
    const a=aStart+(aEnd-aStart)*(i/24);
    points.push(new THREE.Vector2(centreR+Math.cos(a)*bead,centreY+Math.sin(a)*bead));
  }
  // Inner surface, from the rim back to the centre.
  for(let i=samples;i>=0;i--) {
    const a=i/samples*Math.PI/2,r=R*Math.pow(Math.sin(a),2/n);
    points.push(new THREE.Vector2(Math.max(1e-4,r),wall(r,R,D)));
  }
  // Lathe normals face right of the direction of travel: run inner to outer so they face out.
  return points.reverse();
}

function steelMaterial() {
  // Satin-polished stainless: neutral metal F0, spun so the highlight streaks radially
  // across the fine concentric lathe lines, which fade out once they are sub-pixel.
  const material=new THREE.MeshPhysicalNodeMaterial({
    color:new THREE.Color(.58,.585,.6),metalness:1,roughness:.2,anisotropy:.55,anisotropyRotation:Math.PI/2,
    clearcoat:.15,clearcoatRoughness:.08,
  });
  const lines=uv().y.mul(1400),fade=float(1).sub(smoothstep(.3,.8,fwidth(lines)));
  const ridge=sin(lines.mul(Math.PI*2)).mul(.035).mul(fade);
  material.normalNode=transformNormalToView(normalize(normalLocal.add(normalize(vec3(tangentLocal)).cross(normalLocal).mul(ridge))));
  material.roughnessNode=mix(float(.2),float(.24),fade.mul(sin(lines.mul(.37)).mul(.5).add(.5)));
  return material;
}

/** The bowl as a hat-units group (no fur; nothing simulates). */
export function buildSteelBowl() {
  const geometry=new THREE.LatheGeometry(profile(),160);
  geometry.computeTangents();
  const mesh=new THREE.Mesh(geometry,steelMaterial());mesh.name='steel-bowl';
  const root=new THREE.Group();root.name='steel-bowl-hat';root.add(mesh);
  return {
    root,systems:[] as const,cloth:mesh,
    update() {},settle() {},cut() {},
    dispose() {geometry.dispose();(mesh.material as THREE.Material).dispose();},
  };
}
