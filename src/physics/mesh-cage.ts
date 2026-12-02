import { BufferAttribute, BufferGeometry, DynamicDrawUsage } from 'three/webgpu';
import { determinant, inverse3 } from './soft-body.js';

const CORNERS=[[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];
const SPLITS=[[0,5,1,6],[0,1,2,6],[0,2,3,6],[0,3,7,6],[0,7,4,6],[0,4,5,6]];
/** Occupancy samples per lattice cell edge. */
const SUBDIVISION=4;

export type MeshCageSource={
  /** Rest positions in metres, Y up, resting on y = 0. */
  positions:Float32Array;
  normals:Float32Array;
  indices:Uint32Array;
  /** Extra static per-vertex attributes carried onto the deforming geometry. */
  attributes?:Record<string,BufferAttribute>;
};

/**
 * Solid occupancy for an authored triangle soup. Generated character meshes are
 * many overlapping, partly open shells, so neither a signed volume nor a single
 * parity ray is reliable. Each axis integrates signed crossings along its
 * columns (a winding number that tolerates overlaps) and a voxel is solid when
 * two of the three axes agree, which closes the leaks an open shell leaves in
 * any one direction.
 */
export function voxelizeSolid(positions:Float32Array,indices:Uint32Array,origin:readonly number[],size:number,dims:readonly number[]) {
  const [nx,ny,nz]=dims,count=nx*ny*nz,votes=new Uint8Array(count),winding=new Int8Array(count);
  const stride=[1,nx,nx*ny];
  for(let axis=0;axis<3;axis++) {
    const u=(axis+1)%3,v=(axis+2)%3;winding.fill(0);
    for(let t=0;t<indices.length;t+=3) {
      const a=indices[t]*3,b=indices[t+1]*3,c=indices[t+2]*3;
      const au=(positions[a+u]-origin[u])/size-.5,av=(positions[a+v]-origin[v])/size-.5;
      const bu=(positions[b+u]-origin[u])/size-.5,bv=(positions[b+v]-origin[v])/size-.5;
      const cu=(positions[c+u]-origin[u])/size-.5,cv=(positions[c+v]-origin[v])/size-.5;
      const area=(bu-au)*(cv-av)-(bv-av)*(cu-au);if(Math.abs(area)<1e-12)continue;
      const sign=area>0?1:-1;
      const aw=(positions[a+axis]-origin[axis])/size-.5,bw=(positions[b+axis]-origin[axis])/size-.5,cw=(positions[c+axis]-origin[axis])/size-.5;
      const u0=Math.max(0,Math.ceil(Math.min(au,bu,cu))),u1=Math.min(dims[u]-1,Math.floor(Math.max(au,bu,cu)));
      const v0=Math.max(0,Math.ceil(Math.min(av,bv,cv))),v1=Math.min(dims[v]-1,Math.floor(Math.max(av,bv,cv)));
      for(let j=v0;j<=v1;j++)for(let i=u0;i<=u1;i++) {
        // Half-open edge rule: a sample exactly on a shared edge counts once.
        const wb=((cu-i)*(av-j)-(cv-j)*(au-i))/area,wc=((au-i)*(bv-j)-(av-j)*(bu-i))/area,wa=1-wb-wc;
        if(wa<0||wb<=0||wc<=0)continue;
        // First voxel centre beyond the crossing along +axis.
        const k=Math.ceil(wa*aw+wb*bw+wc*cw);if(k>=dims[axis])continue;
        winding[i*stride[u]+j*stride[v]+Math.max(0,k)*stride[axis]]+=sign;
      }
    }
    const step=stride[axis];
    for(let j=0;j<dims[v];j++)for(let i=0;i<dims[u];i++) {
      let sum=0,index=i*stride[u]+j*stride[v];
      for(let k=0;k<dims[axis];k++,index+=step){sum+=winding[index];if(sum!==0)votes[index]++;}
    }
  }
  let solid=0;
  for(let i=0;i<count;i++){votes[i]=votes[i]>=2?1:0;solid+=votes[i];}
  return {occupancy:votes,solid};
}

/**
 * The jelly's regular lattice cage, built at load from a triangle mesh instead
 * of an implicit model: same cell split, cut-cell volume weighting, four-node
 * surface embedding and per-cell extremal floor contacts, so the solver, grabs
 * and picking treat both characters identically.
 */
export function buildMeshCage(source:MeshCageSource,spacing:number) {
  const {positions,normals,indices}=source,h=spacing,sub=h/SUBDIVISION;
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<positions.length;i++){const a=i%3;if(positions[i]<lo[a])lo[a]=positions[i];if(positions[i]>hi[a])hi[a]=positions[i];}
  const origin=lo.map(x=>Math.floor(x/h)*h-h*.25);
  // Put a node plane on the sagittal plane so left and right limbs get mirrored elements.
  origin[0]=-Math.ceil(-lo[0]/h+.25)*h;
  const dims=hi.map((x,a)=>Math.ceil((x-origin[a])/h)+1);
  const voxelDims=dims.map(n=>n*SUBDIVISION);
  const {occupancy,solid}=voxelizeSolid(positions,indices,origin,sub,voxelDims);
  const inside=(x:number,y:number,z:number)=>{
    const i=Math.floor((x-origin[0])/sub),j=Math.floor((y-origin[1])/sub),k=Math.floor((z-origin[2])/sub);
    return i>=0&&j>=0&&k>=0&&i<voxelDims[0]&&j<voxelDims[1]&&k<voxelDims[2]&&occupancy[i+j*voxelDims[0]+k*voxelDims[0]*voxelDims[1]]===1;
  };
  const cellIndex=(x:number,y:number,z:number)=>x+y*dims[0]+z*dims[0]*dims[1];
  const cellTets=new Map<number,number[]>();
  for(let z=0;z<dims[2];z++)for(let y=0;y<dims[1];y++)for(let x=0;x<dims[0];x++) {
    let any=false;
    for(let c=0;c<SUBDIVISION**3&&!any;c++) {
      const i=x*SUBDIVISION+c%SUBDIVISION,j=y*SUBDIVISION+(c>>2)%SUBDIVISION,k=z*SUBDIVISION+(c>>4);
      any=occupancy[i+j*voxelDims[0]+k*voxelDims[0]*voxelDims[1]]===1;
    }
    if(any)cellTets.set(cellIndex(x,y,z),[]);
  }
  // Every visible vertex needs a containing cell, including shells thinner than a voxel.
  const vertexCells=new Uint32Array(positions.length/3);
  for(let i=0;i<vertexCells.length;i++) {
    const key=cellIndex(Math.floor((positions[i*3]-origin[0])/h),Math.floor((positions[i*3+1]-origin[1])/h),Math.floor((positions[i*3+2]-origin[2])/h));
    vertexCells[i]=key;if(!cellTets.has(key))cellTets.set(key,[]);
  }
  const particles:number[]=[],nodes=new Map<number,number>(),tetIdsFlat:number[]=[],volumes:number[]=[],inverse:number[][]=[];
  const node=(x:number,y:number,z:number)=>{
    const key=x+y*(dims[0]+1)+z*(dims[0]+1)*(dims[1]+1);let id=nodes.get(key);
    if(id===undefined){id=particles.length/3;particles.push(origin[0]+x*h,origin[1]+y*h,origin[2]+z*h);nodes.set(key,id);}
    return id;
  };
  const q=[0,0,0];
  for(const [key,list] of cellTets) {
    const x=key%dims[0],y=Math.floor(key/dims[0])%dims[1],z=Math.floor(key/(dims[0]*dims[1]));
    const ids=CORNERS.map(([dx,dy,dz])=>node(x+dx,y+dy,z+dz));
    for(const split of SPLITS) {
      const tet=split.map(i=>ids[i]);
      const matrix=()=>{
        const [a,b,c,d]=tet.map(i=>i*3);
        return [particles[b]-particles[a],particles[c]-particles[a],particles[d]-particles[a],
          particles[b+1]-particles[a+1],particles[c+1]-particles[a+1],particles[d+1]-particles[a+1],
          particles[b+2]-particles[a+2],particles[c+2]-particles[a+2],particles[d+2]-particles[a+2]];
      };
      if(determinant(...(matrix() as Parameters<typeof determinant>))<0)[tet[1],tet[2]]=[tet[2],tet[1]];
      const dm=matrix();inverse.push(inverse3(dm));
      // Cut-cell integration: regular element geometry, material volume weighted by occupancy.
      let occupied=0;
      for(let a=0;a<4;a++)for(const t of [.25,.55,.85]) {
        q[0]=q[1]=q[2]=0;
        for(let k=0;k<4;k++)for(let c=0;c<3;c++)q[c]+=particles[tet[k]*3+c]*(a===k?t:(1-t)/3);
        if(inside(q[0],q[1],q[2]))occupied++;
      }
      volumes.push(determinant(...(dm as Parameters<typeof determinant>))/6*Math.max(.08,occupied/12));
      list.push(tetIdsFlat.length/4);tetIdsFlat.push(...tet);
    }
  }
  const totalVolume=solid*sub**3,volumeScale=totalVolume/volumes.reduce((a,b)=>a+b,0);
  for(let i=0;i<volumes.length;i++)volumes[i]*=volumeScale;
  const count=positions.length/3;
  const bindingIds=new Uint32Array(count*4),bindingWeights=new Float64Array(count*4),tetIds=new Uint32Array(count);
  const extrema=new Map<number,number[]>();
  for(let i=0;i<count;i++) {
    let best=-Infinity,bestTet=-1,bb=0,bc=0,bd=0;
    for(const t of cellTets.get(vertexCells[i])!) {
      const a=tetIdsFlat[t*4]*3,m=inverse[t];
      const dx=positions[i*3]-particles[a],dy=positions[i*3+1]-particles[a+1],dz=positions[i*3+2]-particles[a+2];
      const b=m[0]*dx+m[1]*dy+m[2]*dz,c=m[3]*dx+m[4]*dy+m[5]*dz,d=m[6]*dx+m[7]*dy+m[8]*dz;
      // Float32 vertices on a shared face may sit a hair outside every tet; keep the least-outside one.
      const margin=Math.min(1-b-c-d,b,c,d);
      if(margin>best){best=margin;bestTet=t;bb=b;bc=c;bd=d;if(margin>=0)break;}
    }
    if(bestTet<0||best<-1e-4)throw new Error(`Could not embed character vertex ${i}`);
    bindingIds.set(tetIdsFlat.slice(bestTet*4,bestTet*4+4),i*4);
    bindingWeights.set([1-bb-bc-bd,bb,bc,bd],i*4);tetIds[i]=bestTet;
    let e=extrema.get(vertexCells[i]);
    if(!e){e=[i,i,i,i,i,i];extrema.set(vertexCells[i],e);}
    for(let a=0;a<3;a++) {
      if(positions[i*3+a]<positions[e[a*2]*3+a])e[a*2]=i;
      if(positions[i*3+a]>positions[e[a*2+1]*3+a])e[a*2+1]=i;
    }
  }
  const contacts=new Set<number>();
  for(const e of extrema.values())for(const id of e)contacts.add(id);
  const contactBindings=Array.from(contacts,id=>Array.from({length:4},(_,k)=>[bindingIds[id*4+k],bindingWeights[id*4+k]] as [number,number]));
  const tets:number[][]=[];
  for(let i=0;i<tetIdsFlat.length;i+=4)tets.push(tetIdsFlat.slice(i,i+4));
  const geometry=new BufferGeometry(),surfacePositions=positions.slice();
  geometry.setAttribute('position',new BufferAttribute(surfacePositions,3).setUsage(DynamicDrawUsage));
  geometry.setAttribute('normal',new BufferAttribute(normals.slice(),3).setUsage(DynamicDrawUsage));
  for(const [name,attribute] of Object.entries(source.attributes??{}))geometry.setAttribute(name,attribute);
  geometry.setIndex(new BufferAttribute(indices,1));geometry.computeBoundingBox();geometry.computeBoundingSphere();
  return {
    pos:new Float64Array(particles),tets,volumes:new Float64Array(volumes),totalVolume,contactBindings,
    surface:{geometry,positions:surfacePositions,indices,bindingIds,bindingWeights,restNormals:normals,tetIds},
  };
}

/**
 * Firm up load-bearing parts. Element stiffness and mass both scale with the
 * element's material volume, so raising it toward `solidity` full cells where
 * `nodeWeight` is high gives thin limbs the strength (and the low centre of
 * mass) to carry a body the uniform material would crush them under.
 */
export function reinforceCage(cage:ReturnType<typeof buildMeshCage>,nodeWeight:(node:number)=>number,spacing:number,solidity:number) {
  const cell=spacing**3/6;let added=0;
  cage.tets.forEach((tet,t)=>{
    const weight=(nodeWeight(tet[0])+nodeWeight(tet[1])+nodeWeight(tet[2])+nodeWeight(tet[3]))/4;
    const firm=cell*solidity*weight;
    if(firm>cage.volumes[t]){added+=firm-cage.volumes[t];cage.volumes[t]=firm;}
  });
  cage.totalVolume+=added;
}
