import { sdk } from './playcraft-adsdk';
import { THEME_I18N_OVERRIDE, THEME_I18N_RUNTIME } from './themeI18n';
import { THEME_I18N_OVERRIDE as GENERATED_I18N } from './theme.generated';

function lookup(obj: any, keys: string[]): any {
  let v: any = obj;
  for (const key of keys) {
    if (v === undefined || v === null) return undefined;
    v = v[key];
  }
  return v;
}

function tryGet<T>(path: string): T | undefined {
  try {
    const value = lookup(sdk.getConfig(), path.split('.'));
    return value !== undefined && value !== null ? (value as T) : undefined;
  } catch {
    return undefined;
  }
}

function get<T>(path: string, fallback: T): T {
  const value = tryGet<T>(path);
  return value !== undefined ? value : fallback;
}

function pickLang(table: Record<string, string>): string | undefined {
  const nav = typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'zh';
  const lang = nav.replace('_', '-');
  return table[lang] ?? table[lang.split('-')[0]] ?? table.zh ?? table.en;
}

function i18nTables() {
  const g = globalThis as Record<string, any>;
  const override = g.__PLAYCRAFT_THEME_I18N_OVERRIDE__ && Object.keys(g.__PLAYCRAFT_THEME_I18N_OVERRIDE__).length
    ? g.__PLAYCRAFT_THEME_I18N_OVERRIDE__
    : (GENERATED_I18N ?? THEME_I18N_OVERRIDE);
  return { override, runtime: THEME_I18N_RUNTIME };
}

function resolveText(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || !value) return fallback;
  const { override, runtime } = i18nTables();
  let key: string | null = null;
  if (value.startsWith('i18n.runtime.')) key = value.slice('i18n.runtime.'.length);
  else if (override[value] || runtime[value]) key = value;
  if (!key) return value;
  const table = override[key] ?? runtime[key];
  return (table && pickLang(table)) || fallback;
}

function getText(path: string, fallback: string): string {
  return resolveText(get(path, fallback), fallback);
}

function cssFromHexInt(value: number, fallback: string): string {
  if (!Number.isFinite(value)) return fallback;
  return `#${(value >>> 0).toString(16).padStart(6, '0').slice(-6)}`;
}

/**
 * Theme getters. Never cache sdk.getConfig() at module top level.
 * Paths match src/theme/theme.schema.json5 (same ladder as the Phaser template).
 */
export const ThemeConfig = {
  get NAME(): string {
    return get('name', 'Default Theme');
  },
  get ID(): string {
    return get('id', 'default');
  },

  get BACKGROUND_COLOR(): number {
    return get('visual.backgroundColor', 0x1c1c1c);
  },
  get BACKGROUND_CSS(): string {
    return cssFromHexInt(this.BACKGROUND_COLOR, '#1c1c1c');
  },
  get PRIMARY_COLOR(): number {
    return get('visual.primaryColor', 0x4a90e2);
  },
  get PRIMARY_CSS(): string {
    return cssFromHexInt(this.PRIMARY_COLOR, '#4a90e2');
  },
  get SECONDARY_COLOR(): number {
    return get('visual.secondaryColor', 0x3498db);
  },
  get TEXT_COLOR(): string {
    return get('visual.textColor', '#ffffff');
  },

  get FONT_SIZE_TITLE(): string {
    return get('fontSize.title', '48px');
  },
  get FONT_SIZE_BODY(): string {
    return get('fontSize.body', '24px');
  },
  get FONT_SIZE_BUTTON(): string {
    return get('fontSize.button', '32px');
  },

  get DIFFICULTY(): number {
    return get('gameplay.difficulty', 5);
  },
  get ENABLE_HINTS(): boolean {
    return get('gameplay.enableHints', true);
  },

  get ASSET_LOGO(): string {
    return get('assets.logo', './assets/logo.webp');
  },
  get ASSET_BUTTON(): string {
    return get('assets.buttonImage', '');
  },
  get ASSET_BACKGROUND(): string {
    return get('assets.backgroundImage', '');
  },

  get LOADING_LOGO(): string {
    return get('loading.logoImage', this.ASSET_LOGO);
  },
  get LOADING_TITLE(): string {
    return getText('loading.appTitle', 'Playable');
  },
  get LOADING_STARS(): string {
    return getText('loading.appStars', '★★★★★');
  },
  get LOADING_DESC(): string {
    return getText('loading.appDesc', 'Tap to start. Replace this with your game.');
  },
  get LOADING_TEXT(): string {
    return getText('loading.loadingText', 'Loading Playable Ads');
  },
  get LOADING_DURATION(): number {
    return get('loading.sceneDuration', 800);
  },

  get TITLE(): string {
    return getText('name', 'Cocos Playable');
  },
  get CTA_BUTTON(): string {
    return getText('settlement.buttonText', 'Play Now');
  },
  get END_PAGE_ENABLE(): boolean {
    return get('settlement.showPage', true);
  },
  get END_AUTO_INSTALL(): boolean {
    return get('settlement.autoInstall', false);
  },
  get END_AUTO_INSTALL_DELAY(): number {
    return get('settlement.autoInstallDelay', 400);
  },
};
