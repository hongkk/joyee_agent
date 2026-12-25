'use strict';
// Render the indexed triangles emitted by the installed Cocos runtime. No
// script or rendering function is taken from a playable. UVs are top-origin.
const {PNG} = require('playwright-core/lib/utilsBundle');
const {inflateSync, crc32} = require('node:zlib');
function assert(test, message = '骨骼动画数据无效') {
  if (!test) throw new Error(message);
}

// Limit the decoded size *before* allowing a PNG library to allocate its buffer.
// Preserve palette transparency. Ancillary text and colour profiles are unused.
function decodeAtlas(bytes, page) {
  assert(Buffer.isBuffer(bytes) && bytes.length > 40 && bytes.length <= 12 * 1024 ** 2 &&
    bytes.toString('hex', 0, 8) === '89504e470d0a1a0a', '骨骼图集需要 PNG 原图');
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20), bits = bytes[24];
  const channels = ({0: 1, 2: 3, 3: 1, 4: 2, 6: 4})[bytes[25]];
  assert(width === page.width && height === page.height && width > 0 && height > 0 &&
    width <= 4096 && height <= 4096 && width * height <= 6e6, '图集尺寸与声明不一致或过大');
  assert(channels && (bits === 8 || (channels === 1 && [1, 2, 4].includes(bits))) &&
    !bytes[26] && !bytes[27] && !bytes[28], '暂不支持该骨骼 PNG 编码');
  const chunks = [bytes.subarray(0, 8)], streams = [], seen = new Set();
  let at = 8, count = 0;
  while (at + 12 <= bytes.length && ++count <= 2048) {
    const size = bytes.readUInt32BE(at), type = bytes.toString('latin1', at + 4, at + 8);
    const end = at + 8 + size;
    assert(end + 4 <= bytes.length && bytes.readUInt32BE(end) === crc32(bytes.subarray(at + 4, end)));
    assert(count === 1 ? type === 'IHDR' && size === 13 : type !== 'IHDR');
    if (['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND'].includes(type)) {
      assert(!seen.has(type) || type === 'IDAT');
      seen.add(type);
      if (type === 'PLTE' || type === 'tRNS') assert(!streams.length && size <= 768);
      if (type === 'IDAT') streams.push(bytes.subarray(at + 8, end));
      chunks.push(bytes.subarray(at, end + 4));
    } else assert(/^[a-z][A-Za-z]{3}$/.test(type) && type !== 'acTL');
    at = end + 4;
    if (type === 'IEND') { assert(size === 0 && at === bytes.length); break; }
  }
  assert(seen.has('IEND') && streams.length);
  const limit = (Math.ceil(width * channels * bits / 8) + 1) * height;
  assert(inflateSync(Buffer.concat(streams), {maxOutputLength: limit}).length === limit);
  return PNG.sync.read(Buffer.concat(chunks), {checkCRC: true});
}

function readMesh(w, model) {
  const vc = model.vCount, ic = model.iCount, vp = model.vPtr, ip = model.iPtr;
  assert(vc > 0 && vc <= 20000 && ic > 0 && ic <= 90000 && ic % 3 === 0 &&
    vp > 0 && vp % 4 === 0 && ip > 0 && ip % 2 === 0 && vp + vc * 24 <= w.HEAPU8.length &&
    ip + ic * 2 <= w.HEAPU8.length, '动画帧为空或网格无效');
  const draws = model.getData();
  assert(draws.size() === 5 && draws.get(2) === vc && draws.get(3) === ic && draws.get(4) === 0,
    '当前只支持单图集、普通混合的骨骼动画');
  const data = w.HEAPU8.slice(vp, vp + vc * 24);
  const vertices = new Float32Array(data.buffer), indices = w.HEAPU16.slice(ip / 2, ip / 2 + ic);
  let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity;
  for (let i = 0; i < vc * 6; i += 6) {
    const x = vertices[i], y = vertices[i + 1];
    assert(Math.abs(x) <= 1e6 && Math.abs(y) <= 1e6 &&
      Math.abs(vertices[i + 3]) <= 2 && Math.abs(vertices[i + 4]) <= 2, '骨骼顶点坐标异常');
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.max(top, y); bottom = Math.min(bottom, y);
  }
  for (const i of indices) assert(i < vc, '骨骼三角形索引无效');
  return {vertices, data, indices, left, right, top, bottom};
}

// Fixed origin per clip prevents the sprite drifting as individual parts move.
function bounds(meshes, scale, maxSide = 320) {
  const left = Math.min(...meshes.map(m=>m.left)), right = Math.max(...meshes.map(m=>m.right));
  const bottom = Math.min(...meshes.map(m=>m.bottom)), top = Math.max(...meshes.map(m=>m.top));
  const extent = Math.max(right-left, top-bottom);
  assert(extent > 0 && extent < 1e6 && maxSide <= 640 && maxSide > 10);
  scale = Math.min(scale || 1, (maxSide-6) / extent);
  assert(scale > 0 && scale <= 8);
  const x = Math.floor(left*scale)-2, y = Math.floor(bottom*scale)-2;
  const width = Math.ceil(right*scale)+2-x, height = Math.ceil(top*scale)+2-y;
  return {x, y, width, height, scale};
}

function raster(texture, mesh, frame, budget) {
  const {width, height, x, y, scale} = frame;
  const {data: colors, indices, vertices: v} = mesh;
  const {width: tw, height: th, data: tex} = texture;
  const sum = new Float32Array(width*height*4);
  const px = new Float64Array(v.length), py = new Float64Array(v.length);
  for (let i = 0; i < v.length; i += 6) {
    px[i] = v[i] * scale - x - 0.5;
    py[i] = height + y - v[i+1] * scale - 0.5;
  }
  for (let n=0; n<indices.length; n+=3) {
    const a=indices[n]*6, b=indices[n+1]*6, c=indices[n+2]*6;
    const ax=px[a], ay=py[a], bx=px[b]-ax, by=py[b]-ay, cx=px[c]-ax, cy=py[c]-ay;
    const det = bx*cy - cx*by;
    if (Math.abs(det)<1e-7 || !colors[a*4+23]) continue;
    // Apply a consistent half-open edge rule. Otherwise shared diagonal
    // pixels are blended twice and a visible seam appears on translucent art.
    const edge=(dx,dy)=>dy===0 ? dx*det>0 : dy*det<0;
    const keepU=edge(-cx,-cy),keepQ=edge(bx,by),keepS=edge(cx-bx,cy-by);
    const l = Math.ceil(Math.min(ax, px[b], px[c])), r = Math.floor(Math.max(ax, px[b], px[c]));
    const t = Math.ceil(Math.min(ay, py[b], py[c])), d = Math.floor(Math.max(ay, py[b], py[c]));
    budget.pixels -= (r-l+1)*(d-t+1);
    assert(budget.pixels >= 0, '动画帧超出像素处理预算');
    const cr=colors[a*4+20]/255, cg=colors[a*4+21]/255, cb=colors[a*4+22]/255, ca=colors[a*4+23]/255;
    for (let iy=t; iy<=d; iy++) for (let ix=l; ix<=r; ix++) {
      const u = ((ix-ax)*cy - (iy-ay)*cx)/det;
      if (u < 0 || u > 1 || (u===0 && !keepU)) continue;
      const q = ((iy-ay)*bx - (ix-ax)*by)/det;
      if (q < 0 || u+q > 1 || (q===0 && !keepQ) || (u+q===1 && !keepS)) continue;
      const s = 1-u-q;
      const tx = Math.max(0, Math.min(tw-1, (s*v[a+3]+u*v[b+3]+q*v[c+3])*tw-.5));
      const ty = Math.max(0, Math.min(th-1, (s*v[a+4]+u*v[b+4]+q*v[c+4])*th-.5));
      const x0 = Math.floor(tx), y0 = Math.floor(ty), dx = tx-x0, dy = ty-y0;
      const p00=(y0*tw+x0)*4, p01=p00+(x0<tw-1?4:0), p10=p00+(y0<th-1?tw*4:0), p11=p10+p01-p00;
      // Interpolate in premultiplied form to avoid dark fringes where atlas pixels are transparent.
      const w00=(1-dx)*(1-dy)*tex[p00+3]*ca/255, w01=dx*(1-dy)*tex[p01+3]*ca/255;
      const w10=(1-dx)*dy*tex[p10+3]*ca/255, w11=dx*dy*tex[p11+3]*ca/255;
      const alpha = w00+w01+w10+w11;
      if (alpha <= 0) continue;
      const j=(iy*width+ix)*4, dst=1-alpha;
      sum[j]   = sum[j]  *dst+cr*(tex[p00]  *w00+tex[p01]  *w01+tex[p10]  *w10+tex[p11]  *w11);
      sum[j+1] = sum[j+1]*dst+cg*(tex[p00+1]*w00+tex[p01+1]*w01+tex[p10+1]*w10+tex[p11+1]*w11);
      sum[j+2] = sum[j+2]*dst+cb*(tex[p00+2]*w00+tex[p01+2]*w01+tex[p10+2]*w10+tex[p11+2]*w11);
      sum[j+3] = sum[j+3]*dst + alpha;
    }
  }
  const data = Buffer.alloc(width*height*4);
  let filled = 0;
  for (let i=0; i<data.length; i+=4) {
    const alpha = sum[i+3];
    if (alpha < 0.5/255) continue;
    for (let k=0; k<3; k++) data[i+k] = Math.min(255, Math.round(sum[i+k]/alpha));
    data[i+3] = Math.min(255, Math.round(alpha*255));
    filled++;
  }
  assert(filled, '骨骼帧无可见像素');
  const image={data,width,height};
  if(budget.colors>0){
    const indexed=require('./reference-spine-indexed.cjs').quantize(image,budget);
    if(indexed)return indexed;
  }
  return PNG.sync.write(image, {deflateLevel:6, deflateStrategy:0});
}
module.exports = {decodeAtlas,readMesh,bounds,raster};
