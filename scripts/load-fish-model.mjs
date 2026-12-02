import { readFileSync } from 'node:fs';

/** Minimal GLB reader for verification: the first primitive's arrays, Y up. */
export function readFishGLB(path='src/assets/model/big-fat-fish.glb') {
  const file=readFileSync(path),jsonLength=file.readUInt32LE(12);
  const json=JSON.parse(file.subarray(20,20+jsonLength).toString('utf8'));
  const binary=file.subarray(20+jsonLength+8);
  const read=(index,Ctor)=>{
    const accessor=json.accessors[index],view=json.bufferViews[accessor.bufferView];
    const size={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16}[accessor.type];
    const offset=binary.byteOffset+(view.byteOffset??0)+(accessor.byteOffset??0);
    return new Ctor(binary.buffer.slice(offset,offset+accessor.count*size*Ctor.BYTES_PER_ELEMENT));
  };
  const primitive=json.meshes[0].primitives[0],attributes=primitive.attributes;
  const indexType=json.accessors[primitive.indices].componentType===5125?Uint32Array:Uint16Array;
  const jointType=json.accessors[attributes.JOINTS_0].componentType===5121?Uint8Array:Uint16Array;
  return {json,positions:read(attributes.POSITION,Float32Array),normals:read(attributes.NORMAL,Float32Array),
    indices:new Uint32Array(read(primitive.indices,indexType)),joints:read(attributes.JOINTS_0,jointType),weights:read(attributes.WEIGHTS_0,Float32Array)};
}
