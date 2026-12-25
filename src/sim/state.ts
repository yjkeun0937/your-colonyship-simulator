import { RULES, START, clamp, emptyStock, entries, facilityDef } from './data';
import { abandonProblem, settleLabor } from './missions';
import { inRange, shipCells, siteOf } from './site';
import { homeBody, surfaceOf } from './world';
import { hash32, layer } from '../world/generator.js';
import type { Amounts, Colony, Facility, GameState, LogKind, WorldOptions } from './types';

export const SAVE_VERSION = 2;
export function addLog(state: GameState, kind: LogKind, text: string, colonyId?: number, tile?: number, stop = false) {
  state.log.push({ id: state.nextId++, day: state.day, kind, text, colonyId, tile, ...(stop ? { stop } : {}) });
  if (state.log.length > 400) state.log.splice(0, state.log.length - 400);
}
export function random(state: GameState): number {
  state.rng = (state.rng + 0x6d2b79f5) >>> 0;
  let t = state.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
/** 가까운 칸들의 농업, 물, 광석, 태양광이 고르게 좋은 평평한 땅을 추천한다 */
export function recommendSite(options: WorldOptions): number {
  const s = surfaceOf(options, homeBody(options).id);
  const maps = ['farm', 'water', 'ore', 'solar', 'volatile'].map((k) => layer(s, k));
  const near = (i: number) => {
    const seen = new Set([i]);
    let edge = [i];
    for (let d = 0; d < 3; d++) edge = edge.flatMap((x) => [0, 1, 2, 3, 4, 5].map((k) => s.ring[x * 6 + k])).filter((j) => j >= 0 && !seen.has(j) && !!seen.add(j));
    return [...seen];
  };
  let best = -1, score = -Infinity;
  for (const i of s.land) {
    if (s.relief[i] !== 0) continue;
    const area = near(i).filter((j) => !s.water[j]);
    if (area.length < 24) continue;
    const v = maps.reduce((a, m) => { const top = area.map((j) => m[j] || 0).sort((x, y) => y - x).slice(0, 5); return a + Math.sqrt(top.reduce((x, y) => x + y, 0)); }, 0) + area.length / 40;
    if (v > score) { score = v; best = i; }
  }
  return best >= 0 ? best : s.land[0];
}
/** 확률 p인 일을 n번 굴린 결과. 수가 크면 정규 근사를 쓴다 */
export function binomial(state: GameState, n: number, p: number): number {
  if (n <= 0 || p <= 0) return 0;
  const mean = n * p;
  if (n < 50) { let k = 0; for (let i = 0; i < n; i++) if (random(state) < p) k++; return k; }
  if (mean < 30) { let k = 0, q = Math.exp(-mean), u = random(state); while (u > q && k < n) { u -= q; k++; q *= mean / k; } return k; }
  const z = Math.sqrt(-2 * Math.log(1 - random(state))) * Math.cos(2 * Math.PI * random(state));
  return clamp(Math.round(mean + z * Math.sqrt(mean * (1 - p))), 0, n);
}
export const makeFacility = (state: GameState, type: string, tile: number, paid: Amounts): Facility => ({ id: state.nextId++, type, tile, idle: false, demolishing: false, paid: { ...paid }, ...(facilityDef(type).podRoom ? { pods: { full: 0, empty: 0 } } : {}) });
const emptyColony = (state: GameState, kind: Colony['kind'], name: string): Colony => ({
  id: state.nextId++, kind, name, bodyId: state.bodyId, facilities: [], stock: emptyStock(), people: 0, peopleGrowth: 0,
  drones: { active: 0, stored: 0, growth: 0 }, androids: { active: 0, stored: 0, growth: 0 },
  reserve: {}, wasteHeat: 0, upkeep: { drone: 1, android: 1 }, shortages: {}, forecast: [], alerts: {}, autoThaw: 0, history: [],
});
/** 항성계까지의 거리(광년) */
export function distanceOf(options: WorldOptions): number {
  const { keiron, min, max } = START.distance;
  return options.preset ? keiron : Math.round((min + (max - min) * ((hash32(options.seed ?? 0, 'distance') >>> 0) / 4294967296)) * 10) / 10;
}
export const arrivalYear = (options: WorldOptions, departure: string) => Number(departure) + Math.floor(distanceOf(options) / START.years[departure].speed);
/** 개척선이 궤도에 도착한 직후 (3.2, 8.6). 짐은 연도별 추천 적재로 정해져 있다 */
export function newGame(options: WorldOptions, departure = '2070', shipName = '개척선'): GameState {
  const body = homeBody(options), year = START.years[departure];
  const state: GameState = {
    version: SAVE_VERSION, world: options, bodyId: body.id, departure, shipName, startYear: arrivalYear(options, departure), day: 0, colonies: [], missions: [], heat: {},
    deaths: 0, accident: year.accident, log: [], nextId: 1, rng: (options.seed ?? 7) >>> 0, over: false,
  };
  const ship = emptyColony(state, 'ship', shipName);
  ship.hull = { steps: 0, removed: [] };
  shipCells(departure).forEach((cell, tile) => {
    if (!cell.first) return;
    const f = makeFacility(state, cell.first, tile, facilityDef(cell.first).cost), def = facilityDef(cell.first);
    if (f.pods) f.pods.full = def.podRoom!;
    f.idle = !def.unique && !def.fixed && !def.pool && !f.pods; // 설치해 온 시설은 쉬는 상태로 도착한다
    ship.facilities.push(f);
  });
  for (const [r, v] of entries(year.stock)) ship.stock[r] = v;
  ship.drones.stored = year.drones; ship.androids.stored = year.androids;
  state.colonies.push(ship);
  settleLabor(state, ship);
  addLog(state, 'info', `${shipName}이 ${body.name} 궤도에 도착함`, ship.id);
  return state;
}
/** 거점 기지가 완공되어 새 거점이 생긴다 */
export function foundColony(state: GameState, tile: number, paid: Amounts): Colony {
  const c = emptyColony(state, 'surface', `${homeBody(state.world).name} 거점`);
  c.facilities.push(makeFacility(state, 'base', tile, paid));
  state.colonies.push(c);
  return c;
}
/** 거점 버리기 (4.6). 해마다 오르는 파손 확률은 버리는 순간 정한다 */
export function abandonColony(state: GameState, colony: Colony): string | null {
  const why = abandonProblem(state, colony);
  if (why) return why;
  const { body } = siteOf(state, colony), A = RULES.abandon, air = body.atm !== 'none' && body.atm !== 'suit';
  const far = air ? [0, 1] : A.distance.find((x) => body.flux >= x.flux)!.rate;
  const rate = inRange(A.day, random(state)) + inRange(far, random(state)) + inRange(A.atmosphere[body.atm], random(state));
  state.missions = state.missions.filter((m) => m.colonyId !== colony.id);
  for (const f of colony.facilities) f.demolishing = false;
  for (const m of [colony.drones, colony.androids]) { m.stored += m.active; m.active = 0; }
  colony.abandoned = { day: state.day, rate: rate / 100 };
  colony.alerts = {}; colony.shortages = {}; colony.forecast = []; colony.wasteHeat = 0; colony.autoThaw = 0;
  addLog(state, 'warn', `${colony.name}을 버림`, colony.id);
  return null;
}
/** 재건 미션이 도착한 날, 버려진 동안의 손실을 한꺼번에 굴린다 */
export function reopenColony(state: GameState, c: Colony) {
  if (!c.abandoned) return;
  const years = (state.day - c.abandoned.day) / 360, A = RULES.abandon, chance = Math.min(1, c.abandoned.rate * years);
  let broken = 0;
  for (const f of c.facilities) { f.idle = !facilityDef(f.type).unique && !f.pods; if (!f.broken && random(state) < chance) { f.broken = true; broken++; } }
  for (const [r, v] of entries(c.stock)) c.stock[r] = v * (1 - (r === 'food' || r === 'goods' ? A.foodLoss : A.stockLoss)) ** years;
  for (const m of [c.drones, c.androids]) m.stored = Math.round(m.stored * (1 - A.machineLoss) ** years);
  addLog(state, broken ? 'warn' : 'info', `${c.name}에 재건 인원이 도착함. 시설 ${c.facilities.length}개 가운데 ${broken}개가 파손됨`, c.id);
}
