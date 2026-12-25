import { _decorator, AudioClip, AudioSource, Camera, Component, game, Node, resources, Sprite, SpriteFrame, Texture2D, UITransform } from 'cc';
import { sdk } from '../platform/playcraft-adsdk';
import { JellyBoard } from './JellyBoard';
import { THEME_DATA, THEME_SCHEMA } from '../platform/themeDefaults';
import { THEME_I18N_RUNTIME } from '../platform/themeI18n';
import { THEME_ASSETS, THEME_DATA as BAKED } from '../platform/theme.generated';
const { ccclass, property, executionOrder } = _decorator;
const MINT_PLANET_RESOURCE = 'aigc/images/mintplanet-d06967c327';
const ORBIT_CUE_RESOURCE = 'aigc/audio/orbitcue-5371d55eab';

@ccclass('GameRoot')
@executionOrder(-100)
export class GameRoot extends Component {
  @property(Camera) mainCamera: Camera | null = null;
  @property(Node) uiRoot: Node | null = null;

  private cueSource: AudioSource | null = null;
  private cueClip: AudioClip | null = null;
  private cueRequested = false;
  private cuePlayed = false;
  private badgeFrame: SpriteFrame | null = null;

  private readonly onFirstPointerDown = () => {
    this.cueRequested = true;
    this.playOrbitCue();
  };

  private playOrbitCue() {
    if (!this.cueRequested || this.cuePlayed || !this.cueSource || !this.cueClip) return;
    this.cuePlayed = true;
    this.cueSource.playOneShot(this.cueClip, 0.8);
  }

  onLoad() {
    this.cueSource = this.node.addComponent(AudioSource);
    this.cueSource.playOnAwake = false;
    if (typeof window !== 'undefined') {
      window.addEventListener('pointerdown', this.onFirstPointerDown, { once: true, capture: true });
    }
    resources.load(ORBIT_CUE_RESOURCE, AudioClip, (err, clip) => {
      if (!this.isValid || err || !clip) return;
      this.cueClip = clip;
      this.playOrbitCue();
    });
  }

  private addRewardBadge(root: Node) {
    const badge = new Node('MintPlanetRewardBadge');
    badge.layer = root.layer;
    root.addChild(badge);
    badge.setPosition(-284, 510, 0);
    const transform = badge.addComponent(UITransform);
    transform.setContentSize(104, 104);
    const sprite = badge.addComponent(Sprite);
    sprite.sizeMode = Sprite.SizeMode.CUSTOM;
    sprite.trim = false;
    resources.load(MINT_PLANET_RESOURCE + '/texture', Texture2D, (err, texture) => {
      if (!this.isValid || !badge.isValid || err || !texture) return;
      const frame = new SpriteFrame();
      frame.texture = texture;
      this.badgeFrame = frame;
      sprite.spriteFrame = frame;
      transform.setContentSize(104, 104);
      badge.setSiblingIndex(root.children.length - 1);
    });
  }

  onDestroy() {
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', this.onFirstPointerDown, true);
    }
    if (this.badgeFrame && this.badgeFrame.isValid) this.badgeFrame.destroy();
  }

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
        this.addRewardBadge(this.uiRoot);
        sdk.playcraftInteractive();
      },
      { customCursor: false }
    );
  }
}
