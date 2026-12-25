import { ThemeConfig } from '../platform/ThemeConfig';
import { resolveThemeAssetUrl } from '../platform/ThemeAsset';

/**
 * DOM loading overlay matching the Phaser PreloadScene:
 * logo, title, stars, description, bouncing gamepad + loading dots.
 * Stays up until resources are ready AND the minimum duration has elapsed.
 */
export class LoadingOverlay {
  private _root: HTMLDivElement | null = null;
  private _logo: HTMLImageElement | null = null;
  private _loadingText: HTMLSpanElement | null = null;
  private _gamepad: HTMLDivElement | null = null;
  private _dotTimer = 0;
  private _dotCount = 0;
  private _minTimeReached = false;
  private _resourcesLoaded = false;
  private _onReady: (() => void) | null = null;
  private _resize: (() => void) | null = null;

  show(): void {
    if (this._root) return;
    const root = document.createElement('div');
    root.id = 'playable-loading-overlay';
    Object.assign(root.style, {
      position: 'fixed',
      inset: '0',
      zIndex: '2000',
      background: ThemeConfig.BACKGROUND_CSS,
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'flex-start',
      pointerEvents: 'none',
      userSelect: 'none',
      fontFamily: 'Arial, sans-serif',
    } as CSSStyleDeclaration);
    this._root = root;
    document.body.appendChild(root);
    this.hideEngineSplash();
    this.layout();
    this._resize = () => this.layout();
    window.addEventListener('resize', this._resize);
    window.addEventListener('orientationchange', this._resize);

    this._dotTimer = window.setInterval(() => {
      if (!this._loadingText) return;
      this._dotCount = (this._dotCount + 1) % 4;
      this._loadingText.textContent = '.'.repeat(this._dotCount);
    }, 200);

    window.setTimeout(() => {
      this._minTimeReached = true;
      this.tryFinish();
    }, Math.max(0, ThemeConfig.LOADING_DURATION));
  }

  markResourcesReady(): void {
    this._resourcesLoaded = true;
    this.tryFinish();
  }

  waitUntilReady(): Promise<void> {
    if (this._resourcesLoaded && this._minTimeReached) return Promise.resolve();
    return new Promise((resolve) => {
      this._onReady = resolve;
    });
  }

  private hideEngineSplash(): void {
    const splash = document.getElementById('splash');
    if (splash) splash.style.display = 'none';
  }

  hide(): void {
    if (this._dotTimer) {
      clearInterval(this._dotTimer);
      this._dotTimer = 0;
    }
    if (this._resize) {
      window.removeEventListener('resize', this._resize);
      window.removeEventListener('orientationchange', this._resize);
      this._resize = null;
    }
    this._logo?.remove();
    this._logo = null;
    this._root?.remove();
    this._root = null;
    this._loadingText = null;
    this._gamepad = null;
  }

  private tryFinish(): void {
    if (!this._resourcesLoaded || !this._minTimeReached) return;
    this._onReady?.();
    this._onReady = null;
  }

  private layout(): void {
    const root = this._root;
    if (!root) return;
    root.innerHTML = '';
    this._logo?.remove();
    this._logo = null;

    const width = window.innerWidth;
    const height = window.innerHeight;
    const isLandscape = width > height;
    const baseWidth = isLandscape ? 667 : 375;
    const baseHeight = isLandscape ? 375 : 667;
    const scale = Math.min(width / baseWidth, height / baseHeight, 2);

    const logoSize = Math.round((isLandscape ? 80 : 120) * scale);
    const titleFontSize = Math.round((isLandscape ? 24 : 32) * scale);
    const starsFontSize = Math.round((isLandscape ? 18 : 24) * scale);
    const descFontSize = Math.round((isLandscape ? 12 : 14) * scale);
    const descMaxWidth = Math.round((isLandscape ? 420 : 340) * scale);
    const iconFontSize = Math.round((isLandscape ? 18 : 24) * scale);
    const loadingFontSize = Math.round((isLandscape ? 14 : 18) * scale);
    const gap = Math.round((isLandscape ? 8 : 12) * scale);
    const logoY = height * (isLandscape ? 0.35 : 0.28);
    const bounce = Math.round((isLandscape ? 8 : 10) * scale);

    const col = document.createElement('div');
    Object.assign(col.style, {
      position: 'absolute',
      left: '50%',
      top: `${logoY}px`,
      transform: 'translate(-50%, -50%)',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      textAlign: 'center',
      width: `${descMaxWidth}px`,
    } as CSSStyleDeclaration);

    const logoUrl = resolveThemeAssetUrl(ThemeConfig.LOADING_LOGO);
    if (logoUrl) {
      const logo = document.createElement('img');
      logo.src = logoUrl;
      logo.onerror = () => { logo.style.display = 'none'; };
      Object.assign(logo.style, {
        width: `${logoSize}px`,
        height: `${logoSize}px`,
        borderRadius: '15%',
        objectFit: 'cover',
        marginBottom: `${Math.round((isLandscape ? 15 : 25) * scale)}px`,
      } as CSSStyleDeclaration);
      this._logo = logo;
      col.append(logo);
    }

    const title = document.createElement('div');
    title.textContent = ThemeConfig.LOADING_TITLE;
    Object.assign(title.style, {
      color: ThemeConfig.TEXT_COLOR,
      fontWeight: 'bold',
      fontSize: `${titleFontSize}px`,
      marginBottom: `${Math.round((isLandscape ? 8 : 12) * scale)}px`,
    } as CSSStyleDeclaration);

    const stars = document.createElement('div');
    stars.textContent = ThemeConfig.LOADING_STARS;
    Object.assign(stars.style, {
      color: '#ffc107',
      fontSize: `${starsFontSize}px`,
      marginBottom: `${Math.round((isLandscape ? 8 : 12) * scale)}px`,
    } as CSSStyleDeclaration);

    const desc = document.createElement('div');
    desc.textContent = ThemeConfig.LOADING_DESC;
    Object.assign(desc.style, {
      color: '#888888',
      fontSize: `${descFontSize}px`,
      lineHeight: '1.4',
    } as CSSStyleDeclaration);

    col.append(title, stars, desc);

    const row = document.createElement('div');
    Object.assign(row.style, {
      position: 'absolute',
      left: '50%',
      top: `${height * (isLandscape ? 0.85 : 0.88)}px`,
      transform: 'translate(-50%, -50%)',
      display: 'flex',
      flexWrap: 'nowrap',
      alignItems: 'center',
      gap: `${gap}px`,
      color: '#888888',
      whiteSpace: 'nowrap',
      width: 'max-content',
    } as CSSStyleDeclaration);

    const gamepad = document.createElement('div');
    gamepad.textContent = '🎮';
    Object.assign(gamepad.style, {
      fontSize: `${iconFontSize}px`,
      lineHeight: '1',
      animation: 'playable-loading-bounce 0.7s ease-in-out infinite',
    } as CSSStyleDeclaration);
    this._gamepad = gamepad;

    if (!document.getElementById('playable-loading-bounce-style')) {
      const style = document.createElement('style');
      style.id = 'playable-loading-bounce-style';
      style.textContent = `
        @keyframes playable-loading-bounce {
          0%, 100% { transform: translateY(0); }
          50% { transform: translateY(-${bounce}px); }
        }
      `;
      document.head.appendChild(style);
    }

    const loadingText = document.createElement('div');
    Object.assign(loadingText.style, {
      display: 'flex',
      alignItems: 'baseline',
      fontSize: `${loadingFontSize}px`,
      whiteSpace: 'nowrap',
      flexShrink: '0',
    } as CSSStyleDeclaration);

    const label = document.createElement('span');
    label.textContent = ThemeConfig.LOADING_TEXT;

    const dotsWrap = document.createElement('span');
    Object.assign(dotsWrap.style, {
      position: 'relative',
      display: 'inline-block',
      textAlign: 'left',
    } as CSSStyleDeclaration);
    const dotsReserve = document.createElement('span');
    dotsReserve.textContent = '...';
    dotsReserve.style.visibility = 'hidden';
    const dotsLive = document.createElement('span');
    dotsLive.textContent = '.'.repeat(this._dotCount);
    Object.assign(dotsLive.style, {
      position: 'absolute',
      left: '0',
      top: '0',
    } as CSSStyleDeclaration);
    dotsWrap.append(dotsReserve, dotsLive);
    loadingText.append(label, dotsWrap);
    this._loadingText = dotsLive;

    row.append(gamepad, loadingText);
    root.append(col, row);
  }
}
