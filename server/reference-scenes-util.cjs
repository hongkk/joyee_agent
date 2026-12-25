'use strict';

// Treat names, labels and strings as reference data. Only allow short local
// identifiers in the index. Raw source and raw scene JSON never become prompts.
const ignore = /(?:sdk|mraid|vconsole|analytics|admob|applovin|super_html|audio|music|sound|voice|pass(?:word|wd)|credential|secret|authorization|api[-_]?key|token|cookie|session[-_]?id|^cclegacy$|(?:^|[._])debug)/i;
const id = s => typeof s === 'string' && /^[A-Za-z0-9+_-][A-Za-z0-9+/_-]{0,63}(?:@[A-Za-z0-9_-]{1,16})?$/.test(s) &&
  !/^(?:__proto__|prototype|constructor)$/.test(s) && !s.includes('//') ? s : '';
function safe(s) {
  if (typeof s !== 'string' || s.length > 96 || ignore.test(s) ||
      /(?:https?|javascript|file|data|ftp|ws):|(?:^|[A-Za-z]:)[\\/]|[\\/]{2}|[\\:@<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]|\.\.|^([a-f0-9]{40,}|[a-z0-9+/=]{48,})$|(?:^|\/)(?:home|users|appdata|desktop|documents|tmp|var|etc|downloads)\//i.test(s)) return '';
  return s.replace(/[^\p{L}\p{N} ._+\-()（）,，!?？!#%/]/gu, '').trim().slice(0, 80).toWellFormed();
}
const list = a => Array.isArray(a) ? a : [];
const record = o => !!o && typeof o === 'object' && !Array.isArray(o);
const round = v => Number.isFinite(v) && Math.abs(v) < 1e9 ? Math.round(v * 1000) / 1000 : null;
function clip(text, budget) {
  if (Buffer.byteLength(text) <= budget) return text;
  const b = Buffer.from(text);
  let end = Math.max(0, budget - 3);
  while (end && (b[end] & 192) === 128) end--;
  return budget < 3 ? '' : b.toString('utf8', 0, end) + '…';
}
module.exports = {ignore, id, safe, list, record, round, clip};
