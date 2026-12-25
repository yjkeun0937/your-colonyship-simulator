import { START, emptyStock, entries, facilityDef } from './data';
import { settleLabor } from './missions';
import { homeBody, placeProblem, surfaceOf, tileValue } from './world';
import { layer } from '../world/generator.js';
import type { Colony, GameState, LogKind, WorldOptions } from './types';

export const SAVE_VERSION = 1;
export function addLog(state: GameState, kind: LogKind, text: string, colonyId?: number, tile?: number) {
  state.log.push({ id: state.nextId++, day: state.day, kind, text, colonyId, tile });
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
export function newGame(options: WorldOptions, site = recommendSite(options)): GameState {
  const body = homeBody(options), s = surfaceOf(options, body.id);
  const state: GameState = {
    version: SAVE_VERSION, world: options, startYear: START.startYear, day: 0, colonies: [], missions: [], heat: {}, sleepers: START.sleepers,
    deaths: 0, log: [], nextId: 1, rng: (options.seed ?? 7) >>> 0, over: false,
  };
  const colony: Colony = {
    id: state.nextId++, name: `${body.name} 첫 거점`, bodyId: body.id, facilities: [], stock: emptyStock(), people: START.people, peopleGrowth: 0,
    drones: { active: START.drones, stored: 0, growth: 0 }, androids: { active: START.androids, stored: 0, growth: 0 },
    reserve: {}, wasteHeat: 0, upkeep: { drone: 1, android: 1 }, shortages: {}, forecast: [], history: [],
  };
  const put = (type: string, tile: number) => colony.facilities.push({ id: state.nextId++, type, tile, idle: false, demolishing: false, paid: { ...facilityDef(type).cost } });
  put('base', site);
  for (const [r, v] of entries(START.stock)) colony.stock[r] = v;
  // 시작 시설은 가까운 빈 땅 가운데 효율이 높은 곳에 놓는다
  for (const type of START.facilities) {
    const def = facilityDef(type), seen = new Set([site]);
    let edge = [site], place = -1;
    while (place < 0 && edge.length) {
      edge = edge.flatMap((x) => [0, 1, 2, 3, 4, 5].map((k) => s.ring[x * 6 + k])).filter((j) => j >= 0 && !seen.has(j) && !!seen.add(j));
      const free = edge.filter((j) => !colony.facilities.some((f) => f.tile === j) && !placeProblem(s, j, def));
      if (free.length) place = free.reduce((a, b) => (def.tile && tileValue(s, b, def.tile) > tileValue(s, a, def.tile) ? b : a));
    }
    if (place >= 0) put(type, place);
  }
  state.colonies.push(colony);
  settleLabor(state, colony);
  addLog(state, 'info', `${body.name}에 거점 기지를 세움`, colony.id, site);
  return state;
}
