# Playable Template - Cocos

Cocos Creator 3.8 可玩广告模板。主题协议对齐 Phaser 模板，打包走 `@playcraft/devkit`。

## 技术栈

- Cocos Creator 3.8.6
- [@playcraft/adsdk](https://www.npmjs.com/package/@playcraft/adsdk)
- [@playcraft/devkit](https://www.npmjs.com/package/@playcraft/devkit)

## 能直接用的部分

- 主题：`src/theme/theme.schema.json5` + `default/` 覆盖
- 加载页、Playcraft 生命周期（init / start / interactive / challenge / install）
- 业务脚本只混淆 `assets/main/index.js`
- `obfuscateLevel` 0–4，Cocos 4 档已按整包可打完裁过
- 外层 `fflateCompression`，不叠内层 pako

## 快速开始

`npm run builds` / `npm run dev` 会调 PATH 里的 `cocos`（[cocos-cli](https://github.com/cocos/cocos-cli)）打 `web-mobile`。没装过这条命令时，打包会直接失败。本机已经有 `cocos --version` 能跑就跳过下面这一节。

### 1. 安装 `cocos` 命令

脚本在 `cocos-cli/`。第一次会拉 Node 22.17+、克隆并编译 cocos-cli、下载约 2–3GB 资源工具链，然后 `npm link` 出全局 `cocos`。

**macOS**

```bash
chmod +x cocos-cli/init-macos.sh
./cocos-cli/init-macos.sh
```

国内网络 clone GitHub 失败时：

```bash
COCOS_CLI_GIT_URL=https://gh-proxy.com/https://github.com/cocos/cocos-cli.git ./cocos-cli/init-macos.sh
```

PATH 里如果是 Homebrew 的 `node` 盖住了 nvm，脚本会退出。先 `brew unlink node`，或 `source ~/.nvm/nvm.sh && nvm use 22.17.0 && hash -r` 后再跑。

**Linux**（Ubuntu / Debian / CentOS / RHEL，无桌面也行）

```bash
chmod +x cocos-cli/init-linux.sh
./cocos-cli/init-linux.sh
```

脚本会装 Xvfb。之后本机打包、预览都要套一层：`xvfb-run -a cocos ...`。`playable-scripts` 在 Linux 上已经会自动包 `xvfb-run -a`。

**Windows**（PowerShell）

先装 Git、Node 22.17+、[VS Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/)（Desktop C++）和 Python 3。然后：

```powershell
.\cocos-cli\init-windows.ps1
```

`npm link` 之后如果找不到 `cocos`，把 `npm prefix -g` 那个目录（一般是 `%APPDATA%\npm`）加进 PATH。

装完检查：

```bash
cocos --version
```

默认装到 `~/cocos-cli`（Windows 是 `%USERPROFILE%\cocos-cli`）。要换目录：

```bash
COCOS_CLI_DIR=~/dev/cocos-cli ./cocos-cli/init-macos.sh
```

命令不叫 `cocos` 时，打包前设 `COCOS_CLI` 指向可执行文件。

### 2. 装项目依赖

```bash
npm install
```

### 3. 打包

```bash
npm run builds -- -c preview          # 先打预览
npm run builds                        # 当前主题 × 全部渠道
npm run pack-to-playcraft-template-zip
```

商店链接、渠道、混淆、压缩在 `builds.config.js`。

## 目录

```
assets/scripts/
  platform/     主题读取、资源解码、Playcraft SDK
  ui/           加载页
  game/         入口。从这里写游戏
  core/         事件总线
src/theme/      schema + 基础主题
build-configs/  Creator web-mobile 构建配置
cocos-cli/      安装全局 `cocos` 命令（macOS / Linux / Windows）
```

主题说明见 [src/theme/README.md](src/theme/README.md)。
