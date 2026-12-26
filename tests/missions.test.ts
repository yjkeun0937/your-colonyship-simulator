import { expect, test } from 'vitest';
import { FACILITIES, RULES, entries, facilityDef } from '../src/sim/data';
import { crewOf } from '../src/sim/labor';
import { buildMissing, cancelMission, orderBuild, orderDemolish, orderThaw, pauseMission, reserveOf, setInvest } from '../src/sim/missions';
import { ground } from './ground';
import { sleepersOf } from '../src/sim/missions';
import { advanceDay } from '../src/sim/tick';
import { buildCost, colonySurface, placeProblem } from '../src/sim/world';
import type { Colony, GameState } from '../src/sim/types';

const start = () => { const s = ground({ preset: 'keiron' }); return { s, c: s.colonies[0] }; };
function spot(s: GameState, c: Colony, type: string) {
  const land = colonySurface(s, c);
  for (let i = 0; i < land.N; i++) if (!placeProblem(land, i, facilityDef(type)) && !c.facilities.some((f) => f.tile === i) && !s.missions.some((m) => m.kind === 'build' && m.tile === i)) return i;
  return -1;
}
const sleepers = (s: GameState) => s.colonies.reduce((a, c) => a + sleepersOf(c), 0);
const days = (s: GameState, n: number) => { for (let i = 0; i < n; i++) advanceDay(s); };

test('건설은 비용을 먼저 내고 기간이 지나면 완공된다', () => {
  const { s, c } = start(), tile = spot(s, c, 'farm'), cost = buildCost(colonySurface(s, c), tile, facilityDef('farm')), metal = c.stock.metal, n = c.facilities.length;
  expect(orderBuild(s, c, tile, 'farm')).toBeNull();
  expect(c.stock.metal).toBeCloseTo(metal - cost.metal!);
  days(s, facilityDef('farm').days - 1);
  expect(c.facilities.length).toBe(n);
  days(s, 1);
  expect(c.facilities.at(-1)).toMatchObject({ type: 'farm', tile });
  expect(crewOf(s.missions, c.id)).toEqual({ ai: 0, drone: 0, android: 0, human: 0 });
});
test('관리력을 두 배 넣으면 기간이 2^0.63배 짧아진다', () => {
  const { s, c } = start();
  orderBuild(s, c, spot(s, c, 'farm'), 'farm', 2);
  days(s, Math.ceil(180 / 2 ** RULES.construction.investPower));
  expect(c.facilities.at(-1)!.type).toBe('farm');
});
test('자원이 모자라면 기다리다가 채워지면 시작한다', () => {
  const { s, c } = start();
  c.stock.metal = 10;
  orderBuild(s, c, spot(s, c, 'farm'), 'farm');
  expect(s.missions[0].status).toBe('waiting');
  expect(s.missions[0].missing.join()).toContain('금속');
  c.stock.metal = 2000;
  days(s, 30);
  expect(s.missions[0].status).toBe('active');
});
test('바로 시작할 수 없는 이유가 실제 등록 결과와 같다', () => {
  const { s, c } = start(), tile = spot(s, c, 'farm');
  expect(buildMissing(s, c, tile, 'farm', 1)).toEqual([]);
  c.stock.metal = 10;
  const why = buildMissing(s, c, tile, 'farm', 1);
  orderBuild(s, c, tile, 'farm');
  expect(why.length).toBe(1);
  expect(s.missions[0].missing).toEqual(why);
});
test('취소하면 진행한 만큼 덜 돌려받는다', () => {
  const { s, c } = start(), metal = c.stock.metal;
  orderBuild(s, c, spot(s, c, 'farm'), 'farm');
  cancelMission(s, s.missions[0].id);
  expect(c.stock.metal).toBeCloseTo(metal);
  orderBuild(s, c, spot(s, c, 'farm'), 'farm');
  const paid = s.missions[0].paid.metal!;
  s.missions[0].progress = 0.5;
  cancelMission(s, s.missions[0].id);
  expect(c.stock.metal).toBeCloseTo(metal - paid * 0.25);
});
test('철거는 기간의 1/4이 걸리고 절반을 돌려준다', () => {
  const { s, c } = start(), f = c.facilities.find((x) => x.type === 'solar')!;
  c.drones = { active: 0, stored: 0, growth: 0 };
  orderDemolish(s, c, f.id);
  const time = Math.ceil(facilityDef('solar').days * RULES.construction.demolishTime);
  days(s, time - 1);
  const metal = c.stock.metal;
  days(s, 1);
  expect(c.facilities).not.toContain(f);
  expect(c.stock.metal).toBeCloseTo(metal + f.paid.metal! / 2);
});
test('일시 중지하면 진행이 멈추고 관리력이 풀린다', () => {
  const { s, c } = start();
  orderBuild(s, c, spot(s, c, 'farm'), 'farm');
  pauseMission(s, s.missions[0].id);
  days(s, 20);
  expect(s.missions[0].progress).toBe(0);
  expect(crewOf(s.missions, c.id).human).toBe(0);
  pauseMission(s, s.missions[0].id);
  expect(s.missions[0].status).toBe('active');
  expect(setInvest(s, s.missions[0].id, 3)).toBeNull();
  expect(crewOf(s.missions, c.id)).toEqual({ ai: 0, human: 2, drone: 1, android: 0 });
});
test('깨우기는 석 달 뒤 사람을 늘리고 사고가 조금 난다', () => {
  const { s, c } = start();
  c.facilities.find((f) => f.pods)!.pods!.full = 1000;
  const n = sleepers(s);
  c.stock.energy = 500; c.stock.food = 700;
  expect(orderThaw(s, c, 1000)).toBeNull();
  expect(s.missions[0].status).toBe('active');
  expect(sleepers(s)).toBe(n - 1000);
  days(s, 90);
  expect(c.people).toBeGreaterThanOrEqual(14);
  expect(s.deaths).toBeLessThan(40);
});
test('공사는 생활 자원의 보호량을 건드리지 않는다', () => {
  const { s, c } = start();
  expect(reserveOf(s, c, 'food')).toBe(15);
  c.reserve.metal = c.stock.metal;
  orderBuild(s, c, spot(s, c, 'farm'), 'farm');
  expect(s.missions[0].status).toBe('waiting');
});
test('시작 자원으로 첫 저테크 시설은 모두 지을 수 있다', () => {
  const { s, c } = start();
  for (const d of FACILITIES) if (d.tech === '저테크' && !d.cost.alloy && !d.unique && d.place !== 'ship') for (const [r, v] of entries(d.cost)) expect(c.stock[r], d.name).toBeGreaterThanOrEqual(v);
  expect(s.over).toBe(false);
});
