import { RULES, clamp, entries, facilityDef, resource, scale } from './data';
import { storageCaps } from './economy';
import { assignLabor, crewOf, fullSupply } from './labor';
import { addLog, random } from './state';
import { buildCost, colonySurface, placeProblem } from './world';
import type { Amounts, Colony, Crew, GameState, Mission, ResourceId } from './types';

const C = RULES.construction, T = RULES.thaw;
const DAYS = RULES.time.daysPerMonth;
const noCrew = (): Crew => ({ drone: 0, android: 0, human: 0 });
const crewSize = (c: Crew) => c.drone + c.android + c.human;
export const colonyOf = (state: GameState, id: number) => state.colonies.find((c) => c.id === id)!;

export function missionCrew(m: Mission) { return m.kind === 'thaw' ? 0 : facilityDef(m.type).crew * m.invest; }
/** 기간 = 기준 기간 × (기준 ÷ 투입)^0.63 (4.6) */
export function buildDays(type: string, invest: number) { return facilityDef(type).days / invest ** C.investPower; }
export function missionDays(m: Mission) {
  if (m.kind === 'thaw') return T.months * DAYS;
  return buildDays(m.type, m.invest) * (m.kind === 'demolish' ? C.demolishTime : 1);
}
export const thawCost = (people: number): Amounts => scale(T.perUnitMonth, T.months * people / 100);
export function missionCost(state: GameState, m: Mission): Amounts {
  if (m.kind === 'demolish') return {};
  if (m.kind === 'thaw') return thawCost(m.people);
  return buildCost(colonySurface(state, colonyOf(state, m.colonyId)), m.tile, facilityDef(m.type));
}
/** 미션이 건드리지 못하는 양 (4.6 보호량) */
export function reserveOf(colony: Colony, r: ResourceId): number {
  const own = colony.reserve[r];
  if (own !== undefined) return own;
  const months = (RULES.economy.reserveMonths as Amounts)[r] ?? 0;
  return months * ((RULES.people.consume as Amounts)[r] ?? 0) * colony.people;
}
/** 진행 중인 공사의 일손을 배치 순서대로 다시 뽑는다. 시설이 먼저 가져가고 남은 일손만 쓴다. */
function planCrews(state: GameState, colony: Colony) {
  const { spare } = assignLabor(colony, fullSupply(colony)), crews = new Map<Mission, Crew>();
  for (const k of ['drone', 'android', 'human'] as const) spare[k] = Math.floor(spare[k] + 1e-9);
  for (const m of state.missions) {
    if (m.colonyId !== colony.id || m.status !== 'active' || !missionCrew(m)) continue;
    const crew = takeCrew(spare, missionCrew(m));
    if (!crew) return null;
    crews.set(m, crew);
  }
  return { crews, spare };
}
/** 시설과 공사에 배치되지 않은 관리력. 보관 중인 기계도 바로 켤 수 있어 함께 센다. */
export const spareLabor = (state: GameState, colony: Colony): Crew => planCrews(state, colony)?.spare ?? noCrew();
/** 일손을 다시 배치하고, 할 일이 없는 드론·안드로이드는 보관해 유지비를 아낀다 */
export function settleLabor(state: GameState, colony: Colony) {
  const plan = planCrews(state, colony);
  if (plan) for (const [m, crew] of plan.crews) m.crew = crew;
  const crew = crewOf(state.missions, colony.id), all = fullSupply(colony);
  const { used } = assignLabor(colony, { drone: Math.max(0, all.drone - crew.drone), android: Math.max(0, all.android - crew.android), human: Math.max(0, all.human - crew.human) });
  for (const [m, k] of [[colony.drones, 'drone'], [colony.androids, 'android']] as const) {
    m.active = Math.min(all[k], Math.ceil(used[k] - 1e-9) + crew[k]);
    m.stored = all[k] - m.active;
  }
}
function takeCrew(spare: Crew, n: number): Crew | null {
  if (crewSize(spare) < n) return null;
  const crew = noCrew();
  for (const k of RULES.labor.order as (keyof Crew)[]) { crew[k] = Math.min(spare[k], n); n -= crew[k]; spare[k] -= crew[k]; }
  return crew;
}
function missingFor(state: GameState, colony: Colony, m: Mission, cost: Amounts, spare: Crew): string[] {
  const out: string[] = [];
  if (!m.paidUp) {
    const caps = storageCaps(colony);
    for (const [r, v] of entries(cost)) {
      const keep = reserveOf(colony, r), lack = v + keep - colony.stock[r];
      if (v + keep > caps[r]) out.push(`${resource[r].name} 저장 상한 부족`);
      else if (lack > 1e-6) out.push(`${resource[r].name} ${Math.ceil(lack).toLocaleString()}`);
    }
  }
  const lack = missionCrew(m) - crewSize(spare);
  if (lack > 0) out.push(`관리력 ${lack}`);
  if (m.kind === 'thaw' && state.sleepers < m.people) out.push('동면 인원');
  return out;
}

type Draft<K> = K extends Mission ? Omit<K, 'id' | 'status' | 'progress' | 'paid' | 'paidUp' | 'crew' | 'missing'> : never;
function add(state: GameState, m: Draft<Mission>) {
  const mission = { ...m, id: state.nextId++, status: 'waiting', progress: 0, paid: {}, paidUp: false, crew: noCrew(), missing: [] } as Mission;
  state.missions.push(mission);
  startWaiting(state, m.colonyId);
}
export function tileProblem(state: GameState, colony: Colony, tile: number, type: string): string | null {
  const def = facilityDef(type);
  if (colony.facilities.some((f) => f.tile === tile)) return '이미 시설이 있는 타일';
  if (state.missions.some((m) => m.colonyId === colony.id && m.kind === 'build' && m.tile === tile)) return '이미 공사가 등록된 타일';
  if (def.unique) return '거점마다 하나만 지을 수 있음';
  return placeProblem(colonySurface(state, colony), tile, def);
}
/** 지금 등록하면 바로 시작하지 못하는 이유. 비어 있으면 바로 시작한다. */
export function buildMissing(state: GameState, colony: Colony, tile: number, type: string, invest: number): string[] {
  const m: Mission = { kind: 'build', colonyId: colony.id, type, tile, invest, id: 0, status: 'waiting', progress: 0, paid: {}, paidUp: false, crew: noCrew(), missing: [] };
  return missingFor(state, colony, m, missionCost(state, m), spareLabor(state, colony));
}
/** 건설 등록. 자원이나 관리력이 모자라면 대기가 된다. 지을 수 없으면 이유를 돌려준다. */
export function orderBuild(state: GameState, colony: Colony, tile: number, type: string, invest = 1): string | null {
  const problem = tileProblem(state, colony, tile, type);
  if (problem) return problem;
  add(state, { kind: 'build', colonyId: colony.id, type, tile, invest: clamp(Math.round(invest), 1, C.investMax) });
  return null;
}
export function orderDemolish(state: GameState, colony: Colony, facilityId: number): string | null {
  const f = colony.facilities.find((x) => x.id === facilityId);
  if (!f || facilityDef(f.type).unique) return '철거할 수 없는 시설';
  if (state.missions.some((m) => m.kind === 'demolish' && m.facilityId === facilityId)) return '이미 철거를 등록함';
  add(state, { kind: 'demolish', colonyId: colony.id, facilityId, type: f.type, tile: f.tile, invest: 1 });
  return null;
}
export function orderThaw(state: GameState, colony: Colony, people: number): string | null {
  const pending = state.missions.reduce((a, m) => a + (m.kind === 'thaw' && m.status === 'waiting' ? m.people : 0), 0);
  people = Math.min(people, state.sleepers - pending);
  if (people <= 0) return '깨울 동면 인원이 없음';
  add(state, { kind: 'thaw', colonyId: colony.id, people, invest: 1 });
  return null;
}

/** 대기 미션을 우선순위대로 살펴 시작할 수 있는 것부터 시작한다 */
export function startWaiting(state: GameState, colonyId: number) {
  const colony = colonyOf(state, colonyId);
  settleLabor(state, colony);
  const list = state.missions.filter((m) => m.colonyId === colonyId && m.status === 'waiting');
  if (!list.length) return;
  let spare = spareLabor(state, colony);
  for (const m of list) {
    const cost = missionCost(state, m);
    m.missing = missingFor(state, colony, m, cost, spare);
    if (m.missing.length) continue;
    m.crew = takeCrew(spare, missionCrew(m))!;
    if (!m.paidUp) {
      for (const [r, v] of entries(cost)) colony.stock[r] -= v;
      m.paid = cost; m.paidUp = true;
      if (m.kind === 'thaw') state.sleepers -= m.people;
    }
    m.status = 'active';
    if (m.kind === 'demolish') {
      colony.facilities.find((f) => f.id === m.facilityId)!.demolishing = true;
      trimStock(state, colony, '저장 상한이 내려가');
      spare = spareLabor(state, colony);
    }
  }
  settleLabor(state, colony);
}
/** 비축이 상한을 넘으면 넘친 몫을 버리고 알린다 */
function trimStock(state: GameState, colony: Colony, why: string) {
  const caps = storageCaps(colony), lost: string[] = [];
  for (const [r, v] of entries(colony.stock)) if (v > caps[r] + 0.5) { lost.push(`${resource[r].name} ${Math.round(v - caps[r]).toLocaleString()}`); colony.stock[r] = caps[r]; }
  if (lost.length) addLog(state, 'warn', `${why} 버림: ${lost.join(', ')}`, colony.id);
}
function receive(state: GameState, colony: Colony, a: Amounts, why: string) {
  for (const [r, v] of entries(a)) colony.stock[r] += v;
  trimStock(state, colony, why);
}
export const cancelRefund = (m: Mission): Amounts => (m.kind === 'build' ? scale(m.paid, 1 - m.progress * C.cancelLoss) : {});
export const demolishRefund = (paid: Amounts): Amounts => scale(paid, C.demolishRefund);
export function canCancel(m: Mission) { return m.kind !== 'thaw' || m.status === 'waiting'; }
export function cancelMission(state: GameState, id: number) {
  const m = state.missions.find((x) => x.id === id);
  if (!m || !canCancel(m)) return;
  const colony = colonyOf(state, m.colonyId);
  state.missions = state.missions.filter((x) => x !== m);
  if (m.paidUp) receive(state, colony, cancelRefund(m), '저장 상한을 넘어');
  if (m.kind === 'demolish') { const f = colony.facilities.find((x) => x.id === m.facilityId); if (f) f.demolishing = false; }
  startWaiting(state, colony.id);
}
export function pauseMission(state: GameState, id: number) {
  const m = state.missions.find((x) => x.id === id);
  if (!m || m.kind === 'thaw') return;
  if (m.status === 'active') { m.status = 'paused'; m.crew = noCrew(); } else if (m.status === 'paused') m.status = 'waiting';
  startWaiting(state, m.colonyId);
}
export function moveToTop(state: GameState, id: number) {
  const i = state.missions.findIndex((x) => x.id === id);
  if (i < 0) return;
  const [m] = state.missions.splice(i, 1);
  state.missions.unshift(m);
  startWaiting(state, m.colonyId);
}
/** 투입 관리력 바꾸기. 늘릴 관리력이 없으면 이유를 돌려준다. */
export function setInvest(state: GameState, id: number, invest: number): string | null {
  const m = state.missions.find((x) => x.id === id);
  if (!m || m.kind === 'thaw') return null;
  if (m.status === 'active') {
    const spare = spareLabor(state, colonyOf(state, m.colonyId));
    if (crewSize(spare) + missionCrew(m) < facilityDef(m.type).crew * invest) return '남는 관리력이 모자람';
  }
  m.invest = invest;
  startWaiting(state, m.colonyId);
  return null;
}
export function setIdle(state: GameState, colony: Colony, facilityId: number, idle: boolean) {
  const f = colony.facilities.find((x) => x.id === facilityId);
  if (!f || facilityDef(f.type).unique) return;
  f.idle = idle;
  if (idle) trimStock(state, colony, '저장 상한이 내려가');
  startWaiting(state, colony.id);
}
/** 하루 진행: 공사 진척, 완료 처리, 대기 미션 시작 */
export function missionsDay(state: GameState) {
  const done: Mission[] = [];
  for (const colony of state.colonies) {
    const tied = crewOf(state.missions, colony.id).human;
    const human = tied ? Math.min(1, colony.people / tied) : 1;
    for (const m of state.missions) {
      if (m.colonyId !== colony.id || m.status !== 'active') continue;
      const n = missionCrew(m);
      const speed = n ? (m.crew.drone * colony.upkeep.drone + m.crew.android * colony.upkeep.android + m.crew.human * human) / n : 1;
      m.progress += speed / missionDays(m);
      if (m.progress >= 1 - 1e-9) done.push(m);
    }
  }
  if (done.length) state.missions = state.missions.filter((m) => !done.includes(m));
  for (const m of done) {
    const colony = colonyOf(state, m.colonyId);
    if (m.kind === 'build') {
      colony.facilities.push({ id: state.nextId++, type: m.type, tile: m.tile, idle: false, demolishing: false, paid: m.paid });
      addLog(state, 'good', `${facilityDef(m.type).name} 완공`, colony.id, m.tile);
    } else if (m.kind === 'demolish') {
      const f = colony.facilities.find((x) => x.id === m.facilityId)!;
      colony.facilities = colony.facilities.filter((x) => x !== f);
      receive(state, colony, demolishRefund(f.paid), '저장 상한을 넘어');
      addLog(state, 'info', `${facilityDef(m.type).name} 철거 완료`, colony.id, m.tile);
    } else {
      let lost = 0;
      for (let i = 0; i < m.people; i++) if (random(state) < T.accident) lost++;
      state.deaths += lost;
      colony.peopleGrowth += (m.people - lost) / 100;
      settleGrowth(state, colony);
      addLog(state, lost ? 'warn' : 'good', `${(m.people - lost).toLocaleString()}명이 깨어남${lost ? `, ${lost}명은 깨어나지 못함` : ''}`, colony.id);
    }
  }
  for (const c of state.colonies) startWaiting(state, c.id);
}
/** 차오름 값이 1을 넘으면 단위가 늘고 −1이 되면 줄어든다 (8.5) */
export function settleGrowth(state: GameState, colony: Colony) {
  const up = Math.floor(colony.peopleGrowth + 1e-9);
  if (up >= 1) { colony.people += up; colony.peopleGrowth -= up; }
  while (colony.peopleGrowth <= -1 && colony.people > 0) { colony.people--; colony.peopleGrowth++; state.deaths += 100; }
  if (colony.people === 0 && colony.peopleGrowth < 0) colony.peopleGrowth = 0;
  for (const m of [colony.drones, colony.androids]) { const n = Math.floor(m.growth + 1e-9); if (n > 0) { m.active += n; m.growth -= n; } }
}

