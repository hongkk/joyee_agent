import { sdk } from '../platform/playcraft-adsdk';
import {
  _decorator, Component, Node, Camera, UITransform,
  view, Widget, game,
} from 'cc';
import { EventsGlobal, GameEvents } from '../core/GameEvents';
import { THEME_DATA, THEME_SCHEMA } from '../platform/themeDefaults';
import { THEME_I18N_OVERRIDE, THEME_I18N_RUNTIME } from '../platform/themeI18n';
import { THEME_ASSETS, THEME_DATA as GENERATED_THEME_DATA, THEME_I18N_OVERRIDE as GENERATED_I18N } from '../platform/theme.generated';
import { LoadingOverlay } from '../ui/LoadingOverlay';
import { pickThemeRecord } from '../platform/ThemeAsset';
import { MoonHarbor } from './MoonHarbor';

const { ccclass, property, executionOrder } = _decorator;

/** 月港点灯：保留场景挂载与平台生命周期。 */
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

  private harbor: MoonHarbor | null = null;

  update(dt: number): void {
    this.harbor?.update(dt);
  }
  private startGame(): void {
    if (this.uiRoot) {
      this.stretchUiRoot(this.uiRoot);
      this.harbor = new MoonHarbor(this.uiRoot, () => this.markInteracted());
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

  private markInteracted(): void {
    if (this._challengeStarted) return;
    EventsGlobal.emit(GameEvents.userInteracted);
  }
}
