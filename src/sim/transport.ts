import { RULES, defOf, entries, facilityDef, resource } from './data';
import { mightOf, noCrew, running } from './labor';
import { meanMorale, mixMorale } from './society';
import { spread } from './events';
import { tierProblem } from './research';
import { clampStock, storageCaps } from './economy';
import { costAt, inSpace, launchEfficiency, orbitSite, portAt, portOf, siteOf, surfaceSite, wayOf, type Port, type Site, type Way } from './site';
import { bodyOf, stageOf } from './explore';
import { arrivalDay, backPlan, drivenBy, idleShips, joinFuel, planVoyage, runPlan, shipOf, shuttleFuel, slotsOf, trips, voyageDays, wantShips, type Voyage } from './ships';
import { surfaceOf } from './world';
import { lackOfSite, takeForSites } from './mega';
import { breakGround, colonyOf, reserveCost, podRoom, reserveOf, spareLabor, startWaiting, tileTaken } from './missions';
import { addLog, foundColony, reopenColony } from './state';
import type { Amounts, Cargo, Colony, Cond, ExpeditionMission, GameState, Lane, Mission, Order, ResourceId, Run, Ship, SiteItem, TransportMission } from './types';

const S = RULES.shuttle, W = RULES.cargo, X = RULES.construction, DAYS = RULES.time.daysPerMonth, EPS = 1e-6;
export { arrivalDay, trips };
export const emptyCargo = (): Cargo => ({ goods: {}, people: 0, drones: 0, androids: 0, full: 0, empty: 0 });
export const goodsSlots = (a: Amounts) => entries(a).reduce((v, [, x]) => v + x, 0);
export type Party = ExpeditionMission['party'];
export const partySlots = (p: Party) => p.people * W.people + p.drones * W.drones + p.androids * W.androids;
export const partyLabor = (state: GameState, p: Party) => { const k = mightOf(state); return Math.floor(p.people + p.drones * k.drone + p.androids * k.android + 1e-9); };
export const cargoSlots = (c: Cargo) => goodsSlots(c.goods) + partySlots(c) + (c.full + c.empty) / W.podsPerSlot;
export const sumAmounts = (...list: Amounts[]) => { const out: Amounts = {}; for (const a of list) for (const [r, v] of entries(a)) out[r] = (out[r] ?? 0) + v; return out; };
/** 실은 양 가운데 도착해서 남는 몫. 에너지는 충전하고 방전하는 동안 절반을 잃는다 (4.2) */
export const keepOf = (r: ResourceId) => (r === 'energy' ? W.energyKeep : 1);
const discharged = (a: Amounts): Amounts => (a.energy ? { ...a, energy: a.energy * keepOf('energy') } : a);
const less = (a: Amounts, b: Amounts): Amounts => Object.fromEntries(entries(a).map(([r, v]) => [r, Math.max(0, v - (b[r] ?? 0))]));
export const sumCargo = (...list: Cargo[]) => list.reduce((a, c) => ({ goods: sumAmounts(a.goods, c.goods), people: a.people + c.people, drones: a.drones + c.drones, androids: a.androids + c.androids, full: a.full + c.full, empty: a.empty + c.empty }), emptyCargo());
type Haul = TransportMission | ExpeditionMission;
export const isHaul = (m: Mission): m is Haul => m.kind === 'transport' || m.kind === 'expedition';
/** 셔틀과 배가 싣고 가는 것 */
export const flying = (m: Haul) => sumCargo(...[...m.flights, ...m.runs].flatMap((x) => (x.cargo ? [x.cargo] : [])));
/** 아직 도착하지 않은 화물 모두 */
export const aboard = (m: TransportMission) => sumCargo(m.left, flying(m));

/** 그 천체와 궤도를 오가는 셔틀 수 */
export const fleet = (state: GameState, body = state.bodyId) => state.colonies.reduce((a, c) => a + (c.abandoned || c.bodyId !== body ? 0 : c.facilities.reduce((n, f) => n + (defOf(f).unique || running(f) ? defOf(f).shuttles ?? 0 : 0), 0)), 0);
const busy = (state: GameState, body: string) => state.missions.reduce((a, m) => a + (!isHaul(m) ? 0 : (m.via === 'shuttle' && m.body === body ? m.flights.length : 0)
  + m.runs.reduce((n, x) => n + (x.shuttles && (x.stage === 'lift' ? colonyOf(state, m.colonyId).bodyId : m.body) === body ? x.shuttles : 0), 0)), 0);
export const freeShuttles = (state: GameState, body = state.bodyId) => Math.max(0, fleet(state, body) - busy(state, body));
/** 지표 거점 (천체 표면에는 하나뿐) */
export const surfaceColony = (state: GameState, body = state.bodyId) => state.colonies.find((c) => c.kind === 'surface' && c.bodyId === body);
export const orbitColony = (state: GameState, body: string) => state.colonies.find((c) => c.kind === 'orbit' && c.bodyId === body);
export const placeSite = (state: GameState, body: string, where: 'surface' | 'orbit', c: Colony | null): Site => (c ? siteOf(state, c) : where === 'surface' ? surfaceSite(surfaceOf(state, body)) : orbitSite(state, body, 1, ''));
export const whereOf = (c: Colony) => (inSpace(c) ? 'orbit' as const : 'surface' as const);
/** 타고 있는 동안의 소비 (8.1). 가는 동안 드론과 안드로이드는 보관 상태라 먹지 않는다. 에너지는 실어 나르지 않는다 */
export function ration(party: Party, moving: number, staying: number, ratio: number, env: number): Amounts {
  const out: Amounts = {}, add = (use: Amounts, n: number, days: number, k: number) => { for (const [r, v] of entries(use)) if (r !== 'energy' && n && days) out[r] = (out[r] ?? 0) + v * n * days / DAYS * (r === 'goods' ? k : 1); };
  add(RULES.people.consume, party.people, moving + staying, env); add(RULES.drones.consume, party.drones, staying, 1); add(RULES.androids.consume, party.androids, staying, 1);
  return Object.fromEntries(entries(out).map(([r, v]) => [r, Math.ceil(v * ratio - 1e-9)]));
}

// ───────────────────────── 길과 추진제
export interface Route { via: 'shuttle' | 'ship'; from: Colony; to: Colony | null; body: string; where: 'surface' | 'orbit'; way: Way; a: Port | null; b: Port | null }
export function routeOf(state: GameState, fromId: number, body: string, where: 'surface' | 'orbit', toId: number | null): Route {
  const from = colonyOf(state, fromId), to = toId === null ? null : colonyOf(state, toId), via = from.bodyId === body ? 'shuttle' : 'ship';
  return { via, from, to, body, where, way: to ? wayOf(from, to) : inSpace(from) ? (where === 'orbit' ? 'level' : 'down') : 'up', a: portOf(state, from), b: portAt(state, body, where, to) };
}
/** 배를 댈 곳이 없으면 그 까닭 */
export function routeProblem(state: GameState, r: Route): string | null {
  if (r.via === 'shuttle') return fleet(state, r.body) ? null : '이 천체에 셔틀이 없음';
  if (!r.a) return `${r.from.name}은 중력이 높은 천체에 있어, 그 궤도에 우주 거점이 있어야 화물선이 댈 수 있음`;
  return r.b ? null : `${bodyOf(state, r.body).name}은 중력이 높아 궤도에 우주 거점을 먼저 세워야 함`;
}
/** 배가 아직 없을 때 어림에 쓰는 소형 화물선 */
const phantom = (a: Port): Ship => ({ id: -1, no: 0, name: '소형 화물선', tier: 1, body: a.body.id, at: a.dock, mission: null });
export interface Load { slots: number; goods: number; people: number; back: number; round: boolean; /** 싣고 가는 에너지. 발사대가 쓸 수 없다 */ energy?: number }
export interface Quote { propellant: number; driven: number; energy: number; out: number; back: number; voyage: Voyage | null; days: number; ships: Ship[]; ghost: boolean }
/** 이 화물을 옮기는 데 드는 추진제와 날. ships가 비면 배가 한 척 있다고 본다 */
export function quote(state: GameState, r: Route, load: Load, ships: Ship[], shuttles: number): Quote {
  const up = !inSpace(r.from), drive = (up || r.via === 'shuttle' && r.way === 'down') && load.slots ? drivenBy(state, r.from, load.goods, load.people, reserveOf(state, r.from, 'energy') + (load.energy ?? 0)) : { slots: 0, energy: 0 };
  if (r.via === 'shuttle') {
    const pad = up ? r.from : r.to, out = shuttleFuel(state, r.body, r.way, load.slots - drive.slots, pad), back = load.back ? shuttleFuel(state, r.body, r.way === 'up' ? 'down' : r.way === 'down' ? 'up' : 'level', load.back, pad) : 0;
    return { propellant: out + back, driven: drive.slots, energy: drive.energy, out, back, voyage: null, days: load.slots ? arrivalDay(load.slots, shuttles) : 0, ships: [], ghost: false };
  }
  if (!r.a || !r.b) return { propellant: 0, driven: 0, energy: 0, out: 0, back: 0, voyage: null, days: 0, ships: [], ghost: false };
  const ghost = !ships.length, list = ghost ? [phantom(r.a)] : ships;
  const v = planVoyage(state, r.a, r.b, r.from, r.to, list, load.slots, { driven: drive.slots, round: load.round, back: load.back, fleet: { a: fleet(state, r.from.bodyId), b: fleet(state, r.body) } });
  return { propellant: v.fuel, driven: drive.slots, energy: drive.energy, out: v.out, back: v.home, voyage: v, days: v.days, ships: list, ghost };
}
/** 고른 배, 고르지 않았으면 쓸 만한 배를 척수만큼 */
export function chooseShips(state: GameState, r: Route, picked: number[], want: number): Ship[] {
  if (r.via === 'shuttle') return [];
  return picked.length ? picked.map((id) => shipOf(state, id)).filter((x) => x) : idleShips(state, r.a).slice(0, want);
}

// ───────────────────────── 건설 미션
export interface ExpeditionDraft {
  from: number; to: number | null; /** 비우면 개척선이 머무는 천체의 지표 */ body?: string; where?: 'surface' | 'orbit';
  items: { type: string; tier?: number; tile: number; repair?: boolean }[]; party: Party; ration: number; shuttles: number; partyBack: boolean; goodsBack: boolean;
  /** 고른 배. 비우면 자동 */ ships?: number[];
}
export interface ExpeditionPlan {
  route: Route; items: { cost: Amounts; arrive: number; done: number }[]; supplies: Amounts; eat: Amounts; cost: Amounts; propellant: number; quote: Quote; slots: number; back: number; trips: number; first: number; lastArrival: number; days: number;
}
export function draftRoute(state: GameState, d: ExpeditionDraft): Route {
  const to = d.to === null ? null : colonyOf(state, d.to);
  return routeOf(state, d.from, to?.bodyId ?? d.body ?? state.bodyId, to ? whereOf(to) : d.where ?? 'surface', d.to);
}
/** 하루치 공사. 자재가 온 시설마다 기준 관리력을 넣고 남는 관리력은 위에서부터 3배까지 더한다 (4.6) */
function workDay(items: SiteItem[], ready: (i: number) => boolean, labor: number, baseFirst: boolean, dig?: (x: SiteItem, days: number) => boolean): number[] {
  const open = items.map((_, i) => i).filter((i) => !items[i].done && ready(i) && (!baseFirst || i === 0 || items[0].done));
  const give = new Map<number, number>(), finished: number[] = [];
  for (const i of open) { const n = defOf(items[i]).crew; if (labor >= n) { give.set(i, n); labor -= n; } }
  for (const [i, n] of give) { const more = Math.min(labor, defOf(items[i]).crew * (X.investMax - 1)); give.set(i, n + more); labor -= more; }
  for (const [i, n] of give) {
    const x = items[i], d = defOf(x), days = d.days * (x.repair ? X.repairTime : 1), speed = (n / d.crew) ** X.investPower;
    if (x.late) { x.late.left -= speed; if (x.late.left > 1e-9) continue; }
    else {
      x.progress = Math.min(1, x.progress + speed / days);
      if (x.progress < 1 - 1e-9 || dig?.(x, days)) continue;
    }
    x.progress = 1; x.done = true; finished.push(i);
  }
  return finished;
}
/** 자재, 기간, 추진제를 미리 계산한다. 셔틀을 이 미션만 쓴다고 본다 */
export function planExpedition(state: GameState, d: ExpeditionDraft): ExpeditionPlan {
  const r = draftRoute(state, d), target = r.to, fresh = !target || !!target.abandoned, site = placeSite(state, r.body, r.where, target);
  const costs = d.items.map((x) => { const c = costAt(state, site, x.tile, defOf(x)); return x.repair ? Object.fromEntries(entries(c).map(([q, v]) => [q, Math.ceil(v * X.repairCost)])) as Amounts : sumAmounts(c, r.where === 'surface' ? reserveCost(state, null, x.tile, x.type, r.body, x.tier) : {}); });
  const labor = partyLabor(state, d.party), n = Math.max(1, d.shuttles), build = costs.reduce((a, c) => a + goodsSlots(c), 0), homeDays = r.via === 'shuttle' ? S.days : r.a && r.b ? voyageDays(state, 1, r.body, r.from.bodyId) + (r.a.shuttle ? S.days : 0) + (r.b.shuttle ? S.days : 0) : 0;
  const home = d.partyBack ? ration(d.party, homeDays, 0, 1, site.env) : {};
  let supplies: Amounts = {}, eat: Amounts = {}, arrive: number[] = [], done: number[] = [], days = S.days, first = S.days, last = S.days, slots = 0, back = 0, q!: Quote;
  for (let round = 0; round < 6; round++) {
    slots = partySlots(d.party) + goodsSlots(supplies) + build;
    back = (d.partyBack ? partySlots(d.party) + goodsSlots(home) : 0) + (d.goodsBack && fresh ? goodsSlots(supplies) * Math.max(0, 1 - 1 / d.ration) : 0);
    const want = r.via === 'ship' ? wantShips(state, r.a, slots) : 0;
    q = quote(state, r, { slots, goods: goodsSlots(supplies) + build, people: partySlots(d.party), back, round: false }, chooseShips(state, r, d.ships ?? [], want), n);
    const sails = [...q.voyage?.sails ?? []].sort((x, y) => x.arrive - y.arrive);
    // 앞에서부터 쌓인 칸이 모두 내리는 날
    const landed = (need: number) => { if (r.via === 'shuttle') return arrivalDay(need, n); let sum = 0; for (const x of sails) if ((sum += x.slots) >= need - EPS) return x.arrive; return sails.at(-1)?.arrive ?? 0; };
    first = landed(partySlots(d.party)); last = landed(slots);
    let sum = partySlots(d.party) + goodsSlots(supplies);
    arrive = costs.map((c) => landed(sum += goodsSlots(c)));
    const items: SiteItem[] = d.items.map((x, i) => ({ ...x, cost: costs[i], progress: 0, done: false }));
    done = items.map(() => Infinity);
    if (labor >= Math.max(1, ...items.map((x) => defOf(x).crew))) {
      for (let day = first, end = first + 40000; items.some((x) => !x.done) && day < end; day++) for (const i of workDay(items, (i) => arrive[i] <= day, labor, fresh)) done[i] = day;
    }
    days = Math.max(first, ...done);
    const need = ration(d.party, first, fresh && Number.isFinite(days) ? days - first : 0, d.ration, site.env), next = sumAmounts(need, home);
    eat = ration(d.party, first, 0, 1, site.env);
    const same = JSON.stringify(next) === JSON.stringify(supplies);
    supplies = next;
    if (same) break;
  }
  return { route: r, items: costs.map((cost, i) => ({ cost, arrive: arrive[i], done: done[i] })), supplies, eat, cost: sumAmounts(supplies, ...costs), propellant: q.propellant, quote: q, slots, back, trips: r.via === 'shuttle' ? trips(slots) : q.voyage?.sails.length ?? 0, first, lastArrival: last, days };
}
export function expeditionProblem(state: GameState, d: ExpeditionDraft): string | null {
  const r = draftRoute(state, d), target = r.to, fresh = !target || !!target.abandoned, b = bodyOf(state, r.body), orbit = r.where === 'orbit', center = orbit ? 'control' : 'base';
  if (orbit && b.kind === 'asteroid') return '소행성에는 지표에 거점을 세움';
  if (!orbit && !b.cols) return '표면이 없는 천체';
  if (!orbit && stageOf(state, r.body) < 2) return '궤도 탐사(2단계)를 마쳐야 지을 수 있음';
  if (!target && (orbit ? orbitColony(state, r.body) : surfaceColony(state, r.body))) return orbit ? '이 천체의 궤도에는 이미 우주 거점이 있음' : '이 천체의 표면에는 이미 거점이 있음';
  if (fresh && state.missions.some((m) => m.kind === 'expedition' && m.fresh && m.body === r.body && m.where === r.where)) return '이미 거점을 여는 미션이 있음';
  if (target?.id === d.from) return '출발 거점과 건설 거점이 같음';
  const road = routeProblem(state, r);
  if (road) return road;
  if (!d.items.length) return '지을 것이 없음';
  if (!target && d.items[0].type !== center) return `새 거점은 ${facilityDef(center).name}부터 지어야 함`;
  const site = placeSite(state, r.body, r.where, target), seen = new Set<number>();
  for (const x of d.items) {
    const def = defOf(x), first = !target && x === d.items[0];
    const why = x.repair ? null : seen.has(x.tile) || tileTaken(state, target, x.tile, r.body, r.where) ? '이미 쓰는 타일' : def.unique && !first ? '거점마다 하나만 지을 수 있음' : tierProblem(state, x.type, x.tier ?? 1, target) ?? (def.unique && orbit ? null : site.problem(x.tile, def));
    if (why) return `${def.name}: ${why}`;
    seen.add(x.tile);
  }
  const need = Math.max(...d.items.map((x) => defOf(x).crew));
  if (partyLabor(state, d.party) < need) return `공사 인원이 ${need}단위 이상 있어야 함`;
  if (d.party.people && !orbit && b.gravity > 1.5) return '사람이 살 수 없는 중력(1.5 G 초과)';
  return null;
}
export function orderExpedition(state: GameState, d: ExpeditionDraft): string | null {
  const problem = expeditionProblem(state, d);
  if (problem) return problem;
  state.missions.push(makeExpedition(state, d, planExpedition(state, d)));
  startWaiting(state, d.from);
  return null;
}
const base = (state: GameState, colonyId: number) => ({ id: state.nextId++, colonyId, status: 'waiting' as const, progress: 0, invest: 1, paid: {}, paidUp: false, crew: noCrew(), missing: [] as string[] });
const hauling = (via: 'shuttle' | 'ship', body: string, shuttles: number, picked: number[], want: number, round: boolean) => ({ via, body, shuttles: Math.max(1, shuttles), flights: [], picked: [...picked], want, ships: [], runs: [], fuel: 0, round, driven: 0, propellant: 0, launchEnergy: 0, eat: {} });
const makeExpedition = (state: GameState, d: ExpeditionDraft, plan: ExpeditionPlan): ExpeditionMission => ({
  ...base(state, d.from), ...hauling(plan.route.via, plan.route.body, d.shuttles, d.ships ?? [], Math.max(1, plan.quote.ships.length), false), kind: 'expedition', to: d.to, where: plan.route.where, fresh: !plan.route.to || !!plan.route.to.abandoned,
  items: d.items.map((x, i) => ({ ...x, cost: plan.items[i].cost, progress: 0, done: false })), party: { ...d.party }, ration: d.ration, supplies: plan.supplies, eat: plan.eat, propellant: plan.propellant,
  head: partySlots(d.party) + goodsSlots(plan.supplies), total: plan.slots, sent: 0, landed: 0, spare: {}, partyBack: d.partyBack, goodsBack: d.goodsBack,
});
/** 등록하면 바로 시작하지 못하는 이유. 비어 있으면 바로 시작한다 */
export function expeditionMissing(state: GameState, d: ExpeditionDraft, plan: ExpeditionPlan) { const id = state.nextId, m = makeExpedition(state, d, plan); state.nextId = id; return haulMissing(state, m); }

// ───────────────────────── 수송 미션
export const oneOrder = (): Order => ({ mode: 'fixed', levels: {}, keep: false, times: 1, every: 'back', months: 12, when: [], until: null });
/** 전체 화물과 추진제를 시작할 때 한 번에 내고 끝나는 수송 */
export const isSimple = (o: Order) => o.mode === 'fixed' && o.times === 1 && !o.when.length && !o.until;
export interface TransportDraft { from: number; to: number; cargo: Cargo; shuttles: number; ships?: number[]; round?: boolean; order?: Order; /** 빈 배 이동 */ move?: boolean; /** 고치고 있는 미션. 저장하면 그 자리를 새 미션이 이어받는다 */ edit?: { id: number; hold: boolean } }
export const transportRoute = (state: GameState, from: number, to: number) => { const t = colonyOf(state, to); return routeOf(state, from, t.bodyId, whereOf(t), to); };
const loadOf = (c: Cargo, round: boolean): Load => ({ slots: cargoSlots(c), goods: goodsSlots(c.goods) + (c.full + c.empty) / W.podsPerSlot, people: partySlots(c), back: 0, round, energy: c.goods.energy ?? 0 });
/** 사람이 가는 동안 먹을 몫. 짐이 도착하는 날을 어림해 정한다 */
function mealFor(state: GameState, r: Route, c: Cargo) { return ration(c, r.via === 'shuttle' ? S.days : r.a && r.b ? voyageDays(state, 1, r.from.bodyId, r.body) + (r.a.shuttle ? S.days : 0) + (r.b.shuttle ? S.days : 0) : 0, 0, 1, siteOf(state, r.from).env); }
export function planTransport(state: GameState, d: TransportDraft) {
  const r = transportRoute(state, d.from, d.to), to = r.to!, o = d.order ?? oneOrder(), food = mealFor(state, r, d.cargo);
  const all = o.mode === 'multi' ? multiLoad(state, r, d) : o.mode === 'fixed' ? sumCargo(d.cargo, { ...emptyCargo(), goods: food }) : { ...emptyCargo(), goods: wanted(state, r.from, to, o, Infinity).goods }, slots = cargoSlots(all);
  const ships = chooseShips(state, r, d.ships ?? [], d.move ? 1 : wantShips(state, r.a, slots)), q = quote(state, r, { ...loadOf(all, d.round ?? !isSimple(o)) }, ships, Math.max(1, d.shuttles));
  const caps = storageCaps(state, to), over: Amounts = {};
  if (o.mode === 'fixed') for (const [g, v] of entries(d.cargo.goods)) { const x = to.stock[g] + v * keepOf(g) - caps[g]; if (x > 0.5) over[g] = x; }
  return { route: r, food, load: all, slots, trips: r.via === 'shuttle' ? trips(slots) : q.voyage?.sails.length ?? 0, days: q.days, propellant: q.propellant, quote: q, over, efficiency: launchEfficiency(state, inSpace(r.from) ? to : r.from) };
}
/** 고른 배나 셔틀이 한 번씩 모두 가득 채워 떠날 때의 화물. 자원은 차례대로 나눠 맡는다 */
function multiLoad(state: GameState, r: Route, d: TransportDraft): Cargo {
  const lanes = d.order?.lanes ?? [], caps = r.via === 'shuttle' ? Array<number>(Math.max(1, d.shuttles)).fill(S.capacity) : (() => { const list = chooseShips(state, r, d.ships ?? [], 1); return list.length ? list.map(slotsOf) : [RULES.cargoShip.tiers[0].slots]; })();
  return { ...emptyCargo(), goods: lanes.length ? sumAmounts(...caps.map((v, i) => ({ [lanes[i % lanes.length].resource]: v }))) : {} };
}
export function transportProblem(state: GameState, d: TransportDraft): string | null {
  const to = colonyOf(state, d.to), o = d.order ?? oneOrder();
  if (d.from === d.to) return '출발지와 도착지가 같음';
  if (to.abandoned) return '버려진 거점에는 재건 미션만 보낼 수 있음';
  const r = transportRoute(state, d.from, d.to), road = routeProblem(state, r);
  if (road) return road;
  if (o.mode === 'multi') return !o.lanes?.length ? '보낼 자원을 고르지 않음' : null;
  if (o.mode === 'fixed' ? !d.move && cargoSlots(d.cargo) <= 0 : !entries(o.levels).length && o.site === undefined) return o.mode === 'fixed' ? '실을 것이 없음' : '기준을 정한 자원이 없음';
  if (o.mode === 'fixed' && (d.cargo.people || d.cargo.full) && !inSpace(to) && siteOf(state, to).body.gravity > 1.5) return '사람이 살 수 없는 중력(1.5 G 초과)';
  return null;
}
const makeTransport = (state: GameState, d: TransportDraft): TransportMission => {
  const plan = planTransport(state, d), o = structuredClone(d.order ?? oneOrder()), simple = isSimple(o), cargo = simple ? { ...structuredClone(d.cargo), goods: sumAmounts(d.cargo.goods, plan.food) } : emptyCargo();
  return { ...base(state, d.from), ...hauling(plan.route.via, plan.route.body, d.shuttles, d.ships ?? [], Math.max(1, plan.quote.ships.length), d.round ?? !simple), kind: 'transport', to: d.to, base: structuredClone(d.cargo), cargo, left: structuredClone(cargo), eat: simple ? plan.food : {}, order: o, rounds: 0, nextDay: 0, hold: false, ending: false, told: false,
    ...(simple ? {} : { status: 'active' as const, paidUp: true }) };
};
export function orderTransport(state: GameState, d: TransportDraft): string | null {
  const problem = transportProblem(state, d);
  if (problem) return problem;
  const m = makeTransport(state, d);
  state.missions.push(m);
  if (d.move) { m.status = 'active'; m.paidUp = true; m.rounds = 1; m.ending = true; m.move = true; for (const x of chooseShips(state, transportRoute(state, d.from, d.to), m.picked, 1)) takeShip(m, x); moveShips(state, m); return m.runs.length ? null : dropMission(state, m, '추진제가 모자라 떠날 수 없음'); }
  if (m.status === 'active') nextRound(state, m); else startWaiting(state, d.from);
  return null;
}
const dropMission = (state: GameState, m: TransportMission, why: string) => { for (const id of [...m.ships]) freeShip(state, m, id); state.missions = state.missions.filter((x) => x !== m); return why; };
export function transportMissing(state: GameState, d: TransportDraft) { const id = state.nextId, m = makeTransport(state, d); state.nextId = id; if (m.status === 'waiting') return haulMissing(state, m); m.nextDay = 0; return roundMissing(state, m).missing; }
/** 빈 배를 다른 거점으로 (4.2). 떠나는 거점이 추진제를 낸다 */
export function orderShipMove(state: GameState, ship: Ship, to: number): string | null {
  if (ship.mission !== null || ship.at === null) return '운항 중인 배';
  const t = colonyOf(state, to), port = portOf(state, t);
  if (!port) return '배를 댈 곳이 없음';
  if (port.dock === ship.at) return '이미 그곳에 있음';
  if (port.body.id === ship.body) { ship.at = port.dock; return null; }
  return orderTransport(state, { from: ship.at, to, cargo: emptyCargo(), shuttles: 1, ships: [ship.id], move: true });
}

/** 그 거점으로 가고 있거나 떠나기를 기다리는 자원 (도착해서 남을 양) */
export function incoming(state: GameState, to: number): Amounts {
  return discharged(sumAmounts(...state.missions.flatMap((m) => (m.kind === 'transport' && m.to === to && m.colonyId !== to && m.status === 'active' ? [aboard(m).goods] : []))));
}
/** 채우기·덜어 내기에서 이번에 보낼 양. reached = 실제 비축으로 이미 이룸 */
export function wanted(state: GameState, from: Colony, to: Colony, o: Order, room: number) {
  const caps = storageCaps(state, to), coming = incoming(state, to.id), goods: Amounts = {}, site = o.site === undefined ? null : lackOfSite(state, o.site);
  let need = 0, reached = true;
  if (site) for (const [r, v] of entries(site)) {
    // 건설 사이트로 가는 화물은 거점의 저장 상한에 걸리지 않는다. 반복하면 다음 단계의 자재까지 이어서 보낸다
    const have = from.stock[r] - reserveOf(state, from, r), want = Math.max(0, Math.ceil((v - (coming[r] ?? 0) - Math.max(0, to.stock[r] - reserveOf(state, to, r))) / keepOf(r))), put = Math.min(want, Math.max(0, Math.floor(have)), room);
    reached = false; need += want;
    if (put >= 1) { goods[r] = put; room -= put; }
  }
  if (site && o.site !== undefined && state.megas.some((m) => m.id === o.site && m.finished === undefined)) reached = false;
  if (!site) for (const [r, level] of entries(o.levels)) {
    const space = (caps[r] - to.stock[r] - (coming[r] ?? 0)) / keepOf(r), have = from.stock[r] - reserveOf(state, from, r);
    const want = Math.max(0, Math.floor(o.mode === 'fill' ? (Math.min(level, caps[r]) - to.stock[r] - (coming[r] ?? 0)) / keepOf(r) : Math.min(from.stock[r] - level, space, have)));
    if (o.mode === 'fill' ? to.stock[r] < Math.min(level, caps[r]) - 1 : from.stock[r] > level + 1) reached = false;
    need += want;
    const v = Math.min(want, Math.max(0, Math.floor(have)), room);
    if (v >= 1) { goods[r] = v; room -= v; }
  }
  return { goods, need, reached };
}
export function condMet(state: GameState, c: Cond): boolean {
  if (c.kind === 'date') return state.day >= c.day;
  const k = state.colonies.find((x) => x.id === c.colony);
  if (!k) return false;
  const v = k.stock[c.resource], limit = c.pct ? storageCaps(state, k)[c.resource] * c.value / 100 : c.value;
  return c.op === 'ge' ? v >= limit - EPS : v <= limit + EPS;
}
const moreRounds = (m: TransportMission) => !m.ending && (m.order.mode !== 'fixed' || !m.order.times || m.rounds < m.order.times);
/** 다음 회차를 떠나지 못하는 까닭과 그때 실을 화물 */
function roundMissing(state: GameState, m: TransportMission): { missing: string[]; cargo?: Cargo; end?: boolean } {
  const o = m.order, from = colonyOf(state, m.colonyId), to = colonyOf(state, m.to), r = transportRoute(state, m.colonyId, m.to);
  if (o.mode === 'multi') {
    const craft = nextCraft(state, m), coming = incoming(state, m.to);
    if (!craft) return { missing: [r.via === 'ship' ? '놀고 있는 화물선' : '놀고 있는 셔틀'] };
    const { room, ships } = craft, why = (o.lanes ?? []).map((x) => laneMissing(state, from, to, x, room, coming[x.resource] ?? 0));
    return { missing: why.every((x) => x) ? why as string[] : haulMissing(state, { ...m, left: { ...emptyCargo(), goods: { [o.lanes![why.indexOf(null)].resource]: room } }, status: 'waiting' }, ships) };
  }
  if (o.until && condMet(state, o.until)) return { missing: [], end: true };
  if (state.day < m.nextDay) return { missing: ['다음 출발일'] };
  if (!o.when.every((c) => condMet(state, c))) return { missing: ['출발 조건'] };
  const ships = m.ships.length ? m.ships.map((id) => shipOf(state, id)) : chooseShips(state, r, m.picked, m.want), here = ships.filter((x) => !m.runs.some((q) => q.ship === x.id) && x.at === r.a?.dock);
  if (r.via === 'ship' && !ships.length) return { missing: ['화물선 (먼저 건조해야 함)'] };
  let cargo: Cargo, meal: Amounts = {};
  if (o.mode === 'fixed') { meal = mealFor(state, r, m.base); cargo = { ...structuredClone(m.base), goods: sumAmounts(m.base.goods, meal) }; }
  else {
    const room = r.via === 'shuttle' ? Infinity : (here.length ? here : ships).reduce((a, x) => a + slotsOf(x), 0), w = wanted(state, from, to, o, room), got = goodsSlots(w.goods);
    if (w.reached && !o.keep) return { missing: [], end: true };
    if (!w.need) return { missing: [w.reached ? '기준을 채운 상태' : o.mode === 'fill' ? '가는 중인 화물' : '도착지의 빈자리'] };
    if (got < Math.min(w.need, room, r.via === 'shuttle' ? S.capacity : Infinity) * RULES.cargoShip.minLoad) return { missing: ['실을 양이 모이기를 기다림'] };
    cargo = { ...emptyCargo(), goods: w.goods };
  }
  const probe: TransportMission = { ...m, left: cargo, eat: meal, status: 'waiting' };
  return { missing: haulMissing(state, probe, ships), cargo };
}
/** 복수 자원 반복 보급: 그 자원을 한 대 가득(room칸) 보낼 수 없는 까닭 (4.2). coming = 도착지로 가고 있는 양 */
export function laneMissing(state: GameState, from: Colony, to: Colony, x: Lane, room: number, coming: number): string | null {
  const name = resource[x.resource].name, have = from.stock[x.resource];
  if (have < x.above - EPS) return `${name}: 출발지 ${Math.ceil(x.above - have).toLocaleString()} 부족`;
  if (to.stock[x.resource] + coming > x.below + EPS) return coming > 0.5 && to.stock[x.resource] <= x.below + EPS ? `${name}: 가는 중인 화물로 충분` : `${name}: 도착지에 충분`;
  const lack = room + reserveOf(state, from, x.resource) - have;
  return lack > EPS ? `${name}: 가득 싣기에 ${Math.ceil(lack).toLocaleString()} 부족` : null;
}
/** 복수 자원 반복 보급에서 다음에 떠날 배나 셔틀의 칸. 없으면 null */
function nextCraft(state: GameState, m: TransportMission): { room: number; ships: Ship[] } | null {
  if (m.via === 'shuttle') return m.flights.length < m.shuttles && freeShuttles(state, m.body) > 0 ? { room: S.capacity, ships: [] } : null;
  const r = transportRoute(state, m.colonyId, m.to), list = m.ships.length ? m.ships.map((id) => shipOf(state, id)) : chooseShips(state, r, m.picked, m.want);
  const free = list.filter((x) => !m.runs.some((q) => q.ship === x.id) && !x.repair && !x.leaving && (x.mission === null || x.mission === m.id)), here = free.find((x) => x.at === r.a?.dock) ?? (m.ships.length ? undefined : free[0]);
  return here ? { room: slotsOf(here), ships: [here] } : null;
}
/** 복수 자원 반복 보급의 출발. 놀고 있는 배나 셔틀마다 조건이 맞는 자원을 차례대로 하나씩 가득 싣는다 */
function multiRound(state: GameState, m: TransportMission) {
  const o = m.order, lanes = o.lanes ?? [], from = colonyOf(state, m.colonyId), to = colonyOf(state, m.to);
  if (o.until && condMet(state, o.until)) { m.ending = true; m.missing = []; return; }
  // 다른 미션을 마친 배도 고른 배라면 함께 나른다
  if (m.ships.length) for (const id of m.picked) if (!m.ships.includes(id) && shipOf(state, id)?.mission === null) takeShip(m, shipOf(state, id));
  for (let guard = 0; guard < 100 && cargoSlots(m.left) <= EPS; guard++) {
    const craft = nextCraft(state, m), coming = incoming(state, m.to), why: string[] = [];
    if (!craft) { m.missing = guard || m.flights.length || m.runs.length || m.ships.length ? [] : [m.via === 'ship' ? '놀고 있는 화물선' : '놀고 있는 셔틀']; return; }
    const { room, ships } = craft;
    let gone = false;
    for (let k = 0; k < lanes.length && !gone; k++) {
      const at = ((o.turn ?? 0) + k) % lanes.length, x = lanes[at], stop = laneMissing(state, from, to, x, room, coming[x.resource] ?? 0);
      if (stop) { why.push(stop); continue; }
      const cargo: Cargo = { ...emptyCargo(), goods: { [x.resource]: room } }, lack = haulMissing(state, { ...m, left: cargo, eat: {}, status: 'waiting' }, ships);
      if (lack.length) { why.push(`${resource[x.resource].name}: ${lack.join(', ')} 부족`); continue; }
      m.left = cargo; m.rounds++; x.sent = (x.sent ?? 0) + 1; o.turn = (at + 1) % lanes.length;
      startHaul(state, m, ships); m.cargo = structuredClone(aboard(m)); gone = true;
    }
    if (!gone) { m.missing = why; return; }
  }
}
/** 반복 수송의 다음 회차 (4.2). 앞 회차의 화물이 모두 떠난 뒤 배나 셔틀이 있을 때 살핀다 */
function nextRound(state: GameState, m: TransportMission) {
  if (!moreRounds(m) || m.hold || cargoSlots(m.left) > EPS) return;
  if (m.order.mode === 'multi') { multiRound(state, m); return; }
  if (m.via === 'shuttle' ? m.order.every !== 'months' && m.flights.length > 0 : m.ships.length > 0 && !m.ships.some((id) => !m.runs.some((r) => r.ship === id) && shipOf(state, id).at === portOf(state, colonyOf(state, m.colonyId))?.dock)) return;
  const x = roundMissing(state, m);
  m.missing = x.missing;
  if (x.end) { m.ending = true; return; }
  if (x.missing.length || !x.cargo) {
    if (x.cargo && x.missing.length && !m.told) { m.told = true; addLog(state, 'warn', `${colonyOf(state, m.to).name} 수송의 다음 회차가 기다림: ${x.missing.join(', ')}`, m.colonyId); }
    return;
  }
  m.told = false; m.rounds++; m.nextDay = m.order.every === 'months' ? state.day + m.order.months * DAYS : 0;
  m.cargo = structuredClone(x.cargo); m.left = x.cargo;
  m.eat = m.order.mode === 'fixed' ? sumAmounts(m.eat, mealFor(state, transportRoute(state, m.colonyId, m.to), m.base)) : m.eat;
  startHaul(state, m);
}

/** 개조를 마친 배가 하던 반복 수송으로 돌아간다 */
export function rejoin(state: GameState, m: TransportMission, ship: Ship) { takeShip(m, ship); m.hold = false; m.missing = []; moveShips(state, m); nextRound(state, m); }
/** 자원을 싣고 떠났거나 돌아오는 중인지. 아니면 잃는 것 없이 고칠 수 있다 */
export const underway = (m: TransportMission) => m.status !== 'waiting' && (m.flights.length > 0 || m.runs.length > 0 || cargoSlots(m.left) > EPS);
/** 떠나지 않은 수송을 고치기 시작한다. 고치는 동안에는 새로 떠나지 않고, 묶여 있던 배도 풀어 준다 */
export function beginEdit(state: GameState, m: TransportMission): TransportDraft['edit'] {
  const hold = m.hold;
  if (m.status !== 'waiting' && !hold) holdRounds(state, m);
  return { id: m.id, hold };
}
/** 고치기를 그만두면 하던 대로 되돌린다 */
export function dropEdit(state: GameState, e: NonNullable<TransportDraft['edit']>) { const m = state.missions.find((x) => x.id === e.id); if (m?.kind === 'transport' && m.hold && !e.hold) holdRounds(state, m); }
/** 고친 내용으로 바꾼다. 새 미션은 목록에서 앞 미션의 자리를 이어받는다 */
export function replaceTransport(state: GameState, d: TransportDraft): string | null {
  const problem = transportProblem(state, d), old = state.missions.find((x) => x.id === d.edit?.id);
  if (problem) return problem;
  if (old?.kind !== 'transport') return orderTransport(state, d);
  if (underway(old)) return '이미 떠난 미션';
  const at = state.missions.indexOf(old);
  refuel(state, old); for (const id of [...old.ships]) freeShip(state, old, id);
  state.missions.splice(at, 1);
  const why = orderTransport(state, d);
  if (why) { state.missions.splice(at, 0, old); return why; }
  const i = state.missions.findLastIndex((x) => x.kind === 'transport' && x.colonyId === d.from && x.to === d.to), [made] = state.missions.splice(i, 1);
  state.missions.splice(at, 0, made);
  return null;
}
/** 다음 회차 보류를 켜고 끈다. 켜면 돌아온 배가 풀려난다 */
export function holdRounds(state: GameState, m: TransportMission) { m.hold = !m.hold; m.told = false; m.missing = m.hold ? ['다음 회차 보류'] : []; if (m.via === 'ship') moveShips(state, m); if (!m.hold) nextRound(state, m); }
/** 반복 미션에서 배를 뺀다. 가는 중이면 다음에 정박할 때 빠진다 (4.6) */
export function leaveMission(state: GameState, id: number): string | null {
  const ship = shipOf(state, id), m = state.missions.find((x) => x.id === ship.mission);
  if (m?.kind !== 'transport' || isSimple(m.order)) return '반복 수송을 하는 배만 뺄 수 있음';
  ship.leaving = true; m.picked = m.picked.filter((x) => x !== id); m.want = Math.max(0, m.ships.length - 1);
  if (!m.want) { m.hold = true; m.missing = ['다음 회차 보류']; }
  moveShips(state, m);
  return null;
}

// ───────────────────────── 시작
/** 되돌아오는 화물은 출발지와 도착지가 같다. 도착 쪽은 그 천체의 궤도로만 센다 */
export const missionRoute = (state: GameState, m: Haul): Route => (m.kind === 'transport' && m.to === m.colonyId ? routeOf(state, m.colonyId, m.body, 'orbit', null) : routeOf(state, m.colonyId, m.body, m.kind === 'transport' ? whereOf(colonyOf(state, m.to)) : m.where, m.to));
export const haulCost = (m: Haul): Amounts => sumAmounts(m.kind === 'transport' ? m.left.goods : sumAmounts(m.supplies, ...m.items.map((x) => x.cost)), { propellant: m.propellant }, m.launchEnergy ? { energy: m.launchEnergy } : {});
/** 돌아올 때 싣는 칸 */
const backSlots = (m: ExpeditionMission) => (m.partyBack ? partySlots(m.party) : 0) + (m.goodsBack && m.fresh ? goodsSlots(m.supplies) * Math.max(0, 1 - 1 / m.ration) : 0);
/** 지금 배로 계산한 추진제와 발사 에너지를 미션에 적는다 */
function price(state: GameState, m: Haul, ships: Ship[]) {
  const r = missionRoute(state, m), load = m.kind === 'transport' ? loadOf(m.left, m.round) : { slots: m.total, goods: m.total - partySlots(m.party), people: partySlots(m.party), back: backSlots(m), round: false };
  const q = quote(state, r, load, ships, m.shuttles);
  m.propellant = q.propellant; m.driven = q.driven; m.launchEnergy = q.energy;
}
export function haulMissing(state: GameState, m: Haul, own?: Ship[]): string[] {
  const c = colonyOf(state, m.colonyId), r = missionRoute(state, m), caps = storageCaps(state, c), out: string[] = [], who = m.kind === 'transport' ? m.left : m.party, ships = own ?? chooseShips(state, r, m.picked, m.want);
  const road = routeProblem(state, r);
  if (road) return [road];
  price(state, m, ships);
  for (const [k, v] of entries(haulCost(m))) {
    const keep = reserveOf(state, c, k);
    if (v + keep > caps[k] + EPS) out.push(`${resource[k].name} 저장 상한 부족`);
    else if (v + keep - c.stock[k] > EPS) out.push(`${resource[k].name} ${Math.ceil(v + keep - c.stock[k]).toLocaleString()}`);
  }
  const spare = m.kind === 'transport' ? { human: c.people, drone: c.drones.active + c.drones.stored, android: c.androids.active + c.androids.stored } : bodiesFree(state, c);
  for (const [have, want, name] of [[spare.human, who.people, '사람'], [spare.drone, who.drones, '드론'], [spare.android, who.androids, '안드로이드']] as const) if (want > have) out.push(`${m.kind === 'transport' ? '' : '남는 '}${name} ${want - have}단위`);
  if (m.kind === 'transport' && (m.left.full || m.left.empty)) {
    const pods = c.facilities.reduce((a, f) => ({ full: a.full + (f.pods?.full ?? 0), empty: a.empty + (f.pods?.empty ?? 0) }), { full: 0, empty: 0 });
    if (pods.full < m.left.full) out.push('찬 포드');
    if (pods.empty < m.left.empty) out.push('빈 포드');
    if (podRoom(colonyOf(state, m.to)) < m.left.full + m.left.empty) out.push('도착지 동면 시설 자리');
  }
  if (m.via === 'shuttle') { if (!freeShuttles(state, m.body)) out.push('셔틀'); return out; }
  if (!ships.length) out.push('화물선 (먼저 건조해야 함)');
  for (const x of ships) {
    if (x.mission !== null && x.mission !== m.id) out.push(`${x.name} (다른 미션 중)`);
    else if (x.at !== null && x.at !== r.a!.dock && x.mission === null) { const need = joinFuel(state, x, r.a!), have = colonyOf(state, x.at).stock.propellant; if (need > have) out.push(`${x.name} 합류 추진제 ${Math.ceil(need - have)}`); }
  }
  return out;
}
/** 시설과 공사에 매이지 않은 사람과 기계 (단위) */
const bodiesFree = (state: GameState, c: Colony) => { const s = spareLabor(state, c), k = mightOf(state); return { human: s.human, drone: Math.floor(s.drone / k.drone + 1e-9), android: Math.floor(s.android / k.android + 1e-9) }; };
function takeMachines(m: { active: number; stored: number }, n: number) { const s = Math.min(n, m.stored); m.stored -= s; m.active -= n - s; }
function takeShip(m: Haul, ship: Ship) { ship.mission = m.id; if (!m.ships.includes(ship.id)) m.ships.push(ship.id); }
function freeShip(state: GameState, m: Haul, id: number) { const x = shipOf(state, id); x.mission = null; delete x.stuck; delete x.leaving; m.ships = m.ships.filter((k) => k !== id); m.runs = m.runs.filter((q) => q.ship !== id); }
/** 시작: 자원과 인원, 추진제를 출발 거점에서 모두 덜어 낸다 */
export function startHaul(state: GameState, m: Haul, craft?: Ship[]) {
  const c = colonyOf(state, m.colonyId), who = m.kind === 'transport' ? m.left : m.party;
  if (m.via === 'ship' && !m.ships.length) for (const x of chooseShips(state, missionRoute(state, m), m.picked, m.want)) if (!craft || x.mission === null) takeShip(m, x);
  price(state, m, craft ?? m.ships.map((id) => shipOf(state, id)));
  m.paid = haulCost(m); m.paidUp = true; m.status = 'active'; m.missing = [];
  for (const [r, v] of entries(m.paid)) c.stock[r] = Math.max(0, c.stock[r] - v);
  c.launched = (c.launched ?? 0) + m.driven;
  if (m.via === 'ship') m.fuel += m.propellant; else m.driven = 0;
  c.people -= who.people; takeMachines(c.drones, who.drones); takeMachines(c.androids, who.androids);
  if (m.kind === 'transport') {
    if (isSimple(m.order)) m.rounds = 1;
    for (const k of ['full', 'empty'] as const) {
      let n = m.left[k];
      for (const f of c.facilities.filter((x) => x.pods).sort((a, b) => a.pods!.full - b.pods!.full)) { const x = Math.min(n, f.pods![k]); f.pods![k] -= x; n -= x; }
    }
  }
  if (m.via === 'ship') moveShips(state, m); else launch(state);
}
/** 사람, 기계, 포드, 자원 순서로 셔틀이나 배 한 대에 실을 몫을 덜어 낸다 */
function load(left: Cargo, room = S.capacity): Cargo {
  const out = emptyCargo();
  for (const [k, w] of [['people', W.people], ['androids', W.androids], ['drones', W.drones]] as const) { const n = Math.min(left[k], Math.floor(room / w)); out[k] = n; left[k] -= n; room -= n * w; }
  for (const k of ['full', 'empty'] as const) { const n = Math.min(left[k], Math.floor(room * W.podsPerSlot)); out[k] = n; left[k] -= n; room -= n / W.podsPerSlot; }
  for (const [r, v] of entries(left.goods)) { const x = Math.min(v, room); if (x <= 1e-9) continue; out.goods[r] = x; left.goods[r] = v - x; room -= x; if (left.goods[r]! < 1e-9) delete left.goods[r]; }
  return out;
}
/** 놀고 있는 셔틀을 미션 순서대로 보낸다 */
export function launch(state: GameState) {
  for (const m of state.missions) {
    if (m.status !== 'active' || !isHaul(m) || m.via !== 'shuttle') continue;
    for (let free = freeShuttles(state, m.body); free > 0 && m.flights.length < m.shuttles; free--) {
      if (m.kind === 'transport') {
        if (cargoSlots(m.left) <= EPS) break;
        const cargo = load(m.left);
        m.flights.push({ left: S.days * 2, slots: cargoSlots(cargo), cargo });
      } else {
        const slots = Math.min(S.capacity, m.total - m.sent);
        if (slots <= EPS) break;
        m.sent += slots; m.flights.push({ left: S.days * 2, slots, cargo: null });
      }
    }
  }
}

// ───────────────────────── 화물선 운항 (4.2 배마다 따로 운항)
const waitingSlots = (m: Haul) => (m.kind === 'transport' ? cargoSlots(m.left) : m.total - m.sent);
/** 미리 낸 추진제에서 먼저 쓰고, 모자라면 그 거점 비축에서 쓴다 */
function burn(m: Haul, amount: number, dock: Colony | undefined): boolean {
  const pool = Math.min(m.fuel, amount), rest = amount - pool;
  if (rest > EPS && (dock?.stock.propellant ?? 0) < rest) return false;
  m.fuel -= pool; if (rest > EPS) dock!.stock.propellant -= rest;
  return true;
}
/** 짐 없는 배와 할 일이 끝난 배를 다음 구간으로 보내거나 풀어 준다 */
function moveShips(state: GameState, m: Haul): boolean {
  const r = missionRoute(state, m), { a, b } = r, home = m.kind === 'transport' && m.colonyId === m.to;
  if (!a || !b) return false;
  let changed = false;
  const n = { a: fleet(state, r.from.bodyId), b: fleet(state, r.body) }, again = m.kind === 'transport' && moreRounds(m) && !m.hold, done = () => waitingSlots(m) <= EPS && !again, run = (id: number) => m.runs.find((x) => x.ship === id);
  const go = (ship: Ship, stage: Run['stage'], days: number, x: Partial<Run> = {}) => { m.runs.push({ ship: ship.id, stage, left: days, days, slots: 0, cargo: null, shuttles: 0, ...x }); delete ship.stuck; if (stage !== 'lift') ship.at = null; };
  for (const id of [...m.ships]) {
    const ship = shipOf(state, id), cap = slotsOf(ship);
    if (run(id)) continue;
    if (b.dock !== null && ship.at === null && ship.body === b.body.id) ship.at = b.dock;
    if (ship.leaving && ship.at !== null) { freeShip(state, m, id); changed = true; continue; }
    if (ship.repair) { ship.stuck = `수리 중, ${ship.repair}일 남음`; continue; }
    const dock = state.colonies.find((c) => c.id === ship.at), rest = waitingSlots(m);
    if (ship.at === a.dock) {
      if (m.kind === 'transport' && m.move) {
        const p = runPlan(state, ship.tier, a, b, r.from, r.to, 0, 0, n);
        if (!burn(m, p.ship, dock)) { ship.stuck = `추진제 ${p.ship} 필요`; continue; }
        m.move = false; m.paid = { propellant: p.ship }; go(ship, 'go', Math.max(1, p.go)); continue;
      }
      if (rest <= EPS) { if (done()) { freeShip(state, m, id); changed = true; } continue; }
      const slots = Math.min(rest, cap), cover = Math.min(m.driven, slots), p = runPlan(state, ship.tier, a, b, r.from, r.to, slots, cover, n);
      if (!burn(m, p.fuel, r.from)) { ship.stuck = `추진제 ${p.fuel} 필요`; continue; }
      m.driven -= cover;
      let cargo: Cargo | null = null;
      const first = m.kind === 'expedition' ? m.sent : undefined;
      if (m.kind === 'transport') cargo = load(m.left, cap); else m.sent += slots;
      go(ship, a.shuttle ? 'lift' : 'go', a.shuttle ? 1 : p.go, { slots, cargo, ...(first === undefined ? {} : { first }) });
      continue;
    }
    const there = ship.body === b.body.id && !home;
    if (!there) {
      if (done()) { freeShip(state, m, id); changed = true; continue; }
      const fuel = joinFuel(state, ship, a);
      if (!dock || dock.stock.propellant < fuel) { ship.stuck = `추진제 ${fuel} 필요`; continue; }
      dock.stock.propellant -= fuel;
      go(ship, 'join', Math.max(1, voyageDays(state, ship.tier, ship.body, a.body.id)), { from: ship.body });
      continue;
    }
    // 도착지: 다른 배가 남은 화물을 다 실을 수 있으면 돌아가지 않는다
    const heading = m.ships.reduce((v, k) => { const q = run(k); return v + (k !== id && (q ? q.stage === 'join' || q.stage === 'back' : shipOf(state, k).at === a.dock) ? slotsOf(shipOf(state, k)) : 0); }, 0);
    if (rest > heading + EPS || again || m.kind === 'transport' && m.round) {
      const p = backPlan(state, ship.tier, a, b, r.from, r.to, 0, n);
      if (!burn(m, p.fuel, dock ?? r.from)) { ship.stuck = `돌아올 추진제 ${p.fuel} 필요`; continue; }
      go(ship, 'back', Math.max(1, p.days));
    } else if (m.kind === 'expedition' && backSlots(m) > m.runs.reduce((v, q) => v + (q.stage === 'stay' ? slotsOf(shipOf(state, q.ship)) : 0), 0) + EPS) { const at = ship.at; go(ship, 'stay', 0); ship.at = at; }
    else if (ship.at !== null) { freeShip(state, m, id); changed = true; }
  }
  return changed;
}
/** 배마다 하루를 보내고 구간이 끝나면 다음으로 넘긴다. 무엇이 도착했으면 true */
function sail(state: GameState, m: Haul): boolean {
  const r = missionRoute(state, m), { a, b } = r;
  if (!a || !b) return false;
  let landed = false;
  for (const q of [...m.runs]) {
    const ship = shipOf(state, q.ship);
    if (q.stage === 'stay') continue;
    if ((q.stage === 'lift' || q.stage === 'drop') && !q.shuttles) {
      const n = Math.min(trips(q.slots), freeShuttles(state, q.stage === 'lift' ? a.body.id : b.body.id));
      if (!n) { ship.stuck = '셔틀을 기다림'; continue; }
      q.shuttles = n; q.left = q.days = arrivalDay(q.slots, n); delete ship.stuck;
    }
    if (--q.left > 0) continue;
    const land = () => {
      landed = true;
      if (m.kind === 'expedition' || q.cargo && cargoSlots(q.cargo) > EPS) state.landed = (state.landed ?? 0) + 1;
      if (m.kind === 'transport') { if (q.cargo && cargoSlots(q.cargo) > EPS) { deliver(state, r.to!, arrived(m, q.cargo), '도착지 저장 상한을 넘어', r.from.morale); spread(state, r.from, r.to!, q.cargo.people > 0); } }
      else { if (!m.landed) arrive(state, m); m.landed += q.slots; }
      m.runs = m.runs.filter((x) => x !== q);
    };
    if (q.stage === 'lift') { q.stage = 'go'; q.shuttles = 0; ship.at = null; q.left = q.days = Math.max(1, voyageDays(state, ship.tier, a.body.id, b.body.id)); }
    else if (q.stage === 'go') { ship.body = b.body.id; ship.at = b.dock; mend(ship); if (b.shuttle && q.slots) { q.stage = 'drop'; q.left = q.days = 1; q.shuttles = 0; } else land(); }
    else if (q.stage === 'drop') land();
    else {
      ship.body = a.body.id; ship.at = a.dock; landed = true; mend(ship);
      if (q.cargo) { deliver(state, r.from, arrived(m, q.cargo)); if (r.to) spread(state, r.to, r.from, q.cargo.people > 0); }
      m.runs = m.runs.filter((x) => x !== q);
    }
  }
  return landed;
}
/** 운항 중에 파손된 배는 도착하면 저절로 수리에 들어간다 (4.6) */
function mend(ship: Ship) { if (ship.damage) { ship.repair = Math.max(1, Math.round(ship.damage * RULES.events.debris.repairMonths * DAYS)); delete ship.damage; } }
/** 배를 잃음 (4.6). 실은 화물과 사람도 함께 잃고, 자재를 잃은 시설은 짓지 못한다. 죽은 사람 수를 돌려준다 */
export function loseRun(state: GameState, m: Haul, q: Run): number {
  const cargo = q.cargo, simple = m.kind === 'transport' && isSimple(m.order);
  freeShip(state, m, q.ship); m.picked = m.picked.filter((x) => x !== q.ship);
  state.ships = state.ships.filter((x) => x.id !== q.ship);
  let dead = cargo ? cargo.people * 100 + cargo.full : 0;
  if (m.kind === 'transport') { if (simple && !m.ships.length || m.to === m.colonyId && !m.runs.length) cancelHaul(state, m); }
  else if (q.slots && q.first !== undefined && (q.stage === 'go' || q.stage === 'lift')) {
    const from = q.first, end = from + q.slots, seats = partySlots(m.party), party = from < seats - EPS, share = (lo: number, n: number) => (n ? Math.max(0, Math.min(end, lo + n) - Math.max(from, lo)) / n : 0);
    let at = m.head, base = false;
    if (party) { dead = m.party.people * 100; m.party = { people: 0, drones: 0, androids: 0 }; }
    m.supplies = scaleAll(m.supplies, 1 - share(seats, goodsSlots(m.supplies)));
    for (const [i, x] of m.items.entries()) { const n = goodsSlots(x.cost), k = share(at, n); at += n; if (!k || x.done) continue; x.done = x.lost = true; if (i === 0 && m.fresh) base = true; m.spare = sumAmounts(m.spare, scaleAll(x.cost, 1 - k)); x.cost = scaleAll(x.cost, 1 - k); }
    m.head -= Math.max(0, Math.min(end, m.head) - from); m.total -= q.slots; m.sent -= q.slots;
    for (const y of m.runs) if (y.first !== undefined && y.first > from) y.first -= q.slots;
    if (party || base || m.items.every((x) => x.done)) cancelHaul(state, m);
  }
  state.deaths += dead; state.society.dead += dead / 100;
  return dead;
}
const scaleAll = (a: Amounts, k: number): Amounts => Object.fromEntries(entries(a).map(([r, v]) => [r, v * k]));
/** 이 배가 지금 가는 길과 떠난 날, 닿는 날 (13.7). 천체 사이를 가는 중이 아니면 null */
export function runLeg(state: GameState, m: Haul, q: Run) {
  const home = colonyOf(state, m.colonyId).bodyId, ends = q.stage === 'go' ? [home, m.body] : q.stage === 'back' ? [m.body, home] : q.stage === 'join' ? [q.from ?? home, home] : null;
  return ends && { from: ends[0], to: ends[1], depart: q.bent ? q.bent.day : state.day + q.left - q.days, arrive: state.day + q.left, ...(q.bent ? { bent: q.bent } : {}) };
}
/** 지금 있는 자리에서 길을 튼다. 화면의 배가 건너뛰지 않게 앞길을 적어 둔다 */
export function bend(state: GameState, m: Haul, q: Run): Run['bent'] { const x = runLeg(state, m, q); return x ? { from: x.from, to: x.to, depart: x.depart, arrive: x.arrive, day: state.day } : undefined; }
/** 도착해서 내리는 화물 */
const arrived = (m: Haul, c: Cargo): Cargo => { const x = eaten(m, c); return { ...x, goods: discharged(x.goods) }; };
/** 가는 동안 먹은 몫을 덜어 낸 화물 */
function eaten(m: Haul, c: Cargo): Cargo {
  const goods = { ...c.goods };
  for (const [r, v] of entries(m.eat)) { const x = Math.min(v, goods[r] ?? 0); if (x > 0) { goods[r] = goods[r]! - x; m.eat[r] = v - x; } }
  return { ...c, goods };
}
/** 건설 인원이 처음 내린 날 */
function arrive(state: GameState, m: ExpeditionMission) {
  if (m.to !== null && m.fresh) reopenColony(state, colonyOf(state, m.to));
  m.supplies = less(m.supplies, m.eat); m.eat = {};
}
export function deliver(state: GameState, to: Colony, cargo: Cargo, why = '저장 상한을 넘어', morale = meanMorale(state)) {
  mixMorale(to, cargo.people, morale);
  to.people += cargo.people; to.drones.stored += cargo.drones; to.androids.stored += cargo.androids;
  let { full, empty } = cargo;
  for (const f of to.facilities.filter((x) => x.pods)) {
    let room = defOf(f).podRoom! - f.pods!.full - f.pods!.empty;
    const a = Math.min(room, full); f.pods!.full += a; full -= a; room -= a;
    const b = Math.min(room, empty); f.pods!.empty += b; empty -= b;
  }
  if (full) { state.deaths += full; addLog(state, 'bad', `포드를 둘 자리가 없어 동면 인원 ${full.toLocaleString()}명을 잃음`, to.id); }
  addGoods(state, to, cargo.goods, why);
}
export function addGoods(state: GameState, to: Colony, goods: Amounts, why: string) {
  for (const [r, v] of entries(goods)) to.stock[r] += v;
  if (state.megas.length) takeForSites(state, to);
  const lost = entries(clampStock(state, to, to.stock)).filter(([, v]) => v > 0.5);
  if (lost.length) addLog(state, 'warn', `${why} 버림: ${lost.map(([r, v]) => `${resource[r].name} ${Math.round(v).toLocaleString()}`).join(', ')}`, to.id);
}
/** 쓰지 않은 추진제를 출발 거점에 돌려준다 */
function refuel(state: GameState, m: Haul) { if (m.fuel > 0.5) addGoods(state, colonyOf(state, m.colonyId), { propellant: m.fuel }, '저장 상한을 넘어'); m.fuel = 0; }
/** 미션에 남은 배를 도착지에서 풀어 준다 */
function releaseAll(state: GameState, m: Haul) { const dock = m.via === 'ship' ? missionRoute(state, m).b?.dock ?? null : null; for (const id of [...m.ships]) { shipOf(state, id).at ??= dock; freeShip(state, m, id); } }
/** 이미 실은 것을 돌려보낸다. 추진제는 떠날 때 냈거나 받지 않는다 */
function sendBack(state: GameState, m: Haul, cargo: Cargo, elapsed?: number) {
  const home = m.colonyId, r = missionRoute(state, m), meal = m.kind === 'expedition' && m.partyBack && elapsed === undefined ? { ...cargo.goods } : {};
  if (m.via === 'shuttle') {
    if (cargoSlots(cargo) <= EPS) return;
    state.missions.push({ ...base(state, home), ...hauling('shuttle', m.body, fleet(state, m.body), [], 0, false), status: 'active', paidUp: true, kind: 'transport', to: home, base: emptyCargo(), cargo: structuredClone(cargo), left: cargo, order: oneOrder(), rounds: 1, nextDay: 0, hold: false, ending: true, told: false });
    return;
  }
  const x: TransportMission = { ...base(state, home), ...hauling('ship', m.body, 1, [], 0, false), status: 'active', paidUp: true, kind: 'transport', to: home, base: emptyCargo(), cargo: structuredClone(cargo), left: emptyCargo(), order: oneOrder(), rounds: 1, nextDay: 0, hold: false, ending: true, told: false };
  const list = elapsed === undefined ? m.runs.filter((q) => q.stage === 'stay').map((q) => shipOf(state, q.ship)) : m.ships.map((id) => shipOf(state, id)).filter((s) => s.at === null), n = { a: fleet(state, r.from.bodyId), b: fleet(state, r.body) };
  if (m.kind === 'expedition' && Object.keys(meal).length) x.eat = ration(m.party, r.a && r.b ? voyageDays(state, 1, r.body, r.from.bodyId) : 0, 0, 1, siteOf(state, r.from).env);
  list.forEach((ship, i) => {
    const part = i === list.length - 1 ? { ...cargo, goods: { ...cargo.goods } } : load(cargo, slotsOf(ship)), old = m.runs.find((q) => q.ship === ship.id), slots = cargoSlots(part);
    const days = old && elapsed !== undefined && old.stage !== 'stay' ? Math.max(1, old.stage === 'go' ? old.days - old.left : old.stage === 'drop' ? old.days - old.left + voyageDays(state, ship.tier, r.body, r.from.bodyId) : old.left) : Math.max(1, r.a && r.b ? backPlan(state, ship.tier, r.a, r.b, r.from, r.to, slots, n).days : 1);
    if (r.a && r.b && old?.stage !== 'back' && old?.stage !== 'join') m.fuel = Math.max(0, m.fuel - backPlan(state, ship.tier, r.a, r.b, r.from, r.to, slots, n).fuel);
    const bent = old && elapsed !== undefined ? bend(state, m, old) : undefined;
    freeShip(state, m, ship.id); takeShip(x, ship); ship.at = null;
    x.runs.push({ ship: ship.id, stage: 'back', left: days, days, slots, cargo: part, shuttles: 0, ...(bent ? { bent } : {}) });
  });
  if (x.runs.length) state.missions.push(x); else deliver(state, r.to && !r.to.abandoned ? r.to : r.from, cargo);
}
/** 셔틀, 화물선, 다른 거점 공사의 하루 */
export function haulDay(state: GameState): boolean {
  const over: Mission[] = [];
  let changed = false;
  for (const m of [...state.missions]) {
    if (m.status !== 'active' || !isHaul(m)) continue;
    let landed = false;
    for (const f of m.flights) if (--f.left === S.days) {
      landed = changed = true; state.landed = (state.landed ?? 0) + 1;
      if (m.kind === 'transport') { deliver(state, colonyOf(state, m.to), arrived(m, f.cargo!), '도착지 저장 상한을 넘어', colonyOf(state, m.colonyId).morale); spread(state, colonyOf(state, m.colonyId), colonyOf(state, m.to), f.cargo!.people > 0); f.cargo = null; }
      else { if (!m.landed) arrive(state, m); m.landed += f.slots; }
    }
    if (m.flights.some((f) => f.left <= 0)) { changed = true; m.flights = m.flights.filter((f) => f.left > 0); }
    if (m.via === 'ship' && sail(state, m)) landed = changed = true;
    if (m.kind === 'transport') {
      const all = cargoSlots(m.cargo), here = cargoSlots(aboard(m));
      m.progress = all ? Math.max(0, Math.min(1, 1 - here / all)) : m.runs[0] ? 1 - m.runs[0].left / m.runs[0].days : m.rounds ? 1 : 0;
      if (here <= EPS && landed && isSimple(m.order) && all) addLog(state, 'good', `${colonyOf(state, m.to).name}에 화물이 모두 도착함`, m.to, undefined, 'work').sound = 'none';
      nextRound(state, m);
      if (m.via === 'ship' && moveShips(state, m)) changed = true;
      if (!moreRounds(m) && cargoSlots(m.left) <= EPS && !m.flights.length && !m.runs.length && !m.ships.length) { over.push(m); refuel(state, m); }
    } else {
      const count = state.colonies.reduce((a, c) => a + c.facilities.length, 0);
      if (m.via === 'ship' && moveShips(state, m)) changed = true;
      if (buildDay(state, m)) over.push(m);
      if (state.colonies.reduce((a, c) => a + c.facilities.length, 0) !== count) changed = true;
    }
  }
  if (over.length) state.missions = state.missions.filter((m) => !over.includes(m));
  launch(state);
  return changed || over.length > 0;
}
function buildDay(state: GameState, m: ExpeditionMission): boolean {
  if (m.landed < partySlots(m.party) - EPS || m.landed <= 0) return false;
  let sum = m.head;
  const ready = m.items.map((x) => (sum += goodsSlots(x.cost)) <= m.landed + EPS), store = m.to === null ? null : colonyOf(state, m.to), site = placeSite(state, m.body, m.where, store), ground = m.where === 'surface';
  let hungry = false;
  // 지반 때문에 늦어지는 동안에는 물자를 더 먹지 않는다 (5.15)
  const stuck = m.items.every((x) => x.done || x.late);
  if (m.fresh && !stuck) {
    for (const [r, v] of entries(ration(m.party, 0, DAYS, 1, site.env))) {
      let need = v / DAYS;
      const a = Math.min(need, m.supplies[r] ?? 0); m.supplies[r] = (m.supplies[r] ?? 0) - a; need -= a;
      if (need > 1e-9 && store && !store.abandoned) { const b = Math.min(need, store.stock[r]); store.stock[r] -= b; need -= b; }
      if (need > 1e-6) hungry = true;
    }
  }
  // 물자가 떨어지면 절반만 일한다
  const finished = workDay(m.items, (i) => ready[i], partyLabor(state, m.party) * (hungry ? 0.5 : 1), m.fresh, (x, days) => {
    if (x.repair || !ground) return false;
    const late = breakGround(state, m.body, x.tile, x.type, days, m.to ?? m.colonyId), need = costAt(state, surfaceSite(surfaceOf(state, m.body)), x.tile, defOf(x)), left: Amounts = {};
    for (const [r, v] of entries(x.cost)) if (v > (need[r] ?? 0)) left[r] = v - (need[r] ?? 0);
    x.used = need;
    m.spare = sumAmounts(m.spare, left);
    if (late) x.late = late;
    return !!late;
  });
  for (const i of finished) {
    const x = m.items[i], d = defOf(x);
    if (x.repair) {
      const c = colonyOf(state, m.to!); c.abandoned = null;
      for (const f of c.facilities) if (d.unique && f.type === x.type) f.broken = false;
      addLog(state, 'good', `${c.name}을 다시 엶`, c.id, x.tile).sound = 'none';
    } else if (d.unique) {
      const c = foundColony(state, x.tile, x.used ?? x.cost, m.body, m.where); m.to = c.id; c.morale = colonyOf(state, m.colonyId).morale; state.society.year.finds++;
      addLog(state, 'good', `${c.name}이 세워짐`, c.id, x.tile, 'work').sound = 'none';
    } else {
      const c = colonyOf(state, m.to!);
      c.facilities.push({ id: state.nextId++, type: x.type, tier: x.tier, tile: x.tile, idle: false, demolishing: false, paid: x.used ?? x.cost, ...(d.podRoom ? { pods: { full: 0, empty: 0 } } : {}) });
      addLog(state, 'good', `${inSpace(c) ? d.space ?? d.name : d.name} 완공`, m.to!, x.tile).sound = 'none';
    }
  }
  m.progress = m.items.reduce((a, x) => a + x.progress, 0) / m.items.length;
  if (m.items.some((x) => !x.done)) return false;
  if (m.flights.length || m.runs.some((q) => q.stage !== 'stay')) return false;
  if (state.options.confirm && (m.partyBack || m.goodsBack) && !m.asked) { if (!m.ask) { m.ask = true; addLog(state, 'info', `${colonyOf(state, m.to!).name}의 공사가 끝남. 돌아갈지 확인이 필요함`, m.to!, undefined, true); } return false; }
  settleParty(state, m, sumAmounts(m.supplies, m.spare));
  releaseAll(state, m); refuel(state, m);
  addLog(state, 'good', `${colonyOf(state, m.to!).name}의 공사 묶음이 모두 끝남`, m.to!, undefined, 'work').sound = 'none';
  return true;
}
/** 복귀 확인 창의 답 (4.2). 돌아가지 않으면 모두 목표 거점에 남는다 */
export function answerReturn(m: ExpeditionMission, go: boolean) { m.ask = false; m.asked = true; if (!go) m.partyBack = m.goodsBack = false; }
/** 공사가 끝난 뒤의 인원과 남은 물자 (4.2 완료 뒤 처리). 돌아가는 사람이 먹을 몫은 남은 물자에서 챙긴다 */
function settleParty(state: GameState, m: ExpeditionMission, goods: Amounts) {
  const stay = emptyCargo(), back = emptyCargo(), r = missionRoute(state, m);
  Object.assign(m.partyBack ? back : stay, m.party);
  if (m.goodsBack) back.goods = goods;
  else if (m.partyBack && m.via === 'ship') { const meal = ration(m.party, voyageDays(state, 1, r.body, r.from.bodyId), 0, 1, siteOf(state, r.from).env); back.goods = Object.fromEntries(entries(meal).map(([k, v]) => [k, Math.min(v, goods[k] ?? 0)])); stay.goods = less(goods, back.goods); }
  else stay.goods = goods;
  deliver(state, colonyOf(state, m.to!), stay);
  sendBack(state, m, back);
}
/** 취소 (4.6). 아직 싣지 않은 것은 출발 거점에 남고, 이미 간 것은 도착 거점에 내리거나 되돌아온다 */
export function cancelHaul(state: GameState, m: Haul) {
  const from = colonyOf(state, m.colonyId);
  if (m.kind === 'transport') {
    deliver(state, from, m.left);
    m.left = emptyCargo(); m.ending = true;
    m.cargo = aboard(m);
    if (m.via === 'ship') moveShips(state, m);
    if (!m.flights.length && !m.runs.length && !m.ships.length) { state.missions = state.missions.filter((x) => x !== m); refuel(state, m); }
    return;
  }
  state.missions = state.missions.filter((x) => x !== m);
  const { home, away } = cancelExpeditionRefund(m);
  addGoods(state, from, home, '저장 상한을 넘어');
  const target = m.to === null ? null : colonyOf(state, m.to), live = target && !target.abandoned;
  if (m.via === 'shuttle') { if (live) settleParty(state, m, away); else sendBack(state, m, { ...emptyCargo(), ...m.party, goods: away }); return; }
  const out = m.runs.filter((q) => q.stage === 'go' || q.stage === 'drop' || q.stage === 'lift');
  if (!live) { sendBack(state, m, { ...emptyCargo(), ...m.party, goods: away }, 0); refuel(state, m); }
  else if (out.length) {
    // 가는 중인 배는 끝까지 가서 내린다. 아직 내리지 않은 것을 첫 배에 싣고 간 것으로 센다
    const cargo = { ...emptyCargo(), ...(m.landed ? {} : m.party), goods: away };
    if (m.landed) deliver(state, target, { ...emptyCargo(), ...m.party });
    const x: TransportMission = { ...base(state, m.colonyId), ...hauling('ship', m.body, 1, [], 0, false), status: 'active', paidUp: true, kind: 'transport', to: m.to!, base: emptyCargo(), cargo: structuredClone(cargo), left: emptyCargo(), order: oneOrder(), rounds: 1, nextDay: 0, hold: false, ending: true, told: false, fuel: m.fuel, eat: m.eat, paid: m.paid };
    for (const id of [...m.ships]) { const q = m.runs.find((y) => y.ship === id), s = shipOf(state, id); freeShip(state, m, id); takeShip(x, s); if (q && q.stage !== 'stay') x.runs.push({ ...q, cargo: q === out[0] ? cargo : null }); }
    state.missions.push(x);
    return;
  } else { settleParty(state, m, away); refuel(state, m); }
  releaseAll(state, m);
}
export function cancelExpeditionRefund(m: ExpeditionMission): { home: Amounts; away: Amounts } {
  let head = m.head, home: Amounts = {}, away: Amounts = sumAmounts(m.supplies, m.spare);
  for (const x of m.items) {
    const n = goodsSlots(x.cost), gone = Math.max(0, Math.min(1, (m.sent - head) / n));
    head += n;
    if (x.done) continue;
    home = sumAmounts(home, Object.fromEntries(entries(x.cost).map(([r, v]) => [r, v * (1 - gone)])));
    away = sumAmounts(away, Object.fromEntries(entries(x.used ?? x.cost).map(([r, v]) => [r, v * gone * (1 - x.progress * X.cancelLoss)])));
  }
  return { home, away };
}
