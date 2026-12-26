import { RULES, defOf, entries } from './data';
import { factor } from './effects';
import { bodyOf } from './explore';
import { running } from './labor';
import { controlFactor, isLowG, isShip, landSpeed, liftSpeed, tierOf, tripParts, type Port, type Way } from './site';
import { elevatorAt } from './mega';
import { hubOf, legsOf, shipDays } from './travel';
import { getWorld, surfaceOf } from './world';
import type { Amounts, Colony, GameState, Ship } from './types';

/** 화물선의 이동 시간과 추진제, 배별 왕복 계산 (4.3, 4.4). 상태를 바꾸지 않는다 */
const S = RULES.shuttle, C = RULES.cargoShip;
export const shipOf = (state: GameState, id: number) => state.ships.find((x) => x.id === id)!;
export const slotsOf = (ship: Ship) => tierOf(ship).slots;
/** 쌓인 칸이 다 도착하는 날. 셔틀 n대가 편도 5일로 오간다 */
export const arrivalDay = (slots: number, n: number) => S.days * (2 * Math.ceil(Math.max(1, Math.ceil(slots / S.capacity - 1e-9)) / Math.max(1, n)) - 1);
export const trips = (slots: number) => Math.ceil(slots / S.capacity - 1e-9);
/** 셔틀로 옮기는 추진제. 질량 발사대가 맡은 칸은 넣지 않는다 */
export function shuttleFuel(state: GameState, body: string, way: Way, slots: number, pad: Colony | null) {
  let sum = 0;
  for (let left = slots; left > 1e-9; left -= S.capacity) sum += tripParts(state, body, way, Math.min(left, S.capacity), pad).total;
  return Math.ceil(sum);
}
/** 천체계 사이를 오가는 시간 (수송 일정 최적화) */
export const travelFactor = (state: GameState, a: string, b: string) => (hubOf(bodyOf(state, a)) === hubOf(bodyOf(state, b)) ? 1 : factor(state, 'travel'));
export const voyageDays = (state: GameState, tier: number, a: string, b: string) => (a === b ? 0 : Math.ceil(shipDays(getWorld(state.world).system, bodyOf(state, a), bodyOf(state, b)) * C.tiers[tier - 1].time * travelFactor(state, a, b)));
/** 배 한 번의 추진제와 그 근거. driven = 질량 발사대가 떠오르기를 맡은 칸 */
export function voyageFuel(state: GameState, tier: number, a: Port, b: Port, slots: number, driven = 0) {
  const T = C.tiers[tier - 1], hull = T.slots * C.hull, save = controlFactor(state, a.body.id) * factor(state, 'fuel.voyage'), k = S.scale / T.exhaust * save;
  const legs = legsOf(getWorld(state.world).system, a.body, b.body, b.ground ? landSpeed(b.body) : 0, a.ground ? liftSpeed(a.body) : 0);
  const amount = legs.reduce((v, [, dv], i) => v + (hull + slots - (i === 0 && a.ground ? driven : 0)) * dv * k, 0);
  return { hull, legs, exhaust: T.exhaust, save, amount: a.body.id === b.body.id && !legs.length ? 0 : Math.ceil(amount) };
}
export interface Fleet { a: number; b: number }
/** 짐을 실은 한 번의 운항에 드는 날과 추진제 */
export function runPlan(state: GameState, tier: number, a: Port, b: Port, from: Colony, to: Colony | null, slots: number, driven: number, n: Fleet) {
  const lift = a.shuttle ? arrivalDay(slots, n.a) : 0, go = voyageDays(state, tier, a.body.id, b.body.id), drop = b.shuttle ? arrivalDay(slots, n.b) : 0;
  const up = a.shuttle ? shuttleFuel(state, a.body.id, 'up', slots - driven, from) : 0, ship = voyageFuel(state, tier, a, b, slots, a.shuttle ? 0 : driven).amount, down = b.shuttle ? shuttleFuel(state, b.body.id, 'down', slots, to) : 0;
  return { lift, go, drop, days: lift + go + drop, up, ship, down, fuel: up + ship + down };
}
/** 돌아오는 운항. 짐이 있으면 셔틀 구간까지 잇는다 */
export function backPlan(state: GameState, tier: number, a: Port, b: Port, from: Colony, to: Colony | null, slots: number, n: Fleet) {
  const days = voyageDays(state, tier, b.body.id, a.body.id) + (slots && b.shuttle ? arrivalDay(slots, n.b) : 0) + (slots && a.shuttle ? arrivalDay(slots, n.a) : 0);
  return { days, fuel: voyageFuel(state, tier, b, a, slots).amount + (slots && b.shuttle ? shuttleFuel(state, b.body.id, 'up', slots, to) : 0) + (slots && a.shuttle ? shuttleFuel(state, a.body.id, 'down', slots, from) : 0) };
}
export interface Sail { ship: number; depart: number; arrive: number; slots: number; fuel: number; back: number }
export interface Fuel { label: string; amount: number; rows: [string, string][] }
export interface Voyage { sails: Sail[]; /** 배마다 합류하는 날과 그 거점이 내는 추진제 */ joins: { ship: number; days: number; fuel: number }[]; days: number; fuel: number; out: number; home: number; idle: number[] }
/**
 * 배마다 따로 오가는 일정 (4.2). 먼저 준비된 배가 남은 화물을 앞에서부터 싣는다.
 * round면 모든 배가 출발 거점으로 돌아오고, back은 도착지에서 싣고 돌아올 칸이다.
 */
export function planVoyage(state: GameState, a: Port, b: Port, from: Colony, to: Colony | null, ships: Ship[], total: number, o: { driven: number; round: boolean; back: number; fleet: Fleet }): Voyage {
  const joins = ships.map((x) => ({ ship: x.id, days: x.at === a.dock ? 0 : voyageDays(state, x.tier, x.body, a.body.id), fuel: x.at === a.dock ? 0 : joinFuel(state, x, a) }));
  const ready = new Map(ships.map((x, i) => [x.id, joins[i].days])), last = new Map<number, Sail>(), sails: Sail[] = [];
  let rest = total, driven = o.driven, out = 0, home = 0;
  while (rest > 1e-6 && ships.length) {
    const ship = ships.reduce((p, x) => (ready.get(x.id)! < ready.get(p.id)! ? x : p)), slots = Math.min(rest, slotsOf(ship)), cover = Math.min(driven, slots), p = runPlan(state, ship.tier, a, b, from, to, slots, cover, o.fleet), prev = last.get(ship.id);
    if (prev) { const r = backPlan(state, ship.tier, a, b, from, to, 0, o.fleet); prev.back = r.fuel; home += r.fuel; }
    const depart = ready.get(ship.id)!, sail = { ship: ship.id, depart, arrive: depart + p.days, slots, fuel: p.fuel, back: 0 };
    sails.push(sail); last.set(ship.id, sail);
    out += p.fuel; rest -= slots; driven -= cover;
    ready.set(ship.id, sail.arrive + backPlan(state, ship.tier, a, b, from, to, 0, o.fleet).days);
  }
  let cargo = o.back;
  for (const [id, sail] of last) {
    if (!o.round && cargo <= 1e-6) break;
    const ship = ships.find((x) => x.id === id)!, slots = Math.min(cargo, slotsOf(ship)), r = backPlan(state, ship.tier, a, b, from, to, slots, o.fleet);
    sail.back = r.fuel; home += r.fuel; cargo -= slots;
  }
  return { sails, joins, days: Math.max(0, ...sails.map((x) => x.arrive)), fuel: out + home, out, home, idle: ships.filter((x) => !last.has(x.id)).map((x) => x.id) };
}
/** 정박한 곳에서 출발 거점으로 빈 배로 가는 추진제 */
export function joinFuel(state: GameState, ship: Ship, a: Port) {
  const body = bodyOf(state, ship.body), dock = state.colonies.find((c) => c.id === ship.at);
  return ship.body === a.body.id ? 0 : voyageFuel(state, ship.tier, { body, ground: dock?.kind === 'surface' && isLowG(body), shuttle: false, dock: ship.at }, a, 0).amount;
}
/** 놀고 있는 배를 고르는 순서: 출발 거점에 있는 배, 빨리 올 수 있는 배, 큰 배 */
export function idleShips(state: GameState, a: Port | null): Ship[] {
  const days = (x: Ship) => (a ? voyageDays(state, x.tier, x.body, a.body.id) : 0), here = (x: Ship) => (a && x.at === a.dock ? 0 : 1);
  return state.ships.filter((x) => x.mission === null && x.at !== null && !x.repair && !state.missions.some((m) => m.kind === 'scrap' && m.ship === x.id)).sort((x, y) => here(x) - here(y) || days(x) - days(y) || y.tier - x.tier || x.no - y.no);
}
/** 한 번에 다 실을 수 있는 가장 적은 척수. 출발 거점의 배만 세고, 없으면 한 척 */
export function wantShips(state: GameState, a: Port | null, slots: number) {
  const here = idleShips(state, a).filter((x) => x.at === a?.dock);
  let n = 0;
  for (let left = slots; left > 1e-6 && n < here.length; n++) left -= slotsOf(here[n]);
  return Math.max(1, n);
}

// ───────────────────────── 질량 발사대 (4.4)
/** 이번 달에 남은 발사 용량과 한 칸에 드는 에너지. 에너지가 가장 적게 드는 발사대의 자리로 센다 */
export function driverOf(state: GameState, c: Colony) {
  const D = RULES.space.driver, list = c.facilities.filter((f) => running(f) && defOf(f).launches);
  const lift = c.abandoned || c.habitat || isShip(c) ? null : elevatorAt(state, c.bodyId);
  if (c.abandoned || c.kind !== 'surface' && !lift || !list.length && !lift) return null;
  const up = lift ? { slots: lift.slots, per: RULES.elevator.energy * liftSpeed(bodyOf(state, c.bodyId)) } : null;
  if (!list.length || c.kind !== 'surface') return { all: up!.slots, room: Math.max(0, up!.slots - (c.launched ?? 0)), speed: liftSpeed(bodyOf(state, c.bodyId)), place: 1, high: 1, per: up!.per, people: lift!.people, lift: up };
  const s = surfaceOf(state, c.bodyId), body = s.body, all = list.reduce((a, f) => a + defOf(f).launches!, 0);
  const spots = list.map((f) => ({ place: 1 - D.equator * Math.cos(s.lat[Math.floor(f.tile / s.w)]), high: s.elev[f.tile] >= 2 ? 1 - D.high : 1 })), best = spots.reduce((p, x) => (x.place * x.high < p.place * p.high ? x : p));
  const per = D.energy * liftSpeed(body) * best.place * best.high * list.reduce((a, f) => a + RULES.tiers.launchEnergy[(f.tier ?? 1) - 1] * defOf(f).launches!, 0) / all, sum = all + (up?.slots ?? 0);
  return { all: sum, room: Math.max(0, sum - (c.launched ?? 0)), speed: liftSpeed(body), ...best, per: (per * all + (up ? up.per * up.slots : 0)) / sum, people: isLowG(body) || !!lift?.people, lift: up };
}
/** 화물 가운데 발사대로 올릴 칸과 에너지 */
export function drivenBy(state: GameState, c: Colony, goods: number, people: number, keep = 0) {
  const d = driverOf(state, c);
  if (!d) return { slots: 0, energy: 0 };
  const slots = Math.floor(Math.min(d.room, goods + (d.people ? people : 0), Math.max(0, c.stock.energy - keep) / d.per));
  return { slots, energy: slots * d.per };
}
/** 남는 배 건조·해체 */
export const yards = (c: Colony, tier = 1) => c.facilities.filter((f) => f.type === 'shipyard' && running(f) && (f.tier ?? 1) >= tier).length;
export const scrapRefund = (ship: Ship): Amounts => Object.fromEntries(entries(tierOf(ship).cost).map(([r, v]) => [r, v * C.scrapRefund]));
