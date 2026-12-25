'use strict';
// Deterministic, self-contained fixtures shared by the normal and cancelled
// preview suites. No user, network or third-party model data is read.
function dracoTriangle() {
  // Positions [-1,-1,0, 1,-1,0, 0,1,0] and face [0,1,2], prepared once by
  // Three's bundled Draco encoder at quantization 12 and speed 8.
  const bytes=Buffer.from('RFJBQ08CAgEBAAAAAwEAAQAAAQf/AREB/wAAAQAJAwAAAgABAQANA1UVJ60qAwRwgen/AACA/xcAAAAAAAAA/w8AAAAAgL8AAIC/AAAAAAAAAEAM','base64');
  return {bytes,definition:{
    extensionsUsed:['KHR_draco_mesh_compression'],extensionsRequired:['KHR_draco_mesh_compression'],
    accessors:[{componentType:5126,count:3,type:'VEC3',max:[1,1,0],min:[-1,-1,0]},
      {componentType:5123,type:'SCALAR',count:3}],bufferViews:[{buffer:0,byteLength:bytes.length}],
    meshes:[{primitives:[{attributes:{POSITION:0},indices:1,material:0,extensions:{
      KHR_draco_mesh_compression:{bufferView:0,attributes:{POSITION:0}}
    }}]}],
  }};
}
async function uastcTexture() {
  // Mode 8 stores a constant color in a 4×4 UASTC block.
  const ktx=await import('three/addons/libs/ktx-parse.module.js');
  const tex=new ktx.KTX2Container();
  tex.vkFormat=ktx.VK_FORMAT_UNDEFINED;
  tex.pixelWidth=tex.pixelHeight=4;
  const desc=tex.dataFormatDescriptor[0];
  desc.colorModel=166;desc.bytesPlane[0]=16;
  desc.texelBlockDimension=[3,3,0,0];
  desc.samples=[{bitOffset:0,bitLength:127,channelType:3,
    samplePosition:[0,0,0,0],sampleLower:0,sampleUpper:4294967295}];
  const block=Buffer.alloc(16);
  block.writeBigUInt64LE(0x17n | (0xff2717edn<<5n));
  tex.levels.push({levelData:block,uncompressedByteLength:block.length});
  return ktx.write(tex);
}
module.exports={dracoTriangle,uastcTexture};
