import { signal } from '@preact/signals';
import { countOf, loadTiles, putProblem, recommended, type Load, type Luck, type Rush, type Trip } from '../sim/departure';
import { SCORE } from '../sim/data';
import type { WorldOptions } from '../sim/types';

/** 새 게임을 정하는 동안의 값. 적재는 연도마다 따로 기억한다 (3.2 마지막 적재 불러오기) */
export const newSeed = () => 1 + Math.floor(Math.random() * 999999);
/** 항성계에서 미리 보여 주는 것: 모두, 거주 영역 행성의 유무만, 아무것도 */
export type Secret = 'open' | 'zone' | 'hidden';
export const world = signal<WorldOptions>({ preset: 'keiron' });
export const secret = signal<Secret>('open');
export const departure = signal('2070');
export const shipName = signal('개척선');
export const rush = signal<Rush>(0);
export const luck = signal<Luck>('normal');
export const crew = signal(false);
export const fatal = signal(true);
export const confirmBack = signal(false);
export const shuffled = signal(false);
/** 점수가 나오는 해 (도착 뒤 몇 년). 0이면 없음 */
export const goal = signal(SCORE.years);

const KEY = 'colonyship.load', read = <T,>(key: string, or: T): T => { try { return JSON.parse(localStorage.getItem(key) ?? '') as T; } catch { return or; } };
const write = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* 저장할 수 없는 환경이면 이번 판에서만 쓴다 */ } };
/** 저장해 둔 적재가 지금 규칙에 맞는지 */
function valid(year: string, l: Load | null | undefined): l is Load {
  if (!l || typeof l !== 'object') return false;
  try { const tiles = loadTiles(year); return Object.keys(l).every((i) => tiles.includes(Number(i)) && !putProblem(year, l, Number(i), l[Number(i)].type)) && putProblem(year, { ...l }, tiles[0], 'sleep') === null || countOf(l, 'sleep') > 0; } catch { return false; }
}
const lastLoad = (year: string): Load => { const l = read<Record<string, Load>>(KEY, {})[year]; return valid(year, l) ? l : recommended(year); };
const loads = new Map<string, Load>();
export const load = signal<Load>(recommended('2070'));
export function pickYear(year: string) { departure.value = year; load.value = loads.get(year) ?? lastLoad(year); }
export function setLoad(next: Load) { load.value = next; loads.set(departure.value, next); write(KEY, { ...read(KEY, {}), [departure.value]: next }); }
/** 이름 붙인 적재 (13.20) */
export interface Named { name: string; year: string; load: Load }
export const named = signal<Named[]>(read<Named[]>(`${KEY}s`, []));
export function keepLoad(name: string) { named.value = [...named.value.filter((x) => x.name !== name || x.year !== departure.value), { name, year: departure.value, load: load.value }]; write(`${KEY}s`, named.value); }
export function dropLoad(n: Named) { named.value = named.value.filter((x) => x !== n); write(`${KEY}s`, named.value); }
export const trip = (): Trip => ({ world: world.value, departure: departure.value, shipName: shipName.value.trim() || '개척선', load: load.value, rush: rush.value, luck: luck.value, crew: crew.value, veil: secret.value !== 'open', rules: { fatal: fatal.value, confirm: confirmBack.value, goal: goal.value, shuffle: shuffled.value } });
export const beginTrip = () => { pickYear(departure.value); };
