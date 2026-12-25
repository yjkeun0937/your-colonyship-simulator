import { signal } from '@preact/signals';
import { RULES } from '../sim/data';
import { computeMonth, type MonthReport } from '../sim/economy';
import { advanceDay } from '../sim/tick';
import { settleLabor } from '../sim/missions';
import { newGame } from '../sim/state';
import type { Colony, GameState, WorldOptions } from '../sim/types';
import { loadAuto, saveAuto } from './save';

export type Screen = 'title' | 'site' | 'game';
export type Tab = 'map' | 'facilities' | 'people' | 'resources' | 'missions';
export const screen = signal<Screen>('title');
export const tab = signal<Tab>('map');
/** 게임 상태는 그 자리에서 바뀌고, rev가 오르면 화면을 다시 그린다 */
export const rev = signal(0);
export const speed = signal(0); // 속도 단계 (0부터)
export const playing = signal(false);
export const pickedTile = signal<number | null>(null);
export const pickedFacility = signal<string | null>(null);
export const buildMode = signal(false);
export const invest = signal(1);
export const heatmap = signal<string>('terrain');
export const showAll = signal(false);
export const saveFailed = signal(false);
export const pauseOnWarning = signal(true);
export const dialog = signal<{ title: string; lines: string[]; ok: string; action: () => void } | null>(null);
export const siteOptions = signal<WorldOptions>({ preset: 'keiron' });

let game: GameState | null = null;
export const state = () => game!;
export const hasGame = () => game !== null;
export const colony = (): Colony => game!.colonies[0];
export function setGame(next: GameState) {
  game = next;
  for (const c of next.colonies) settleLabor(next, c);
  playing.value = false; tab.value = 'map'; clearPick(); pickedTile.value = null; heatmap.value = 'terrain';
  screen.value = 'game';
  rev.value++;
}
export function startGame(options: WorldOptions, site: number) { setGame(newGame(options, site)); void autosave(); }
export const loadGame = loadAuto;
export function clearPick() { pickedFacility.value = null; buildMode.value = false; }

/** 상태를 바꾸는 조작. 이유가 돌아오면 화면 오른쪽 아래에 잠깐 보여 준다. */
export const notice = signal<{ id: number; text: string } | null>(null);
let noticeId = 0;
export function act(job: (s: GameState, c: Colony) => string | null | void) {
  const problem = job(game!, colony());
  if (problem) notice.value = { id: ++noticeId, text: problem };
  rev.value++;
  return !problem;
}

let cached: { rev: number; report: MonthReport } | null = null;
/** 지금 상태로 다음 달 1일을 계산한 값. 화면의 월 변동과 가동률은 모두 이 값이다. */
export function report(): MonthReport {
  if (!cached || cached.rev !== rev.value) cached = { rev: rev.value, report: computeMonth(game!, colony()) };
  return cached.report;
}

export async function autosave() { if (game) saveFailed.value = !(await saveAuto(game)); }
let last = 0, debt = 0, savedYear = 0;
const { secondsPerDay, speeds, daysPerMonth, monthsPerYear } = RULES.time;
function frame(now: number) {
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  if (game && playing.value && screen.value === 'game' && !dialog.value && !game.over) {
    debt += dt * speeds[speed.value] / secondsPerDay;
    const lastLog = game.log.at(-1)?.id ?? 0, until = performance.now() + 25;
    let moved = false;
    while (debt >= 1) {
      debt--; moved = true;
      advanceDay(game);
      const fresh = game.log.filter((l) => l.id > lastLog);
      if (pauseOnWarning.value && fresh.some((l) => l.kind === 'bad' || l.text.startsWith('다음 달'))) { playing.value = false; debt = 0; break; }
      if (performance.now() > until) { debt = Math.min(debt, 1); break; }
    }
    if (moved) rev.value++;
    const year = Math.floor(game.day / daysPerMonth / monthsPerYear);
    if (year !== savedYear) { savedYear = year; void autosave(); }
  }
  requestAnimationFrame(frame);
}
export function startLoop() {
  requestAnimationFrame((t) => { last = t; frame(t); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) void autosave(); });
}
