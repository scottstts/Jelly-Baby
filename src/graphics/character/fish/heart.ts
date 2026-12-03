import * as THREE from 'three/webgpu';
import type { Vector3 } from 'three/webgpu';

/** Seconds from pop to gone. */
const LIFE=1.8;
/** Width of the heart, metres (about a fifth of her height). */
const SIZE=.016;
/** It appears just above her crown and drifts up this much more. */
const GAP=.002,RISE=.02;
/**
 * A faint self-glow so it stays a saturated red in shadow. Strong emission (with the
 * bloom and tone mapping) washes it out to salmon pink.
 */
const GLOW=.5;

const easeOutBack=(t:number)=>{const c=1.9;return 1+(c+1)*(t-1)**3+c*(t-1)**2;};

function heartGeometry() {
  // The classic two-lobed outline, drawn point-up and turned over below.
  const shape=new THREE.Shape();
  shape.moveTo(5,5);
  shape.bezierCurveTo(5,5,4,0,0,0);
  shape.bezierCurveTo(-6,0,-6,7,-6,7);
  shape.bezierCurveTo(-6,11,-3,15.4,5,19);
  shape.bezierCurveTo(12,15.4,16,11,16,7);
  shape.bezierCurveTo(16,7,16,0,10,0);
  shape.bezierCurveTo(7,0,5,5,5,5);
  // A thin slab with a deep round bevel reads as a puffy, toy-like heart.
  const geometry=new THREE.ExtrudeGeometry(shape,{depth:1.5,bevelEnabled:true,bevelThickness:2.6,bevelSize:2.2,bevelSegments:6,curveSegments:24});
  geometry.center();geometry.rotateZ(Math.PI);geometry.scale(SIZE/26,SIZE/26,SIZE/26);
  return geometry;
}

/**
 * A glossy red heart that pops up over her head when she finishes a mouthful, drifts up
 * with a little sway and shrinks away. One reused mesh; it faces the camera and follows her.
 */
export class HeartPop {
  readonly mesh:THREE.Mesh;
  private age=LIFE;
  private height=0;
  private readonly material:THREE.MeshPhysicalNodeMaterial;
  constructor() {
    this.material=new THREE.MeshPhysicalNodeMaterial({
      // Deep enough that the warm room light and the clearcoat's reflections leave it red, not pink.
      color:'#a3001a',roughness:.28,clearcoat:.6,clearcoatRoughness:.12,
      emissive:new THREE.Color('#e0001c'),emissiveIntensity:GLOW,
    });
    this.mesh=new THREE.Mesh(heartGeometry(),this.material);
    this.mesh.name='eating-heart';this.mesh.visible=false;this.mesh.frustumCulled=false;
  }
  /** @param crown how far her highest point is above her centre, metres. */
  pop(crown:number) {this.age=0;this.height=crown+GAP;this.mesh.visible=true;}
  update(dt:number,center:Vector3,camera:THREE.Camera) {
    if(this.age>=LIFE)return;
    this.age=Math.min(LIFE,this.age+Math.min(.05,Math.max(0,dt)));
    const t=this.age/LIFE;
    if(t>=1){this.mesh.visible=false;return;}
    // Pop in with an overshoot, hold, then shrink away while still rising.
    const grow=easeOutBack(Math.min(1,this.age/.28)),fade=1-THREE.MathUtils.smoothstep(t,.72,1);
    this.mesh.scale.setScalar(Math.max(1e-4,grow*fade));
    const rise=1-(1-t)**2,sway=Math.sin(this.age*5.2)*.0018;
    this.mesh.quaternion.copy(camera.quaternion);
    // Sway along the camera's right axis, so it reads the same from any angle.
    const right=camera.matrixWorld.elements;
    this.mesh.position.set(center.x+right[0]*sway,center.y+this.height+rise*RISE,center.z+right[2]*sway);
    this.mesh.rotateZ(Math.sin(this.age*6.3)*.16);
  }
  stop() {this.age=LIFE;this.mesh.visible=false;}
  dispose() {this.mesh.geometry.dispose();this.material.dispose();this.mesh.removeFromParent();}
}
