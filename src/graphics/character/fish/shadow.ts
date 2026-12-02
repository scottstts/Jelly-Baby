import type { Vector3 } from 'three/webgpu';
import type { SoftBody } from '../../../physics/soft-body.js';
import type { RefractiveLightField } from '../../optics/refractive-light.js';

const INTERVAL_MS=1000/30;

/**
 * Table shadow and contact darkening for an opaque soft body.
 *
 * Every ground receiver already samples the jelly's projected shadow/contact
 * field, so this writes the opaque character's silhouette into that same field
 * (texture, span and origin uniforms) instead of adding a second shadow path or
 * recompiling floor materials. Only one character owns the field at a time; the
 * jelly's transport must be refreshed when it takes the field back.
 */
export class OpaqueShadow {
  private readonly worker:Worker;
  private pending:{promise:Promise<void>;resolve:()=>void}|null=null;
  private tracedCenter:number[]|null=null;
  private tracedOrigin=[0,0];
  private lastRevision=-1;
  private lightingRevision=0;
  private nextRequestAt=0;
  private disposed=false;
  private readonly optics:RefractiveLightField;
  private readonly body:SoftBody;
  constructor(optics:RefractiveLightField,body:SoftBody,fail:(error:Error)=>void) {
    this.optics=optics;this.body=body;
    this.worker=new Worker(new URL('./shadow.worker.ts',import.meta.url),{type:'module'});
    const surface=body.surface;
    this.worker.postMessage({type:'init',positions:new Float32Array(surface.positions),indices:surface.indices,
      bindingIds:surface.bindingIds,bindingWeights:surface.bindingWeights,direction:optics.lightDirection.toArray()});
    this.worker.onmessage=({data})=>{
      if(this.disposed)return;
      const pending=this.pending;this.pending=null;
      if(data.error){pending?.resolve();fail(new Error(`Character shadow: ${data.error}`));return;}
      if(data.lightingRevision===this.lightingRevision) {
        optics.shadowBytes.set(data.shadow);optics.shadowTexture.needsUpdate=true;
        optics.shadowSpan=data.span;optics.shadowSpanNode.value=data.span;
        this.tracedCenter=data.center;this.tracedOrigin=data.origin;this.follow();
      }
      pending?.resolve();
    };
    this.worker.onerror=event=>{
      const pending=this.pending;this.pending=null;pending?.resolve();fail(new Error(`Character shadow worker: ${event.message}`));
    };
  }
  /** Claim the shared field: clear the previous owner's silhouette and trace this body under `direction`. */
  async refresh(direction:Vector3) {
    const previous=this.pending?.promise;
    this.lightingRevision++;this.lastRevision=-1;this.nextRequestAt=0;this.tracedCenter=null;
    this.optics.shadowBytes.fill(0);this.optics.shadowTexture.needsUpdate=true;
    this.worker.postMessage({type:'lighting',direction:direction.toArray(),lightingRevision:this.lightingRevision});
    if(previous)await previous;
    if(!this.disposed)await this.update();
  }
  update():Promise<void> {
    if(this.pending)return this.pending.promise;
    const now=performance.now();
    if(this.disposed||this.lastRevision===this.body.surfaceRevision||now<this.nextRequestAt)return Promise.resolve();
    this.lastRevision=this.body.surfaceRevision;this.nextRequestAt=now+INTERVAL_MS;
    let resolve!:()=>void;
    const promise=new Promise<void>(accept=>{resolve=accept;});
    this.pending={promise,resolve};
    const particles=this.body.x.slice();
    this.worker.postMessage({type:'frame',particles,center:this.body.center.toArray()},[particles.buffer]);
    return promise;
  }
  /** Slide the last traced field with the body between worker results. */
  follow() {
    if(!this.tracedCenter)return;
    const center=this.body.center,d=this.optics.lightDirection;
    this.optics.contactOrigin.set(this.tracedOrigin[0]+center.x-this.tracedCenter[0],this.tracedOrigin[1]+center.z-this.tracedCenter[2]);
    const dy=center.y-this.tracedCenter[1];
    this.optics.shadowOrigin.set(this.optics.contactOrigin.x-dy*d.x/d.y,this.optics.contactOrigin.y-dy*d.z/d.y);
  }
  dispose(){this.disposed=true;const pending=this.pending;this.pending=null;pending?.resolve();this.worker.terminate();}
}
