'use strict';
// Static data extracted only from supplied work/webjs/76f1e006548bd11f.js, modules 880694 and 332647.
// The historical copy describes multiple engines. Cocos overrides are in delivery-channels.cjs.
const labels = {
  "facebook": "Facebook",
  "snapchat": "Snapchat",
  "ironsource": "ironSource",
  "applovin": "AppLovin",
  "google": "Google",
  "tiktok": "TikTok",
  "unity": "Unity Ads",
  "liftoff": "Liftoff",
  "moloco": "Moloco",
  "bigo": "BIGO",
  "inmobi": "InMobi",
  "adikteev": "Adikteev",
  "remerge": "Remerge",
  "mintegral": "Mintegral"
};
const specs = {
  "applovin": {
    "platform": "applovin",
    "nameZh": "AppLovin",
    "nameEn": "AppLovin",
    "maxSizeTextZh": "< 5MB",
    "maxSizeTextEn": "< 5MB",
    "defaultFormat": "html",
    "items": [
      {
        "labelZh": "素材/包体",
        "labelEn": "Package",
        "valueZh": "单一 HTML 文件；所有资源内嵌（图片 Base64）；HTML 文件大小 < 5MB",
        "valueEn": "Single HTML file; all resources embedded (images as Base64); HTML size < 5MB"
      },
      {
        "labelZh": "方向/适配",
        "labelEn": "Orientation/Responsive",
        "valueZh": "必须同时具备横屏与竖屏版本；需自适应设备屏幕",
        "valueEn": "Must support both landscape and portrait; responsive on devices"
      },
      {
        "labelZh": "CTA/关闭",
        "labelEn": "CTA/Close",
        "valueZh": "CTA 用 mraid.open()；试玩全程与结束页显著展示下载按钮；禁止添加退出按钮（平台处理）",
        "valueEn": "Use mraid.open() for CTA; show download CTA clearly; no custom close button (handled by platform)"
      },
      {
        "labelZh": "SDK/MRAID",
        "labelEn": "SDK/MRAID",
        "valueZh": "支持 MRAID v2.0；AppLovin 自带 mraid.js",
        "valueEn": "Support MRAID v2.0; mraid.js is provided by AppLovin"
      },
      {
        "labelZh": "网络/重定向",
        "labelEn": "Network/Redirect",
        "valueZh": "不调用外部文件（避免外部动态加载）",
        "valueEn": "Do not load external files (avoid dynamic external loading)"
      }
    ]
  },
  "google": {
    "platform": "google",
    "nameZh": "Google Ads（Playable / HTML5）",
    "nameEn": "Google Ads (Playable / HTML5)",
    "maxSizeTextZh": "≤ 5MB（HTML / ZIP）",
    "maxSizeTextEn": "≤ 5MB (HTML / ZIP)",
    "defaultFormat": "html",
    "supportedFormats": [
      "html",
      "zip"
    ],
    "items": [
      {
        "labelZh": "素材/包体",
        "labelEn": "Package",
        "valueZh": "ZIP 上传；最大 ≤ 5MB；ZIP 内文件数 ≤ 512；每广告组最多 20 个 ZIP",
        "valueEn": "Upload ZIP; max ≤ 5MB; ≤ 512 files in ZIP; up to 20 ZIPs per ad group"
      },
      {
        "labelZh": "入口/目录",
        "labelEn": "Entry",
        "valueZh": "HTML 必须包含 <!DOCTYPE html> 与 html/head/body；用 meta 声明 ad.orientation 或 ad.size",
        "valueEn": "HTML must include <!DOCTYPE html> and html/head/body; declare orientation/size via meta"
      },
      {
        "labelZh": "CTA/关闭",
        "labelEn": "CTA/Close",
        "valueZh": "建议使用 ExitApi.exit()（引入 exitapi.js）；Google 可自动添加“安装”按钮",
        "valueEn": "Recommended to use ExitApi.exit() (via exitapi.js); Google may auto add install button"
      },
      {
        "labelZh": "SDK/MRAID",
        "labelEn": "SDK/MRAID",
        "valueZh": "不涉及 MRAID；允许部分 Google 托管库（Fonts/jQuery/Greensock/CreateJS 等）",
        "valueEn": "No MRAID; allows certain Google-hosted libraries (Fonts/jQuery/Greensock/CreateJS, etc.)"
      },
      {
        "labelZh": "网络/重定向",
        "labelEn": "Network/Redirect",
        "valueZh": "禁止任意外部引用（除允许的托管库）；不使用本地存储",
        "valueEn": "No arbitrary external references (except allowed hosted libs); no local storage"
      },
      {
        "labelZh": "其它",
        "labelEn": "Other",
        "valueZh": "UTF-8 编码；声音需用户交互后启用",
        "valueEn": "UTF-8 encoding; audio only after user interaction"
      }
    ]
  },
  "tiktok": {
    "platform": "tiktok",
    "nameZh": "TikTok / Pangle",
    "nameEn": "TikTok / Pangle",
    "maxSizeTextZh": "< 5MB（HTML / ZIP）",
    "maxSizeTextEn": "< 5MB (HTML / ZIP)",
    "defaultFormat": "html",
    "supportedFormats": [
      "html",
      "zip"
    ],
    "items": [
      {
        "labelZh": "素材/包体",
        "labelEn": "Package",
        "valueZh": "HTML 或 ZIP 格式，大小 < 5MB",
        "valueEn": "HTML or ZIP format, size < 5MB"
      },
      {
        "labelZh": "入口/目录",
        "labelEn": "Entry",
        "valueZh": "一级目录 index.html；一级目录必须包含 config.json（playable_orientation：0/1/2）",
        "valueEn": "Top-level index.html; config.json required (playable_orientation: 0/1/2)"
      },
      {
        "labelZh": "CTA/关闭",
        "labelEn": "CTA/Close",
        "valueZh": "点击跳转由 Pangle 完成；需接入 Pangle 前端 JS-SDK",
        "valueEn": "CTA handled by Pangle; integrate Pangle JS-SDK"
      },
      {
        "labelZh": "SDK/MRAID",
        "labelEn": "SDK/MRAID",
        "valueZh": "不应使用 mraid.js（使用 Pangle SDK）",
        "valueEn": "Do not use mraid.js (use Pangle SDK)"
      },
      {
        "labelZh": "网络/重定向",
        "labelEn": "Network/Redirect",
        "valueZh": "不允许外部网络加载动态素材；不含 JS 重定向；不发出任何 HTTP 请求",
        "valueEn": "No external dynamic assets; no JS redirect; no HTTP requests"
      }
    ]
  },
  "facebook": {
    "platform": "facebook",
    "nameZh": "Facebook / Meta（Playable）",
    "nameEn": "Facebook / Meta (Playable)",
    "maxSizeTextZh": "HTML < 5MB / ZIP < 5MB",
    "maxSizeTextEn": "HTML < 5MB / ZIP < 5MB",
    "defaultFormat": "html",
    "supportedFormats": [
      "html",
      "zip"
    ],
    "items": [
      {
        "labelZh": "素材/包体",
        "labelEn": "Package",
        "valueZh": "支持单文件 HTML（< 5MB，资源 Data URI 内联）或 ZIP（< 5MB，根目录含 index.html）",
        "valueEn": "Supports single HTML (< 5MB, inline Data URI) or ZIP (< 5MB, root index.html)"
      },
      {
        "labelZh": "引擎差异",
        "labelEn": "Engine Notes",
        "valueZh": "Phaser（playable-scripts devkit）产物固定为 ZIP；PlayCanvas 产物可选单文件 HTML 或 ZIP",
        "valueEn": "Phaser (playable-scripts devkit) always outputs ZIP; PlayCanvas can output single HTML or ZIP"
      },
      {
        "labelZh": "CTA/关闭",
        "labelEn": "CTA/Close",
        "valueZh": "CTA 调用 FbPlayableAd.onCTAClick()；关闭按钮由平台处理",
        "valueEn": "CTA calls FbPlayableAd.onCTAClick(); close handled by platform"
      },
      {
        "labelZh": "SDK/MRAID",
        "labelEn": "SDK/MRAID",
        "valueZh": "不使用 mraid.js",
        "valueEn": "Do not use mraid.js"
      },
      {
        "labelZh": "网络/重定向",
        "labelEn": "Network/Redirect",
        "valueZh": "禁止外部网络动态加载；禁止 JS 重定向；禁止 XMLHttpRequest",
        "valueEn": "No external network loading; no JS redirect; no XMLHttpRequest"
      }
    ]
  },
  "ironsource": {
    "platform": "ironsource",
    "nameZh": "ironSource",
    "nameEn": "ironSource",
    "maxSizeTextZh": "≤ 5MB（单文件 HTML）",
    "maxSizeTextEn": "≤ 5MB (Single HTML)",
    "defaultFormat": "html",
    "items": [
      {
        "labelZh": "素材/包体",
        "labelEn": "Package",
        "valueZh": "单文件 inline HTML（Base64 内联全部资源）；最大文件大小 ≤ 5MB",
        "valueEn": "Single inline HTML (Base64 all resources); max ≤ 5MB"
      },
      {
        "labelZh": "方向/适配",
        "labelEn": "Orientation/Responsive",
        "valueZh": "支持横竖屏；UI 需预留四角约 30×30 像素占位（平台 UI）",
        "valueEn": "Support both orientations; reserve ~30×30 px at corners for platform UI"
      },
      {
        "labelZh": "CTA/关闭",
        "labelEn": "CTA/Close",
        "valueZh": "禁止自定义 X 按钮与 close()/useCustomClose()；关闭由平台处理",
        "valueEn": "No custom close button; do not call close()/useCustomClose(); close handled by platform"
      },
      {
        "labelZh": "SDK/MRAID",
        "labelEn": "SDK/MRAID",
        "valueZh": "必须支持 MRAID（遵循其要求）",
        "valueEn": "Must support MRAID (follow requirements)"
      },
      {
        "labelZh": "其它",
        "labelEn": "Other",
        "valueZh": "加载 < 10s；禁止自动或延时 > 7s 跳转",
        "valueEn": "Load < 10s; no auto redirect or delayed redirect > 7s"
      }
    ]
  },
  "unity": {
    "platform": "unity",
    "nameZh": "Unity Ads",
    "nameEn": "Unity Ads",
    "maxSizeTextZh": "< 5MB（单文件 index.html）",
    "maxSizeTextEn": "< 5MB (Single index.html)",
    "defaultFormat": "html",
    "items": [
      {
        "labelZh": "素材/包体",
        "labelEn": "Package",
        "valueZh": "单个 index.html；内嵌所有资源；小于 5MB；建议 minified",
        "valueEn": "Single index.html; embed all resources; < 5MB; should be minified"
      },
      {
        "labelZh": "CTA/关闭",
        "labelEn": "CTA/Close",
        "valueZh": "CTA 使用 mraid.open()；勿自动重定向",
        "valueEn": "Use mraid.open() for CTA; no auto redirect"
      },
      {
        "labelZh": "SDK/MRAID",
        "labelEn": "SDK/MRAID",
        "valueZh": "符合 MRAID 2.0；等待 mraid.viewableChange 后启动试玩内容",
        "valueEn": "MRAID 2.0; wait for mraid.viewableChange before starting"
      },
      {
        "labelZh": "网络",
        "labelEn": "Network",
        "valueZh": "不需要任何网络请求（XHR）",
        "valueEn": "No network requests (XHR)"
      }
    ]
  },
  "liftoff": {
    "platform": "liftoff",
    "nameZh": "Liftoff",
    "nameEn": "Liftoff",
    "maxSizeTextZh": "建议 < 5MB（HTML / ZIP）",
    "maxSizeTextEn": "Recommended < 5MB (HTML / ZIP)",
    "defaultFormat": "html",
    "supportedFormats": [
      "html",
      "zip"
    ],
    "items": [
      {
        "labelZh": "素材/包体",
        "labelEn": "Package",
        "valueZh": "HTML 或 ZIP 提交；ZIP 内建议使用单文件夹包含全部资源；入口为根目录单 HTML 或 index.html",
        "valueEn": "HTML or ZIP package; ZIP should use a single folder with all resources; entry is root HTML or index.html"
      },
      {
        "labelZh": "入口/目录",
        "labelEn": "Entry",
        "valueZh": "ASCII 文件名；大小写敏感；禁止 UTF-8 文件名；不使用 iframe",
        "valueEn": "ASCII filenames only; case-sensitive; no UTF-8 filenames; no iframe"
      },
      {
        "labelZh": "CTA/关闭",
        "labelEn": "CTA/Close",
        "valueZh": "跳转用 mraid.open() 或 window.open()；禁止 window.location；需用户交互后跳转；关闭可能遮挡角落 50×50",
        "valueEn": "Use mraid.open() or window.open(); no window.location; user gesture required; close may cover 50×50 corner"
      }
    ]
  },
  "moloco": {
    "platform": "moloco",
    "nameZh": "Moloco（IEC 与可玩 HTML5）",
    "nameEn": "Moloco (IEC & Playable HTML5)",
    "maxSizeTextZh": "< 5MB（单文件 HTML）",
    "maxSizeTextEn": "< 5MB (Single HTML)",
    "defaultFormat": "html",
    "items": [
      {
        "labelZh": "素材/包体",
        "labelEn": "Package",
        "valueZh": "单文件 HTML（.html/.htm）；不允许 ZIP；文件大小 < 5MB；资源 Data URI（Base64）内联",
        "valueEn": "Single HTML (.html/.htm); ZIP not allowed; size < 5MB; inline resources via Data URI (Base64)"
      },
      {
        "labelZh": "CTA/关闭",
        "labelEn": "CTA/Close",
        "valueZh": "CTA 必须以“无参数”方式调用 FbPlayableAd.onCTAClick()",
        "valueEn": "CTA must call FbPlayableAd.onCTAClick() with no arguments"
      },
      {
        "labelZh": "网络/重定向",
        "labelEn": "Network/Redirect",
        "valueZh": "不允许外部引用或 HTTP 动态加载；禁止 XMLHttpRequest 与 JS 重定向；不得包含 mraid.js",
        "valueEn": "No external refs or HTTP dynamic loading; no XMLHttpRequest or JS redirect; no mraid.js"
      }
    ]
  },
  "bigo": {
    "platform": "bigo",
    "nameZh": "BIGO Ads",
    "nameEn": "BIGO Ads",
    "maxSizeTextZh": "< 5MB（ZIP）",
    "maxSizeTextEn": "< 5MB (ZIP)",
    "defaultFormat": "zip",
    "supportedFormats": [
      "zip"
    ],
    "items": [
      {
        "labelZh": "素材/包体",
        "labelEn": "Package",
        "valueZh": "ZIP 上传；包内包含 index.html 和 config.json；大小 < 5MB",
        "valueEn": "ZIP upload containing index.html and config.json; size < 5MB"
      },
      {
        "labelZh": "入口/目录",
        "labelEn": "Entry",
        "valueZh": "一级目录 index.html；一级目录必须包含 config.json（orientation：0）",
        "valueEn": "Top-level index.html; config.json required (orientation: 0)"
      },
      {
        "labelZh": "CTA/关闭",
        "labelEn": "CTA/Close",
        "valueZh": "接入 BIGO JS-SDK（bgy-mraid-sdk.js）；CTA：window.BGY_MRAID.open()；结束：window.BGY_MRAID.gameEnd()",
        "valueEn": "Integrate BIGO JS-SDK (bgy-mraid-sdk.js); CTA: window.BGY_MRAID.open(); End: window.BGY_MRAID.gameEnd()"
      },
      {
        "labelZh": "网络/重定向",
        "labelEn": "Network/Redirect",
        "valueZh": "不允许外部网络动态加载；不得含 JS 重定向；不得发起任何 HTTP 请求",
        "valueEn": "No external dynamic loading; no JS redirect; no HTTP requests"
      }
    ]
  },
  "snapchat": {
    "platform": "snapchat",
    "nameZh": "Snapchat",
    "nameEn": "Snapchat",
    "maxSizeTextZh": "< 5MB（未压缩，软限制）",
    "maxSizeTextEn": "< 5MB (uncompressed, soft limit)",
    "defaultFormat": "zip",
    "supportedFormats": [
      "zip"
    ],
    "items": [
      {
        "labelZh": "素材/包体",
        "labelEn": "Package",
        "valueZh": "ZIP 格式；包内包含 index.html 和 config.json；大小 < 5MB（软限制，未压缩）",
        "valueEn": "ZIP format containing index.html and config.json; size < 5MB (soft limit, uncompressed)"
      },
      {
        "labelZh": "入口/目录",
        "labelEn": "Entry",
        "valueZh": "根目录含 index.html；一级目录必须包含 config.json（orientation：1）",
        "valueEn": "Root contains index.html; config.json required (orientation: 1)"
      },
      {
        "labelZh": "CTA/关闭",
        "labelEn": "CTA/Close",
        "valueZh": "必须调用 snapchatCta() 函数（Snapchat 用于追踪）；关闭按钮由平台处理",
        "valueEn": "Must call snapchatCta() function (for Snapchat tracking); close handled by platform"
      },
      {
        "labelZh": "SDK/MRAID",
        "labelEn": "SDK/MRAID",
        "valueZh": "支持 MRAID 2.0；Snapchat 提供 mraid.js",
        "valueEn": "Support MRAID 2.0; mraid.js provided by Snapchat"
      },
      {
        "labelZh": "网络/重定向",
        "labelEn": "Network/Redirect",
        "valueZh": "ZIP 包内仅包含 index.html 和 config.json；游戏资源已内联到 HTML",
        "valueEn": "ZIP package contains only index.html and config.json; game assets are inlined in HTML"
      },
      {
        "labelZh": "其它",
        "labelEn": "Other",
        "valueZh": "Base64 编码增加约 30% 体积；PlayCanvas 引擎约 1.2MB；建议使用图片压缩工具",
        "valueEn": "Base64 encoding adds ~30% to size; PlayCanvas engine ~1.2MB; use image compression tools"
      }
    ]
  },
  "inmobi": {
    "platform": "inmobi",
    "nameZh": "InMobi",
    "nameEn": "InMobi",
    "maxSizeTextZh": "≤ 5MB（HTML / ZIP）",
    "maxSizeTextEn": "≤ 5MB (HTML / ZIP)",
    "defaultFormat": "html",
    "supportedFormats": [
      "html",
      "zip"
    ],
    "items": [
      {
        "labelZh": "素材/包体",
        "labelEn": "Package",
        "valueZh": "HTML 或 ZIP 格式；最大 5MB",
        "valueEn": "HTML or ZIP format; max 5MB"
      },
      {
        "labelZh": "入口/目录",
        "labelEn": "Entry",
        "valueZh": "主 HTML 文件必须命名为 index.html 并位于一级目录",
        "valueEn": "Main HTML must be named index.html in top-level directory"
      },
      {
        "labelZh": "方向/适配",
        "labelEn": "Orientation/Responsive",
        "valueZh": "支持多设备类型；响应式设计",
        "valueEn": "Support multiple device types; responsive design"
      },
      {
        "labelZh": "CTA/关闭",
        "labelEn": "CTA/Close",
        "valueZh": "CTA 使用 mraid.open() 或 mraid.openStoreUrl()；关闭按钮位于右上角（50×50 像素）；禁止 useCustomClose()",
        "valueEn": "CTA uses mraid.open() or mraid.openStoreUrl(); close button at top-right (50×50 px); no useCustomClose()"
      },
      {
        "labelZh": "SDK/MRAID",
        "labelEn": "SDK/MRAID",
        "valueZh": "支持 MRAID 2.0（Interstitial 格式）",
        "valueEn": "Support MRAID 2.0 (Interstitial format)"
      },
      {
        "labelZh": "网络/重定向",
        "labelEn": "Network/Redirect",
        "valueZh": "资源需部署到 CDN 并手动修改 HTML 路径；不允许外部动态加载",
        "valueEn": "Assets need CDN deployment with manual HTML path updates; no external dynamic loading"
      },
      {
        "labelZh": "其它",
        "labelEn": "Other",
        "valueZh": "初始加载 ≤ 200KB；最大加载 ≤ 500KB；不应包含计时器",
        "valueEn": "Initial load ≤ 200KB; max load ≤ 500KB; should not include timers"
      }
    ]
  },
  "adikteev": {
    "platform": "adikteev",
    "nameZh": "Adikteev",
    "nameEn": "Adikteev",
    "maxSizeTextZh": "< 5MB（HTML 或 ZIP，取决于引擎）",
    "maxSizeTextEn": "< 5MB (HTML or ZIP, engine-dependent)",
    "defaultFormat": "html",
    "supportedFormats": [
      "html",
      "zip"
    ],
    "items": [
      {
        "labelZh": "素材/包体",
        "labelEn": "Package",
        "valueZh": "PlayCanvas/PlayCraft 使用单文件 HTML；Phaser 使用 ZIP（index.html + 资源文件）；总大小 < 5MB",
        "valueEn": "PlayCanvas/PlayCraft uses single HTML; Phaser uses ZIP (index.html + asset files); total size < 5MB"
      },
      {
        "labelZh": "入口/目录",
        "labelEn": "Entry",
        "valueZh": "HTML 模式为单一 index.html；ZIP 模式根目录必须包含 index.html",
        "valueEn": "HTML mode is a single index.html; ZIP mode must contain index.html at the root"
      },
      {
        "labelZh": "方向/适配",
        "labelEn": "Orientation/Responsive",
        "valueZh": "支持横竖屏；响应式设计",
        "valueEn": "Support both orientations; responsive design"
      },
      {
        "labelZh": "CTA/关闭",
        "labelEn": "CTA/Close",
        "valueZh": "CTA 使用 mraid.open() 直接链接到应用商店；禁止自动重定向；需用户交互触发",
        "valueEn": "CTA uses mraid.open() to link directly to app store; no auto redirect; requires user interaction"
      },
      {
        "labelZh": "SDK/MRAID",
        "labelEn": "SDK/MRAID",
        "valueZh": "符合 MRAID 3.0 规范；必须等待 mraid.viewableChange 事件后启动",
        "valueEn": "MRAID 3.0 compliant; must wait for mraid.viewableChange event before starting"
      },
      {
        "labelZh": "网络/重定向",
        "labelEn": "Network/Redirect",
        "valueZh": "不需要任何网络请求（XHR）；分析调用仅在不含个人数据且合规时允许",
        "valueEn": "No network requests (XHR); analytics only if no personal data and compliant"
      },
      {
        "labelZh": "其它",
        "labelEn": "Other",
        "valueZh": "Android ≥ 4.4；iOS ≥ 9.0；素材自动适配用户操作系统",
        "valueEn": "Android ≥ 4.4; iOS ≥ 9.0; creative adapts to user OS automatically"
      }
    ],
    "htmlItems": [
      {
        "labelZh": "素材/包体",
        "labelEn": "Package",
        "valueZh": "单文件 HTML（index.html）；所有资源内联并 minified；< 5MB",
        "valueEn": "Single HTML file (index.html); all assets inlined and minified; < 5MB"
      },
      {
        "labelZh": "入口/目录",
        "labelEn": "Entry",
        "valueZh": "单一 HTML 文件；不允许链接到其他文件或文件夹",
        "valueEn": "Single HTML file; no links to other files or folders"
      },
      {
        "labelZh": "方向/适配",
        "labelEn": "Orientation/Responsive",
        "valueZh": "支持横竖屏；响应式设计",
        "valueEn": "Support both orientations; responsive design"
      },
      {
        "labelZh": "CTA/关闭",
        "labelEn": "CTA/Close",
        "valueZh": "CTA 使用 mraid.open() 直接链接到应用商店；禁止自动重定向；需用户交互触发",
        "valueEn": "CTA uses mraid.open() to link directly to app store; no auto redirect; requires user interaction"
      }
    ],
    "zipItems": [
      {
        "labelZh": "素材/包体",
        "labelEn": "Package",
        "valueZh": "ZIP 压缩包（index.html + 资源文件）；总大小 < 5MB",
        "valueEn": "ZIP archive (index.html + asset files); total size < 5MB"
      },
      {
        "labelZh": "入口/目录",
        "labelEn": "Entry",
        "valueZh": "根目录必须包含 index.html 作为入口文件",
        "valueEn": "Root directory must contain index.html as entry file"
      },
      {
        "labelZh": "方向/适配",
        "labelEn": "Orientation/Responsive",
        "valueZh": "支持横竖屏；响应式设计",
        "valueEn": "Support both orientations; responsive design"
      },
      {
        "labelZh": "CTA/关闭",
        "labelEn": "CTA/Close",
        "valueZh": "CTA 使用 mraid.open() 直接链接到应用商店；禁止自动重定向；需用户交互触发",
        "valueEn": "CTA uses mraid.open() to link directly to app store; no auto redirect; requires user interaction"
      }
    ]
  },
  "remerge": {
    "platform": "remerge",
    "nameZh": "Remerge",
    "nameEn": "Remerge",
    "maxSizeTextZh": "< 5MB（推测）",
    "maxSizeTextEn": "< 5MB (estimated)",
    "defaultFormat": "zip",
    "supportedFormats": [
      "zip"
    ],
    "items": [
      {
        "labelZh": "素材/包体",
        "labelEn": "Package",
        "valueZh": "ZIP 格式；文件大小 < 5MB",
        "valueEn": "ZIP format; file size < 5MB"
      },
      {
        "labelZh": "入口/目录",
        "labelEn": "Entry",
        "valueZh": "ZIP 根目录包含 index.html 作为入口文件，资源建议内联",
        "valueEn": "ZIP root must contain index.html as entry file; assets should be inlined"
      },
      {
        "labelZh": "CTA/关闭",
        "labelEn": "CTA/Close",
        "valueZh": "建议使用标准 MRAID 或类似 Facebook 的 FbPlayableAd.onCTAClick()",
        "valueEn": "Recommended to use standard MRAID or Facebook-like FbPlayableAd.onCTAClick()"
      },
      {
        "labelZh": "SDK/MRAID",
        "labelEn": "SDK/MRAID",
        "valueZh": "推测支持 MRAID 2.0 或通用标准",
        "valueEn": "Estimated support for MRAID 2.0 or generic standards"
      },
      {
        "labelZh": "网络/重定向",
        "labelEn": "Network/Redirect",
        "valueZh": "建议禁止外部网络动态加载；禁止 XMLHttpRequest",
        "valueEn": "Recommended to prohibit external dynamic loading; no XMLHttpRequest"
      },
      {
        "labelZh": "其它",
        "labelEn": "Other",
        "valueZh": "⚠️ 注意：Remerge 官方技术文档未找到，以上为推测值，使用前请联系平台确认",
        "valueEn": "⚠️ Note: Official Remerge technical specs not found, above are estimates, please confirm with platform before use"
      }
    ]
  },
  "mintegral": {
    "platform": "mintegral",
    "nameZh": "Mintegral",
    "nameEn": "Mintegral",
    "maxSizeTextZh": "< 5MB（HTML / ZIP）",
    "maxSizeTextEn": "< 5MB (HTML / ZIP)",
    "defaultFormat": "html",
    "supportedFormats": [
      "html",
      "zip"
    ],
    "items": [
      {
        "labelZh": "素材/包体",
        "labelEn": "Package",
        "valueZh": "HTML 或 ZIP 格式；大小 < 5MB；ZIP 内文件名仅允许字母、数字和下划线；HTML 文件需可本地打开",
        "valueEn": "HTML or ZIP format; size < 5MB; filenames in ZIP only letters, numbers, underscores; HTML must open locally"
      },
      {
        "labelZh": "入口/目录",
        "labelEn": "Entry",
        "valueZh": "HTML/body/head 元素需完整；charset 必须为 utf-8；除 JS 和 HTML 外所有资源需 base64",
        "valueEn": "HTML/body/head elements required; charset must be utf-8; all non-JS/HTML resources as base64"
      },
      {
        "labelZh": "方向/适配",
        "labelEn": "Orientation/Responsive",
        "valueZh": "必须同时适配横屏和竖屏；支持自由旋转",
        "valueEn": "Must support both landscape and portrait; free rotation"
      },
      {
        "labelZh": "CTA/关闭",
        "labelEn": "CTA/Close",
        "valueZh": "CTA 按钮必须全程可见；所有跳转必须调用 window.install()（禁止自行跳转应用商店）；关闭按钮由 Mintegral 处理",
        "valueEn": "CTA button must be visible throughout; all redirects via window.install(); close handled by Mintegral"
      },
      {
        "labelZh": "SDK/MRAID",
        "labelEn": "SDK/MRAID",
        "valueZh": "不使用 MRAID；调用 window.gameReady()、window.gameEnd()、window.gameRetry()；需暴露 gameStart、gameClose",
        "valueEn": "No MRAID; call window.gameReady(), window.gameEnd(), window.gameRetry(); expose gameStart, gameClose"
      },
      {
        "labelZh": "网络/重定向",
        "labelEn": "Network/Redirect",
        "valueZh": "所有依赖资源需本地化；禁止动态网络请求；禁止无用户操作的自动跳转",
        "valueEn": "All resources must be localized; no dynamic network requests; no auto redirect without user action"
      },
      {
        "labelZh": "其它",
        "labelEn": "Other",
        "valueZh": "Loading 页面由 Mintegral 处理；禁止覆盖全局 console 方法；素材需支持 PC 浏览器（鼠标交互）",
        "valueEn": "Loading page handled by Mintegral; do not override console; must support PC browser (mouse interaction)"
      }
    ]
  }
};
module.exports = { specs, labels };
