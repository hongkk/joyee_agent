/**
 * JSON Schema mirror of src/theme/theme.schema.json5.
 * Creator cannot import json5 from src/; keep these in sync when copy changes.
 */
export const THEME_SCHEMA = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  title: 'Cocos Playable Configuration',
  type: 'object',
  properties: {
    name: { type: 'string', default: 'Default Theme' },
    id: { type: 'string', default: 'default' },
    assets: {
      type: 'object',
      properties: {
        logo: { type: 'string', default: './assets/logo.webp' },
        buttonImage: { type: 'string', default: '' },
        backgroundImage: { type: 'string', default: '' },
      },
    },
    visual: {
      type: 'object',
      properties: {
        backgroundColor: { type: 'integer', default: 0x1c1c1c },
        primaryColor: { type: 'integer', default: 0x4a90e2 },
        secondaryColor: { type: 'integer', default: 0x3498db },
        textColor: { type: 'string', default: '#ffffff' },
      },
    },
    fontSize: {
      type: 'object',
      properties: {
        title: { type: 'string', default: '48px' },
        body: { type: 'string', default: '24px' },
        button: { type: 'string', default: '32px' },
      },
    },
    gameplay: {
      type: 'object',
      properties: {
        difficulty: { type: 'integer', default: 5 },
        enableHints: { type: 'boolean', default: true },
      },
    },
    loading: {
      type: 'object',
      properties: {
        logoImage: { type: 'string', default: './assets/logo.webp' },
        appTitle: { type: 'string', default: 'i18n.runtime.loading_title' },
        appStars: { type: 'string', default: 'i18n.runtime.loading_stars' },
        appDesc: { type: 'string', default: 'i18n.runtime.loading_desc' },
        loadingText: { type: 'string', default: 'i18n.runtime.loading_text' },
        sceneDuration: { type: 'integer', default: 800 },
      },
    },
    settlement: {
      type: 'object',
      properties: {
        buttonText: { type: 'string', default: 'i18n.runtime.cta_button' },
        showPage: { type: 'boolean', default: true },
        autoInstall: { type: 'boolean', default: false },
        autoInstallDelay: { type: 'integer', default: 400 },
      },
    },
  },
};

/** theme.data.json5 override (empty = schema defaults). */
export const THEME_DATA: Record<string, unknown> = {};
