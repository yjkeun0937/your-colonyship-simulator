import { RULES, clamp, entries, facilityDef, resource, scale } from './data';
import { storageCaps } from './economy';
import { assignLabor, crewOf, crewSize, fullSupply, noCrew } from './labor';
import { addLog, binomial } from './state';
import { costAt, isShip, nameIn, shipCells, shipSteps, siteOf } from './site';
import { addGoods, cancelHaul, haulCost, haulDay, haulMissing, startHaul } from './transport';
import type { Amounts, Colony, Crew, DismantleMission, Facility, GameState, LocalMission, Mission, ResourceId } from './types';

const C = RULES.construction, T = RULES.thaw;
const DAYS = RULES.time.daysPerMonth;
export const colonyOf = (state: GameState, id: number) => state.colonies.find((c) => c.id === id)!;

/** 일손을 묶어 두고 투입량과 일시 중지를 바꿀 수 있는, 거점 안의 공사 */
export const isLocal = (m: Mission): m is LocalMission => m.kind !== 'thaw' && m.kind !== 'transport' && m.kind !== 'expedition';
export const sleepersOf = (c: Colony) => c.facilities.reduce((a, f) => a + (f.pods?.full ?? 0), 0);
export const podRoom = (c: Colony) => c.facilities.reduce((a, f) => a + (f.pods && !f.demolishing && !f.broken ? facilityDef(f.type).podRoom! - f.pods.full - f.pods.empty : 0), 0);
export const standardCrew = (m: LocalMission) => (m.kind !== 'dismantle' ? facilityDef(m.type).crew : m.step ? RULES.ship.dismantleCrew : 1);
export function missionCrew(m: Mission) { return isLocal(m) ? standardCrew(m) * m.invest : 0; }
/** 기간 = 기준 기간 × (기준 ÷ 투입)^0.63 (4.6) */
export function buildDays(type: string, invest: number) { return facilityDef(type).days / invest ** C.investPower; }
export function missionDays(m: Mission) {
  if (m.kind === 'thaw') return T.months * DAYS;
  if (m.kind === 'transport' || m.kind === 'expedition') return Infinity;
  if (m.kind === 'dismantle') return m.tiles.length * RULES.ship.dismantleDays / m.invest ** C.investPower;
  return buildDays(m.type, m.invest) * { build: 1, demolish: C.demolishTime, move: 1 + C.demolishTime, repair: C.repairTime }[m.kind];
}
export const thawCost = (people: number): Amounts => scale(T.perUnitMonth, T.months * people / 100);
export function missionCost(state: GameState, m: Mission): Amounts {
  if (m.kind === 'demolish' || m.kind === 'dismantle') return {};
  if (m.kind === 'thaw') return thawCost(m.people);
  if (m.kind === 'transport' || m.kind === 'expedition') return haulCost(m);
  const cost = costAt(siteOf(state, colonyOf(state, m.colonyId)), m.tile, facilityDef(m.type));
  return m.kind === 'build' ? cost : Object.fromEntries(entries(cost).map(([r, v]) => [r, Math.ceil(v * (m.kind === 'move' ? C.relocateCost : C.repairCost))]));
}
/** 미션이 건드리지 못하는 양 (4.6 보호량) */
export function reserveOf(state: GameState, colony: Colony, r: ResourceId): number {
  const own = colony.reserve[r];
  if (own !== undefined) return own;
  const months = (RULES.economy.reserveMonths as Amounts)[r] ?? 0;
  return months * ((RULES.people.consume as Amounts)[r] ?? 0) * colony.people * (r === 'goods' ? siteOf(state, colony).env : 1);
}
/** 진행 중인 공사의 일손을 배치 순서대로 다시 뽑는다. 시설이 먼저 가져가고 남은 일손만 쓴다. */
function planCrews(state: GameState, colony: Colony) {
  const { spare } = assignLabor(colony, fullSupply(colony)), crews = new Map<Mission, Crew>();
  for (const k of ['ai', 'drone', 'android', 'human'] as const) spare[k] = Math.floor(spare[k] + 1e-9);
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
  const { used } = assignLabor(colony, { ai: Math.max(0, all.ai - crew.ai), drone: Math.max(0, all.drone - crew.drone), android: Math.max(0, all.android - crew.android), human: Math.max(0, all.human - crew.human) });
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
    const caps = storageCaps(state, colony);
    for (const [r, v] of entries(cost)) {
      const keep = reserveOf(state, colony, r), lack = v + keep - colony.stock[r];
      if (v + keep > caps[r]) out.push(`${resource[r].name} 저장 상한 부족`);
      else if (lack > 1e-6) out.push(`${resource[r].name} ${Math.ceil(lack).toLocaleString()}`);
    }
  }
  const lack = missionCrew(m) - crewSize(spare);
  if (lack > 0) out.push(`관리력 ${lack}`);
  if (m.kind === 'thaw' && sleepersOf(colony) < m.people) out.push('동면 인원');
  if (m.kind === 'dismantle' && m.step && colony.hull!.steps < m.step - 1) out.push(`${m.step - 1}단계 해체`);
  return out;
}

type Draft<K> = K extends Mission ? Omit<K, 'id' | 'status' | 'progress' | 'paid' | 'paidUp' | 'crew' | 'missing'> : never;
function add(state: GameState, m: Draft<Mission>) {
  const mission = { ...m, id: state.nextId++, status: 'waiting', progress: 0, paid: {}, paidUp: false, crew: noCrew(), missing: [] } as Mission;
  state.missions.push(mission);
  startWaiting(state, m.colonyId);
}
/** 시설이 있거나 공사가 맡아 둔 타일. colony가 null이면 아직 거점이 없는 지표 */
export function tileTaken(state: GameState, colony: Colony | null, tile: number): boolean {
  if (colony?.facilities.some((f) => f.tile === tile)) return true;
  return state.missions.some((m) => ((m.kind === 'build' || m.kind === 'move') && m.colonyId === colony?.id && m.tile === tile)
    || (m.kind === 'expedition' && !(colony && isShip(colony)) && m.items.some((x) => x.tile === tile && !x.done)));
}
export function tileProblem(state: GameState, colony: Colony, tile: number, type: string): string | null {
  const def = facilityDef(type);
  if (colony.facilities.some((f) => f.tile === tile)) return '이미 시설이 있는 타일';
  if (tileTaken(state, colony, tile)) return '이미 공사가 등록된 타일';
  if (def.unique) return '거점마다 하나만 지을 수 있음';
  return siteOf(state, colony).problem(tile, def);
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
  const why = facilityBusy(state, f);
  if (why) return why;
  add(state, { kind: 'demolish', colonyId: colony.id, facilityId, type: f.type, tile: f.tile, invest: 1 });
  return null;
}
/** 철거, 옮겨 짓기, 복구를 새로 걸 수 없는 이유 */
export function facilityBusy(state: GameState, f: Facility): string | null {
  if (f.pods?.full) return '찬 포드가 있어 철거하거나 옮길 수 없음';
  return state.missions.some((m) => (m.kind === 'demolish' || m.kind === 'move' || m.kind === 'repair') && m.facilityId === f.id) ? '이미 공사가 등록된 시설' : null;
}
export function orderMove(state: GameState, colony: Colony, facilityId: number, tile: number): string | null {
  const f = colony.facilities.find((x) => x.id === facilityId);
  if (!f || facilityDef(f.type).unique) return '옮길 수 없는 시설';
  const why = facilityBusy(state, f) ?? (f.broken ? '파손된 시설은 먼저 복구해야 함' : tileProblem(state, colony, tile, f.type));
  if (why) return why;
  add(state, { kind: 'move', colonyId: colony.id, facilityId, type: f.type, from: f.tile, tile, invest: 1 });
  return null;
}
export function orderRepair(state: GameState, colony: Colony, facilityId: number): string | null {
  const f = colony.facilities.find((x) => x.id === facilityId);
  if (!f?.broken) return '파손되지 않은 시설';
  if (state.missions.some((m) => (m.kind === 'demolish' || m.kind === 'repair') && m.facilityId === f.id)) return '이미 공사가 등록된 시설';
  add(state, { kind: 'repair', colonyId: colony.id, facilityId, type: f.type, tile: f.tile, invest: 1 });
  return null;
}
export const dismantleRefund = (state: GameState, tiles: number[]): Amounts => {
  const out: Amounts = {}, cells = shipCells(state.departure);
  for (const i of tiles) for (const [r, v] of entries((RULES.ship.recover as Record<string, Amounts>)[cells[i].kind])) out[r] = (out[r] ?? 0) + v;
  return out;
};
/** 개척선 해체. step은 단계 번호, 둘레 방어벽 한 칸이면 칸 번호를 tile로 준다 (4.6) */
export function orderDismantle(state: GameState, ship: Colony, step: number, tile?: number): string | null {
  const cells = shipCells(state.departure), works = state.missions.filter((m): m is DismantleMission => m.kind === 'dismantle');
  if (step) {
    if (step > shipSteps(state.departure) || step <= ship.hull!.steps) return '없는 해체 단계';
    if (works.some((m) => m.step === step)) return '이미 등록한 해체 단계';
    if (step > 1 && ship.hull!.steps < step - 1 && !works.some((m) => m.step === step - 1)) return `${step - 1}단계를 먼저 해체해야 함`;
  } else if (tile === undefined || cells[tile]?.kind !== 'shield' || cells[tile].step || ship.hull!.removed.includes(tile)) return '하나씩 뗄 수 있는 것은 둘레 방어벽뿐';
  else if (works.some((m) => m.tiles.includes(tile))) return '이미 등록한 칸';
  add(state, { kind: 'dismantle', colonyId: ship.id, step, tiles: step ? cells.flatMap((c, i) => (c.step === step ? [i] : [])) : [tile!], invest: 1 });
  return null;
}
/** 빈 포드를 해체해 자재를 돌려받는다 (8.6) */
export function scrapPods(state: GameState, colony: Colony, f: Facility) {
  if (!f.pods?.empty) return;
  const back = scale(RULES.pods.scrap, f.pods.empty / 100);
  f.pods.empty = 0;
  addGoods(state, colony, back, '저장 상한을 넘어');
  startWaiting(state, colony.id);
}
/** 거점 버리기 조건 (4.6) */
export function abandonProblem(state: GameState, colony: Colony): string | null {
  if (isShip(colony)) return '개척선은 버릴 수 없음';
  if (colony.people || sleepersOf(colony)) return '사람이 남아 있음. 먼저 모두 옮겨야 함';
  if (state.missions.some((m) => m.colonyId === colony.id && m.kind === 'thaw')) return '해동 중인 사람이 있음';
  return state.missions.some((m) => (m.kind === 'transport' || m.kind === 'expedition') && (m.to === colony.id || m.colonyId === colony.id)) ? '이 거점을 오가는 미션이 있음' : null;
}
export function orderThaw(state: GameState, colony: Colony, people: number): string | null {
  const pending = state.missions.reduce((a, m) => a + (m.kind === 'thaw' && m.colonyId === colony.id && m.status === 'waiting' ? m.people : 0), 0);
  people = Math.min(people, sleepersOf(colony) - pending);
  if (people <= 0) return '깨울 동면 인원이 없음';
  add(state, { kind: 'thaw', colonyId: colony.id, people, invest: 1 });
  return null;
}

/** 대기 미션을 우선순위대로 살펴 시작할 수 있는 것부터 시작한다 */
export function startWaiting(state: GameState, colonyId: number) {
  const colony = colonyOf(state, colonyId);
  if (colony.abandoned) return;
  settleLabor(state, colony);
  const list = state.missions.filter((m) => m.colonyId === colonyId && m.status === 'waiting');
  if (!list.length) return;
  let spare = spareLabor(state, colony);
  for (const m of list) {
    if (m.kind === 'transport' || m.kind === 'expedition') {
      m.missing = haulMissing(state, m);
      if (!m.missing.length) { startHaul(state, m); spare = spareLabor(state, colony); }
      continue;
    }
    const cost = missionCost(state, m);
    m.missing = missingFor(state, colony, m, cost, spare);
    if (m.missing.length) continue;
    m.crew = takeCrew(spare, missionCrew(m))!;
    if (!m.paidUp) {
      for (const [r, v] of entries(cost)) colony.stock[r] -= v;
      m.paid = cost; m.paidUp = true;
      if (m.kind === 'thaw') {
        let n = m.people; // 찬 포드가 적게 남은 시설부터 비운다
        for (const f of colony.facilities.filter((x) => x.pods?.full).sort((a, b) => a.pods!.full - b.pods!.full)) { const x = Math.min(n, f.pods!.full); f.pods!.full -= x; f.pods!.empty += x; n -= x; }
      }
    }
    m.status = 'active';
    if (m.kind === 'demolish' || m.kind === 'move') {
      colony.facilities.find((f) => f.id === m.facilityId)!.demolishing = true;
      trimStock(state, colony, '저장 상한이 내려가');
      spare = spareLabor(state, colony);
    }
  }
  settleLabor(state, colony);
}
/** 비축이 상한을 넘으면 넘친 몫을 버리고 알린다 */
function trimStock(state: GameState, colony: Colony, why: string) {
  addGoods(state, colony, {}, why);
}
export const cancelRefund = (m: Mission): Amounts => (m.kind === 'build' || m.kind === 'move' || m.kind === 'repair' ? scale(m.paid, 1 - m.progress * C.cancelLoss) : {});
export const demolishRefund = (f: Facility): Amounts => scale(f.paid, f.broken ? C.brokenRefund : C.demolishRefund);
export function canCancel(m: Mission) { return m.kind !== 'thaw' || m.status === 'waiting'; }
export function cancelMission(state: GameState, id: number) {
  const m = state.missions.find((x) => x.id === id);
  if (!m || !canCancel(m)) return;
  const colony = colonyOf(state, m.colonyId);
  if ((m.kind === 'transport' || m.kind === 'expedition') && m.status !== 'waiting') { cancelHaul(state, m); startWaiting(state, colony.id); return; }
  state.missions = state.missions.filter((x) => x !== m);
  if (m.paidUp) addGoods(state, colony, cancelRefund(m), '저장 상한을 넘어');
  if (m.kind === 'demolish' || m.kind === 'move') { const f = colony.facilities.find((x) => x.id === m.facilityId); if (f) f.demolishing = false; }
  startWaiting(state, colony.id);
}
export function pauseMission(state: GameState, id: number) {
  const m = state.missions.find((x) => x.id === id);
  if (!m || !isLocal(m)) return;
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
  if (!m || !isLocal(m)) return null;
  if (m.status === 'active') {
    const spare = spareLabor(state, colonyOf(state, m.colonyId));
    if (crewSize(spare) + missionCrew(m) < standardCrew(m) * invest) return '남는 관리력이 모자람';
  }
  m.invest = invest;
  startWaiting(state, m.colonyId);
  return null;
}
export function setIdle(state: GameState, colony: Colony, facilityId: number, idle: boolean) {
  const f = colony.facilities.find((x) => x.id === facilityId);
  if (!f || facilityDef(f.type).unique || f.pods) return;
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
      if (m.colonyId !== colony.id || m.status !== 'active' || m.kind === 'transport' || m.kind === 'expedition') continue;
      const n = missionCrew(m);
      const speed = n ? (m.crew.ai + m.crew.drone * colony.upkeep.drone + m.crew.android * colony.upkeep.android + m.crew.human * human) / n : 1;
      m.progress += speed / missionDays(m);
      if (m.progress >= 1 - 1e-9) done.push(m);
    }
  }
  if (done.length) state.missions = state.missions.filter((m) => !done.includes(m));
  for (const m of done) {
    const colony = colonyOf(state, m.colonyId);
    if (m.kind === 'build') {
      colony.facilities.push({ id: state.nextId++, type: m.type, tile: m.tile, idle: false, demolishing: false, paid: m.paid, ...(facilityDef(m.type).podRoom ? { pods: { full: 0, empty: 0 } } : {}) });
      addLog(state, 'good', `${nameIn(colony, m.type)} 완공`, colony.id, m.tile);
    } else if (m.kind === 'move' || m.kind === 'repair') {
      const f = colony.facilities.find((x) => x.id === m.facilityId)!;
      f.tile = m.tile; f.demolishing = false; f.broken = false;
      addLog(state, 'good', `${nameIn(colony, m.type)} ${m.kind === 'move' ? '옮겨 짓기' : '복구'} 완료`, colony.id, m.tile);
    } else if (m.kind === 'dismantle') {
      const hull = colony.hull!, back = dismantleRefund(state, m.tiles);
      hull.removed.push(...m.tiles);
      if (m.step) hull.steps = m.step;
      addGoods(state, colony, back, '저장 상한을 넘어');
      addLog(state, 'good', m.step ? `개척선 ${m.step}단계 해체 완료` : '둘레 방어벽 한 칸을 뗌', colony.id);
    } else if (m.kind === 'demolish') {
      const f = colony.facilities.find((x) => x.id === m.facilityId)!;
      colony.facilities = colony.facilities.filter((x) => x !== f);
      addGoods(state, colony, demolishRefund(f), '저장 상한을 넘어');
      addLog(state, 'info', `${nameIn(colony, m.type)} 철거 완료`, colony.id, m.tile);
    } else if (m.kind === 'thaw') {
      const lost = binomial(state, m.people, state.accident);
      state.deaths += lost;
      colony.peopleGrowth += (m.people - lost) / 100;
      settleGrowth(state, colony);
      addLog(state, lost ? 'warn' : 'good', `${(m.people - lost).toLocaleString()}명이 깨어남${lost ? `, ${lost}명은 깨어나지 못함` : ''}`, colony.id);
    }
  }
  // 비축과 일손은 완공, 화물 도착, 매달 1일에만 달라지므로 그날에만 대기 미션을 살핀다
  if (haulDay(state) || done.length) for (const c of state.colonies) startWaiting(state, c.id);
}
/** 차오름 값이 1을 넘으면 단위가 늘고 −1이 되면 줄어든다 (8.5) */
export function settleGrowth(state: GameState, colony: Colony) {
  const up = Math.floor(colony.peopleGrowth + 1e-9);
  if (up >= 1) { colony.people += up; colony.peopleGrowth -= up; }
  while (colony.peopleGrowth <= -1 && colony.people > 0) { colony.people--; colony.peopleGrowth++; state.deaths += 100; }
  if (colony.people === 0 && colony.peopleGrowth < 0) colony.peopleGrowth = 0;
  for (const m of [colony.drones, colony.androids]) { const n = Math.floor(m.growth + 1e-9); if (n > 0) { m.active += n; m.growth -= n; } }
}

