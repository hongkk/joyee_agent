import { sdk } from '../platform/playcraft-adsdk';
import {
  _decorator, Component, Node, Camera, Label, Color, UITransform,
  view, Widget, Graphics, BlockInputEvents, game,
} from 'cc';
import { EventsGlobal, GameEvents } from '../core/GameEvents';
import { THEME_DATA, THEME_SCHEMA } from '../platform/themeDefaults';
import { THEME_I18N_OVERRIDE, THEME_I18N_RUNTIME } from '../platform/themeI18n';
import { THEME_ASSETS, THEME_DATA as GENERATED_THEME_DATA, THEME_I18N_OVERRIDE as GENERATED_I18N } from '../platform/theme.generated';
import { LoadingOverlay } from '../ui/LoadingOverlay';
import { pickThemeRecord } from '../platform/ThemeAsset';
import { ThemeConfig } from '../platform/ThemeConfig';

const { ccclass, property, executionOrder } = _decorator;

function colorFromHexInt(n: number, fallback = new Color(28, 28, 28, 255)): Color {
  if (!Number.isFinite(n)) return fallback.clone();
  return new Color((n >> 16) & 255, (n >> 8) & 255, n & 255, 255);
}

function parseCssColor(css: string, fallback: Color): Color {
  const m = String(css || '').trim().match(/^#?([0-9a-f]{6})$/i);
  if (!m) return fallback.clone();
  const h = m[1];
  return new Color(parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 255);
}

function parsePx(value: string, fallback: number): number {
  const n = parseInt(String(value || ''), 10);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * 模板入口。场景里只需要 3D 相机 + Canvas + GameRoot，其余节点运行时创建。
 * 把 startGame() 换成你的玩法即可。
 */
@ccclass('GameRoot')
@executionOrder(-100)
export class GameRoot extends Component {
  @property(Camera)
  mainCamera: Camera | null = null;

  @property(Node)
  uiRoot: Node | null = null;

  private _challengeStarted = false;

  onLoad(): void {
    this.applyThemeConfig();
  }

  start(): void {
    const loading = new LoadingOverlay();
    loading.show();
    sdk.playcraftInit(() => {
      this.bindPlaycraft();
      this.finishLoadingThenStart(loading);
    }, { customCursor: false });
  }

  private applyThemeConfig(): void {
    const g = globalThis as Record<string, any>;
    const liveData = pickThemeRecord(g.__PLAYCRAFT_THEME_DATA__);
    const liveAssets = pickThemeRecord<Record<string, string>>(g.__PLAYCRAFT_THEME_ASSETS__);
    const liveI18n = pickThemeRecord(g.__PLAYCRAFT_THEME_I18N_OVERRIDE__);
    sdk.setConfig(
      [THEME_SCHEMA, GENERATED_THEME_DATA ?? THEME_DATA, liveData],
      {
        assetRecordByPath: { ...THEME_ASSETS, ...liveAssets },
        i18nRecord: {
          runtime: [THEME_I18N_RUNTIME, GENERATED_I18N ?? THEME_I18N_OVERRIDE, liveI18n],
        },
      },
    );
  }

  onDestroy(): void {
    EventsGlobal.off(GameEvents.userInteracted, this.onFirstInteract, this);
  }

  private bindPlaycraft(): void {
    sdk.on('playcraftResize', () => EventsGlobal.emit(GameEvents.screenResized));
    sdk.on('playcraftPause', () => game.pause());
    sdk.on('playcraftResume', () => game.resume());
    sdk.on('playcraftVolume', (vol: number) => EventsGlobal.emit(GameEvents.volumeChanged, vol));
    EventsGlobal.on(GameEvents.userInteracted, this.onFirstInteract, this);
  }

  private onFirstInteract(): void {
    EventsGlobal.off(GameEvents.userInteracted, this.onFirstInteract, this);
    this._challengeStarted = true;
    sdk.playcraftChallengeStart();
  }

  private finishLoadingThenStart(loading: LoadingOverlay): void {
    loading.markResourcesReady();
    void loading.waitUntilReady().then(() => {
      loading.hide();
      sdk.playcraftStart();
      this.startGame();
    });
  }

  /** 替换这里：接上你的关卡 / 输入 / UI。 */
  private startGame(): void {
    if (this.uiRoot) {
      this.stretchUiRoot(this.uiRoot);
      this.buildStarterUi(this.uiRoot);
    }
    sdk.playcraftInteractive();
  }

  private stretchUiRoot(root: Node): void {
    const vis = view.getVisibleSize();
    const tf = root.getComponent(UITransform) ?? root.addComponent(UITransform);
    tf.setAnchorPoint(0.5, 0.5);
    tf.setContentSize(vis.width, vis.height);
    root.setPosition(0, 0, 0);
    const widget = root.getComponent(Widget) ?? root.addComponent(Widget);
    widget.isAlignTop = widget.isAlignBottom = widget.isAlignLeft = widget.isAlignRight = true;
    widget.top = widget.bottom = widget.left = widget.right = 0;
    widget.updateAlignment();
  }

  private buildStarterUi(root: Node): void {
    const vis = view.getVisibleSize();
    const bgColor = colorFromHexInt(ThemeConfig.BACKGROUND_COLOR);
    const primary = colorFromHexInt(ThemeConfig.PRIMARY_COLOR);
    const text = parseCssColor(ThemeConfig.TEXT_COLOR, Color.WHITE);

    const bg = new Node('ThemeBg');
    bg.layer = root.layer;
    root.addChild(bg);
    const bgTf = bg.addComponent(UITransform);
    bgTf.setContentSize(vis.width, vis.height);
    const g = bg.addComponent(Graphics);
    g.fillColor = bgColor;
    g.rect(-vis.width / 2, -vis.height / 2, vis.width, vis.height);
    g.fill();

    this.addLabel(root, 'Title', ThemeConfig.TITLE, parsePx(ThemeConfig.FONT_SIZE_TITLE, 48), text, 0, vis.height * 0.18);
    this.addLabel(root, 'Hint', ThemeConfig.LOADING_DESC, parsePx(ThemeConfig.FONT_SIZE_BODY, 24), text, 0, vis.height * 0.06);

    this.addButton(root, ThemeConfig.CTA_BUTTON, primary, text, 0, -vis.height * 0.12, () => {
      this.markInteracted();
      sdk.playcraftInstall();
    });

    const debugY = -vis.height * 0.32;
    this.addButton(root, 'Success', colorFromHexInt(0x2ecc71), Color.WHITE, -140, debugY, () => {
      this.markInteracted();
      sdk.playcraftRecordSuccess();
      EventsGlobal.emit(GameEvents.gameEnd);
    });
    this.addButton(root, 'Fail', colorFromHexInt(0xe74c3c), Color.WHITE, 140, debugY, () => {
      this.markInteracted();
      sdk.playcraftRecordFailed();
      EventsGlobal.emit(GameEvents.gameEnd);
    });
  }

  private markInteracted(): void {
    if (this._challengeStarted) return;
    EventsGlobal.emit(GameEvents.userInteracted);
  }

  private addLabel(parent: Node, name: string, text: string, size: number, color: Color, x: number, y: number): Label {
    const node = new Node(name);
    node.layer = parent.layer;
    parent.addChild(node);
    node.setPosition(x, y, 0);
    const tf = node.addComponent(UITransform);
    tf.setContentSize(720, size + 20);
    const label = node.addComponent(Label);
    label.string = text;
    label.fontSize = size;
    label.lineHeight = size + 8;
    label.color = color;
    label.horizontalAlign = Label.HorizontalAlign.CENTER;
    label.overflow = Label.Overflow.SHRINK;
    return label;
  }

  private addButton(
    parent: Node,
    text: string,
    bg: Color,
    fg: Color,
    x: number,
    y: number,
    onClick: () => void,
  ): void {
    const node = new Node(`Btn-${text}`);
    node.layer = parent.layer;
    parent.addChild(node);
    node.setPosition(x, y, 0);
    const w = 220;
    const h = 72;
    const tf = node.addComponent(UITransform);
    tf.setContentSize(w, h);
    const g = node.addComponent(Graphics);
    g.fillColor = bg;
    g.roundRect(-w / 2, -h / 2, w, h, 16);
    g.fill();
    node.addComponent(BlockInputEvents);
    this.addLabel(node, 'Label', text, parsePx(ThemeConfig.FONT_SIZE_BUTTON, 32), fg, 0, 0);
    node.on(Node.EventType.TOUCH_END, () => onClick(), this);
  }
}
