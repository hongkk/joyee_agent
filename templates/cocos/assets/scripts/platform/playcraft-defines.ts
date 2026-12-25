/**
 * Preview / Creator define pad. Must be imported before @playcraft/adsdk.
 * Webpack later replaces these as compile-time constants.
 */
(() => {
  const g = globalThis as Record<string, unknown>;
  if (g.AD_NETWORK == null) g.AD_NETWORK = 'preview';
  if (g.AD_PROTOCOL == null) g.AD_PROTOCOL = 'none';
  if (g.GOOGLE_PLAY_URL == null) {
    g.GOOGLE_PLAY_URL = 'https://play.google.com/store/apps/details?id=com.example.app';
  }
  if (g.APP_STORE_URL == null) {
    g.APP_STORE_URL = 'https://apps.apple.com/app/id0000000000';
  }
  if (g.BUILD_HASH == null) g.BUILD_HASH = 'dev';
  if (g.__DEV__ == null) g.__DEV__ = true;
  if (g.__NPM_PACKAGE_VERSION__ == null) g.__NPM_PACKAGE_VERSION__ = '1.0.0';
  if (g.LANGUAGE == null) g.LANGUAGE = 'auto';
  if (g.ORIENTATION == null) g.ORIENTATION = 'both';
  if (g.APP == null) g.APP = 'playable-cocos';
  if (g.NAME == null) g.NAME = 'Playable Cocos';
  if (g.VERSION == null) g.VERSION = '1.0.0';
})();

export const PLAYCRAFT_DEFINES_READY = true;
