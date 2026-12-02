import { AnimationMixer, Matrix4, Vector3, type AnimationClip, type Object3D, type Skeleton } from 'three/webgpu';

/** Cage-node posture targets sampled from a skeletal clip, in rest space (metres). */
export type PoseClip={readonly frames:number;readonly fps:number;readonly targets:Float32Array};

type Cage={pos:Float64Array;tets:number[][];surface:{bindingIds:Uint32Array;bindingWeights:Float64Array}};

/**
 * Bone weights for mechanical nodes. A node inherits the skin weights of the
 * visible vertices embedded around it; nodes with no embedded vertex (the solid
 * interior) take the average of their already-weighted lattice neighbours.
 */
export function cageSkinWeights(cage:Cage,skinIndex:ArrayLike<number>,skinWeight:ArrayLike<number>,bones:number) {
  const nodes=cage.pos.length/3,weights=new Float32Array(nodes*bones),total=new Float32Array(nodes);
  const {bindingIds,bindingWeights}=cage.surface;
  for(let v=0;v<bindingIds.length/4;v++)for(let k=0;k<4;k++) {
    const node=bindingIds[v*4+k],w=bindingWeights[v*4+k];if(w<=0)continue;
    total[node]+=w;
    for(let j=0;j<4;j++)weights[node*bones+skinIndex[v*4+j]]+=w*skinWeight[v*4+j];
  }
  const adjacency:number[][]=Array.from({length:nodes},()=>[]);
  for(const tet of cage.tets)for(const a of tet)for(const b of tet)if(a!==b)adjacency[a].push(b);
  let pending=[...total.keys()].filter(node=>total[node]===0);
  while(pending.length) {
    const resolved:number[]=[],next:number[]=[];
    for(const node of pending) {
      let sum=0;
      for(const other of adjacency[node])if(total[other]>0) {
        sum+=1;for(let b=0;b<bones;b++)weights[node*bones+b]+=weights[other*bones+b]/total[other];
      }
      if(sum>0)resolved.push(node,sum);else next.push(node);
    }
    if(!resolved.length)throw new Error('Cage node has no path to a skinned surface vertex');
    // Commit after the sweep so one layer never feeds itself.
    for(let i=0;i<resolved.length;i+=2)total[resolved[i]]=resolved[i+1];
    pending=next;
  }
  for(let node=0;node<nodes;node++)for(let b=0;b<bones;b++)weights[node*bones+b]/=total[node];
  return weights;
}

/**
 * Evaluate each clip once at load and store where it would carry every cage
 * node. Root-bone motion is removed: travel and flight belong to the solver, so
 * a clip contributes posture only.
 */
export function bakePoseClips(root:Object3D,skeleton:Skeleton,clips:readonly AnimationClip[],nodeWeights:Float32Array,rest:Float64Array,scale:number,rootBone:number,fps=30) {
  const bones=skeleton.bones.length,nodes=rest.length/3,mixer=new AnimationMixer(root);
  const matrices=skeleton.bones.map(()=>new Matrix4()),rootInverse=new Matrix4(),p=new Vector3(),q=new Vector3();
  const baked:Record<string,PoseClip>={};
  for(const clip of clips) {
    const frames=Math.round(clip.duration*fps)+1,targets=new Float32Array(frames*nodes*3);
    const action=mixer.clipAction(clip);action.play();
    for(let f=0;f<frames;f++) {
      // Stay inside the clip: a looping action would wrap its final key to the first.
      mixer.setTime(Math.min(f/fps,clip.duration-1e-5));root.updateMatrixWorld(true);
      rootInverse.multiplyMatrices(skeleton.bones[rootBone].matrixWorld,skeleton.boneInverses[rootBone]).invert();
      for(let b=0;b<bones;b++)matrices[b].multiplyMatrices(skeleton.bones[b].matrixWorld,skeleton.boneInverses[b]).premultiply(rootInverse);
      for(let n=0,o=f*nodes*3;n<nodes;n++,o+=3) {
        p.set(rest[n*3]/scale,rest[n*3+1]/scale,rest[n*3+2]/scale);
        let x=0,y=0,z=0;
        for(let b=0;b<bones;b++) {
          const w=nodeWeights[n*bones+b];if(w===0)continue;
          q.copy(p).applyMatrix4(matrices[b]);x+=q.x*w;y+=q.y*w;z+=q.z*w;
        }
        targets[o]=x*scale;targets[o+1]=y*scale;targets[o+2]=z*scale;
      }
    }
    action.stop();mixer.uncacheClip(clip);
    baked[clip.name]={frames,fps,targets};
  }
  mixer.stopAllAction();mixer.uncacheRoot(root);
  return baked;
}

/** out += weight · (clip(frame) − rest), with linear interpolation between baked frames. */
export function addPose(out:Float64Array,rest:Float64Array,clip:PoseClip,frame:number,weight:number) {
  const last=clip.frames-1,clamped=Math.min(last,Math.max(0,frame)),f0=Math.min(last-1,Math.floor(clamped)),t=clamped-f0;
  const size=rest.length,a=f0*size,b=a+size,targets=clip.targets,wa=weight*(1-t),wb=weight*t;
  for(let i=0;i<size;i++)out[i]+=wa*targets[a+i]+wb*targets[b+i]-weight*rest[i];
}
