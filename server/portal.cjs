'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { root, assert, sha } = require('./project.cjs');

// Keep the browser's import surface separate from the server and project trees.
const files = {
  '/vendor/marked.js': 'marked/lib/marked.umd.js',
  '/vendor/purify.js': 'dompurify/dist/purify.min.js',
  '/vendor/lucide.js': 'lucide/dist/umd/lucide.min.js',
  '/vendor/fflate.js': 'fflate/esm/browser.js'
};
const mounts = [
  ['/portal/', 'portal'],
  ['/vendor/three/build/', 'node_modules/three/build'],
  ['/vendor/three/examples/jsm/', 'node_modules/three/examples/jsm'],
  ['/monaco/vs/', 'node_modules/monaco-editor/min/vs'],
];
const pages = /^\/(?:agent|inspiration|inspirations|gallery|remix-gallery|remix|remixes|my-remixes|builds|playables|my-playables|asset-library|assets|feedbacks?|my-feedback|settings|docs(?:\/[a-z0-9_/-]+)?|skills)?\/?$/;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js':'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png', '.mjs':'application/javascript; charset=utf-8',
  '.jpg':'image/jpeg', '.webp':'image/webp', '.woff2':'font/woff2', '.ttf':'font/ttf',
  '.json':'application/json; charset=utf-8', '.wasm':'application/wasm'
};
const importMap = '{"imports":{"three":"/vendor/three/build/three.module.js","three/addons/":"/vendor/three/examples/jsm/"}}';
const mapHash = Buffer.from(sha(importMap),'hex').toString('base64');
// Three.js texture and geometry workers compile locally bundled WASM codecs.
const csp = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'sha256-" + mapHash +
  "'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-src 'self'; "+
  "frame-ancestors 'none'; form-action 'self'; img-src 'self' blob: data:; media-src 'self' blob: data:; " +
  "worker-src 'self' blob:; font-src 'self' data:; connect-src 'self' blob: data:";
function resolveStatic(url) {
  if (/^\/share\/[a-f0-9]{12}\/[a-f0-9]{32}$/.test(url)) return path.join(root,'portal','share.html');
  if (pages.test(url)) return path.join(root,'portal','index.html');
  if (Object.hasOwn(files,url)) return path.join(root,'node_modules',files[url]);
  const point = mounts.find(([prefix]) => url.startsWith(prefix));
  if (!point) return null;
  const rel = url.slice(point[0].length);
  assert(rel.length<360 && rel.split('/').every(s=>/^[a-z0-9_-][a-z0-9_+.-]*$/i.test(s)), '静态资源地址无效',404);
  return path.join(root,point[1],rel);
}
function serve(url, res, send) {
  const file = resolveStatic(url);
  if (!file) return false;
  const mime = MIME[path.extname(file)];
  assert(mime && fs.existsSync(file) && fs.statSync(file).isFile(), '没有找到资源',404);
  const bytes = fs.readFileSync(file);
  const html = mime.startsWith('text/html');
  send(res,mime,html ? bytes.toString('utf8').replace('<!--import-map-->','<script type="importmap">'+importMap+'</script>') : bytes,200,{
    'Content-Security-Policy':csp,
    'Cache-Control':url.startsWith('/vendor/')||url.startsWith('/monaco/')?'private, max-age=1800':'no-store'
  });
  return true;
}
module.exports = { serve };
