import { FEATURES, METRICS, TYPES, clamp, distances, drawBonus, featureChance, hasLife, hash32, isHidden, layer, richVein, rng, type Body, type FeatureId, type Surface } from '../world';
import { RULES, entries } from './data';
import { factor } from './effects';
import { remember } from './society';
import { study } from './research';
import { controlFactor, inSpace, liftSpeed } from './site';
import { addLog, random } from './state';
import { bodyIn, legsOf, probeDays, probeFuel } from './travel';
import type { Amounts, Colony, Explored, FacilityDef, Found, GameState, SurveyHow, SurveyMission, WorldOptions } from './types';
import { getWorld, rawSurface, surfaceOf } from './world';

/** 탐사와 정보 공개 (5.13, 5.15) */
const X = RULES.explore, DAYS = RULES.time.daysPerMonth;
export const bodiesOf = (state: { world: WorldOptions }) => getWorld(state.world).system.bodies.filter((b) => b.kind !== 'belt');
export const bodyOf = (state: { world: WorldOptions }, id: string) => bodyIn(getWorld(state.world).system, id);
export const exploredOf = (state: GameState, id: string): Explored => state.explored[id];
export const stageOf = (state: GameState, id: string) => state.explored[id].stage;
const tileSets = new WeakMap<number[], { n: number; set: Set<number> }>();
export function surveyedTiles(state: GameState, id: string): Set<number> {
  const list = state.explored[id].tiles;
  let m = tileSets.get(list);
  if (!m || m.n !== list.length) tileSets.set(list, m = { n: list.length, set: new Set(list) });
  return m.set;
}
export const isSurveyed = (state: GameState, id: string, tile: number) => surveyedTiles(state, id).has(tile);
/** 지상 조사를 마친 비율. 표면이 없거나 소행성이면 2단계가 끝 */
export const surveyedShare = (state: GameState, b: Body) => (b.cols ? state.explored[b.id].tiles.length / (b.cols * b.rows) : 0);

// ───────────────────────── 효율의 범위
/** 그 천체에서 범위의 폭 = 기본 폭 × 대기 보정 × 중력 보정 */
export function rangeWidth(state: GameState, b: Body) {
  const base = state.explored[b.id].width, air = X.air[b.atm], gravity = clamp(Math.cbrt(b.gravity), X.gravity[0], X.gravity[1]);
  return { base, air, gravity, width: base * air * gravity };
}
const VAGUE = new Set(['ore', 'rare', 'water', 'volatile', 'carbon']);
const BONUS: Partial<Record<FeatureId, string>> = { volcano: 'geo', geyser: 'geo', windgap: 'wind', cliff: 'wind', delta: 'farm', oasis: 'farm', channel: 'tide' };
/** 지상 조사를 하지 않은 타일의 효율 범위. 정확히 아는 값이면 null */
export function rangeOf(state: GameState, s: Surface, tile: number, metric: string, v: number): [number, number] | null {
  const f = s.feature[tile], id = s.body.id;
  if (v <= 0 || !VAGUE.has(metric) && !(f && BONUS[f] === metric) || isSurveyed(state, id, tile)) return null;
  // 참값이 범위의 어디에 놓이는지는 타일마다 seed로 정한다
  const { width } = rangeWidth(state, s.body), u = hash32(s.body.seed, 'range', metric, tile) / 4294967296, low = v / (1 + width) ** u;
  return [low, low * (1 + width)];
}

// ───────────────────────── 이상 징후와 발견 후보
export type AnomalyKind = '방사선' | '중력' | '수분';
export interface Anomaly { tile: number; kind: AnomalyKind; real: boolean }
interface Candidate { kind: 'aquifer' | 'vein' | 'cavern' | 'life'; tiles: number[]; roll: number; chance: number; bonus: number[] }
interface Secrets { anomalies: Anomaly[]; tiles: Candidate[]; rich: { metric: string; roll: number }; crust: number }
const SIGN: Partial<Record<FeatureId, AnomalyKind>> = { uranium: '방사선', cavern: '중력', fault: '중력', geode: '중력', aquifer: '수분', subocean: '수분' };
export const ANOMALY: Record<AnomalyKind, { icon: string; name: string; note: string }> = {
  방사선: { icon: '☢', name: '방사선 이상', note: '우라늄 광맥이 있을 수 있습니다.' }, 중력: { icon: '◎', name: '중력 이상', note: '지하 공동, 단층대, 거대 정동이 있을 수 있습니다.' },
  수분: { icon: '💧', name: '수분 징후', note: '지하의 물이 있을 수 있습니다.' },
};
const secretMemo = new WeakMap<Body, Secrets>();
/** 천체마다 seed로 정해 둔 이상 징후 구역과 발견 후보. 불러오기로 바꿀 수 없다 */
export function secretsOf(options: WorldOptions, id: string): Secrets {
  const b = bodyIn(getWorld(options).system, id);
  let out = secretMemo.get(b);
  if (out) return out;
  const r = rng(b.seed, 'secrets'), T = TYPES[b.type], anomalies: Anomaly[] = [], tiles: Candidate[] = [];
  const metrics = b.type === 'gas' ? ['volatile', 'fusion'] : Object.entries({ water: T.water, ore: T.ore, rare: T.rare, volatile: T.vol, carbon: T.carbon, fusion: b.atm === 'none' ? T.fusion : 0 }).filter(([, v]) => v && v >= 0.1).map(([k]) => k);
  const rich = { metric: metrics[Math.floor(r() * metrics.length)], roll: r() }, crust = r();
  if (b.cols && b.kind !== 'asteroid') {
    const s = rawSurface(options, id), n = s.h <= 14 ? X.anomalies.small : s.h <= 30 ? X.anomalies.mid : X.anomalies.large, R = X.anomalies.radius;
    const hidden = s.land.filter((i) => SIGN[s.feature[i]!]).map((i) => [i, FEATURES[s.feature[i]!].bonus ? s.bonus[i] : 0.3 * r()]).sort((a, c) => c[1] - a[1]);
    const near = (i: number, limit: number) => [...distances(s, [i], limit).keys()].filter((j) => !s.water[j] && s.cover[j] !== 'lavaSea');
    const fakes = Array.from({ length: n }, () => r() < X.anomalies.false), clear = (i: number) => { const d = distances(s, [i], R * 2); return !anomalies.some((a) => d.has(a.tile)); };
    let next = 0;
    for (const fake of fakes) {
      if (fake) {
        const kinds = (['방사선', '중력', '수분'] as const).filter((k) => b.type !== 'frozen' || k === '수분');
        for (let k = 0; k < 20; k++) { const at = s.land[Math.floor(r() * s.land.length)], kind = kinds[Math.floor(r() * kinds.length)]; if (clear(at) && !near(at, R).some((i) => SIGN[s.feature[i]!] === kind)) { anomalies.push({ tile: at, kind, real: false }); break; } }
      } else {
        while (next < hidden.length) {
          const i = hidden[next++][0], spots = near(i, R), at = spots[Math.floor(r() * spots.length)];
          if (clear(at)) { anomalies.push({ tile: at, kind: SIGN[s.feature[i]!]!, real: true }); break; }
        }
      }
    }
    // 발견 후보는 이상 징후 구역 안, 헛징후 구역 먼저
    const zones = [...anomalies].sort((a, c) => Number(a.real) - Number(c.real)), rocky = b.type !== 'frozen', F = X.finds;
    const place = (kind: Candidate['kind'], chance: number, size: number, draw: () => number) => {
      const roll = r(), zone = zones.length ? near(zones[tiles.length % zones.length].tile, R) : s.land, free = zone.filter((i) => !s.feature[i]), pool = free.length ? free : zone, at = pool[Math.floor(r() * pool.length)];
      const list = [at, ...near(at, 1).filter((i) => i !== at && !s.feature[i])].slice(0, size);
      tiles.push({ kind, tiles: list, roll, chance, bonus: list.map(draw) });
    };
    if (s.land.length) {
      place('aquifer', F.aquifer, 1 + Math.floor(r() * 3), () => drawBonus(r, FEATURES.aquifer.bonus!) ?? 0.3);
      if (rocky) { place('vein', F.vein, 1, () => richVein(r)); place('cavern', F.cavern, 1, () => 0); }
      const life = (F.life as Record<string, number>)[b.type];
      if (life && !hasLife(b)) place('life', life, 1, () => F.lifeResearch);
    }
  }
  secretMemo.set(b, out = { anomalies, tiles, rich, crust });
  return out;
}
/** 지도에 보일 이상 징후: 2단계부터, 구역을 모두 조사하면 사라진다 */
export function anomaliesOf(state: GameState, id: string): Anomaly[] {
  if (stageOf(state, id) < 2) return [];
  const known = surveyedTiles(state, id), s = rawSurface(state.world, id);
  return secretsOf(state.world, id).anomalies.filter((a) => [...distances(s, [a.tile], X.anomalies.radius).keys()].some((i) => !known.has(i)));
}
export const FOUND: Record<Found['kind'], { icon: string; name: string }> = {
  rich: { icon: '💎', name: '특이 광상' }, aquifer: { icon: '💧', name: '지하 대수층' }, vein: { icon: '☢', name: '노다지 광맥' }, cavern: { icon: '🕳', name: '용암 동굴' },
  unstable: { icon: '⚠', name: '지각 불안정' }, stable: { icon: '🪨', name: '지각 안정' }, life: { icon: '🧬', name: '생명 흔적' },
};
export function foundText(b: Body, f: Found): string {
  if (f.kind === 'rich') return `${b.name}의 ${METRICS[f.metric!].name} 효율이 ${Math.round((X.finds.richBonus - 1) * 100)}% 오름`;
  if (f.kind === 'aquifer') return `${b.atm === 'none' ? '지하 얼음' : '지하 대수층'} ${f.tiles!.length}칸`;
  if (f.kind === 'vein') return `효율 ${Math.round(f.bonus![0] * 100)}%의 우라늄 광맥`;
  return { cavern: '거주구를 두기 좋은 땅속 공간', unstable: '지진과 분화가 두 배로 자주 일어남', stable: '지진과 분화가 절반으로 줄어듦', life: '연구소를 지으면 연구가 크게 늘어나는 타일' }[f.kind];
}
function judgeBody(state: GameState, b: Body): Found[] {
  const e = state.explored[b.id], secret = secretsOf(state.world, b.id), out: Found[] = [];
  if (e.judged) return out;
  e.judged = true;
  if (secret.rich.metric && secret.rich.roll < X.finds.rich) out.push({ kind: 'rich', metric: secret.rich.metric });
  if (b.cols && b.kind !== 'asteroid') { if (secret.crust < X.finds.unstable) out.push({ kind: 'unstable' }); else if (secret.crust > 1 - X.finds.stable) out.push({ kind: 'stable' }); }
  return out;
}
/** 칸을 3단계로 공개하고 그 자리의 발견을 판정한다. 새로 밝힌 칸 수를 돌려준다 */
export function reveal(state: GameState, id: string, tiles: Iterable<number>, colonyId?: number): number {
  const e = state.explored[id], b = bodyOf(state, id), known = surveyedTiles(state, id), before = new Set(known), fresh = [...tiles].filter((i) => !known.has(i));
  if (!fresh.length) return 0;
  e.tiles = [...e.tiles, ...fresh];
  const opened = new Set(fresh), out = judgeBody(state, b);
  for (const c of secretsOf(state.world, id).tiles) {
    if (!opened.has(c.tiles[0]) || c.roll >= c.chance * factor(state, 'survey.find')) continue;
    // 이미 조사한 칸은 바뀌지 않는다
    const list = c.tiles.map((t, k) => [t, c.bonus[k]]).filter(([t]) => !before.has(t));
    out.push({ kind: c.kind, tiles: list.map((x) => x[0]), bonus: list.map((x) => x[1]) });
  }
  announce(state, b, out, colonyId);
  return fresh.length;
}
function announce(state: GameState, b: Body, list: Found[], colonyId?: number) {
  const e = state.explored[b.id];
  if (list.length) e.found = [...e.found, ...list];
  if (list.length && state.colonies.length) study(state, 'space', RULES.research.explore.found * list.length);
  if (list.length) state.society.year.finds++;
  if (list.some((f) => f.kind === 'life') && !state.society.seen.includes('life')) { state.society.seen.push('life'); remember(state, 'life'); }
  for (const f of list) {
    const l = addLog(state, f.kind === 'unstable' ? 'warn' : 'good', `발견! ${b.name}: ${FOUND[f.kind].name}. ${foundText(b, f)}`, colonyId, undefined, true);
    if (f.kind === 'life') l.sound = 'none';
  }
}
export const LIFE_WORDS = '놀랍게도,';
/** 궤도 탐사를 마침 (2단계). 소행성은 특이 지형이 없어 3단계까지 끝난 것으로 본다 */
export function finishOrbit(state: GameState, id: string, width: number, colonyId?: number) {
  const e = state.explored[id], b = bodyOf(state, id), first = e.stage < 1;
  e.stage = 2; e.width = Math.min(e.width, width);
  if (first && hasLife(b)) addLog(state, 'good', `${LIFE_WORDS} ${b.name}에서 생명체를 직접 확인하였습니다.`, colonyId, undefined, true).sound = 'none';
  if (b.kind === 'asteroid') reveal(state, id, Array.from({ length: b.cols * b.rows }, (_, i) => i), colonyId);
  else if (b.type === 'gas') announce(state, b, judgeBody(state, b), colonyId);
}

// ───────────────────────── 도착 때의 정보 (3.3)
/** 항해 중 추가 탐사선을 보낼 순서: 거주 영역 행성, 그 위성, 거주 영역에 가까운 암석 행성, 나머지 위성 */
export function probeOrder(options: WorldOptions): Body[] {
  const { bodies, hz } = getWorld(options).system, home = bodies.find((b) => b.inHz), all = bodies.filter((b) => b.kind !== 'belt' && b.type !== 'gas');
  const rank = (b: Body) => (b === home ? 0 : home && b.parent === home.id ? 1 : b.kind === 'planet' && b.gravity <= 1.5 ? 2 : b.kind === 'moon' ? 3 : 4);
  return all.map((b, i) => ({ b, k: rank(b), d: Math.abs(Math.log(b.au / hz)), i })).sort((a, c) => a.k - c.k || a.d - c.d || a.i - c.i).map((x) => x.b);
}
export const baseWidth = (departure: string) => X.widths[(X.widthStart as Record<string, number>)[departure]];
/** 스쳐 지나간 탐사선(1단계)과 추가 탐사선(2단계)의 결과 */
export function arriveExplored(state: GameState, send = true) {
  const width = baseWidth(state.departure), all = bodiesOf(state), home = all.find((b) => b.inHz), roll = random(state);
  for (const b of all) state.explored[b.id] = { stage: 1, width, tiles: [], found: [] };
  let sum = 0;
  const missed = X.missed.find(([p]) => roll < (sum += p))?.[1] ?? 0, risky = all.filter((b) => b !== home && (!home || b.parent !== home.id));
  for (let i = 0; i < missed && risky.length; i++) state.explored[risky.splice(Math.floor(random(state) * risky.length), 1)[0].id].stage = 0;
  if (!send) return;
  const probes = (X.voyageProbes as Record<string, number>)[state.departure];
  for (const b of probeOrder(state.world).filter((x) => stageOf(state, x.id) === 1).slice(0, probes)) finishOrbit(state, b.id, width);
}

// ───────────────────────── 탐사 미션
const sizeMonths = (b: Body) => { const [r0, r1] = X.scan.rows, [m0, m1] = X.scan.months; return m0 + (m1 - m0) * clamp((b.rows - r0) / (r1 - r0), 0, 1); };
export const scanDays = (b: Body) => (b.type === 'gas' ? X.scan.gas * DAYS : Math.round(sizeMonths(b) * X.air[b.atm] * DAYS));
/** 지금 이 천체에 할 수 있는 탐사 (13.16): 2단계 전이면 궤도 탐사, 뒤면 지표 거점의 현지 조사나 착륙 탐사선 */
export function howFor(state: GameState, id: string): SurveyHow | null {
  const b = bodyOf(state, id);
  if (stageOf(state, id) < 2) return 'orbiter';
  if (!b.cols || state.explored[id].tiles.length >= b.cols * b.rows) return null;
  return landOn(state, id) ? 'field' : 'lander';
}
const landOn = (state: GameState, id: string) => state.colonies.find((c) => c.kind === 'surface' && c.bodyId === id && !c.abandoned);
/** 탐사선은 가장 빨리 닿는 개척선이나 우주 거점에서 떠난다 */
function spaceFrom(state: GameState, id: string): Colony {
  const sys = getWorld(state.world).system, days = (c: Colony) => (c.bodyId === id ? 0 : probeDays(sys, bodyIn(sys, c.bodyId), bodyIn(sys, id)));
  return state.colonies.filter((c) => inSpace(c) && !c.abandoned).reduce((a, c) => (days(c) < days(a) ? c : a));
}
export const surveyFrom = (state: GameState, how: SurveyHow, id: string): Colony => (how === 'field' ? landOn(state, id)! : spaceFrom(state, id));
export interface SurveyPlan { how: SurveyHow; cost: Amounts; legs: [string, number][]; fuel: ReturnType<typeof probeFuel>; dv: [string, number][]; days: number; result: number; radius: number; tiles: number[]; fresh: number; distance: number }
export function planSurvey(state: GameState, how: SurveyHow, id: string, tile: number | null, base = surveyFrom(state, how, id)): SurveyPlan {
  const sys = getWorld(state.world).system, b = bodyIn(sys, id), from = bodyIn(sys, base.bodyId), hard = b.atm === 'hostile' ? X.hostileCost : 1, land = how === 'lander';
  const dv = how === 'orbiter' || land ? legsOf(sys, from, b, land ? liftSpeed(b) * (b.atm === 'none' ? 1 : RULES.shuttle.aerobrake) : 0) : [], fuel = probeFuel(dv, controlFactor(state, from.id));
  const legs: [string, number][] = [];
  let cost: Amounts = {}, radius = 0, tiles: number[] = [], distance = 0;
  if (tile !== null && b.cols && (land || how === 'field')) { radius = X[land ? 'lander' : 'field'].radius; tiles = [...distances(surfaceOf(state, id), [tile], radius).keys()]; }
  if (how === 'orbiter' || land) {
    cost = { ...Object.fromEntries(entries(X[land ? 'lander' : 'orbiter'].cost).map(([r, v]) => [r, Math.ceil(v * (land ? hard : 1) * factor(state, 'survey.cost'))])), propellant: Math.ceil(fuel.amount * factor(state, 'survey.cost')) };
    legs.push(['탐사선 조립', X.assembly], ['이동', from.id === id ? 1 : probeDays(sys, from, b)], ['조사', land ? X.lander.months * DAYS : scanDays(b)]);
  } else if (how === 'field') {
    cost = { parts: X.field.cost.parts * hard };
    const home = landOn(state, id)?.facilities.find((f) => f.type === 'base')?.tile;
    distance = tile === null || home === undefined ? 0 : distances(surfaceOf(state, id), [home], 200).get(tile) ?? 0;
    const go = Math.max(1, Math.ceil(distance / X.field.speed));
    legs.push(['가는 길', go], ['조사', X.field.months * DAYS], ['돌아오는 길', go]);
  } else legs.push(['조사', scanDays(b)]);
  const known = surveyedTiles(state, id), days = legs.reduce((a, [, d]) => a + d, 0);
  return { how, cost, legs, fuel, dv, days, result: how === 'field' ? days - legs[2][1] : days, radius, tiles, fresh: tiles.filter((i) => !known.has(i)).length, distance };
}
export function surveyProblem(state: GameState, how: SurveyHow | null, id: string, tile: number | null): string | null {
  if (!how) return '더 조사할 것이 없음';
  if (state.arriving) return '머무를 궤도를 먼저 정해야 함';
  const same = state.missions.filter((m): m is SurveyMission => m.kind === 'survey' && m.target === id);
  if (how === 'orbiter' || how === 'scan') return stageOf(state, id) >= 2 ? '이미 궤도 탐사를 마침' : same.length ? '이미 조사하고 있음' : null;
  if (stageOf(state, id) < 2) return '궤도 탐사를 먼저 마쳐야 함';
  if (tile === null) return '지도에서 조사할 중심 타일을 골라야 함';
  if (how === 'field' && !landOn(state, id)) return '이 천체에 지표 거점이 없음';
  return planSurvey(state, how, id, tile).fresh ? null : '이미 모두 조사한 곳';
}
/** 조사가 시작되는 날에 굴리는 사건 (5.15). 탐사선을 잃으면 true */
export function rollEvents(state: GameState, m: SurveyMission): boolean {
  const E = X.events, b = bodyOf(state, m.target), leg = m.legs[m.at], from = m.colonyId;
  const hit = (p: number) => random(state) < p, span = (r: number[]) => r[0] + (r[1] - r[0]) * random(state);
  if (m.how !== 'scan' && m.how !== 'field' && hit(E.lost)) { addLog(state, 'bad', `${b.name} 탐사선과 연락이 끊김`, from); return true; }
  const k = hit(E.longer) ? 1 + span(E.longerBy) : hit(E.shorter / (1 - E.longer)) ? E.shorterBy : 1;
  if (k !== 1) { const days = Math.max(1, Math.round(leg[1] * k)); addLog(state, k > 1 ? 'warn' : 'good', `${b.name} 조사 기간이 ${Math.abs(days - leg[1])}일 ${k > 1 ? '늘어남' : '줄어듦'}`, from); leg[1] = days; }
  if (m.how === 'lander' && hit(E.broken)) { m.radius--; addLog(state, 'warn', `${b.name} 착륙 탐사선의 장비가 고장 나 조사 반경이 ${m.radius}칸으로 줄어듦`, from); }
  if (m.how === 'field' && hit(E.droneLoss)) { const lost = span(E.droneLossBy); state.colonies.find((c) => c.id === from)!.drones.growth -= lost; addLog(state, 'warn', `${b.name} 현지 조사 중 드론 일부를 잃음 (${lost.toFixed(2)}단위)`, from); }
  return false;
}
/** 탐사 미션의 하루. 끝났으면 true */
export function surveyDay(state: GameState, m: SurveyMission): boolean {
  const surveying = () => m.legs[m.at][0] === '조사', b = bodyOf(state, m.target);
  if (!m.days && surveying() && rollEvents(state, m)) return true;
  m.days++;
  const all = m.legs.reduce((a, [, d]) => a + d, 0), past = m.legs.slice(0, m.at).reduce((a, [, d]) => a + d, 0) + m.days;
  m.progress = Math.min(1, past / all);
  if (m.days < m.legs[m.at][1]) return false;
  if (surveying()) {
    if (m.how === 'scan' || m.how === 'orbiter') { finishOrbit(state, m.target, m.width, m.colonyId); study(state, 'space', RULES.research.explore.orbit); addLog(state, 'good', `${b.name} 궤도 탐사를 마침. ${b.cols ? '타일 지도가 공개됨' : '대기와 자원을 확인함'}`, m.colonyId, undefined, 'work'); }
    else { const n = reveal(state, m.target, distances(surfaceOf(state, m.target), [m.tile!], m.radius).keys(), m.colonyId); study(state, 'space', RULES.research.explore.ground); addLog(state, 'good', `${b.name} 지상 조사를 마침. ${n}칸을 새로 밝힘`, m.colonyId, m.target === state.bodyId ? m.tile! : undefined); }
  }
  m.at++; m.days = 0;
  return m.at >= m.legs.length;
}

// ───────────────────────── 지상 조사를 하지 않은 땅에 짓기
/** 나올 수 있는 가장 큰 건설비 증가율. 2단계에서 보이는 조건만 보므로 숨은 지형을 알려 주지 않는다 */
export function groundReserve(state: GameState, id: string, tile: number, def: FacilityDef): number {
  const s = surfaceOf(state, id), G = X.ground;
  if (s.water[tile] || s.feature[tile] || isSurveyed(state, id, tile)) return 0;
  return Math.max(featureChance(s, 'permafrost', tile) ? G.permafrost : 0, def.crew >= 2 && featureChance(s, 'fault', tile) ? G.fault : 0);
}
/** 숨은 공사 지연 = 지반 지연 + 숨은 지형 지연. 타일마다 정해져 있다 */
export function groundDelay(state: GameState, id: string, tile: number, def: FacilityDef): { share: number; why: string } {
  const s = rawSurface(state.world, id), G = X.ground, roll = hash32(s.body.seed, 'ground', tile) / 4294967296, f = s.feature[tile], why: string[] = [];
  if (s.water[tile]) return { share: 0, why: '' };
  let share = 0, sum = 0;
  for (const [p, v] of G.delays) if (roll < (sum += p)) { share += v; why.push('무른 지반'); break; }
  if (f === 'permafrost' || f === 'fault' && def.crew >= 2) { share += G[f]; why.push(FEATURES[f].name); }
  return { share, why: why.join(', ') };
}

/** 추천 순서와 표에 쓰는 천체의 평균 효율 (2단계부터) */
export function averageOf(state: GameState, id: string, metric: string): number {
  const s = surfaceOf(state, id), v = layer(s, metric);
  let sum = 0, n = 0;
  for (const i of s.land) if (!Number.isNaN(v[i])) { sum += v[i]; n++; }
  return n ? sum / n : 0;
}
export { isHidden };
