'use strict';
// Only copy an uploaded MP3 after matching its Cocos AudioClip record.
// Inspect MPEG headers and bit allocation in memory, without an audio decoder.
const {createHash} = require('node:crypto');
const {unpack, decode, readable, safePath} = require('./reference-cocos-extract-files.cjs');
const {compact, stem, json} = require('./reference-cocos-extract-index.cjs');
const MiB = 1024 * 1024;
const maxClip = 4 * MiB, maxTotal = 16 * MiB, maxItems = 64;
const high = [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320,0];
const low = [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160,0];
const frequencies = [44100,48000,32000];
const foreign = /<(?:script|html|svg|iframe|object|embed|!doctype|\?php)\b|javascript:|data:text\/html|PK\x03\x04|PK\x05\x06|\x7fELF|Rar!\x1a\x07|7z\xbc\xaf'\x1c|\x89PNG\r\n\x1a\n|GIF8[79]a|%PDF-/i;

function syncSafe(b, i) {
  if (b.readUInt32BE(i) & 0x80808080) return -1;
  return b[i] * 2097152 + b[i+1] * 16384 + b[i+2] * 128 + b[i+3];
}
function id3End(b) {
  if (b.toString('latin1',0,3) !== 'ID3') return 0;
  const version = b[3], size = syncSafe(b,6), end = 10 + size;
  if ((version !== 3 && version !== 4) || b[4] || b[5] || size < 0 || size > 128*1024 || end >= b.length) return -1;
  // Accept plain text metadata and bounded XMP. Attached objects, artwork,
  // compressed, encrypted and unsynchronised tags are outside this reader.
  let pos = 10, count = 0;
  while (pos < end && b[pos]) {
    if (++count > 128 || pos+10 > end) return -1;
    const type = b.toString('latin1',pos,pos+4);
    const len = version === 4 ? syncSafe(b,pos+4) : b.readUInt32BE(pos+4);
    if (len <= 0 || len > 65536 || pos+10+len > end || b.readUInt16BE(pos+8)) return -1;
    pos += 10;
    if (type === 'PRIV') {
      if (len <= 4 || b.toString('latin1',pos,pos+4) !== 'XMP\0') return -1;
    } else if (!/^(?:T[A-Z0-9]{3}|COMM|USLT)$/.test(type) || b[pos] > 3) return -1;
    pos += len;
  }
  while (pos < end) if (b[pos++]) return -1;
  if (foreign.test(b.toString('latin1',10,end).replaceAll('\0',''))) return -1;
  return end;
}

// Parse the fixed Layer III side information. Only lengths and table numbers
// are needed. The bit reservoir may point into previously available bytes.
function allocation(b, pos, v1, channels, available, payload) {
  let bit = pos * 8;
  function take(n) {
    const i = bit >> 3, shift = 24 - (bit & 7) - n;
    bit += n;
    return ((b[i]<<16 | b[i+1]<<8 | b[i+2]) >> shift) & ((1<<n)-1);
  }
  const back = take(v1 ? 9 : 8);
  if (back > available) return;
  bit += v1 ? (channels === 1 ? 5 : 3) + 4*channels : channels;
  let bits = 0;
  for (let i=0; i < channels * (v1 ? 2 : 1); i++) {
    bits += take(12);
    if (take(9) > 288) return;
    bit += 8 + (v1 ? 4 : 9);
    const split = take(1);
    if (split) { if (!take(2)) return; bit++; }
    for (let n = 0; n < (split ? 2 : 3); n++) {
      const table = take(5);
      if (table === 4 || table === 14) return;
    }
    bit += (split ? 9 : 7) + (v1 ? 3 : 2);
  }
  const left = back + payload - Math.ceil(bits/8);
  return left < 0 ? undefined : {left,bits};
}

function inspectMp3(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 48 || bytes.length > maxClip) return;
  const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const start = id3End(b);
  if (start < 0 || b[start]!==255 || foreign.test(b.toString('latin1'))) return;
  for (let at=b.indexOf('MZ'), n=0; at>=0 && at+64<=b.length; at=b.indexOf('MZ',at+2)) {
    const pe=at+b.readUInt32LE(at+60);
    if (++n>512 || (pe+4<=b.length && b.readUInt32LE(pe)===0x4550)) return;
  }
  let end = b.length;
  if (end >= 128 && b.toString('latin1',end-128,end-125) === 'TAG') {
    const tag=b.toString('latin1',end-125,end-2);
    if (/[\x01-\x08\x0b\x0c\x0e-\x1f]/.test(tag) || foreign.test(tag.replaceAll('\0',''))) return;
    end -= 128;
  }
  let frames=0, format, frameSeconds=0, index=false, advertised=0, available=0, bits=0;
  for (let p=start; p<end;) {
    if (p+4>end || b[p]!==255 || (b[p+1]&0xe6)!==0xe2) return;
    const version = (b[p+1]>>3)&3, v1 = version===3;
    const bitrate = (v1 ? high : low)[b[p+2]>>4];
    const hz = frequencies[(b[p+2]>>2)&3] / (v1 ? 1 : version===2 ? 2 : 4);
    if (version===1 || !bitrate || !hz || (b[p+3]&3)===2) return;
    const channels = b[p+3]>>6 === 3 ? 1 : 2;
    const key = (version << 20) | (hz << 1) | (channels - 1);
    if (frames && format !== key) return;
    format = key;
    frameSeconds = (v1 ? 1152 : 576) / hz;
    const length = Math.floor((v1 ? 144000 : 72000)*bitrate/hz) + ((b[p+2]>>1)&1);
    const side = p + (b[p+1]&1 ? 4 : 6);
    const first = side + (v1 ? (channels===1 ? 17 : 32) : (channels===1 ? 9 : 17));
    const next = p + length;
    if (next > end || next <= first) return;
    const alloc = allocation(b,side,v1,channels,available,next-first);
    if (!alloc) return;
    available = alloc.left;
    bits += alloc.bits;
    const marker = frames === 0 && b.toString('latin1',first,first+4);
    if (marker==='Xing' || marker==='Info') {
      if (first+8 > next) return;
      index = true;
      const flags = b.readUInt32BE(first+4);
      if (flags > 15 || first+8+(flags&1 ? 4:0)+(flags&2 ? 4:0)+(flags&4 ? 100:0)+(flags&8 ? 4:0) > next) return;
      if (flags&1) { advertised=b.readUInt32BE(first+8); if (!advertised) return; }
      if ((flags&2) && b.readUInt32BE(first+(flags&1 ? 12 : 8))!==end-start) return;
      available = 0;
    }
    p = next;
    frames++;
  }
  const count = frames - Number(index);
  if (count<2 || (advertised && advertised!==count) || (!bits && !advertised)) return;
  return {seconds:count*frameSeconds, frameSeconds};
}
function validateMp3(bytes) { return !!inspectMp3(bytes); }

function clipInfo(row) {
  if (!row || row.__type__ !== 'cc.AudioClip' || typeof row._native !== 'string' ||
      row._native.toLowerCase() !== '.mp3') return;
  const { _name:name, _duration:duration } = row;
  if (typeof name !== 'string' || name.length>120 || name.includes('/') || !safePath(name) ||
      !Number.isFinite(duration) || duration <= 0) return;
  return {name,duration};
}
function compiledClip(doc, row) {
  if (!Array.isArray(row) || !Number.isSafeInteger(row[0])) return;
  const mask = doc[4]?.[row[0]];
  if (!Array.isArray(mask) || mask.length < 5 || mask.length > 66 ||
      mask.length !== row.length+1 || !Number.isSafeInteger(mask[0])) return;
  const cls = doc[3]?.[mask[0]];
  if (!Array.isArray(cls) || cls[0] !== 'cc.AudioClip' || !Array.isArray(cls[1])) return;
  const value = Object.create(null);
  value.__type__ = cls[0];
  for (let i=1; i<row.length; i++) {
    if (!Number.isSafeInteger(mask[i])) return;
    const key = cls[1][mask[i]];
    if (key !== '_name' && key !== '_native' && key !== '_duration') continue;
    if (Object.hasOwn(value,key)) return;
    value[key] = row[i];
  }
  return clipInfo(value);
}
function clipBytes(raw) {
  if (Buffer.isBuffer(raw)) {
    if (raw.toString('latin1',0,5).toLowerCase() !== 'data:') return raw.length<=maxClip ? raw : undefined;
    raw = raw.toString('latin1');
  }
  if (typeof raw !== 'string') return;
  const header = /^data:audio\/(?:mpeg|mp3);base64,/i.exec(raw);
  if (!header) return;
  const base64 = raw.slice(header[0].length);
  const bytes = decode(base64,maxClip);
  if (bytes && bytes.toString('base64').replace(/=+$/,'') === base64.replace(/=+$/,'')) return bytes;
}

// Standalone imports must share both bundle and relative resource stem.
// Packed imports instead use the ordered UUID list in that bundle's config.
const bundleOf = path => path.split('/')[1];
const directKey = path => [bundleOf(path), ...path.split('/').slice(3,-1), stem(path)].join('/');
const uuidKey = (bundle, id) => bundle + ':' + compact(id);
function register(map,key,value) { map.set(key, map.has(key) ? null : value); }
function bindings(items, warn) {
  const direct = new Map(), uuids = new Map(), bundles = new Set(), configs = new Map();
  const candidates = [];
  for (const item of items.values()) {
    if (item.type !== 'mp3') continue;
    if (item.size > Math.ceil(maxClip/3)*4+64) { warn('单个 MP3 超过大小限制，已略过。'); continue; }
    const bundle = bundleOf(item.path);
    const candidate = {item};
    candidates.push(candidate);
    bundles.add(bundle);
    register(direct,directKey(item.path),candidate);
    register(uuids,uuidKey(bundle,stem(item.path)),candidate);
  }
  if (!candidates.length) return candidates;
  let configsLeft = 4*MiB, docsLeft = 16*MiB;
  function readDoc(item, config) {
    if (item.size > 8*MiB || item.size > (config ? configsLeft : docsLeft)) {
      warn('部分音频绑定配置超过静态读取预算，已略过。');
      return;
    }
    if (config) configsLeft -= item.size;
    else docsLeft -= item.size;
    let text;
    try { text=readable(item,item.get()); }
    catch { warn('有音频配置未通过读取或校验，已略过。'); return; }
    if (text && (config || text.includes('cc.AudioClip'))) return json(text,warn);
  }
  for (const item of items.values()) {
    const bundle=bundleOf(item.path);
    if (item.type!=='config' || !bundles.has(bundle)) continue;
    const cfg = readDoc(item,true);
    if (Array.isArray(cfg?.uuids) && cfg.uuids.length<=50000 && cfg.packs && typeof cfg.packs==='object')
      register(configs,bundle,cfg);
  }
  function bind(candidate,clip) {
    if (!candidate || !clip) return;
    candidate.clip = candidate.clip === undefined ? clip : null;
  }
  for (const item of items.values()) {
    const bundle=bundleOf(item.path);
    if (item.type!=='data' || !bundles.has(bundle)) continue;
    const file=stem(item.path), cfg=configs.get(bundle), pack=cfg?.packs?.[file];
    const target=direct.get(directKey(item.path));
    if (!target && !Array.isArray(pack)) continue;
    const doc=readDoc(item,false);
    if (!doc) continue;
    if (Array.isArray(doc) && doc[0]===1) {
      if (doc.length===11) bind(target,compiledClip(doc,doc[5]?.[0]));
      else if (doc.length===6 && Array.isArray(pack) && Array.isArray(doc[5]) &&
               pack.length===doc[5].length && pack.length<=20000) {
        for (let i=0; i<pack.length; i++) {
          const id=Number.isSafeInteger(pack[i]) ? cfg.uuids[pack[i]] : pack[i];
          if (typeof id !== 'string' || !id || id.length>120) continue;
          const candidate=uuids.get(uuidKey(bundle,id));
          if (candidate) bind(candidate,compiledClip(doc,doc[5][i]?.[0]?.[0]));
        }
      }
    } else bind(target,clipInfo(Array.isArray(doc) ? doc[0] : doc));
  }
  return candidates;
}

function extractSounds(htmlString,{files}={}) {
  const sounds=[], warnings=[];
  const warn = message => { if (warnings.length<24 && !warnings.includes(message)) warnings.push(message); };
  if (typeof htmlString !== 'string') throw new TypeError('音频参考应为 HTML 文本。');
  if (htmlString.length>100000000 || Buffer.byteLength(htmlString)>100000000)
    throw Object.assign(new Error('HTML 超过 100,000,000 字节。'),{status:413});
  if (!files?.size && !/__res|__zip/.test(htmlString)) return {sounds,warnings};
  const stats={tableEntries:0,zipEntries:0,zipBytes:0,ignoredAudio:0};
  const {items}=unpack(htmlString,files,warn,stats,'sounds');
  const candidates=bindings(items,warn), seen=new Set();
  let inputLeft=24*MiB, outputLeft=maxTotal, unbound=0;
  for (const {item,clip} of candidates) {
    if (!clip) { unbound++; continue; }
    if (sounds.length>=maxItems) { warn('音频数量达到 64 条上限。'); break; }
    if (item.size>inputLeft) { warn('音频输入超过读取预算，已略过。'); continue; }
    inputLeft-=item.size;
    let bytes;
    try { bytes=clipBytes(item.get()); }
    catch { warn('有 MP3 数据未通过读取或校验，已略过。'); continue; }
    const info=inspectMp3(bytes);
    if (!info || Math.abs(clip.duration-info.seconds)>Math.max(0.1,3*info.frameSeconds)) {
      warn('部分 MP3 的格式、帧边界或绑定时长无效，已略过。');
      continue;
    }
    const hash=createHash('sha256').update(bytes).digest('hex');
    if (seen.has(hash)) continue;
    if (bytes.length>outputLeft) { warn('MP3 原始数据合计最多 16 MiB，超出部分已略过。'); continue; }
    seen.add(hash);
    outputLeft-=bytes.length;
    sounds.push({...clip,bytes:Buffer.from(bytes),sourcePath:item.path,mime:'audio/mpeg'});
  }
  if (unbound) warn('已略过 '+unbound+' 个没有唯一有效 cc.AudioClip 绑定的 MP3。');
  return {sounds,warnings};
}
module.exports = {extractSounds,validateMp3};
