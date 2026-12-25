import { assetManager, ImageAsset, SpriteFrame, Texture2D, AudioClip, Color } from 'cc';
import { THEME_ASSETS } from './theme.generated';

export function isNonEmptyThemeRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value as object).length > 0;
}

/** 空对象不能当成有效主题层，否则会盖掉 theme.data.json5 生成结果。 */
export function pickThemeRecord<T extends Record<string, unknown>>(...candidates: Array<T | undefined | null>): T {
  for (const candidate of candidates) {
    if (isNonEmptyThemeRecord(candidate)) return candidate as T;
  }
  return {} as T;
}

function assetMap(): Record<string, string> {
  const g = globalThis as Record<string, any>;
  return {
    ...THEME_ASSETS,
    ...pickThemeRecord<Record<string, string>>(g.__PLAYCRAFT_THEME_ASSETS__),
  };
}

function isImagePath(path: string): boolean {
  return /\.(png|webp|jpe?g|gif|svg)(\?|$)/i.test(path);
}

function imageMimeFromPath(path: string): string {
  const ext = extOf(path).toLowerCase();
  if (ext === '.webp') return 'image/webp';
  if (ext === '.png') return 'image/png';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.svg') return 'image/svg+xml';
  return 'image/jpeg';
}

export function resolveThemeAssetUrl(path: string): string {
  if (!path) return '';
  const map = assetMap();
  let url = map[path] || map[`./${path.replace(/^\.\//, '')}`] || path;
  if (typeof url === 'string' && url.startsWith('data:') && isImagePath(path)) {
    const mime = mimeOfDataUrl(url);
    if (!mime.startsWith('image/')) {
      url = url.replace(/^data:[^;,]*/, `data:${imageMimeFromPath(path)}`);
    }
  }
  return url;
}

function extOf(path: string): string {
  const clean = path.split('?')[0];
  const dot = clean.lastIndexOf('.');
  return dot >= 0 ? clean.slice(dot) : '.png';
}

function isFetchableUrl(url: string): boolean {
  return /^(data:|blob:|https?:)/i.test(url);
}

function mimeOfDataUrl(url: string): string {
  const m = url.match(/^data:([^;,]+)/i);
  return m ? m[1].toLowerCase() : '';
}

function sniffAudioMime(bytes: Uint8Array): string {
  if (bytes.length < 4) return '';
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return 'audio/mpeg';
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return 'audio/mpeg';
  if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) return 'audio/ogg';
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) {
    if (bytes.length >= 12 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
      return '';
    }
    return 'audio/wav';
  }
  if (bytes.length >= 8 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    return 'audio/mp4';
  }
  return '';
}

function coerceAudioMime(mime: string, bytes?: Uint8Array): string {
  const sniffed = bytes ? sniffAudioMime(bytes) : '';
  if (sniffed) return sniffed;
  const m = (mime || '').toLowerCase();
  if (m.startsWith('audio/') && m !== 'audio/mpeg' && m !== 'audio/mp3') return m;
  return 'audio/mpeg';
}

function dataUrlToAudioBlob(url: string): Blob {
  const comma = url.indexOf(',');
  if (comma < 0) throw new Error('bad data url');
  const header = url.slice(0, comma);
  const mime = (header.match(/^data:([^;,]+)/i)?.[1] || '').toLowerCase();
  const isBase64 = /;base64/i.test(header);
  const body = url.slice(comma + 1);
  const bin = isBase64 ? atob(body) : decodeURIComponent(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: coerceAudioMime(mime, bytes) });
}

export function parseThemeColor(hex: string, fallback = new Color(8, 8, 10, 255)): Color {
  const raw = String(hex || '').trim();
  const rgb = raw.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  if (rgb) {
    const a = rgb[4] === undefined ? 255 : Math.round(Number(rgb[4]) <= 1 ? Number(rgb[4]) * 255 : Number(rgb[4]));
    return new Color(Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), a);
  }
  const m = raw.match(/^#?([0-9a-f]{6}|[0-9a-f]{8})$/i);
  if (!m) return fallback.clone();
  const h = m[1];
  return new Color(
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
    h.length === 8 ? parseInt(h.slice(6, 8), 16) : 255,
  );
}

function fromImage(img: ImageAsset): SpriteFrame {
  const tex = new Texture2D();
  tex.image = img;
  tex.setWrapMode(Texture2D.WrapMode.CLAMP_TO_EDGE, Texture2D.WrapMode.CLAMP_TO_EDGE);
  tex.setFilters(Texture2D.Filter.LINEAR, Texture2D.Filter.LINEAR);
  tex.setMipFilter(Texture2D.Filter.NONE);
  const sf = new SpriteFrame();
  sf.texture = tex;
  sf.packable = false;
  return sf;
}

function loadHtmlImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image decode failed'));
    img.src = url;
  });
}

async function toBlobUrl(url: string): Promise<string> {
  if (url.startsWith('blob:')) return url;
  if (url.startsWith('data:')) {
    return URL.createObjectURL(dataUrlToAudioBlob(url));
  }
  const res = await fetch(url);
  const blob = await res.blob();
  const buf = new Uint8Array(await blob.arrayBuffer());
  return URL.createObjectURL(new Blob([buf], { type: coerceAudioMime(blob.type, buf) }));
}

/**
 * Decode theme images locally. Cocos loadRemote treats unknown data: URLs as
 * HTML Image requests, which also swallows audio data URLs and hangs boot.
 */
export function loadThemeImage(path: string): Promise<ImageAsset | null> {
  const url = resolveThemeAssetUrl(path);
  if (!url || !isFetchableUrl(url)) return Promise.resolve(null);
  if (mimeOfDataUrl(url).startsWith('audio/') && !isImagePath(path)) return Promise.resolve(null);
  return loadHtmlImage(url)
    .then((img) => new ImageAsset(img))
    .catch(() => null);
}

export function loadThemeSpriteFrame(path: string): Promise<SpriteFrame | null> {
  return loadThemeImage(path).then((img) => (img ? fromImage(img) : null));
}

export function loadThemeTexture(path: string): Promise<Texture2D | null> {
  return loadThemeImage(path).then((img) => {
    if (!img) return null;
    const tex = new Texture2D();
    tex.image = img;
    tex.setWrapMode(Texture2D.WrapMode.CLAMP_TO_EDGE, Texture2D.WrapMode.CLAMP_TO_EDGE);
    tex.setFilters(Texture2D.Filter.LINEAR, Texture2D.Filter.LINEAR);
    tex.setMipFilter(Texture2D.Filter.NONE);
    return tex;
  });
}

export async function resolveThemeAudioUrl(path: string): Promise<string> {
  if (!path) return '';
  const url = resolveThemeAssetUrl(path);
  if (!url) return '';
  if (mimeOfDataUrl(url).startsWith('image/')) return '';
  if (url.startsWith('data:')) {
    try {
      return await toBlobUrl(url);
    } catch {
      return '';
    }
  }
  return isFetchableUrl(url) ? url : '';
}

export async function loadThemeAudio(path: string): Promise<AudioClip | null> {
  const url = await resolveThemeAudioUrl(path);
  if (!url) return null;
  try {
    const ext = extOf(path) || '.mp3';
    return await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 2500);
      assetManager.loadAny({ url, ext }, (err: Error | null, clip: AudioClip) => {
        clearTimeout(timer);
        resolve(!err && clip ? clip : null);
      });
    });
  } catch {
    return null;
  }
}

export function applyThemeSprite(sprite: { spriteFrame: SpriteFrame | null; isValid: boolean }, path: string): void {
  if (!path) return;
  void loadThemeSpriteFrame(path).then((sf) => {
    if (!sf || !sprite.isValid) return;
    sprite.spriteFrame = sf;
  });
}
