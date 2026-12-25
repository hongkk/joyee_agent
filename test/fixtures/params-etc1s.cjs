'use strict';

// An original opaque 8x8 texture with four 4x4 blocks, in raster order.
// KTX v2, appendices C and D, https://github.khronos.org/KTX-Specification/ktxspec.v2.html
// RGB555 expanded by bit replication, intensity table 0, selector 2 (add 2).
// Keep the reference RGBA values literal, independent of both codecs.
const endpoints = [[29, 4, 6], [3, 27, 11], [5, 9, 29], [28, 24, 3]];
const colors = [[241, 35, 51, 255], [26, 224, 92, 255], [43, 76, 241, 255], [233, 200, 26, 255]];

function stream(write) {
  const bytes = [];
  let bit = 0;
  function put(value, width) {
    for (let i = 0; i < width; i++, bit++) {
      bytes[bit >> 3] |= ((value >> i) & 1) << (bit % 8);
    }
  }
  write(put);
  return Uint8Array.from(bytes);
}

// Full canonical trees of 2^width symbols. The code-length alphabet has
// two 1-bit symbols, 0 and width. Every symbol uses width bits.
function table(put, width) {
  const order = [17,18,19,20,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15,16];
  const count = order.indexOf(width) + 1;
  put(1 << width, 14);
  put(count, 5);
  for (const symbol of order.slice(0, count)) put(symbol === 0 || symbol === width ? 1 : 0, 3);
  for (let i = 0; i < (1 << width); i++) put(1, 1);
}

async function etc1sTexture() {
  const ktx = await import('three/addons/libs/ktx-parse.module.js');
  const texture = new ktx.KTX2Container();
  texture.pixelWidth = texture.pixelHeight = 8;
  texture.supercompressionScheme = ktx.KHR_SUPERCOMPRESSION_BASISLZ;
  const desc = texture.dataFormatDescriptor[0];
  desc.colorModel = ktx.KHR_DF_MODEL_ETC1S;
  desc.texelBlockDimension = [3, 3, 0, 0];
  desc.bytesPlane[0] = 8;
  desc.samples = [{bitOffset: 0, bitLength: 63, channelType: 0,
    samplePosition: [0, 0, 0, 0], sampleLower: 0, sampleUpper: 0xffffffff}];
  const endpointsData = stream(put => {
    // Three color-delta models and one intensity-delta model.
    for (const width of [5, 5, 5, 1]) table(put, width);
    put(0, 1); // RGB
    let previous = [16, 16, 16];
    for (const color of endpoints) {
      put(0, 1); // Keep intensity table 0.
      color.forEach((channel, i) => {
        const delta = (channel - previous[i]) & 31;
        // Huffman code bits appear in most-significant-first order.
        for (let b = 4; b >= 0; b--) put(delta >> b, 1);
      });
      previous = color;
    }
  });
  const selectorsData = stream(put => {
    put(4, 3); // Two reserved zero bits followed by the raw-selector flag.
    for (let i = 0; i < 16; i++) put(2, 2);
  });
  const tablesData = stream(put => {
    // Predictor, endpoint delta, selector index and selector-history RLE.
    for (const width of [8, 1, 1, 1]) table(put, width);
    put(64, 13);
  });
  const levelData = stream(put => {
    put(255, 8); // All four predictors use the explicitly coded delta.
    for (const delta of [0, 1, 1, 1]) {
      put(delta, 1);
      put(0, 1); // The same selector entry for all four blocks.
    }
  });
  texture.globalData = {
    endpointCount: endpoints.length, selectorCount: 1,
    imageDescs: [{imageFlags: 0, rgbSliceByteOffset: 0, rgbSliceByteLength: levelData.length,
      alphaSliceByteOffset: 0, alphaSliceByteLength: 0}],
    endpointsData, selectorsData, tablesData, extendedData: new Uint8Array(),
  };
  texture.levels.push({levelData, uncompressedByteLength: 0});
  return ktx.write(texture);
}

module.exports = {colors, etc1sTexture};
