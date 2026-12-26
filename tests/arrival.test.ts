import { expect, test } from 'vitest';
import { RESOURCE_IDS, RULES, facilityDef } from '../src/sim/data';
import { computeMonth } from '../src/sim/economy';
import { abandonProblem, cancelMission, dismantleRefund, orderDismantle, orderMove, sleepersOf, tileProblem } from '../src/sim/missions';
import { lookAhead } from '../src/sim/forecast';
import { shipCells, shipLeft } from '../src/sim/site';
import { abandonColony, newGame } from '../src/sim/state';
import { advanceDay } from '../src/sim/tick';
import { emptyCargo, fleet, orderExpedition, orderTransport, planExpedition, planTransport, surfaceColony } from '../src/sim/transport';
import type { Colony, GameState, ResourceId } from '../src/sim/types';
import { surveyAll } from './ground';
import { bestTile, firstBundle } from './autoplay';

const keiron = { preset: 'keiron' };
const run = (s: GameState, days: number) => { for (let i = 0; i < days; i++) advanceDay(s); };
const machines = (m: { active: number; stored: number }) => m.active + m.stored;
/** 거점 기지와 태양광 발전소만 세운 상태 */
function settled(): { s: GameState; ship: Colony; land: Colony } {
  const s = newGame(keiron), d = firstBundle(s, ['base', 'solar', 'solar']);
  expect(orderExpedition(s, d)).toBeNull();
  for (let i = 0; i < 1000 && s.missions.length; i++) advanceDay(s);
  expect(s.missions).toHaveLength(0);
  return { s, ship: s.colonies[0], land: surfaceColony(s)! };
}

test('출발 연도마다 도착한 배가 스스로 버틴다', () => {
  for (const [year, people] of [['2050', 10000], ['2070', 10000], ['2090', 10000]] as const) {
    const s = newGame(keiron, year), ship = s.colonies[0], r = computeMonth(s, ship);
    expect(s.colonies).toHaveLength(1);
    expect(sleepersOf(ship)).toBeGreaterThan(people * 0.4);
    expect(ship.people).toBe(0);
    expect(r.podShort).toBe(0);
    expect(r.after.energy).toBeGreaterThanOrEqual(0);
    expect(r.radiated).toBeGreaterThanOrEqual(r.heatIn);
    expect(fleet(s)).toBeGreaterThanOrEqual(1);
    for (const f of ship.facilities) expect(shipCells(year)[f.tile]).toBeDefined();
  }
});
test('건설 묶음을 보내면 계획한 날에 거점 기지와 시설이 선다', () => {
  const s = surveyAll(newGame(keiron)), d = firstBundle(s, ['base', 'solar', 'solar']), plan = planExpedition(s, d), before = { ...s.colonies[0].stock };
  expect(plan.fuel.reduce((a, x) => a + x.amount, 0)).toBe(plan.propellant);
  expect(orderExpedition(s, d)).toBeNull();
  for (const [r, v] of Object.entries(plan.cost)) if (r !== 'propellant') expect(s.colonies[0].stock[r as ResourceId]).toBeCloseTo(before[r as ResourceId] - v!, 4);
  expect(s.colonies[0].stock.propellant).toBeCloseTo(before.propellant - plan.propellant - (plan.cost.propellant ?? 0), 4);
  run(s, plan.items[0].done - 1);
  expect(surfaceColony(s)).toBeUndefined();
  run(s, 2);
  expect(surfaceColony(s)).toBeDefined();
  run(s, plan.days - plan.items[0].done + RULES.shuttle.days + 1);
  expect(surfaceColony(s)!.facilities).toHaveLength(3);
  expect(s.missions).toHaveLength(0);
  expect(machines(surfaceColony(s)!.drones)).toBe(d.party.drones);
});
test('시작 전에는 전액, 출발 뒤에는 간 만큼 되돌아오며 사람과 기계는 사라지지 않는다', () => {
  const s = newGame(keiron), ship = s.colonies[0], before = structuredClone(ship);
  orderExpedition(s, firstBundle(s, ['base', 'solar']));
  run(s, 12);
  cancelMission(s, s.missions[0].id);
  for (let i = 0; i < 400 && s.missions.length; i++) advanceDay(s);
  expect(s.missions).toHaveLength(0);
  expect(machines(ship.drones)).toBeGreaterThanOrEqual(machines(before.drones));
  expect(machines(ship.androids)).toBeGreaterThanOrEqual(machines(before.androids));
  expect(ship.stock.polymer).toBeGreaterThan(before.stock.polymer * 0.95);
  expect(ship.stock.propellant).toBeLessThan(before.stock.propellant);
  expect(surfaceColony(s)).toBeUndefined();
});
test('수송은 실은 만큼 도착하고 걸리는 날이 계획과 같다', () => {
  const { s, ship, land } = settled(), had = land.stock.carbon, d = { from: ship.id, to: land.id, cargo: { ...emptyCargo(), goods: { carbon: 450 } }, shuttles: 1 };
  ship.stock.carbon = 500;
  const plan = planTransport(s, d);
  expect(plan.trips).toBe(3);
  expect(plan.days).toBe(25);
  expect(orderTransport(s, d)).toBeNull();
  expect(ship.stock.carbon).toBeCloseTo(50);
  run(s, plan.days);
  expect(land.stock.carbon - had).toBeCloseTo(450);
  run(s, RULES.shuttle.days);
  expect(s.missions).toHaveLength(0);
});
test('도착지 저장 상한을 넘는 화물은 버려진다고 미리 알린다', () => {
  const { s, ship, land } = settled();
  ship.stock.ore = 5000;
  expect(planTransport(s, { from: ship.id, to: land.id, cargo: { ...emptyCargo(), goods: { ore: 4000 } }, shuttles: 1 }).over.ore).toBeGreaterThan(0);
});
test('옮겨 짓기는 25%를 내고 같은 시설을 새 칸으로 옮긴다', () => {
  const { s, land } = settled(), f = land.facilities.find((x) => x.type === 'solar')!;
  for (const r of ['metal', 'polymer', 'parts'] as const) land.stock[r] = 500;
  const tile = bestTile(s, land, 'solar'), metal = land.stock.metal;
  expect(orderMove(s, land, f.id, tile)).toBeNull();
  expect(metal - land.stock.metal).toBeGreaterThan(0);
  expect(metal - land.stock.metal).toBeLessThan(facilityDef('solar').cost.metal! * 0.6);
  run(s, 260);
  expect(land.facilities.find((x) => x.id === f.id)!.tile).toBe(tile);
  expect(land.facilities).toHaveLength(3);
});
test('개척선 해체는 정해진 순서로 자재를 돌려주고 칸을 없앤다', () => {
  const s = newGame(keiron), ship = s.colonies[0], cells = shipCells('2070'), radiators = shipLeft(s, ship, 'radiator');
  expect(orderDismantle(s, ship, 2)).not.toBeNull();
  const tiles = cells.flatMap((c, i) => (c.step === 1 ? [i] : [])), alloy = ship.stock.alloy, back = dismantleRefund(s, tiles);
  expect(orderDismantle(s, ship, 1)).toBeNull();
  run(s, tiles.length * RULES.ship.dismantleDays + 40);
  expect(ship.hull!.steps).toBe(1);
  expect(shipLeft(s, ship, 'radiator')).toBeLessThan(radiators);
  expect(ship.stock.alloy - alloy).toBeCloseTo(back.alloy ?? 0, 0);
  expect(tileProblem(s, ship, tiles[0], 'house')).not.toBeNull();
});
test('사람이 있으면 버릴 수 없고, 버린 거점은 재건해야 다시 쓴다', () => {
  const { s, ship, land } = settled();
  land.people = 1;
  expect(abandonProblem(s, land)).not.toBeNull();
  land.people = 0;
  expect(abandonColony(s, land)).toBeNull();
  run(s, 720);
  expect(land.abandoned).toBeTruthy();
  const tile = land.facilities.find((f) => f.type === 'base')!.tile;
  for (const r of ['metal', 'polymer', 'parts'] as const) ship.stock[r] = 2000;
  ship.drones.stored = 8;
  expect(orderExpedition(s, { from: ship.id, to: land.id, items: [{ type: 'base', tile, repair: true }], party: { people: 0, drones: 6, androids: 0 }, ration: 1, shuttles: 1, partyBack: false, goodsBack: false })).toBeNull();
  run(s, 200);
  expect(land.abandoned).toBeFalsy();
  expect(land.facilities.find((f) => f.type === 'base')!.broken).toBeFalsy();
});
test('부족 예보는 실제로 모자라기 전에 뜨고 앞날 계산은 지금 상태를 바꾸지 않는다', () => {
  const { s, land } = settled(), copy = JSON.stringify(s);
  lookAhead(s, 12);
  expect(JSON.stringify(s)).toBe(copy);
  land.people = 8; land.stock.food = 40; land.stock.water = 500;
  land.alerts = {};
  let warned = -1, short = -1;
  for (let i = 0; i < 500 && short < 0; i++) { advanceDay(s); if (warned < 0 && land.alerts.food) warned = s.day; if (land.shortages.food) short = s.day; }
  expect(warned).toBeGreaterThan(0);
  expect(short).toBeGreaterThan(warned);
  for (const id of RESOURCE_IDS) expect(land.stock[id]).toBeGreaterThanOrEqual(0);
});
