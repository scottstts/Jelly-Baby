import { Box3, Vector3 } from 'three/webgpu';
import { OpticalShadowField } from '../../optics/refractive-light.js';

let field:OpticalShadowField;
let positions:Float32Array;
let bindingIds:Uint32Array;
let bindingWeights:Float64Array;
let lightingRevision=0;
const bounds=new Box3(),center=new Vector3();

self.onmessage=({data})=>{
  try {
    if(data.type==='init') {
      positions=data.positions;bindingIds=data.bindingIds;bindingWeights=data.bindingWeights;
      field=new OpticalShadowField({positions,indices:data.indices,geometry:{boundingBox:bounds}},new Vector3().fromArray(data.direction));
      return;
    }
    if(data.type==='lighting') {
      field.lightDirection.fromArray(data.direction);lightingRevision=data.lightingRevision;
      return;
    }
    // The shadow needs positions only: same four-node embedding as the visible surface, no normals.
    const x:Float64Array=data.particles,min=bounds.min.set(Infinity,Infinity,Infinity),max=bounds.max.set(-Infinity,-Infinity,-Infinity);
    for(let i=0,j=0;i<positions.length;i+=3,j+=4) {
      const a=bindingIds[j]*3,b=bindingIds[j+1]*3,c=bindingIds[j+2]*3,d=bindingIds[j+3]*3;
      const wa=bindingWeights[j],wb=bindingWeights[j+1],wc=bindingWeights[j+2],wd=bindingWeights[j+3];
      const px=x[a]*wa+x[b]*wb+x[c]*wc+x[d]*wd,py=x[a+1]*wa+x[b+1]*wb+x[c+1]*wc+x[d+1]*wd,pz=x[a+2]*wa+x[b+2]*wb+x[c+2]*wc+x[d+2]*wd;
      positions[i]=px;positions[i+1]=py;positions[i+2]=pz;
      if(px<min.x)min.x=px;if(px>max.x)max.x=px;if(py<min.y)min.y=py;if(py>max.y)max.y=py;if(pz<min.z)min.z=pz;if(pz>max.z)max.z=pz;
    }
    field.update({center:center.fromArray(data.center)});
    const shadow=field.shadowBytes.slice();
    self.postMessage({shadow,lightingRevision,origin:field.origin.toArray(),span:field.span,center:data.center},{transfer:[shadow.buffer]});
  } catch(error) {
    self.postMessage({error:error instanceof Error?error.message:String(error)});
  }
};
