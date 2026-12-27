import { expect, test } from 'vitest';
import { RESOURCE_IDS, emptyStock } from '../src/sim/data';
import { computeMonth } from '../src/sim/economy';
import { assignLabor, laborRoom } from '../src/sim/labor';
import { settleLabor } from '../src/sim/missions';
import { ground } from './ground';
import { advanceDay } from '../src/sim/tick';
import { colonySurface, placeProblem, tileValue } from '../src/sim/world';
import { facilityDef } from '../src/sim/data';
import type { Colony, GameState } from '../src/sim/types';

const keiron = { preset: 'keiron' };
/** 가장 좋은 빈 타일에 시설을 바로 놓는다 */
function put(s: GameState, c: Colony, type: string) {
  const land = colonySurface(s, c), def = facilityDef(type);
  let tile = -1, best = -1;
  for (let i = 0; i < land.N; i++) {
    if (placeProblem(land, i, def) || c.facilities.some((f) => f.tile === i)) continue;
    const v = def.tile ? tileValue(land, i, def.tile) : 1;
    if (v > best) { best = v; tile = i; }
  }
  const f = { id: s.nextId++, type, tile, idle: false, demolishing: false, paid: { ...def.cost } };
  c.facilities.push(f);
  return f;
}
const start = () => { const s = ground(keiron); return { s, c: s.colonies[0] }; };

test('계산은 상태를 바꾸지 않고 비축 = 전 비축 + 생산 − 소비 − 버림이다', () => {
  const { s, c } = start();
  put(s, c, 'mine'); put(s, c, 'smelter');
  const before = JSON.stringify(s), r = computeMonth(s, c);
  expect(JSON.stringify(s)).toBe(before);
  for (const id of RESOURCE_IDS) expect(r.after[id]).toBeCloseTo(c.stock[id] + r.produced[id] - r.consumed[id] - r.discarded[id], 4);
});
test('제련소는 같은 달에 캔 광석을 쓴다', () => {
  const { s, c } = start();
  put(s, c, 'mine');
  const smelter = put(s, c, 'smelter');
  c.stock.ore = 0;
  expect(computeMonth(s, c).results.get(smelter.id)!.rate).toBeGreaterThan(0.3);
});
test('모자란 식량은 주민이 먼저 받고 부족률이 차오름을 깎는다', () => {
  const { s, c } = start();
  c.people = 20; c.stock.food = 5;
  const r = computeMonth(s, c);
  expect(r.life.food).toBeGreaterThan(0.2);
  expect(r.after.food).toBeCloseTo(0);
  expect(r.growth.people).toBeLessThan(0);
});
test('유지비가 하나도 없으면 최저 가동 20%로 돈다', () => {
  const { s, c } = start();
  const farm = put(s, c, 'hydroponics');
  c.stock.parts = 0; c.drones = { active: 0, stored: 0, growth: 0 };
  expect(computeMonth(s, c).results.get(farm.id)!.rate).toBeCloseTo(0.2);
});
test('저장 상한에 닿으면 필요한 만큼만 만들고 버리지 않는다', () => {
  const { s, c } = start();
  const mine = put(s, c, 'mine');
  c.stock.ore = computeMonth(s, c).caps.ore;
  const r = computeMonth(s, c), x = r.results.get(mine.id)!;
  expect(x.capped).toBe(true);
  expect(x.rate).toBeLessThan(0.01);
});
test('사람부터 배치하고 모자라면 같은 단계가 고르게 나눈다', () => {
  const { s, c } = start();
  const mines = [put(s, c, 'mine'), put(s, c, 'mine'), put(s, c, 'mine'), put(s, c, 'mine')];
  c.facilities = c.facilities.filter((f) => mines.includes(f));
  const plan = assignLabor(s, c, { ai: 0, drone: 1, android: 1, human: 0 });
  for (const m of mines) expect(plan.fill.get(m.id)!.total).toBeCloseTo(0.5);
  expect(plan.used).toEqual({ ai: 0, drone: 1, android: 1, human: 0 });
  expect(assignLabor(s, c, { ai: 0, drone: 10, android: 4, human: 3 }).used).toEqual({ ai: 0, drone: 1, android: 0, human: 3 });
});
test('사람은 드론이 못 하는 일을 먼저 맡는다', () => {
  const { s, c } = start();
  const list = [put(s, c, 'mine'), put(s, c, 'amenity')];
  c.facilities = c.facilities.filter((f) => list.includes(f));
  const plan = assignLabor(s, c, { ai: 0, drone: 5, android: 0, human: 1 });
  expect(plan.fill.get(list[1].id)).toMatchObject({ human: 1, total: 1 });
  expect(plan.fill.get(list[0].id)).toMatchObject({ drone: 1, total: 1 });
});
test('할 일이 없는 기계는 보관되고 일손이 모자라면 바로 켜진다', () => {
  const { s, c } = start();
  expect([c.drones.active, c.androids.active]).toEqual([0, 0]);
  expect(computeMonth(s, c).lines.some((l) => l.label === '드론 유지')).toBe(false);
  for (let i = 0; i < 6; i++) put(s, c, 'mine');
  settleLabor(s, c); // 일자리 9 = 거점 기지 1 + 태양광 2 + 광산 6, 사람 5
  expect([c.drones.active, c.drones.stored, c.androids.active]).toEqual([4, 6, 0]);
  expect(laborRoom(s, c).balance).toBe(10);
  c.drones = { active: 0, stored: 0, growth: 0 }; c.androids = { active: 0, stored: 0, growth: 0 };
  expect(laborRoom(s, c).balance).toBe(-4);
  c.people = 9;
  expect(laborRoom(s, c).balance).toBe(0);
});
test('자원이 모두 바닥나도 값이 깨지지 않고 음수가 없다', () => {
  const { s, c } = start();
  c.stock = emptyStock();
  for (let d = 0; d < 360 * 5; d++) advanceDay(s);
  for (const id of RESOURCE_IDS) { expect(Number.isFinite(c.stock[id])).toBe(true); expect(c.stock[id]).toBeGreaterThanOrEqual(0); }
  expect(c.people).toBeGreaterThanOrEqual(0);
});

test('가득 찬 자원은 가동률 100%일 때의 증감을 따로 알려 준다', () => {
  const { s, c } = start(), r = computeMonth(s, c);
  for (const id of RESOURCE_IDS) if (r.after[id] < r.caps[id] - 0.5) expect(r.free[id]).toBeCloseTo(r.produced[id] - r.consumed[id], 1);
  c.stock.energy = r.caps.energy;
  const full = computeMonth(s, c);
  expect(full.after.energy).toBeCloseTo(full.caps.energy, 0);
  expect(full.free.energy).toBeGreaterThanOrEqual(full.after.energy - c.stock.energy - 1e-6);
});
