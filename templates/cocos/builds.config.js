/**
 * Cocos 试玩模板批量构建配置
 *
 * 主题目录：src/theme/<theme>/
 * 当前主题由 src/theme/index.ts 的 export 决定。
 */
module.exports = {
  title: 'Playable-Cocos',
  engine: 'cocos',
  googlePlayUrl: 'https://play.google.com/store/apps/details?id=com.example.app',
  appStoreUrl: 'https://apps.apple.com/app/id0000000000',
  channels: ['facebook', 'google', 'tiktok', 'unity', 'mintegral', 'applovin', 'ironsource'],
  themes: {
    enabled: true,
    sourceDir: 'src/theme',
    entryFile: 'src/theme/index.ts',
  },
  obfuscateLevel: 2,
  fflateCompression: true,
};
