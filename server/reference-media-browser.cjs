'use strict';

// Executed in a fresh offline browser on about:blank. No URL or filename is
// passed by the caller. Only typed arrays containing validated media bytes
// cross the protocol. Always draw the source, never open it as a document.
async function openSource({ chunks, kind, mime, maxMs, maxEdge, gridWidth, gridHeight }) {
  const video = kind === 'video';
  // Chromium uses its MP4 demuxer for compatible QuickTime/H.264 files.
  const blob = new Blob(chunks, { type: mime === 'video/quicktime' ? 'video/mp4' : mime });
  chunks.length = 0;
  let source, width, height, durationMs = 0, inferredDuration = false;

  function waitFor(event, start = () => {}) {
    return new Promise((resolve, reject) => {
      const done = (error) => {
        clearTimeout(timer);
        source.removeEventListener(event, ready);
        source.removeEventListener('error', failed);
        if (error) reject(error);
        else resolve();
      };
      const ready = () => done();
      const failed = () => done(new Error('media_decode_'+event));
      const timer = setTimeout(() => done(new Error('media_timeout_'+event)), 15_000);
      source.addEventListener(event, ready);
      source.addEventListener('error', failed);
      if (source.error) return failed();
      try { start(); } catch (error) { done(error); }
    });
  }

  async function seek(atMs) {
    const seconds = atMs === durationMs ? source.duration : Math.min(atMs / 1000, source.duration);
    if (Math.abs(source.currentTime - seconds) >= 0.00001) {
      await waitFor('seeked', () => { source.currentTime = seconds; });
    }
    // A completed seek need not coincide with a decoded frame. In particular
    // a freshly recorded WebM may have metadata but no decoded first image.
    if (source.readyState < 2) await waitFor('canplay');
  }

  if (video) {
    source = document.createElement('video');
    source.preload = 'auto';
    source.muted = true;
    source.volume = 0;
    source.disableRemotePlayback = true;
    await waitFor('loadedmetadata', () => { source.src = URL.createObjectURL(blob); });
    // MediaRecorder WebM often lacks a duration. A seek past EOF lets the
    // demuxer discover it without playing or recording any stream.
    if (!Number.isFinite(source.duration)) {
      inferredDuration = true;
      await waitFor('seeked', () => { source.currentTime = 1e9; });
    }
    if (!Number.isFinite(source.duration) || source.duration <= 0) return { meta:{error:'duration'} };
    if (source.duration * 1000 > maxMs + 1e-6) return { meta:{error:'long'} };
    durationMs = Math.max(1, Math.round(source.duration * 1000));
    width = source.videoWidth;
    height = source.videoHeight;
    // Avoid seeking to time zero on a newly created, not-yet-ready player.
    // Some backends elide that no-op and never dispatch a seeked event.
    if (width && height && source.readyState < 2) await waitFor('loadeddata');
  } else {
    // A bitmap freezes the initial image of animated GIF, WebP and APNG.
    source = await createImageBitmap(blob);
    width = source.width;
    height = source.height;
  }
  if (!width || !height) return { meta:{error:'empty'} };

  const scale = Math.min(1, maxEdge / Math.max(width, height));
  function canvas(w,h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently:true });
    ctx.imageSmoothingQuality = 'high';
    return ctx;
  }
  const preview = canvas(Math.max(1,Math.round(width * scale)),Math.max(1,Math.round(height * scale)));
  const grid = canvas(gridWidth,gridHeight);
  async function read(atMs, full) {
    if (video) await seek(atMs);
    const ctx = full ? preview : grid;
    const { width:w, height:h } = ctx.canvas;
    ctx.clearRect(0,0,w,h);
    ctx.drawImage(source,0,0,w,h);
    if (full) return ctx.canvas.toDataURL('image/png').split(',')[1];
    const data = ctx.getImageData(0,0,w,h).data;
    return btoa(String.fromCharCode(...data));
  }
  return { meta:{width,height,durationMs,inferredDuration,frameWidth:preview.canvas.width,frameHeight:preview.canvas.height}, read };
}

async function readSource(page, bytes, config) {
  // Bound temporary base64 strings, including for 100 MB uploads. Avoid a
  // file transfer server and never write originals to the workspace.
  const chunks = await page.evaluateHandle(() => []);
  const step = 2 * 1024 * 1024;
  for (let pos = 0; pos < bytes.length; pos += step) {
    await chunks.evaluate((parts, data) => {
      if (Uint8Array.fromBase64) parts.push(Uint8Array.fromBase64(data));
      else {
        const text = atob(data);
        const array = new Uint8Array(text.length);
        for (let i = 0; i < text.length; i++) array[i] = text.charCodeAt(i);
        parts.push(array);
      }
    }, bytes.subarray(pos,pos+step).toString('base64'));
  }
  const handle = await page.evaluateHandle(openSource,{ ...config, chunks });
  const meta = await handle.evaluate(source => source.meta);
  async function read(atMs, full = false) {
    const data = await handle.evaluate((source,args) => source.read(...args),[atMs,full]);
    return Buffer.from(data,'base64');
  }
  return { meta, read };
}

module.exports = { readSource };
