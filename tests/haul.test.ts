import { expect, test } from 'vitest';
import { RULES, facilityDef } from '../src/sim/data';
import { bodiesOf, finishOrbit } from '../src/sim/explore';
import { foundColony, newGame } from '../src/sim/state';
import { advanceDay } from '../src/sim/tick';
import { aboard, emptyCargo, freeShuttles, oneOrder, orderTransport, transportMissing, transportProblem, type TransportDraft } from '../src/sim/transport';
import type { Colony, GameState, Lane, ResourceId, TransportMission } from '../src/sim/types';
import { surveyAll } from './ground';

const run = (s: GameState, days: number, look?: () => void) => { for (let i = 0; i < days; i++) { delete s.record.alone; advanceDay(s); look?.(); for (const c of s.colonies) for (const v of Object.values(c.stock)) expect(v).toBeGreaterThan(-1e-6); } };
/** 같은 궤도의 우주 거점(출발)과 개척선, 다른 천체의 우주 거점, 배 n척 */
function start(ships = 0, shuttles = 4) {
  const s = surveyAll(newGame({ preset: 'keiron', seed: 7 } as never, undefined, undefined, false, { calm: true })), home = foundColony(s, 0, facilityDef('control').cost, s.bodyId, 'orbit'), ship = s.colonies[0];
  for (const b of bodiesOf(s)) if (s.explored[b.id].stage < 2) finishOrbit(s, b.id, 1);
  const far = foundColony(s, 0, facilityDef('control').cost, bodiesOf(s).find((b) => b.parent === s.bodyId)!.id, 'orbit');
  ship.facilities = ship.facilities.filter((f) => !facilityDef(f.type).shuttles || facilityDef(f.type).unique);
  while (freeShuttles(s, s.bodyId) < shuttles) home.facilities.push({ id: s.nextId++, type: 'control', tile: 50 + s.nextId, idle: false, demolishing: false, paid: {} });
  for (const c of [home, far]) for (const r of Object.keys(c.stock) as ResourceId[]) c.stock[r] = 0;
  home.stock.metal = home.stock.polymer = 3000; home.stock.propellant = 3000; far.stock.propellant = 3000;
  for (let i = 0; i < ships; i++) s.ships.push({ id: s.nextId++, no: ++s.shipCount, name: `화물선 ${i + 1}호`, tier: 1, body: s.bodyId, at: home.id, mission: null });
  return { s, home, far, ship };
}
const multi = (from: Colony, to: Colony, lanes: Lane[], x: Partial<TransportDraft> = {}): TransportDraft => ({ from: from.id, to: to.id, cargo: emptyCargo(), shuttles: 4, round: true, order: { ...oneOrder(), mode: 'multi', times: 0, lanes }, ...x });
const mission = (s: GameState) => s.missions.find((m): m is TransportMission => m.kind === 'transport')!;

test('출발 조건을 기다리는 반복 수송은 셔틀을 묶지 않는다', () => {
  const { s, home, ship } = start(), wait = { ...oneOrder(), times: 0, when: [{ kind: 'stock' as const, colony: home.id, resource: 'metal' as const, op: 'ge' as const, value: 99999, pct: false }] };
  for (let i = 0; i < 5; i++) expect(orderTransport(s, { from: home.id, to: ship.id, cargo: { ...emptyCargo(), goods: { metal: 100 } }, shuttles: 4, round: true, order: wait })).toBeNull();
  run(s, 3);
  expect(s.missions.filter((m) => m.kind === 'transport' && m.missing.includes('출발 조건'))).toHaveLength(5);
  expect(freeShuttles(s)).toBe(4);
  ship.stock.metal = 0;
  expect(orderTransport(s, { from: home.id, to: ship.id, cargo: { ...emptyCargo(), goods: { metal: 400 } }, shuttles: 4 })).toBeNull();
  expect(freeShuttles(s)).toBeLessThan(4);
});

test('복수 자원 반복 보급: 셔틀 한 대에 한 자원만 가득 싣고, 조건이 맞는 자원들을 함께 보낸다', () => {
  const { s, home, ship } = start(), cap = RULES.shuttle.capacity;
  ship.stock.metal = ship.stock.polymer = 0;
  const lanes: Lane[] = [{ resource: 'metal', above: 1000, below: cap * 2 - 1 }, { resource: 'polymer', above: 1000, below: 0 }, { resource: 'parts', above: 0, below: 9999 }];
  expect(transportProblem(s, multi(home, ship, []))).toBeTruthy();
  expect(transportMissing(s, multi(home, ship, lanes))).toEqual([]);
  expect(orderTransport(s, multi(home, ship, lanes))).toBeNull();
  const m = mission(s), kinds = m.flights.map((f) => Object.entries(f.cargo!.goods));
  expect(kinds.every((g) => g.length === 1 && g[0][1] === cap)).toBe(true);
  // 금속은 가는 중인 양까지 세어 두 대, 중합체는 한 대. 부품은 가득 실을 양이 없다
  expect(kinds.map((g) => g[0][0]).sort()).toEqual(['metal', 'metal', 'polymer']);
  expect(m.missing).toHaveLength(3);
  expect(m.order.lanes!.map((x) => x.sent ?? 0)).toEqual([2, 1, 0]);
  expect(freeShuttles(s)).toBe(1);
});

test('복수 자원 반복 보급: 출발지의 기준 아래로 내려가면 멈추고, 다시 차면 떠난다', () => {
  const { s, home, ship } = start(), cap = RULES.shuttle.capacity;
  ship.stock.metal = 0; home.stock.metal = 999;
  orderTransport(s, multi(home, ship, [{ resource: 'metal', above: 1000, below: 100000 }]));
  const m = mission(s);
  run(s, 3); expect(m.rounds).toBe(0); expect(m.missing[0]).toContain('금속');
  home.stock.metal = 1000 + cap; run(s, 1);
  expect(m.rounds).toBe(2);
});

test('복수 자원 반복 보급: 배마다 한 자원씩, 놀고 있는 배의 수만큼 함께 떠나고 돌아와 이어 간다', () => {
  for (const n of [1, 2]) {
    const { s, home, far } = start(n), lanes: Lane[] = [{ resource: 'metal', above: 500, below: 400 }, { resource: 'polymer', above: 500, below: 400 }], cap = RULES.cargoShip.tiers[0].slots;
    const before = home.stock.metal + home.stock.polymer;
    expect(orderTransport(s, multi(home, far, lanes, { shuttles: 1, ships: s.ships.map((x) => x.id) }))).toBeNull();
    const m = mission(s);
    expect(m.runs).toHaveLength(n);
    expect(m.runs.map((q) => q.cargo!.goods)).toEqual([{ metal: cap }, { polymer: cap }].slice(0, n));
    run(s, 400, () => { for (const q of m.runs) expect(Object.keys(q.cargo?.goods ?? {}).length).toBeLessThan(2); });
    expect(far.stock.metal).toBeGreaterThanOrEqual(cap - 1); expect(far.stock.polymer).toBeGreaterThanOrEqual(cap - 1);
    expect(home.stock.metal + home.stock.polymer).toBeLessThan(before);
    expect(m.order.lanes!.map((x) => x.sent)).toEqual([1, 1]);
    expect(aboard(m).goods).toEqual({});
  }
});
