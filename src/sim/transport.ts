import { RULES, entries, facilityDef, resource } from './data';
import { noCrew, running } from './labor';
import { clampStock, storageCaps } from './economy';
import { costAt, isShip, launchEfficiency, siteOf, surfaceSite, tripPropellant } from './site';
import { bodyOf, stageOf } from './explore';
import { surfaceOf } from './world';
import { breakGround, colonyOf, reserveCost, podRoom, reserveOf, spareLabor, startWaiting, tileTaken } from './missions';
import { addLog, foundColony, reopenColony } from './state';
import type { Amounts, Cargo, Colony, ExpeditionMission, GameState, Mission, SiteItem, TransportMission } from './types';

const S = RULES.shuttle, W = RULES.cargo, X = RULES.construction, DAYS = RULES.time.daysPerMonth;
export const emptyCargo = (): Cargo => ({ goods: {}, people: 0, drones: 0, androids: 0, full: 0, empty: 0 });
export const goodsSlots = (a: Amounts) => entries(a).reduce((v, [, x]) => v + x, 0);
export type Party = ExpeditionMission['party'];
export const partySlots = (p: Party) => p.people * W.people + p.drones * W.drones + p.androids * W.androids;
export const partyLabor = (p: Party) => p.people + p.drones + p.androids;
export const cargoSlots = (c: Cargo) => goodsSlots(c.goods) + partySlots(c) + (c.full + c.empty) / W.podsPerSlot;
export const sumAmounts = (...list: Amounts[]) => { const out: Amounts = {}; for (const a of list) for (const [r, v] of entries(a)) out[r] = (out[r] ?? 0) + v; return out; };

/** 이 천체와 궤도를 오가는 셔틀 수 */
export const fleet = (state: GameState) => state.colonies.reduce((a, c) => a + (c.abandoned ? 0 : c.facilities.reduce((n, f) => n + (facilityDef(f.type).unique || running(f) ? facilityDef(f.type).shuttles ?? 0 : 0), 0)), 0);
const busy = (state: GameState) => state.missions.reduce((a, m) => a + (m.kind === 'transport' || m.kind === 'expedition' ? m.flights.length : 0), 0);
export const freeShuttles = (state: GameState) => Math.max(0, fleet(state) - busy(state));
/** 지표 거점 (천체 표면에는 하나뿐) */
export const surfaceColony = (state: GameState) => state.colonies.find((c) => !isShip(c));
/** 쌓인 칸이 다 도착하는 날. 셔틀 n대가 편도 5일로 오간다 */
export const arrivalDay = (slots: number, n: number) => S.days * (2 * Math.ceil(Math.max(1, Math.ceil(slots / S.capacity - 1e-9)) / n) - 1);
export const trips = (slots: number) => Math.ceil(slots / S.capacity - 1e-9);
function propellantFor(state: GameState, up: boolean, slots: number, pad: Colony | null) {
  let sum = 0;
  for (let left = slots; left > 1e-9; left -= S.capacity) sum += tripPropellant(state, up, Math.min(left, S.capacity), pad);
  return Math.ceil(sum);
}
/** 타고 있는 동안의 소비 (8.1). 에너지는 실어 나르지 않는다 */
export function ration(party: Party, days: number, ratio: number, env: number): Amounts {
  const out: Amounts = {}, add = (use: Amounts, n: number, k: number) => { for (const [r, v] of entries(use)) if (r !== 'energy' && n) out[r] = (out[r] ?? 0) + v * n * days / DAYS * (r === 'goods' ? k : 1); };
  add(RULES.people.consume, party.people, env); add(RULES.drones.consume, party.drones, 1); add(RULES.androids.consume, party.androids, 1);
  return Object.fromEntries(entries(out).map(([r, v]) => [r, Math.ceil(v * ratio - 1e-9)]));
}

export interface ExpeditionDraft {
  from: number; to: number | null; items: { type: string; tile: number; repair?: boolean }[]; party: Party; ration: number; shuttles: number; partyBack: boolean; goodsBack: boolean;
}
/** 추진제를 쓰는 묶음 하나 */
export interface Fuel { label: string; up: boolean; slots: number; amount: number }
export interface ExpeditionPlan {
  items: { cost: Amounts; arrive: number; done: number }[]; supplies: Amounts; cost: Amounts; propellant: number; fuel: Fuel[]; slots: number; trips: number; lastArrival: number; days: number;
}
/** 하루치 공사. 자재가 온 시설마다 기준 관리력을 넣고 남는 관리력은 위에서부터 3배까지 더한다 (4.6) */
function workDay(items: SiteItem[], ready: (i: number) => boolean, labor: number, baseFirst: boolean, dig?: (x: SiteItem, days: number) => boolean): number[] {
  const open = items.map((_, i) => i).filter((i) => !items[i].done && ready(i) && (!baseFirst || i === 0 || items[0].done));
  const give = new Map<number, number>(), finished: number[] = [];
  for (const i of open) { const n = facilityDef(items[i].type).crew; if (labor >= n) { give.set(i, n); labor -= n; } }
  for (const [i, n] of give) { const more = Math.min(labor, facilityDef(items[i].type).crew * (X.investMax - 1)); give.set(i, n + more); labor -= more; }
  for (const [i, n] of give) {
    const x = items[i], d = facilityDef(x.type), days = d.days * (x.repair ? X.repairTime : 1), speed = (n / d.crew) ** X.investPower;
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
  const site = surfaceSite(surfaceOf(state, state.bodyId)), target = d.to === null ? null : colonyOf(state, d.to), fresh = !target || !!target.abandoned;
  const costs = d.items.map((x) => { const c = costAt(site, x.tile, facilityDef(x.type)); return x.repair ? Object.fromEntries(entries(c).map(([r, v]) => [r, Math.ceil(v * X.repairCost)])) as Amounts : sumAmounts(c, reserveCost(state, null, x.tile, x.type)); });
  const labor = partyLabor(d.party), n = Math.max(1, d.shuttles);
  let supplies: Amounts = {}, arrive: number[] = [], done: number[] = [], days = S.days;
  for (let round = 0; round < 6; round++) {
    let slots = partySlots(d.party) + goodsSlots(supplies);
    arrive = costs.map((c) => arrivalDay(slots += goodsSlots(c), n));
    const items: SiteItem[] = d.items.map((x, i) => ({ ...x, cost: costs[i], progress: 0, done: false }));
    done = items.map(() => Infinity);
    if (labor >= Math.max(1, ...items.map((x) => facilityDef(x.type).crew))) {
      for (let day = S.days; items.some((x) => !x.done) && day < 40000; day++) for (const i of workDay(items, (i) => arrive[i] <= day, labor, fresh)) done[i] = day;
    }
    days = Math.max(S.days, ...done);
    const next = ration(d.party, fresh && Number.isFinite(days) ? days : S.days, d.ration, site.env);
    const same = JSON.stringify(next) === JSON.stringify(supplies);
    supplies = next;
    if (same) break;
  }
  const slots = partySlots(d.party) + goodsSlots(supplies) + costs.reduce((a, c) => a + goodsSlots(c), 0);
  const fuel: Fuel[] = [];
  const burn = (label: string, up: boolean, n: number) => { const amount = propellantFor(state, up, n, target); fuel.push({ label, up, slots: n, amount }); return amount; };
  let propellant = burn('내려보내는 화물', false, slots);
  if (d.partyBack) propellant += burn('돌아오는 인원', true, partySlots(d.party) + goodsSlots(ration(d.party, S.days, 1, site.env)));
  if (d.goodsBack && fresh) propellant += burn('가져오는 물자', true, goodsSlots(supplies) * Math.max(0, 1 - 1 / d.ration));
  return { items: costs.map((cost, i) => ({ cost, arrive: arrive[i], done: done[i] })), supplies, cost: sumAmounts(supplies, ...costs), propellant, fuel, slots, trips: trips(slots), lastArrival: arrivalDay(slots, n), days };
}
export function expeditionProblem(state: GameState, d: ExpeditionDraft): string | null {
  const land = surfaceColony(state), target = d.to === null ? null : colonyOf(state, d.to), fresh = !target || !!target.abandoned;
  if (!bodyOf(state, state.bodyId).cols) return '표면이 없는 천체';
  if (stageOf(state, state.bodyId) < 2) return '궤도 탐사(2단계)를 마쳐야 지을 수 있음';
  if (!d.items.length) return '지을 것이 없음';
  if (d.to === null && land) return '이 천체의 표면에는 이미 거점이 있음';
  if (fresh && state.missions.some((m) => m.kind === 'expedition' && m.fresh)) return '이미 거점을 여는 미션이 있음';
  if (d.to === null && d.items[0].type !== 'base') return '새 거점은 거점 기지부터 지어야 함';
  const site = surfaceSite(surfaceOf(state, state.bodyId)), seen = new Set<number>();
  for (const x of d.items) {
    const def = facilityDef(x.type), why = x.repair ? null : seen.has(x.tile) || tileTaken(state, land ?? null, x.tile) ? '이미 쓰는 타일' : def.unique && (land || x !== d.items[0]) ? '거점마다 하나만 지을 수 있음' : site.problem(x.tile, def);
    if (why) return `${def.name}: ${why}`;
    seen.add(x.tile);
  }
  const need = Math.max(...d.items.map((x) => facilityDef(x.type).crew));
  if (partyLabor(d.party) < need) return `공사 인원이 ${need}단위 이상 있어야 함`;
  if (d.party.people && site.body.gravity > 1.5) return '사람이 살 수 없는 중력(1.5 G 초과)';
  return null;
}
export function orderExpedition(state: GameState, d: ExpeditionDraft): string | null {
  const problem = expeditionProblem(state, d);
  if (problem) return problem;
  const plan = planExpedition(state, d), target = d.to === null ? null : colonyOf(state, d.to);
  state.missions.push(makeExpedition(state, d, plan, !target || !!target.abandoned));
  startWaiting(state, d.from);
  return null;
}
const base = (state: GameState, colonyId: number) => ({ id: state.nextId++, colonyId, status: 'waiting' as const, progress: 0, invest: 1, paid: {}, paidUp: false, crew: noCrew(), missing: [] });
const makeExpedition = (state: GameState, d: ExpeditionDraft, plan: ExpeditionPlan, fresh: boolean): ExpeditionMission => ({
  ...base(state, d.from), kind: 'expedition', to: d.to, fresh, items: d.items.map((x, i) => ({ ...x, cost: plan.items[i].cost, progress: 0, done: false })), party: { ...d.party }, ration: d.ration,
  supplies: plan.supplies, propellant: plan.propellant, shuttles: Math.max(1, d.shuttles), flights: [],
  head: partySlots(d.party) + goodsSlots(plan.supplies), total: plan.slots, sent: 0, landed: 0, spare: {}, partyBack: d.partyBack, goodsBack: d.goodsBack,
});
/** 등록하면 바로 시작하지 못하는 이유. 비어 있으면 바로 시작한다 */
export function expeditionMissing(state: GameState, d: ExpeditionDraft, plan: ExpeditionPlan) { const id = state.nextId, m = makeExpedition(state, d, plan, true); state.nextId = id; return haulMissing(state, m); }

export interface TransportDraft { from: number; to: number; cargo: Cargo; shuttles: number }
export function planTransport(state: GameState, d: TransportDraft) {
  const from = colonyOf(state, d.from), to = colonyOf(state, d.to), up = isShip(to), food = ration(d.cargo, S.days, 1, siteOf(state, from).env);
  const slots = cargoSlots(d.cargo) + goodsSlots(food);
  const caps = storageCaps(state, to), over: Amounts = {};
  for (const [r, v] of entries(d.cargo.goods)) { const x = to.stock[r] + v - caps[r]; if (x > 0.5) over[r] = x; }
  return { food, slots, trips: trips(slots), days: slots ? arrivalDay(slots, Math.max(1, d.shuttles)) : 0, propellant: propellantFor(state, up, slots, up ? from : to), over, efficiency: launchEfficiency(state, up ? from : to) };
}
export function transportProblem(state: GameState, d: TransportDraft): string | null {
  const to = colonyOf(state, d.to);
  if (d.from === d.to) return '출발지와 도착지가 같음';
  if (cargoSlots(d.cargo) <= 0) return '실을 것이 없음';
  if ((d.cargo.people || d.cargo.full) && !isShip(to) && siteOf(state, to).body.gravity > 1.5) return '사람이 살 수 없는 중력(1.5 G 초과)';
  if (to.abandoned) return '버려진 거점에는 재건 미션만 보낼 수 있음';
  return null;
}
const makeTransport = (state: GameState, d: TransportDraft): TransportMission => {
  const plan = planTransport(state, d);
  return { ...base(state, d.from), kind: 'transport', to: d.to, cargo: structuredClone(d.cargo), left: { ...structuredClone(d.cargo), goods: sumAmounts(d.cargo.goods, plan.food) }, propellant: plan.propellant, shuttles: Math.max(1, d.shuttles), flights: [] };
};
export function orderTransport(state: GameState, d: TransportDraft): string | null {
  const problem = transportProblem(state, d);
  if (problem) return problem;
  state.missions.push(makeTransport(state, d));
  startWaiting(state, d.from);
  return null;
}
export function transportMissing(state: GameState, d: TransportDraft) { const id = state.nextId, m = makeTransport(state, d); state.nextId = id; return haulMissing(state, m); }

type Haul = TransportMission | ExpeditionMission;
export const haulCost = (m: Haul): Amounts => sumAmounts(m.kind === 'transport' ? m.left.goods : sumAmounts(m.supplies, ...m.items.map((x) => x.cost)), { propellant: m.propellant });
export function haulMissing(state: GameState, m: Haul): string[] {
  const c = colonyOf(state, m.colonyId), caps = storageCaps(state, c), out: string[] = [], who = m.kind === 'transport' ? m.cargo : m.party;
  for (const [r, v] of entries(haulCost(m))) {
    const keep = reserveOf(state, c, r);
    if (v + keep > caps[r] + 1e-6) out.push(`${resource[r].name} 저장 상한 부족`);
    else if (v + keep - c.stock[r] > 1e-6) out.push(`${resource[r].name} ${Math.ceil(v + keep - c.stock[r]).toLocaleString()}`);
  }
  const spare = m.kind === 'transport' ? { human: c.people, drone: c.drones.active + c.drones.stored, android: c.androids.active + c.androids.stored } : spareLabor(state, c);
  for (const [have, want, name] of [[spare.human, who.people, '사람'], [spare.drone, who.drones, '드론'], [spare.android, who.androids, '안드로이드']] as const) if (want > have) out.push(`${m.kind === 'transport' ? '' : '남는 '}${name} ${want - have}단위`);
  if (m.kind === 'transport' && (m.cargo.full || m.cargo.empty)) {
    const pods = c.facilities.reduce((a, f) => ({ full: a.full + (f.pods?.full ?? 0), empty: a.empty + (f.pods?.empty ?? 0) }), { full: 0, empty: 0 });
    if (pods.full < m.cargo.full) out.push('찬 포드');
    if (pods.empty < m.cargo.empty) out.push('빈 포드');
    if (podRoom(colonyOf(state, m.to)) < m.cargo.full + m.cargo.empty) out.push('도착지 동면 시설 자리');
  }
  if (!freeShuttles(state)) out.push('셔틀');
  return out;
}
function takeMachines(m: { active: number; stored: number }, n: number) { const s = Math.min(n, m.stored); m.stored -= s; m.active -= n - s; }
/** 시작: 자원과 인원을 출발 거점에서 모두 덜어 낸다 */
export function startHaul(state: GameState, m: Haul) {
  const c = colonyOf(state, m.colonyId), who = m.kind === 'transport' ? m.cargo : m.party;
  m.paid = haulCost(m); m.paidUp = true; m.status = 'active'; m.missing = [];
  for (const [r, v] of entries(m.paid)) c.stock[r] -= v;
  c.people -= who.people; takeMachines(c.drones, who.drones); takeMachines(c.androids, who.androids);
  if (m.kind === 'transport') {
    for (const k of ['full', 'empty'] as const) {
      let n = m.cargo[k];
      for (const f of c.facilities.filter((x) => x.pods).sort((a, b) => a.pods!.full - b.pods!.full)) { const x = Math.min(n, f.pods![k]); f.pods![k] -= x; n -= x; }
    }
  }
  launch(state);
}
/** 사람, 기계, 포드, 자원 순서로 셔틀 한 대에 실을 몫을 덜어 낸다 */
function load(left: Cargo): Cargo {
  const out = emptyCargo();
  let room = S.capacity;
  for (const [k, w] of [['people', W.people], ['androids', W.androids], ['drones', W.drones]] as const) { const n = Math.min(left[k], Math.floor(room / w)); out[k] = n; left[k] -= n; room -= n * w; }
  for (const k of ['full', 'empty'] as const) { const n = Math.min(left[k], Math.floor(room * W.podsPerSlot)); out[k] = n; left[k] -= n; room -= n / W.podsPerSlot; }
  for (const [r, v] of entries(left.goods)) { const x = Math.min(v, room); if (x <= 1e-9) continue; out.goods[r] = x; left.goods[r] = v - x; room -= x; if (left.goods[r]! < 1e-9) delete left.goods[r]; }
  return out;
}
/** 놀고 있는 셔틀을 미션 순서대로 보낸다 */
export function launch(state: GameState) {
  let free = freeShuttles(state);
  for (const m of state.missions) {
    if (m.status !== 'active' || m.kind !== 'transport' && m.kind !== 'expedition') continue;
    while (free > 0 && m.flights.length < m.shuttles) {
      if (m.kind === 'transport') {
        if (cargoSlots(m.left) <= 1e-6) break;
        const cargo = load(m.left);
        m.flights.push({ left: S.days * 2, slots: cargoSlots(cargo), cargo });
      } else {
        const slots = Math.min(S.capacity, m.total - m.sent);
        if (slots <= 1e-6) break;
        m.sent += slots; m.flights.push({ left: S.days * 2, slots, cargo: null });
      }
      free--;
    }
  }
}
export function deliver(state: GameState, to: Colony, cargo: Cargo, why = '저장 상한을 넘어') {
  to.people += cargo.people; to.drones.stored += cargo.drones; to.androids.stored += cargo.androids;
  let { full, empty } = cargo;
  for (const f of to.facilities.filter((x) => x.pods)) {
    let room = facilityDef(f.type).podRoom! - f.pods!.full - f.pods!.empty;
    const a = Math.min(room, full); f.pods!.full += a; full -= a; room -= a;
    const b = Math.min(room, empty); f.pods!.empty += b; empty -= b;
  }
  if (full) { state.deaths += full; addLog(state, 'bad', `포드를 둘 자리가 없어 동면 인원 ${full.toLocaleString()}명을 잃음`, to.id); }
  addGoods(state, to, cargo.goods, why);
}
export function addGoods(state: GameState, to: Colony, goods: Amounts, why: string) {
  for (const [r, v] of entries(goods)) to.stock[r] += v;
  const lost = entries(clampStock(state, to, to.stock)).filter(([, v]) => v > 0.5);
  if (lost.length) addLog(state, 'warn', `${why} 버림: ${lost.map(([r, v]) => `${resource[r].name} ${Math.round(v).toLocaleString()}`).join(', ')}`, to.id);
}
/** 이미 실은 것을 셔틀로 돌려보낸다 (추진제는 떠날 때 냈거나 받지 않는다) */
function sendBack(state: GameState, to: number, cargo: Cargo) {
  if (cargoSlots(cargo) <= 1e-6) return;
  state.missions.push({ ...base(state, to), status: 'active', paidUp: true, kind: 'transport', to, cargo: structuredClone(cargo), left: cargo, propellant: 0, shuttles: Math.max(1, fleet(state)), flights: [] });
}
/** 셔틀과 다른 거점 공사의 하루 */
export function haulDay(state: GameState): boolean {
  const over: Mission[] = [];
  let changed = false;
  for (const m of [...state.missions]) {
    if (m.status !== 'active' || m.kind !== 'transport' && m.kind !== 'expedition') continue;
    let landed = false;
    for (const f of m.flights) if (--f.left === S.days) {
      landed = changed = true;
      if (m.kind === 'transport') { deliver(state, colonyOf(state, m.to), f.cargo!, '도착지 저장 상한을 넘어'); f.cargo = null; }
      else { if (!m.landed && m.to !== null && m.fresh) reopenColony(state, colonyOf(state, m.to)); m.landed += f.slots; }
    }
    if (m.flights.some((f) => f.left <= 0)) { changed = true; m.flights = m.flights.filter((f) => f.left > 0); }
    if (m.kind === 'transport') {
      const all = cargoSlots(m.cargo), here = cargoSlots(m.left) + m.flights.reduce((a, f) => a + (f.cargo ? f.slots : 0), 0);
      m.progress = all ? Math.max(0, Math.min(1, 1 - here / all)) : 1;
      if (here <= 1e-6 && landed) addLog(state, 'good', `${colonyOf(state, m.to).name}에 화물이 모두 도착함`, m.to);
      if (here <= 1e-6 && !m.flights.length) over.push(m);
    } else {
      const count = state.colonies.reduce((a, c) => a + c.facilities.length, 0);
      if (buildDay(state, m)) over.push(m);
      if (state.colonies.reduce((a, c) => a + c.facilities.length, 0) !== count) changed = true;
    }
  }
  if (over.length) state.missions = state.missions.filter((m) => !over.includes(m));
  launch(state);
  return changed || over.length > 0;
}
function buildDay(state: GameState, m: ExpeditionMission): boolean {
  if (m.landed < partySlots(m.party) - 1e-6 || m.landed <= 0) return false;
  let sum = m.head;
  const ready = m.items.map((x) => (sum += goodsSlots(x.cost)) <= m.landed + 1e-6);
  let hungry = false;
  // 지반 때문에 늦어지는 동안에는 물자를 더 먹지 않는다 (5.15)
  const stuck = m.items.every((x) => x.done || x.late);
  if (m.fresh && !stuck) {
    const site = surfaceSite(surfaceOf(state, state.bodyId)), store = m.to === null ? null : colonyOf(state, m.to);
    for (const [r, v] of entries(ration(m.party, DAYS, 1, site.env))) {
      let need = v / DAYS;
      const a = Math.min(need, m.supplies[r] ?? 0); m.supplies[r] = (m.supplies[r] ?? 0) - a; need -= a;
      if (need > 1e-9 && store && !store.abandoned) { const b = Math.min(need, store.stock[r]); store.stock[r] -= b; need -= b; }
      if (need > 1e-6) hungry = true;
    }
  } else if (!m.fresh) m.supplies = {};
  // 물자가 떨어지면 절반만 일한다
  const finished = workDay(m.items, (i) => ready[i], partyLabor(m.party) * (hungry ? 0.5 : 1), m.fresh, (x, days) => {
    if (x.repair) return false;
    const late = breakGround(state, state.bodyId, x.tile, x.type, days, m.to ?? m.colonyId), site = surfaceSite(surfaceOf(state, state.bodyId)), need = costAt(site, x.tile, facilityDef(x.type)), left: Amounts = {};
    for (const [r, v] of entries(x.cost)) if (v > (need[r] ?? 0)) left[r] = v - (need[r] ?? 0);
    x.used = need;
    m.spare = sumAmounts(m.spare, left);
    if (late) x.late = late;
    return !!late;
  });
  for (const i of finished) {
    const x = m.items[i], d = facilityDef(x.type);
    if (x.repair) {
      const c = colonyOf(state, m.to!); c.abandoned = null;
      for (const f of c.facilities) if (d.unique && f.type === x.type) f.broken = false;
      addLog(state, 'good', `${c.name}을 다시 엶`, c.id, x.tile);
    } else if (d.unique) {
      const c = foundColony(state, x.tile, x.used ?? x.cost); m.to = c.id;
      addLog(state, 'good', `${c.name}이 세워짐`, c.id, x.tile);
    } else {
      colonyOf(state, m.to!).facilities.push({ id: state.nextId++, type: x.type, tile: x.tile, idle: false, demolishing: false, paid: x.used ?? x.cost, ...(d.podRoom ? { pods: { full: 0, empty: 0 } } : {}) });
      addLog(state, 'good', `${d.name} 완공`, m.to!, x.tile);
    }
  }
  m.progress = m.items.reduce((a, x) => a + x.progress, 0) / m.items.length;
  if (m.items.some((x) => !x.done)) return false;
  if (m.flights.length) return false;
  settleParty(state, m, sumAmounts(m.supplies, m.spare));
  addLog(state, 'good', `${colonyOf(state, m.to!).name}의 공사 묶음이 모두 끝남`, m.to!);
  return true;
}
/** 공사가 끝난 뒤의 인원과 남은 물자 (4.2 완료 뒤 처리) */
function settleParty(state: GameState, m: ExpeditionMission, goods: Amounts) {
  const stay = emptyCargo(), back = emptyCargo();
  Object.assign(m.partyBack ? back : stay, m.party);
  (m.goodsBack ? back : stay).goods = goods;
  deliver(state, colonyOf(state, m.to!), stay);
  sendBack(state, m.colonyId, back);
}
/** 취소 (4.6). 아직 싣지 않은 것은 출발 거점에 남고, 이미 간 것은 도착 거점에 내리거나 되돌아온다 */
export function cancelHaul(state: GameState, m: Haul) {
  const from = colonyOf(state, m.colonyId);
  if (m.kind === 'transport') {
    deliver(state, from, m.left);
    m.left = emptyCargo(); m.cargo = emptyCargo();
    for (const f of m.flights) if (f.cargo) { const c = m.cargo; m.cargo = { goods: sumAmounts(c.goods, f.cargo.goods), people: c.people + f.cargo.people, drones: c.drones + f.cargo.drones, androids: c.androids + f.cargo.androids, full: c.full + f.cargo.full, empty: c.empty + f.cargo.empty }; }
    if (!m.flights.length) state.missions = state.missions.filter((x) => x !== m);
    return;
  }
  state.missions = state.missions.filter((x) => x !== m);
  const { home, away } = cancelExpeditionRefund(m);
  addGoods(state, from, home, '저장 상한을 넘어');
  const target = m.to === null ? null : colonyOf(state, m.to);
  if (target && !target.abandoned) settleParty(state, m, away);
  else sendBack(state, m.colonyId, { ...emptyCargo(), ...m.party, goods: away });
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
