import './playcraft-defines';
import * as adsdk from '@playcraft/adsdk/cjs';
import * as adsTracking from '@playcraft/ads-tracking';

/**
 * Creator 把 CJS 当命名导出时 `sdk` 是 undefined。
 * `export { sdk } from` 会再次踩空，必须从 namespace / default 解开。
 */
function unwrap(mod: any) {
  if (mod && typeof mod.setConfig === 'function') return mod;
  if (mod?.sdk && typeof mod.sdk.setConfig === 'function') return mod.sdk;
  if (mod?.default && typeof mod.default.setConfig === 'function') return mod.default;
  throw new Error('[Playcraft] @playcraft/adsdk did not export sdk');
}

export const sdk = unwrap(adsdk);

function unwrapTracking(mod: any) {
  return mod?.tracking || mod?.default?.tracking;
}

// adsdk 1.0.31 does not bind Mintegral. ads-tracking 1.2.2 implements its
// five actions. Keep this network-specific to avoid double-reporting AppLovin.
if ((globalThis as any).AD_NETWORK === 'mintegral') {
  const tracking = unwrapTracking(adsTracking);
  sdk.once('playcraftInit', () => tracking.onPlaycraftTrackingInit());
  sdk.on('playcraftChallengeStart', () => tracking.onPlaycraftChallengeStart());
  sdk.on('playcraftChallengeSuccess', () => tracking.onPlaycraftChallengeSuccess());
  sdk.on('playcraftFinish', () => tracking.onPlaycraftChallengeFinish());
  sdk.on('playcraftInstall', () => tracking.onPlaycraftInstall());
}
