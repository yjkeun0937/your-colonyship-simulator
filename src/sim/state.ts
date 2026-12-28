import { RULES, START, clamp, emptyStock, entries, facilityDef } from './data';
import { abandonProblem, settleLabor } from './missions';
import { inRange, shipCells, siteOf } from './site';
import { arriveExplored, baseWidth, bodyOf, reveal, scanDays, stageOf } from './explore';
import { homeBody, surfaceOf } from './world';
import { countOf, gradeOf, isMachine, loadTiles, powerOf, recommended, supplies, type Load, type Rush } from './departure';
import { distances, hash32, layer } from '../world';
import { noCrew } from './labor';
import { neighbours } from './stars';
import { newPolicies } from './policy';
import { newSociety, startMorale } from './society';
import { newResearch, openTier } from './research';
import type { Amounts, Colony, Facility, GameOptions, GameState, LogEntry, LogKind, Topic, Why, WorldOptions } from './types';

export const SAVE_VERSION = 10;
export function addLog(state: GameState, kind: LogKind, text: string, colonyId?: number, tile?: number, stop: Topic | boolean = false, why?: Why): LogEntry {
  const entry: LogEntry = { id: state.nextId++, day: state.day, kind, text, colonyId, tile, ...(stop ? { stop: stop === true ? 'event' as const : stop } : {}), ...(why ? { why } : {}) };
  state.log.push(entry);
  if (state.log.length > 400) state.log.splice(0, state.log.length - 400);
  return entry;
}
export function random(state: GameState): number {
  state.rng = (state.rng + 0x6d2b79f5) >>> 0;
  let t = state.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
/** 가까운 칸들의 농업, 물, 광석, 태양광이 고르게 좋은 평평한 땅을 추천한다 */
export function recommendSite(state: GameState, bodyId = state.bodyId): number {
  const s = surfaceOf(state, bodyId);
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
    const area = near(i).filter((j) => !s.water[j] && s.cover[j] !== 'lavaSea');
    if (area.length < 24 || s.cover[i] === 'lavaSea') continue;
    const v = maps.reduce((a, m) => { const top = area.map((j) => m[j] || 0).sort((x, y) => y - x).slice(0, 5); return a + Math.sqrt(top.reduce((x, y) => x + y, 0)); }, 0) + area.length / 40;
    if (v > score) { score = v; best = i; }
  }
  return best >= 0 ? best : s.land.find((i) => s.cover[i] !== 'lavaSea') ?? 0;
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
const emptyColony = (state: GameState, kind: Colony['kind'], name: string, bodyId = state.bodyId): Colony => ({
  id: state.nextId++, kind, name, bodyId, facilities: [], stock: emptyStock(), people: 0, peopleGrowth: 0,
  drones: { active: 0, stored: 0, growth: 0 }, androids: { active: 0, stored: 0, growth: 0 },
  reserve: {}, wasteHeat: 0, upkeep: { drone: 1, android: 1 }, shortages: {}, forecast: [], alerts: {}, autoThaw: 0, history: [], morale: startMorale(false), losses: [],
});
/** 항성계까지의 거리(광년) */
export function distanceOf(options: WorldOptions): number {
  const { keiron, min, max } = START.distance;
  return options.preset ? keiron : Math.round((min + (max - min) * ((hash32(options.seed ?? 0, 'distance') >>> 0) / 4294967296)) * 10) / 10;
}
export const arrivalYear = (options: WorldOptions, departure: string) => Number(departure) + Math.floor(distanceOf(options) / START.years[departure].speed);
/** 개척선이 항성계에 도착한 직후 (3.2, 8.6). 짐은 연도별 추천 적재로 정해져 있다. arriving이면 머무를 궤도를 고를 때까지 기다린다 (13.22) */
export function newGame(options: WorldOptions, departure = '2070', shipName = '개척선', arriving = false, rules: Partial<GameOptions> = {}, trip: { load?: Load; rush?: Rush; crew?: boolean; probes?: boolean } = {}): GameState {
  const body = homeBody(options), year = START.years[departure], load = trip.load ?? recommended(departure), rush = trip.rush ?? 0, sum = supplies(departure, load);
  const state: GameState = {
    options: { fatal: true, shuffle: false, ...rules }, policy: newPolicies(), society: newSociety(options.seed ?? 7, !!rush), link: null, research: newResearch(departure), modifiers: [], rev: 0, coming: [], cards: {}, milestones: [], boarded: countOf(load, 'sleep') * facilityDef('sleep').podRoom!, voyage: null, hidden: [], rush, grade: gradeOf(options, departure, rush, load).index,
    version: SAVE_VERSION, world: options, bodyId: body.id, departure, shipName, startYear: arrivalYear(options, departure), day: 0, colonies: [], missions: [], ships: [], shipCount: 0, debris: {}, heat: {}, arriving: true, explored: {}, megas: [], beams: [], swarm: 0, stars: neighbours(options), watch: [], farProbes: [], arks: [],
    deaths: 0, accident: year.accident, log: [], nextId: 1, rng: (options.seed ?? 7) >>> 0, over: false, luck: 0, record: { people: 0, energy: 0, colonies: 0, disasters: 0, ships: 0 },
  };
  const ship = emptyColony(state, 'ship', shipName);
  ship.hull = { steps: 0, removed: [], added: [], power: powerOf(departure, countOf(load, 'sleep')) };
  ship.morale = startMorale(!!rush);
  const mine = new Set(loadTiles(departure));
  shipCells(departure).forEach((cell, tile) => {
    const type = mine.has(tile) ? load[tile]?.type : cell.first;
    if (!type) return;
    if (isMachine(type)) { ship[type].stored += START.load[type]; return; }
    const f = makeFacility(state, type, tile, facilityDef(type).cost), def = facilityDef(type);
    if (mine.has(tile) && !def.pool && !f.pods) f.brought = true;
    if (f.pods) f.pods.full = def.podRoom!;
    if (!def.unique && openTier(state, f.type, true) > 1) f.tier = openTier(state, f.type, true);
    f.idle = !def.unique && !def.fixed && !def.pool && !f.pods; // 설치해 온 시설은 쉬는 상태로 도착한다
    ship.facilities.push(f);
  });
  for (const part of [sum.basic, sum.extra]) for (const [r, v] of entries(part)) ship.stock[r] += v;
  if (trip.crew) wakeCrew(ship);
  state.colonies.push(ship);
  settleLabor(state, ship);
  arriveExplored(state, trip.probes !== false);
  if (!arriving) chooseOrbit(state, body.id);
  return state;
}
/** 승무원을 깨운 채 도착한다 (3.1) */
function wakeCrew(ship: Colony) {
  let left = START.crew * 100;
  ship.people = START.crew;
  for (const f of ship.facilities) if (f.pods && left) { const n = Math.min(left, f.pods.full); f.pods.full -= n; f.pods.empty += n; left -= n; }
}
export function orbitProblem(state: GameState, id: string): string | null {
  const b = bodyOf(state, id);
  return !state.arriving ? '이미 머무를 궤도를 정함' : b.kind !== 'planet' && b.kind !== 'moon' ? '소행성 궤도에는 머물 수 없음' : null;
}
/** 머무를 궤도를 정한다. 한 번 정하면 바꿀 수 없고, 그 천체의 궤도 탐사는 탐사선 없이 저절로 시작된다 */
export function chooseOrbit(state: GameState, id: string): string | null {
  const why = orbitProblem(state, id), b = bodyOf(state, id), ship = state.colonies[0];
  if (why) return why;
  state.arriving = false; state.bodyId = ship.bodyId = id;
  addLog(state, 'info', `${ship.name}이 ${b.name} 궤도에 머묾`, ship.id);
  if (stageOf(state, id) < 2) state.missions.push({ id: state.nextId++, kind: 'survey', how: 'scan', colonyId: ship.id, target: id, tile: null, radius: 0, width: baseWidth(state.departure), legs: [['조사', scanDays(b)]], at: 0, days: 0, status: 'active', progress: 0, invest: 1, paid: {}, paidUp: true, crew: noCrew(), missing: [] });
  return null;
}
/** 거점 기지나 우주 거점의 통제 모듈이 완공되어 새 거점이 생긴다 */
export function foundColony(state: GameState, tile: number, paid: Amounts, body = state.bodyId, where: 'surface' | 'orbit' = 'surface'): Colony {
  const orbit = where === 'orbit', c = emptyColony(state, where, `${bodyOf(state, body).name} ${orbit ? '우주 거점' : '거점'}`, body);
  if (orbit) c.rings = 1;
  c.facilities.push(makeFacility(state, orbit ? 'control' : 'base', tile, paid));
  state.colonies.push(c); state.home ??= body;
  if (orbit) return c;
  reveal(state, c.bodyId, distances(surfaceOf(state, c.bodyId), [tile], RULES.explore.baseRadius).keys(), c.id);
  return c;
}
/** 거점 버리기 (4.6). 해마다 오르는 파손 확률은 버리는 순간 정한다 */
export function abandonColony(state: GameState, colony: Colony): string | null {
  const why = abandonProblem(state, colony);
  if (why) return why;
  const { body } = siteOf(state, colony), orbit = colony.kind === 'orbit', B = RULES.space.abandon, A = RULES.abandon, air = body.atm !== 'none' && body.atm !== 'suit';
  const far = air ? [0, 1] : A.distance.find((x) => body.flux >= x.flux)!.rate;
  const rate = orbit ? B.rate * 100 : inRange(A.day, random(state)) + inRange(far, random(state)) + inRange(A.atmosphere[body.atm], random(state));
  state.missions = state.missions.filter((m) => m.colonyId !== colony.id);
  for (const f of colony.facilities) f.demolishing = false;
  for (const m of [colony.drones, colony.androids]) { m.stored += m.active; m.active = 0; }
  colony.abandoned = { day: state.day, rate: rate / 100, ...(orbit ? { fall: state.day + Math.round(inRange(B.decay, random(state)) * RULES.time.daysPerMonth) } : {}) };
  colony.alerts = {}; colony.shortages = {}; colony.forecast = []; colony.wasteHeat = 0; colony.autoThaw = 0;
  addLog(state, 'warn', `${colony.name}을 버림`, colony.id);
  return null;
}
/** 버린 우주 거점이 궤도에서 떨어진다 (4.5). 대기가 엷으면 잔해가 지표의 빈 타일 하나를 막는다 */
export function fallStations(state: GameState) {
  for (const c of [...state.colonies]) {
    if (!c.abandoned?.fall || state.day < c.abandoned.fall || state.missions.some((m) => m.kind === 'expedition' && m.to === c.id)) continue;
    const b = bodyOf(state, c.bodyId), hits = b.cols > 0 && (b.atm === 'none' || b.atm === 'suit');
    let tile: number | undefined;
    if (hits) {
      const s = surfaceOf(state, b.id), used = new Set(state.colonies.filter((x) => x.kind === 'surface' && x.bodyId === b.id).flatMap((x) => x.facilities.map((f) => f.tile))), free = s.land.filter((i) => !used.has(i) && !state.debris[b.id]?.includes(i));
      tile = free[Math.floor(random(state) * free.length)];
      if (tile !== undefined) state.debris[b.id] = [...state.debris[b.id] ?? [], tile];
    }
    state.colonies = state.colonies.filter((x) => x !== c);
    state.missions = state.missions.filter((m) => m.colonyId !== c.id);
    delete state.heat[`o${c.id}`];
    addLog(state, 'warn', hits ? `버려진 ${c.name}이 지표에 추락해 타일 하나가 막힘` : `버려진 ${c.name}이 대기에서 타 버림`, state.colonies.find((x) => x.kind === 'surface' && x.bodyId === b.id)?.id, tile, true);
  }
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
