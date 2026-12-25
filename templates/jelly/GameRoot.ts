import { _decorator, Camera, Component, game, Node } from 'cc';
import { sdk } from '../platform/playcraft-adsdk';
import { JellyBoard } from './JellyBoard';
import { THEME_DATA, THEME_SCHEMA } from '../platform/themeDefaults';
import { THEME_I18N_RUNTIME } from '../platform/themeI18n';
import { THEME_ASSETS, THEME_DATA as BAKED } from '../platform/theme.generated';
const { ccclass, property, executionOrder } = _decorator;

@ccclass('GameRoot')
@executionOrder(-100)
export class GameRoot extends Component {
  @property(Camera) mainCamera: Camera | null = null;
  @property(Node) uiRoot: Node | null = null;

  start() {
    const win = globalThis as any;
    sdk.setConfig([THEME_SCHEMA, BAKED || THEME_DATA, win.__PLAYCRAFT_THEME_DATA__ || {}], {
      assetRecordByPath: { ...THEME_ASSETS, ...win.__PLAYCRAFT_THEME_ASSETS__ },
      i18nRecord: { runtime: [THEME_I18N_RUNTIME, win.__PLAYCRAFT_THEME_I18N_OVERRIDE__ || {}] },
    });
    sdk.playcraftInit(
      () => {
        sdk.on('playcraftPause', () => game.pause());
        sdk.on('playcraftResume', () => game.resume());
        sdk.playcraftStart();
        if (!this.uiRoot) throw new Error('UIRoot is missing');
        this.uiRoot.addComponent(JellyBoard);
        sdk.playcraftInteractive();
      },
      { customCursor: false }
    );
  }
}
