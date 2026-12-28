import { expect, test } from 'vitest';
import { RULES, facilityDef } from '../src/sim/data';
import { computeMonth } from '../src/sim/economy';
import { bodiesOf, finishOrbit } from '../src/sim/explore';
import { foundColony, newGame } from '../src/sim/state';
import { advanceDay } from '../src/sim/tick';
import { beginEdit, dropEdit, emptyCargo, fleet, incoming, oneOrder, orderTransport, planTransport, replaceTransport, runLeg, underway, type TransportDraft } from '../src/sim/transport';
import type { GameState, TransportMission } from '../src/sim/types';
import { getWorld } from '../src/sim/world';
import { pathOf, placeAt, type Leg } from '../src/ui/orbit';
import { layout } from '../src/ui/scene';
import { surveyAll } from './ground';

/** 같은 궤도의 거점 둘과 다른 천체의 우주 거점, 배 두 척 */
function start() {
  const s = surveyAll(newGame({ preset: 'keiron', seed: 7 } as never, undefined, undefined, false, { calm: true })), home = foundColony(s, 0, facilityDef('control').cost, s.bodyId, 'orbit'), ship = s.colonies[0];
  for (const b of bodiesOf(s)) if (s.explored[b.id].stage < 2) finishOrbit(s, b.id, 1);
  const far = foundColony(s, 0, facilityDef('control').cost, bodiesOf(s).find((b) => b.kind === 'planet' && b.id !== s.bodyId)!.id, 'orbit');
  for (const c of [home, far]) { c.stock.propellant = 3000; c.stock.metal = 2000; c.stock.energy = 1000; }
  for (const c of s.colonies) c.stock.energy = Math.min(c.stock.energy, 1000);
  s.ships = [1, 2].map((tier) => ({ id: s.nextId++, no: ++s.shipCount, name: `화물선 ${tier}호`, tier, body: s.bodyId, at: home.id, mission: null }));
  return { s, home, far, ship };
}
const haul = (s: GameState) => s.missions.find((m): m is TransportMission => m.kind === 'transport')!;
const draft = (from: number, to: number, x: Partial<TransportDraft> = {}): TransportDraft => ({ from, to, cargo: { ...emptyCargo(), goods: { metal: 300 } }, shuttles: 1, order: oneOrder(), ...x });

test('정박한 화물선은 티어마다 2, 4, 6의 에너지를 거점에 대 준다', () => {
  expect(RULES.cargoShip.tiers.map((t) => t.power)).toEqual([2, 4, 6]);
  const { s, home } = start(), made = () => computeMonth(s, home).produced.energy, all = made();
  s.ships[1].at = null; expect(all - made()).toBeCloseTo(4, 6);
  s.ships[0].at = null; expect(all - made()).toBeCloseTo(6, 6);
});
test('에너지는 실은 양의 절반만 도착한다', () => {
  const { s, home, ship } = start();
  ship.stock.energy = 0;
  const sent = 100, d = draft(home.id, ship.id, { cargo: { ...emptyCargo(), goods: { energy: sent } } });
  expect(fleet(s)).toBeGreaterThan(0);
  const before = home.stock.energy;
  expect(orderTransport(s, d)).toBeNull();
  expect(before - home.stock.energy).toBeCloseTo(sent, 6);
  expect(incoming(s, ship.id).energy).toBeCloseTo(sent / 2, 6);
  for (const m of s.missions) if (m.kind === 'transport') for (const f of m.flights) f.left = RULES.shuttle.days + 1;
  ship.stock.energy = 0; const twin = structuredClone(s); for (const m of twin.missions) if (m.kind === 'transport') m.flights[0].cargo!.goods.energy = 0;
  advanceDay(s); advanceDay(twin);
  expect(s.colonies[0].stock.energy - twin.colonies[0].stock.energy).toBeCloseTo(sent / 2, 6);
});
test('도착지 채우기는 절반만 남는 것을 헤아려 에너지를 두 배로 싣는다', () => {
  const { s, home, ship } = start();
  ship.stock.energy = 10;
  const plan = planTransport(s, draft(home.id, ship.id, { cargo: emptyCargo(), order: { ...oneOrder(), mode: 'fill', times: 0, levels: { energy: 110 } } }));
  expect(plan.load.goods.energy).toBe(200);
});
test('떠나지 않은 수송은 그 자리에서 고치고, 그만두면 되돌아간다', () => {
  const { s, home, ship, far } = start(), wait = { ...oneOrder(), times: 0, when: [{ kind: 'stock' as const, colony: home.id, resource: 'metal' as const, op: 'ge' as const, value: 99999, pct: false }] };
  for (const n of [100, 200, 300]) expect(orderTransport(s, draft(home.id, n === 200 ? far.id : ship.id, { cargo: { ...emptyCargo(), goods: { metal: n } }, order: wait, round: true }))).toBeNull();
  const m = s.missions[1] as TransportMission, count = s.missions.length;
  expect(underway(m)).toBe(false);
  dropEdit(s, beginEdit(s, m)!); expect(m.hold).toBe(false); expect(s.missions[1]).toBe(m);
  const edit = beginEdit(s, m);
  expect(m.hold).toBe(true);
  expect(replaceTransport(s, draft(home.id, far.id, { cargo: { ...emptyCargo(), goods: { metal: 250 } }, order: wait, round: true, edit }))).toBeNull();
  expect(s.missions).toHaveLength(count); expect((s.missions[1] as TransportMission).base.goods.metal).toBe(250); expect(s.missions).not.toContain(m);
  // 고칠 수 없는 내용이면 앞 미션이 그대로 남는다
  const now = s.missions[1] as TransportMission;
  expect(replaceTransport(s, draft(home.id, home.id, { edit: beginEdit(s, now) }))).not.toBeNull();
  expect(s.missions[1]).toBe(now);
});
test('화물선의 길은 떠난 날의 출발 천체에서 닿는 날의 도착 천체까지이고, 가는 동안 바뀌지 않는다', () => {
  const { s, home, far } = start(), { system } = getWorld(s.world), plan = layout(system), mass = system.star.mass;
  expect(orderTransport(s, draft(home.id, far.id, { ships: [s.ships[0].id] }))).toBeNull();
  while (haul(s).runs[0].stage !== 'go') advanceDay(s);
  const first = runLeg(s, haul(s), haul(s).runs[0])!, a = placeAt(plan, mass, first.from, first.depart), b = placeAt(plan, mass, first.to, first.arrive), path = pathOf(plan, mass, first, s.day);
  expect(path(0).x).toBeCloseTo(a.x, 6); expect(path(0).z).toBeCloseTo(a.z, 6); expect(path(1).x).toBeCloseTo(b.x, 6); expect(path(1).z).toBeCloseTo(b.z, 6);
  for (let i = 0; i < 50; i++) { advanceDay(s); const q = haul(s)?.runs[0]; if (q?.stage !== 'go') break; expect(runLeg(s, haul(s), q)).toEqual(first); }
});
test('모든 천체 사이의 길이 이어져 있고, 길을 틀어도 배가 건너뛰지 않는다', () => {
  const { s } = start(), { system } = getWorld(s.world), plan = layout(system), mass = system.star.mass, ids = [...plan.placed.keys()];
  for (const from of ids) for (const to of ids) if (from !== to) {
    const leg: Leg = { from, to, depart: 700, arrive: 1900 }, path = pathOf(plan, mass, leg, 1000), size = plan.size;
    for (let t = 0; t < 1; t += 0.01) { const p = path(t), q = path(t + 0.01); expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeLessThan(size * 0.12); }
    const here = path(0.25), next = pathOf(plan, mass, { from, to, depart: 1000, arrive: 2500, bent: { ...leg, day: 1000 } }, 1000)(0);
    expect(Math.hypot(here.x - next.x, here.z - next.z)).toBeLessThan(1e-6);
  }
});
