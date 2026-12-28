import { effect, type Signal } from '@preact/signals';
import { design, dialog, mapBody, place, playing, pickedTile, screen, spaceId, speed, tab } from '../app/store';
import { cue, loadSounds, wakeSound } from '../app/sound';
import { chase } from './Events';
import { menuOpen } from './Menu';
import { settingsOpen } from './Settings';
import { newShip, refit, shipsTab } from './Ships';
import { logOpen } from './TopBar';
import { voyageSpeed, voyageGoing, voyageTab } from './Voyage';

/** 사람이 누르거나 치는 동안만 참. 게임이 스스로 바꾼 화면에는 조작 소리를 내지 않는다 */
let acting = false, key = '';
function begin(e: Event) {
  wakeSound();
  if (!acting) setTimeout(() => { acting = false; key = ''; }, 0);
  acting = true; key = e instanceof KeyboardEvent ? e.key : '';
  if (e.type !== 'click' || !(e.target instanceof Element)) return;
  const el = e.target.closest('button, input[type=checkbox], summary');
  if (el) cue(el.closest('.step') ? 'step' : el.closest('[role=tablist]') ? 'tab' : 'click');
}
/** 값이 바뀔 때만 부른다. 처음 값에는 부르지 않는다 */
function onChange<T>(read: () => T, job: (now: T, before: T) => void) {
  let before = read(), first = true;
  effect(() => { const now = read(); if (!first && now !== before) { const was = before; before = now; job(now, was); } first = false; });
}
const onOpen = (s: Signal<unknown>) => onChange(() => !!s.value, (open) => { if (acting) cue(open ? 'tab' : 'close'); });
/** 단계마다 음을 높인다 */
const PITCH = [0, 2, 4, 7, 9].map((x) => 2 ** (x / 12));
export function startSounds() {
  loadSounds();
  for (const type of ['pointerdown', 'pointerup', 'click', 'keydown'] as const) window.addEventListener(type, begin, true);
  for (const s of [design, dialog, settingsOpen, menuOpen, newShip, refit, logOpen, chase] as Signal<unknown>[]) onOpen(s);
  onChange(() => tab.value, (now) => { if (acting) cue(now === 'map' && key && key.toLowerCase() !== 'm' ? 'close' : 'tab'); });
  for (const s of [screen, place, spaceId, mapBody, shipsTab, voyageTab] as Signal<unknown>[]) onChange(() => s.value, () => { if (acting) cue(key === 'Escape' ? 'close' : 'tab'); });
  onChange(() => pickedTile.value, (now) => { if (acting && now !== null) cue('tile'); });
  // 사건으로 저절로 멈출 때도 정지 소리를 낸다
  onChange(() => playing.value, (now) => { if (screen.value === 'game') cue(now ? 'play' : 'pause'); });
  onChange(() => speed.value, (now) => { if (acting) cue('speed', PITCH[now]); });
  onChange(() => voyageGoing.value, (now) => { if (acting) cue(now ? 'play' : 'pause'); });
  onChange(() => voyageSpeed.value, (now) => { if (acting) cue('speed', PITCH[now > 1 ? 1 : 0]); });
}
