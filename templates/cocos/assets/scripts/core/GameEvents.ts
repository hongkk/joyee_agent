import { EventTarget } from 'cc';

/** 全局事件名。游戏逻辑按需增删，不要在 platform 里写玩法事件。 */
export const GameEvents = {
  /** 玩家发生了任意交互（首次交互应打 playcraftChallengeStart） */
  userInteracted: 'user-interacted',
  /** 游戏结束，进结算 */
  gameEnd: 'game-end',
  /** SDK 音量变化 0-1 */
  volumeChanged: 'volume-changed',
  /** SDK / 窗口尺寸变化 */
  screenResized: 'screen-resized',
} as const;

/** 全局事件总线 */
export const EventsGlobal = new EventTarget();
