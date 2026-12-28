import { effect, signal } from '@preact/signals';
import type { Topic } from '../sim/types';

/** 브라우저에 저장하는 설정 (13.11). 게임 파일에는 들어가지 않는다 */
export interface Prefs { /** 새로 열 때의 속도 단계 */ speed: number; /** 글자 크기 */ text: number; stop: Record<Topic, boolean>; /** 미션 설계 창을 열면 정지 */ design: boolean; /** 자동 저장 주기(개월). 0이면 창을 떠날 때만 */ save: number; /** 효과음을 냄 */ sound: boolean; /** 효과음 음량 (0~100) */ volume: number; /** 단추와 창의 소리도 냄 */ hand: boolean }
export const DEFAULTS: Prefs = { speed: 0, text: 1, stop: { event: true, lack: true, work: false, research: false }, design: true, save: 12, sound: true, volume: 80, hand: true };
const KEY = 'colonyship.settings';
function read(): Prefs {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>; return { ...DEFAULTS, ...v, stop: { ...DEFAULTS.stop, ...v.stop } }; } catch { return DEFAULTS; }
}
export const prefs = signal<Prefs>(read());
export const setPrefs = (v: Partial<Prefs>) => { prefs.value = { ...prefs.value, ...v }; try { localStorage.setItem(KEY, JSON.stringify(prefs.value)); } catch { /* 저장할 수 없는 환경이면 이번에만 쓴다 */ } };
effect(() => { document.documentElement.style.setProperty('--text-size', String(prefs.value.text)); });
