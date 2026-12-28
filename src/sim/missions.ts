import { RULES, clamp, defOf, entries, facilityDef, resource, scale, topTier } from './data';
import { factor, medicalOf } from './effects';
import { meanMorale, milestone, mixMorale } from './society';
import { batchOf, launchCost } from './beam';
import { beginStage, finishStage, megaDay, megaDays, stageMissing } from './mega';
import { maxRings, shipProblem, tierProblem } from './research';
import { storageCaps } from './economy';
import { assignLabor, crewOf, crewSize, fullSupply, mightOf, noCrew, orderOf, running } from './labor';
import { addLog, binomial } from './state';
import { groundDelay, groundReserve, isSurveyed, planSurvey, reveal, surveyDay, surveyFrom, surveyProblem, baseWidth } from './explore';
import { costAt, framePlan, inSpace, isShip, nameIn, nextHullCells, portOf, shipCells, shipSteps, siteOf, surfaceSite } from './site';
import { scrapRefund, shipOf, yards } from './ships';
import { addGoods, cancelHaul, haulCost, haulDay, haulMissing, isHaul, emptyCargo, fleet, orderTransport, missionRoute, leaveMission, orderShipMove, rejoin, startHaul, sumAmounts } from './transport';
import { surfaceOf } from './world';
import type { Amounts, Colony, Crew, DismantleMission, Facility, GameState, Late, LocalMission, Mission, ResourceId, SurveyHow, SurveyMission } from './types';

const C = RULES.construction, T = RULES.thaw;
const DAYS = RULES.time.daysPerMonth;
export const colonyOf = (state: GameState, id: number) => state.colonies.find((c) => c.id === id)!;

/** 일손을 묶어 두고 투입량과 일시 중지를 바꿀 수 있는, 거점 안의 공사 */
export const isLocal = (m: Mission): m is LocalMission => m.kind !== 'thaw' && m.kind !== 'transport' && m.kind !== 'expedition' && m.kind !== 'survey';
/** 조선소가 맡는 일 */
export const isYard = (m: Mission): m is Extract<Mission, { kind: 'shipbuild' | 'scrap' | 'refit' }> => m.kind === 'shipbuild' || m.kind === 'scrap' || m.kind === 'refit';
export const sleepersOf = (c: Colony) => c.facilities.reduce((a, f) => a + (f.pods?.full ?? 0), 0);
export const podRoom = (c: Colony) => c.facilities.reduce((a, f) => a + (f.pods && !f.demolishing && !f.broken ? defOf(f).podRoom! - f.pods.full - f.pods.empty : 0), 0);
const SWARM = RULES.swarm;
export const standardCrew = (m: LocalMission) => (m.kind === 'swarm' ? 1 : m.kind === 'mega' ? m.hands : m.kind === 'dismantle' ? (m.step ? RULES.ship.dismantleCrew : 1) : m.kind === 'frame' ? RULES.space.station.crew : isYard(m) ? RULES.cargoShip.tiers[m.tier - 1].crew : defOf(m).crew);
/** 탐사선은 조립하는 동안만, 현지 조사는 돌아올 때까지 드론 1을 묶는다 (5.15) */
const surveyCrew = (m: SurveyMission) => (m.how === 'field' || m.how !== 'scan' && m.at === 0 ? 1 : 0);
export function missionCrew(m: Mission) { return isLocal(m) ? standardCrew(m) * m.invest : m.kind === 'survey' ? surveyCrew(m) : 0; }
/** 기간 = 기준 기간 × (기준 ÷ 투입)^0.63 (4.6) */
export function buildDays(type: string, invest: number, tier = 1) { return facilityDef(type, tier).days / invest ** C.investPower; }
export const thawDays = (state: GameState) => Math.round(T.months * factor(state, 'thaw.months')) * DAYS;
/** 상위 티어로 올리는 차액 (10.2) */
export const upgradeDays = (type: string, from: number, tier: number) => Math.max(RULES.tiers.minDays, facilityDef(type, tier).days - facilityDef(type, from).days);
export const refitDays = (from: number, tier: number) => Math.max(RULES.cargoShip.refitDays, RULES.cargoShip.tiers[tier - 1].days - RULES.cargoShip.tiers[from - 1].days);
export const refitCost = (from: number, tier: number): Amounts => { const a = RULES.cargoShip.tiers[from - 1].cost as Amounts; return Object.fromEntries(entries(RULES.cargoShip.tiers[tier - 1].cost).map(([r, v]) => [r, Math.max(0, v - (a[r] ?? 0))])); };
export function missionDays(state: GameState, m: Mission) {
  if (m.kind === 'thaw') return thawDays(state);
  if (m.kind === 'transport' || m.kind === 'expedition') return Infinity;
  if (m.kind === 'survey') return m.legs.reduce((a, [, d]) => a + d, 0);
  const pace = m.invest ** C.investPower * (isYard(m) ? yardSpeed(state, m) : 1) / factor(state, 'build.days', m.colonyId);
  if (m.kind === 'swarm') return SWARM.days / pace;
  if (m.kind === 'mega') return megaDays(state, m) / pace;
  if (m.kind === 'dismantle') return m.tiles.length * RULES.ship.dismantleDays / pace;
  if (m.kind === 'frame') return m.days / pace;
  if (m.kind === 'upgrade') return upgradeDays(m.type, m.from, m.tier) / pace;
  if (m.kind === 'refit') return refitDays(m.from, m.tier) / pace;
  if (m.kind === 'shipbuild' || m.kind === 'scrap') return RULES.cargoShip.tiers[m.tier - 1].days * (m.kind === 'scrap' ? RULES.cargoShip.scrapTime : 1) / pace;
  return defOf(m).days / pace * { build: 1, demolish: C.demolishTime, move: 1 + C.demolishTime, repair: C.repairTime }[m.kind];
}
/** 이 일을 맡은 조선소의 건조 속도. 큰 배부터 티어가 높은 조선소에 넣는다 (7.4) */
function yardSpeed(state: GameState, m: Mission) {
  const c = colonyOf(state, m.colonyId), tiers = c.facilities.filter((f) => f.type === 'shipyard' && !f.idle && !f.demolishing && !f.broken).map((f) => f.tier ?? 1).sort((a, b) => b - a), jobs = state.missions.filter((x) => x.colonyId === c.id && x.status === 'active' && isYard(x)).sort((a, b) => jobTier(b) - jobTier(a)), at = Math.max(0, jobs.indexOf(m));
  return RULES.tiers.yardSpeed[(tiers[at] ?? 1) - 1] * factor(state, 'yard.speed');
}
const jobTier = (m: Mission) => (m.kind === 'shipbuild' || m.kind === 'refit' ? m.tier : 1);
/** 이 일을 더 맡을 수 있는 조선소가 있는지: 티어마다 그보다 높은 일의 수가 조선소 수를 넘지 않아야 한다 */
function yardFree(state: GameState, c: Colony, m: Mission) {
  const jobs = [...state.missions.filter((x) => x !== m && x.colonyId === c.id && x.status === 'active' && isYard(x)), m];
  return [1, 2, 3].every((k) => jobs.filter((x) => jobTier(x) >= k).length <= yards(c, k));
}
export const thawCost = (state: GameState, people: number): Amounts => scale(T.perUnitMonth, thawDays(state) / DAYS * people / 100);
export const upgradeCost = (state: GameState, c: Colony, tile: number, type: string, from: number, tier: number): Amounts => { const site = siteOf(state, c), a = costAt(state, site, tile, facilityDef(type, from)); return Object.fromEntries(entries(costAt(state, site, tile, facilityDef(type, tier))).map(([r, v]) => [r, Math.max(0, v - (a[r] ?? 0))])); };
export function missionCost(state: GameState, m: Mission): Amounts {
  if (m.kind === 'demolish' || m.kind === 'dismantle' || m.kind === 'scrap' || m.kind === 'mega') return {};
  if (m.kind === 'swarm') return launchCost(state, colonyOf(state, m.colonyId), m.facilityId, m.batch);
  if (m.kind === 'frame') return m.cost;
  if (m.kind === 'shipbuild') return RULES.cargoShip.tiers[m.tier - 1].cost;
  if (m.kind === 'thaw') return thawCost(state, m.people);
  if (m.kind === 'refit') return refitCost(m.from, m.tier);
  if (m.kind === 'upgrade') return upgradeCost(state, colonyOf(state, m.colonyId), m.tile, m.type, m.from, m.tier);
  if (m.kind === 'transport' || m.kind === 'expedition') return haulCost(m);
  if (m.kind === 'survey') return m.how === 'scan' ? {} : planSurvey(state, m.how, m.target, m.tile, colonyOf(state, m.colonyId)).cost;
  const cost = fullCost(state, colonyOf(state, m.colonyId), m.tile, m.type, m.tier);
  return m.kind === 'build' ? cost : Object.fromEntries(entries(cost).map(([r, v]) => [r, Math.ceil(v * (m.kind === 'move' ? C.relocateCost : C.repairCost))]));
}
/** 지반 여유분 (5.15): 지상 조사를 하지 않은 땅에서 먼저 받고 지반이 드러나면 정산하는 몫 */
export function reserveCost(state: GameState, colony: Colony | null, tile: number, type: string, body?: string, tier = 1): Amounts {
  if (colony && inSpace(colony)) return {};
  const id = colony?.bodyId ?? body ?? state.bodyId, def = facilityDef(type, tier), k = groundReserve(state, id, tile, def);
  return k ? Object.fromEntries(entries(costAt(state, surfaceSite(surfaceOf(state, id)), tile, def)).map(([r, v]) => [r, Math.round(v * k)])) : {};
}
export const fullCost = (state: GameState, colony: Colony, tile: number, type: string, tier = 1) => sumAmounts(costAt(state, siteOf(state, colony), tile, facilityDef(type, tier)), reserveCost(state, colony, tile, type, undefined, tier));
/** 땅을 판 뒤에 드러난 지반: 그 칸을 공개하고 늦어지는 날을 돌려준다 */
export function breakGround(state: GameState, bodyId: string, tile: number, type: string, days: number, colonyId: number): Late | null {
  if (isSurveyed(state, bodyId, tile)) return null;
  const { share, why } = groundDelay(state, bodyId, tile, facilityDef(type)), late = Math.ceil(days * share);
  reveal(state, bodyId, [tile], colonyId);
  if (!late) return null;
  addLog(state, 'warn', `예상하지 못한 지반 (${why}): ${facilityDef(type).name} 공사 +${late}일`, colonyId, tile);
  return { days: late, left: late, why };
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
  const { spare } = assignLabor(state, colony, fullSupply(state, colony)), crews = new Map<Mission, Crew>();
  for (const k of ['ai', 'drone', 'android', 'human'] as const) spare[k] = Math.floor(spare[k] + 1e-9);
  for (const m of state.missions) {
    if (m.colonyId !== colony.id || m.status !== 'active' || !missionCrew(m)) continue;
    const crew = takeCrew(state, spare, missionCrew(m), m);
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
  const crew = crewOf(state.missions, colony.id), all = fullSupply(state, colony);
  const { used } = assignLabor(state, colony, { ai: Math.max(0, all.ai - crew.ai), drone: Math.max(0, all.drone - crew.drone), android: Math.max(0, all.android - crew.android), human: Math.max(0, all.human - crew.human) });
  const might = mightOf(state);
  for (const [m, k] of [[colony.drones, 'drone'], [colony.androids, 'android']] as const) {
    const n = m.active + m.stored;
    m.active = Math.min(n, Math.ceil((used[k] + crew[k]) / might[k] - 1e-9) || 0);
    m.stored = n - m.active;
  }
}
/** 현지 조사는 드론만, 나머지 일은 누구나 한다 */
const freeFor = (spare: Crew, m: Mission) => (m.kind === 'survey' && m.how === 'field' ? spare.drone : crewSize(spare));
function takeCrew(state: GameState, spare: Crew, n: number, m: Mission): Crew | null {
  if (freeFor(spare, m) < n) return null;
  const crew = noCrew();
  for (const k of (m.kind === 'survey' && m.how === 'field' ? ['drone'] : orderOf(state, m.colonyId)) as (keyof Crew)[]) { crew[k] = Math.min(spare[k], n); n -= crew[k]; spare[k] -= crew[k]; }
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
  const lack = missionCrew(m) - freeFor(spare, m);
  if (lack > 0) out.push(m.kind === 'survey' && m.how === 'field' ? `남는 드론 ${lack}` : `관리력 ${lack}`);
  if (m.kind === 'thaw' && sleepersOf(colony) < m.people) out.push('동면 인원');
  if (m.kind === 'dismantle' && m.step && colony.hull!.steps < m.step - 1) out.push(`${m.step - 1}단계 해체`);
  if (m.kind === 'mega') out.unshift(...stageMissing(state, m));
  if (m.kind === 'swarm' && !colony.facilities.some((f) => f.id === m.facilityId && running(f))) out.push('돌고 있는 스웜 발사대');
  if (isYard(m) && !yardFree(state, colony, m)) out.push(jobTier(m) > 1 && !yards(colony, jobTier(m)) ? `티어 ${jobTier(m)} 조선소` : '비어 있는 조선소');
  if (m.kind === 'shipbuild' || m.kind === 'refit') { const why = shipProblem(state, m.tier); if (why) out.push(why); }
  if (m.kind === 'build' || m.kind === 'upgrade') { const why = tierProblem(state, m.type, m.tier ?? 1, colony); if (why) out.push(why); }
  if (m.kind === 'scrap' || m.kind === 'refit') { const s = shipOf(state, m.ship); if (s.mission !== null && s.mission !== m.id || s.at !== portOf(state, colony)?.dock) out.push(`${s.name} 도착`); }
  return out;
}

type Draft<K> = K extends Mission ? Omit<K, 'id' | 'status' | 'progress' | 'paid' | 'paidUp' | 'crew' | 'missing'> : never;
function add(state: GameState, m: Draft<Mission>) {
  const mission = { ...m, id: state.nextId++, status: 'waiting', progress: 0, paid: {}, paidUp: false, crew: noCrew(), missing: [] } as Mission;
  state.missions.push(mission);
  startWaiting(state, m.colonyId);
}
/** 시설이 있거나 공사가 맡아 둔 타일. colony가 null이면 아직 거점이 없는 지표 */
export function tileTaken(state: GameState, colony: Colony | null, tile: number, body = state.bodyId, where: 'surface' | 'orbit' = 'surface'): boolean {
  if ((colony ? !inSpace(colony) : where === 'surface') && state.debris[colony?.bodyId ?? body]?.includes(tile)) return true;
  if (colony?.facilities.some((f) => f.tile === tile)) return true;
  if (state.megas.some((m) => m.tile === tile && m.facility === undefined && (m.kind === 'elevator' ? colony?.kind === 'surface' && colony.bodyId === m.body : m.host === colony?.id))) return true;
  return state.missions.some((m) => ((m.kind === 'build' || m.kind === 'move') && m.colonyId === colony?.id && m.tile === tile)
    || (m.kind === 'expedition' && (colony ? m.to === colony.id : m.to === null && m.body === body && m.where === where) && m.items.some((x) => x.tile === tile && !x.done)));
}
export function tileProblem(state: GameState, colony: Colony, tile: number, type: string): string | null {
  const def = facilityDef(type);
  if (colony.facilities.some((f) => f.tile === tile)) return '이미 시설이 있는 타일';
  if (!inSpace(colony) && state.debris[colony.bodyId]?.includes(tile)) return '추락한 우주 거점의 잔해가 있어 지을 수 없음';
  if (tileTaken(state, colony, tile)) return '이미 공사가 등록된 타일';
  if (def.unique) return '거점마다 하나만 지을 수 있음';
  return siteOf(state, colony).problem(tile, def);
}
/** 지금 등록하면 바로 시작하지 못하는 이유. 비어 있으면 바로 시작한다. */
export function buildMissing(state: GameState, colony: Colony, tile: number, type: string, invest: number, tier = 1): string[] {
  const m: Mission = { kind: 'build', colonyId: colony.id, type, tier, tile, invest, id: 0, status: 'waiting', progress: 0, paid: {}, paidUp: false, crew: noCrew(), missing: [] };
  return missingFor(state, colony, m, missionCost(state, m), spareLabor(state, colony));
}
/** 건설 등록. 자원이나 관리력이 모자라면 대기가 된다. 지을 수 없으면 이유를 돌려준다. */
export function orderBuild(state: GameState, colony: Colony, tile: number, type: string, invest = 1, tier = 1): string | null {
  const problem = tileProblem(state, colony, tile, type) ?? tierProblem(state, type, tier, colony);
  if (problem) return problem;
  add(state, { kind: 'build', colonyId: colony.id, type, tier, tile, invest: clamp(Math.round(invest), 1, C.investMax) });
  return null;
}
/** 상위 티어로 올리기 (10.2). 기술, 자원, 관리력이 모자라면 대기로 등록한다 */
export function orderUpgrade(state: GameState, colony: Colony, facilityId: number, tier: number, invest = 1): string | null {
  const f = colony.facilities.find((x) => x.id === facilityId);
  if (!f) return '없는 시설';
  if (tier <= (f.tier ?? 1) || tier > topTier(f.type, inSpace(colony))) return '올릴 수 없는 티어';
  const why = f.broken ? '파손된 시설은 먼저 복구해야 함' : busyWork(state, f);
  if (why) return why;
  add(state, { kind: 'upgrade', colonyId: colony.id, facilityId, type: f.type, from: f.tier ?? 1, tier, tile: f.tile, invest: clamp(Math.round(invest), 1, C.investMax) });
  return null;
}
/** 저장, 거주, 거점의 중심은 올리는 동안에도 하던 일을 계속한다. 비축과 살 곳을 잃지 않게 하기 위한 예외 */
export const keepsRunning = (type: string) => { const d = facilityDef(type); return !!(d.unique || d.storage || d.housing); };
export function orderDemolish(state: GameState, colony: Colony, facilityId: number): string | null {
  const f = colony.facilities.find((x) => x.id === facilityId);
  if (!f || defOf(f).unique || defOf(f).mega) return '철거할 수 없는 시설';
  const why = facilityBusy(state, f);
  if (why) return why;
  add(state, { kind: 'demolish', colonyId: colony.id, facilityId, type: f.type, tier: f.tier, tile: f.tile, invest: 1 });
  return null;
}
/** 철거, 옮겨 짓기, 복구를 새로 걸 수 없는 이유 */
export function facilityBusy(state: GameState, f: Facility): string | null {
  if (defOf(f).mega) return '거대 구조물은 옮기거나 철거할 수 없음';
  if (f.pods?.full) return '찬 포드가 있어 철거하거나 옮길 수 없음';
  return busyWork(state, f);
}
function busyWork(state: GameState, f: Facility): string | null {
  if (state.missions.some((m) => m.kind === 'swarm' && m.facilityId === f.id)) return '스웜을 쏘아 올리는 중';
  return state.missions.some((m) => (m.kind === 'demolish' || m.kind === 'move' || m.kind === 'repair' || m.kind === 'upgrade') && m.facilityId === f.id) ? '이미 공사가 등록된 시설' : null;
}
export function orderMove(state: GameState, colony: Colony, facilityId: number, tile: number): string | null {
  const f = colony.facilities.find((x) => x.id === facilityId);
  if (!f || defOf(f).unique) return '옮길 수 없는 시설';
  const why = facilityBusy(state, f) ?? (f.broken ? '파손된 시설은 먼저 복구해야 함' : tileProblem(state, colony, tile, f.type));
  if (why) return why;
  add(state, { kind: 'move', colonyId: colony.id, facilityId, type: f.type, tier: f.tier, from: f.tile, tile, invest: 1 });
  return null;
}
export function orderRepair(state: GameState, colony: Colony, facilityId: number): string | null {
  const f = colony.facilities.find((x) => x.id === facilityId);
  if (!f?.broken) return '파손되지 않은 시설';
  if (state.missions.some((m) => (m.kind === 'demolish' || m.kind === 'repair') && m.facilityId === f.id)) return '이미 공사가 등록된 시설';
  add(state, { kind: 'repair', colonyId: colony.id, facilityId, type: f.type, tier: f.tier, tile: f.tile, invest: 1 });
  return null;
}
export const dismantleRefund = (state: GameState, tiles: number[]): Amounts => {
  const out: Amounts = {}, cells = shipCells(state.departure);
  for (const i of tiles) for (const [r, v] of entries((RULES.ship.recover as Record<string, Amounts>)[cells[i].kind])) out[r] = (out[r] ?? 0) + v;
  return out;
};
/** 개척선 해체. step은 단계 번호, 둘레 방어벽 한 칸이면 칸 번호를 tile로 준다 (4.6) */
/** 스웜 발사를 건다 (9.7). times가 0이면 계속 되풀이한다 */
export function orderSwarm(state: GameState, c: Colony, facilityId: number, batch: number, times: number): string | null {
  const f = c.facilities.find((x) => x.id === facilityId);
  if (!f || f.type !== 'swarmLauncher') return '스웜 발사대가 아님';
  const why = facilityBusy(state, f);
  if (why) return why;
  add(state, { kind: 'swarm', colonyId: c.id, facilityId, tile: f.tile, batch: clamp(Math.round(batch), 1, batchOf(f)), times: Math.max(0, Math.round(times)), invest: 1 });
  return null;
}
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
/** 골조 확장 등록 (4.5) */
export function frameProblem(state: GameState, c: Colony): string | null {
  if (!inSpace(c)) return '우주 거점과 개척선만 넓힐 수 있음';
  if (state.missions.some((m) => m.kind === 'frame' && !m.mend && m.colonyId === c.id)) return '이미 골조를 넓히고 있음';
  if (c.habitat) return '거대 거주구는 넓힐 수 없음';
  if (isShip(c)) return c.hull!.added.length + RULES.space.hullFrame.cells > RULES.space.hullFrame.max ? `개척선에는 ${RULES.space.hullFrame.max}칸까지만 붙일 수 있음` : nextHullCells(state, c).length ? null : '붙일 자리가 없음';
  return c.rings! >= maxRings(state) ? (c.rings! >= 4 ? '가장 큰 크기임' : '연구 필요: 우주 거점 골조 확장') : null;
}
/** 항해 중에 상한 칸과 방어벽을 고치는 공사 (3.2, 3.3) */
export function mendPlan(state: GameState, c: Colony) {
  const M = RULES.ship.mend, cells = c.hull?.broken?.length ?? 0, shield = state.weakShield ? 1 : 0;
  return { cells: cells + shield, days: cells * M.days + shield * M.shieldDays, cost: Object.fromEntries(entries(M.cell).map(([r, v]) => [r, v * cells + (M.shield as Amounts)[r]! * shield])) as Amounts };
}
export function orderMend(state: GameState, c: Colony, invest = 1): string | null {
  const p = mendPlan(state, c);
  if (!isShip(c) || !p.cells) return '고칠 것이 없음';
  if (state.missions.some((m) => m.kind === 'frame' && m.mend)) return '이미 고치고 있음';
  add(state, { kind: 'frame', colonyId: c.id, ...p, invest, mend: true });
  return null;
}
export function orderFrame(state: GameState, c: Colony, invest = 1): string | null {
  const why = frameProblem(state, c);
  if (why) return why;
  const p = framePlan(c);
  add(state, { kind: 'frame', colonyId: c.id, cells: p.cells, days: p.days, cost: p.cost, invest });
  return null;
}
/** 화물선 건조. count척을 차례로 등록한다 (4.3) */
export function orderShipBuild(state: GameState, c: Colony, tier: number, invest = 1, count = 1): string | null {
  const why = shipProblem(state, tier);
  if (why) return why;
  if (!c.facilities.some((f) => f.type === 'shipyard')) return '조선소가 없음';
  for (let i = 0; i < count; i++) add(state, { kind: 'shipbuild', colonyId: c.id, tier, invest });
  return null;
}
/** 화물선 개조 (4.3). 반복 수송 중이면 이번 회차를 마친 뒤 조선소로 가고, 끝나면 하던 일로 돌아간다 */
export function orderRefit(state: GameState, id: number, c: Colony, tier: number, goBack = true, invest = 1): string | null {
  const ship = shipOf(state, id), why = shipProblem(state, tier);
  if (why) return why;
  if (tier <= ship.tier) return '이미 그 티어인 배';
  if (state.missions.some((m) => (m.kind === 'scrap' || m.kind === 'refit') && m.ship === id)) return '이미 조선소에 등록한 배';
  if (!c.facilities.some((f) => f.type === 'shipyard')) return '조선소가 없음';
  const old = ship.mission;
  if (old !== null) { const stop = leaveMission(state, id); if (stop) return stop; }
  else if (ship.at !== portOf(state, c)?.dock) { const stop = orderShipMove(state, ship, c.id); if (stop) return stop; }
  const back = goBack ? old : null;
  add(state, { kind: 'refit', colonyId: c.id, ship: id, from: ship.tier, tier, back, invest });
  return null;
}
/** 화물선 해체. 조선소가 있는 거점에 없으면 빈 배 이동을 먼저 등록한다 */
export function orderScrap(state: GameState, id: number, c: Colony): string | null {
  const ship = shipOf(state, id);
  if (ship.mission !== null || ship.at === null) return '미션 중인 배';
  if (state.missions.some((m) => m.kind === 'scrap' && m.ship === id)) return '이미 해체를 등록한 배';
  if (!c.facilities.some((f) => f.type === 'shipyard')) return '조선소가 없음';
  if (ship.at !== portOf(state, c)?.dock) { const why = orderShipMove(state, ship, c.id); if (why) return why; }
  add(state, { kind: 'scrap', colonyId: c.id, ship: id, tier: ship.tier, invest: 1 });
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
  if (state.megas.some((m) => m.host === colony.id)) return '거대 미션을 맡고 있음';
  if (colony.people || sleepersOf(colony)) return '사람이 남아 있음. 먼저 모두 옮겨야 함';
  if (state.missions.some((m) => m.colonyId === colony.id && m.kind === 'thaw')) return '해동 중인 사람이 있음';
  if (state.missions.some((m) => m.kind === 'thaw' && m.to === colony.id)) return '해동한 사람을 이곳으로 보낼 예정임';
  if (state.ships.some((x) => x.at === colony.id)) return '정박한 화물선이 있음. 먼저 옮겨야 함';
  return state.missions.some((m) => { if (!isHaul(m)) return false; if (m.to === colony.id || m.colonyId === colony.id) return true; if (m.via !== 'ship') return false; const r = missionRoute(state, m); return r.a?.dock === colony.id || r.b?.dock === colony.id; }) ? '이 거점을 오가는 미션이 있음' : null;
}
/** 탐사 등록 (5.15, 13.16) */
export function orderSurvey(state: GameState, how: SurveyHow, target: string, tile: number | null): string | null {
  const why = surveyProblem(state, how, target, tile);
  if (why) return why;
  const p = planSurvey(state, how, target, tile);
  add(state, { kind: 'survey', how, colonyId: surveyFrom(state, how, target).id, target, tile: how === 'orbiter' ? null : tile, radius: p.radius, width: baseWidth(state.departure), legs: p.legs, at: 0, days: 0, invest: 1 });
  return null;
}
export function surveyMissing(state: GameState, how: SurveyHow, target: string, tile: number | null): string[] {
  const p = planSurvey(state, how, target, tile), c = surveyFrom(state, how, target);
  return missingFor(state, c, { kind: 'survey', how, colonyId: c.id, target, tile, radius: p.radius, width: 0, legs: p.legs, at: 0, days: 0, invest: 1, id: 0, status: 'waiting', progress: 0, paid: {}, paidUp: false, crew: noCrew(), missing: [] }, p.cost, spareLabor(state, c));
}
/** to가 있으면 깨어난 사람을 바로 그 거점으로 보낸다 (8.6) */
export function orderThaw(state: GameState, colony: Colony, people: number, to?: number): string | null {
  const pending = state.missions.reduce((a, m) => a + (m.kind === 'thaw' && m.colonyId === colony.id && m.status === 'waiting' ? m.people : 0), 0);
  people = Math.min(people, sleepersOf(colony) - pending);
  if (people <= 0) return '깨울 동면 인원이 없음';
  add(state, { kind: 'thaw', colonyId: colony.id, people, invest: 1, ...(to === undefined ? {} : { to }) });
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
    m.crew = takeCrew(state, spare, missionCrew(m), m)!;
    if (!m.paidUp) {
      for (const [r, v] of entries(cost)) colony.stock[r] -= v;
      m.paid = cost; m.paidUp = true;
      if (m.kind === 'thaw') {
        let n = m.people; // 찬 포드가 적게 남은 시설부터 비운다
        for (const f of colony.facilities.filter((x) => x.pods?.full).sort((a, b) => a.pods!.full - b.pods!.full)) { const x = Math.min(n, f.pods!.full); f.pods!.full -= x; f.pods!.empty += x; n -= x; }
      }
    }
    m.status = 'active';
    if (m.kind === 'mega') beginStage(state, m);
    if (m.kind === 'scrap' || m.kind === 'refit') shipOf(state, m.ship).mission = m.id;
    if (m.kind === 'demolish' || m.kind === 'move' || m.kind === 'upgrade' && !keepsRunning(m.type)) {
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
/** 조립 중인 탐사선은 진행한 만큼 덜 돌려받고, 추진제는 모두 돌려받는다 */
export const cancelRefund = (m: Mission): Amounts => (m.kind === 'survey' ? (m.how === 'field' ? {} : { ...scale(m.paid, 1 - m.days / m.legs[0][1] * C.cancelLoss), propellant: m.paid.propellant ?? 0 }) : m.kind === 'build' || m.kind === 'move' || m.kind === 'repair' || m.kind === 'frame' || m.kind === 'shipbuild' || m.kind === 'upgrade' || m.kind === 'refit' || m.kind === 'swarm' ? scale(m.paid, 1 - m.progress * C.cancelLoss) : {});
export const demolishRefund = (f: Facility): Amounts => scale(f.paid, f.broken ? C.brokenRefund : C.demolishRefund);
export function canCancel(m: Mission) { return m.kind !== 'mega' && (m.status === 'waiting' || (m.kind === 'survey' ? m.how !== 'scan' && m.at === 0 : m.kind !== 'thaw')); }
export function cancelMission(state: GameState, id: number) {
  const m = state.missions.find((x) => x.id === id);
  if (!m || !canCancel(m)) return;
  const colony = colonyOf(state, m.colonyId);
  if ((m.kind === 'transport' || m.kind === 'expedition') && m.status !== 'waiting') { cancelHaul(state, m); startWaiting(state, colony.id); return; }
  state.missions = state.missions.filter((x) => x !== m);
  if (m.paidUp) addGoods(state, colony, cancelRefund(m), '저장 상한을 넘어');
  if ((m.kind === 'scrap' || m.kind === 'refit') && m.paidUp) shipOf(state, m.ship).mission = null;
  if (m.kind === 'demolish' || m.kind === 'move' || m.kind === 'upgrade') { const f = colony.facilities.find((x) => x.id === m.facilityId); if (f) f.demolishing = false; }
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
  if (!f || defOf(f).unique || f.pods) return;
  f.idle = idle; if (defOf(f).mega) state.rev++;
  if (idle) trimStock(state, colony, '저장 상한이 내려가');
  startWaiting(state, colony.id);
}
/** 미리 낸 자재에서 실제로 드는 몫만 남기고 나머지를 돌려준다 */
function settleGround(state: GameState, colony: Colony, m: Extract<Mission, { kind: 'build' | 'move' }>): Amounts {
  const need = missionCost(state, m), back: Amounts = {};
  for (const [r, v] of entries(m.paid)) if (v > (need[r] ?? 0)) { back[r] = v - (need[r] ?? 0); m.paid[r] = need[r] ?? 0; }
  return colony.abandoned ? {} : back;
}
/** 하루 진행: 공사 진척, 완료 처리, 대기 미션 시작 */
export function missionsDay(state: GameState) {
  const done: Mission[] = [];
  let freed = false;
  for (const colony of state.colonies) {
    const tied = crewOf(state.missions, colony.id).human;
    const human = tied ? Math.min(1, colony.people / tied) : 1;
    for (const m of state.missions) {
      if (m.colonyId !== colony.id || m.status !== 'active' || m.kind === 'transport' || m.kind === 'expedition') continue;
      if (m.kind === 'survey') {
        const tied = missionCrew(m);
        if (surveyDay(state, m)) done.push(m); else if (missionCrew(m) < tied) { m.crew = noCrew(); freed = true; }
        continue;
      }
      const n = missionCrew(m);
      const speed = n ? (m.crew.ai + m.crew.drone * colony.upkeep.drone + m.crew.android * colony.upkeep.android + m.crew.human * human) / n : 1;
      if ((m.kind === 'build' || m.kind === 'move') && m.late) { m.late.left -= speed; if (m.late.left <= 1e-9) done.push(m); continue; }
      m.progress = Math.min(1, m.progress + speed / missionDays(state, m));
      if (m.progress < 1 - 1e-9) continue;
      if ((m.kind === 'build' || m.kind === 'move') && !inSpace(colony)) {
        // 일반 기간이 다 차면 지반이 드러난다. 여유분은 그때 정산한다 (5.15)
        const late = breakGround(state, colony.bodyId, m.tile, m.type, missionDays(state, m), colony.id), left = settleGround(state, colony, m);
        if (entries(left).length) addGoods(state, colony, left, '지반 여유분을 돌려받아 저장 상한을 넘어');
        if (late) { m.late = late; continue; }
      }
      done.push(m);
    }
  }
  if (done.length) state.missions = state.missions.filter((m) => !done.includes(m));
  for (const m of done) {
    const colony = colonyOf(state, m.colonyId);
    if (m.kind === 'mega') finishStage(state, m);
    else if (m.kind === 'swarm') {
      const first = !state.swarm;
      state.swarm += m.batch;
      if (first) { milestone(state, 'swarm', '다이슨 스웜의 첫 구획'); addLog(state, 'good', '첫 스웜 구획이 항성 궤도에 자리 잡음. 다이슨 스웜이 생김', colony.id, m.tile, true); }
      if (m.times !== 1) state.missions.push({ ...m, id: state.nextId++, status: 'waiting', progress: 0, paid: {}, paidUp: false, crew: noCrew(), missing: [], times: m.times ? m.times - 1 : 0 });
      else addLog(state, 'info', `스웜 발사를 마침. 다이슨 스웜 ${state.swarm.toLocaleString()}구획`, colony.id, m.tile, 'work');
    } else if (m.kind === 'build') {
      colony.facilities.push({ id: state.nextId++, type: m.type, tier: m.tier, tile: m.tile, idle: false, demolishing: false, paid: m.paid, ...(defOf(m).podRoom ? { pods: { full: 0, empty: 0 } } : {}) });
      addLog(state, 'good', `${nameIn(colony, m)} 완공`, colony.id, m.tile, 'work').sound = 'none';
    } else if (m.kind === 'move' || m.kind === 'repair') {
      const f = colony.facilities.find((x) => x.id === m.facilityId)!;
      f.tile = m.tile; f.demolishing = false; f.broken = false;
      addLog(state, 'good', `${nameIn(colony, m)} ${m.kind === 'move' ? '옮겨 짓기' : '복구'} 완료`, colony.id, m.tile, 'work');
    } else if (m.kind === 'upgrade') {
      const f = colony.facilities.find((x) => x.id === m.facilityId)!;
      f.tier = m.tier; f.demolishing = false; f.paid = sumAmounts(f.paid, m.paid);
      addLog(state, 'good', `${nameIn(colony, m)} (T${m.tier})로 올림`, colony.id, m.tile, 'work');
    } else if (m.kind === 'refit') {
      const ship = shipOf(state, m.ship), old = state.missions.find((x) => x.id === m.back);
      ship.tier = m.tier; ship.mission = null;
      addLog(state, 'good', `${ship.name} 개조 완료: ${RULES.cargoShip.tiers[m.tier - 1].name}`, colony.id, undefined, 'work');
      if (old?.kind === 'transport') { old.picked.push(ship.id); old.want = old.picked.length; rejoin(state, old, ship); }
    } else if (m.kind === 'dismantle') {
      const hull = colony.hull!, back = dismantleRefund(state, m.tiles);
      hull.removed.push(...m.tiles);
      if (m.step) hull.steps = m.step;
      addGoods(state, colony, back, '저장 상한을 넘어');
      addLog(state, 'good', m.step ? `개척선 ${m.step}단계 해체 완료` : '둘레 방어벽 한 칸을 뗌', colony.id, undefined, 'work');
    } else if (m.kind === 'frame' && m.mend) {
      delete colony.hull!.broken; delete state.weakShield; state.rev++;
      addLog(state, 'good', `${colony.name}의 상한 칸과 방어벽을 고침`, colony.id, undefined, 'work');
    } else if (m.kind === 'frame') {
      if (isShip(colony)) colony.hull!.added.push(...nextHullCells(state, colony)); else colony.rings!++;
      addLog(state, 'good', `${colony.name}의 골조를 ${m.cells}칸 넓힘`, colony.id, undefined, 'work').sound = 'none';
    } else if (m.kind === 'shipbuild') {
      const no = ++state.shipCount;
      state.ships.push({ id: state.nextId++, no, name: `화물선 ${no}호`, tier: m.tier, body: colony.bodyId, at: colony.id, mission: null });
      addLog(state, 'good', `화물선 ${no}호(${RULES.cargoShip.tiers[m.tier - 1].name}) 건조 완료`, colony.id, undefined, 'work').sound = 'none';
    } else if (m.kind === 'scrap') {
      const ship = shipOf(state, m.ship);
      state.ships = state.ships.filter((x) => x !== ship);
      addGoods(state, colony, scrapRefund(ship), '저장 상한을 넘어');
      addLog(state, 'info', `${ship.name} 해체 완료`, colony.id);
    } else if (m.kind === 'demolish') {
      const f = colony.facilities.find((x) => x.id === m.facilityId)!;
      colony.facilities = colony.facilities.filter((x) => x !== f);
      addGoods(state, colony, demolishRefund(f), '저장 상한을 넘어');
      addLog(state, 'info', `${nameIn(colony, m)} 철거 완료`, colony.id, m.tile);
    } else if (m.kind === 'thaw') {
      const lost = binomial(state, m.people, state.accident * factor(state, 'thaw.accident') * (medicalOf(state, colony) ? RULES.society.medical.thaw : 1));
      state.deaths += lost;
      mixMorale(colony, (m.people - lost) / 100, meanMorale(state));
      colony.peopleGrowth += (m.people - lost) / 100;
      const before = colony.people;
      settleGrowth(colony);
      const woke = addLog(state, lost ? 'warn' : 'good', `${(m.people - lost).toLocaleString()}명이 깨어남${lost ? `, ${lost}명은 깨어나지 못함` : ''}`, colony.id, undefined, 'work');
      if (!lost) woke.sound = 'none';
      if (m.to !== undefined) sendAwake(state, colony, m.to, colony.people - before);
    }
  }
  // 비축과 일손은 완공, 화물 도착, 매달 1일에만 달라지므로 그날에만 대기 미션을 살핀다
  if (state.megas.length) megaDay(state);
  if (haulDay(state) || done.length || freed) for (const c of state.colonies) startWaiting(state, c.id);
}
/** 깨어난 사람을 보내는 수송. 셔틀, 추진제, 식량이 모자라면 대기로 남는다 */
function sendAwake(state: GameState, from: Colony, to: number, people: number) {
  const name = colonyOf(state, to).name, why = people < 1 ? '깨어난 사람이 100명이 안 됨' : orderTransport(state, { from: from.id, to, cargo: { ...emptyCargo(), people }, shuttles: Math.max(1, fleet(state, from.bodyId)) });
  if (why) addLog(state, 'warn', `깨어난 사람을 ${name}에 보내지 못함: ${why}`, from.id);
}
/** 차오름 값이 1을 넘으면 단위가 늘고 −1이 되면 줄어든다 (8.5) */
export function settleGrowth(colony: Colony) {
  const up = Math.floor(colony.peopleGrowth + 1e-9);
  if (up >= 1) { colony.people += up; colony.peopleGrowth -= up; }
  while (colony.peopleGrowth <= -1 && colony.people > 0) { colony.people--; colony.peopleGrowth++; }
  if (colony.people === 0 && colony.peopleGrowth < 0) colony.peopleGrowth = 0;
  for (const m of [colony.drones, colony.androids]) { while (m.growth <= -1 && m.active + m.stored > 0) { if (m.stored) m.stored--; else m.active--; m.growth++; } const n = Math.floor(m.growth + 1e-9); if (n > 0) { m.active += n; m.growth -= n; } }
}

