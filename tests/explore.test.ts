import { expect, test } from 'vitest';
import { calc, distances, isHidden } from '../src/world';
import { RULES, facilityDef } from '../src/sim/data';
import { anomaliesOf, bodiesOf, bodyOf, groundDelay, groundReserve, howFor, isSurveyed, planSurvey, rangeOf, rangeWidth, reveal, secretsOf, stageOf, surveyProblem } from '../src/sim/explore';
import { cancelMission, orderBuild, orderSurvey } from '../src/sim/missions';
import { chooseOrbit, newGame } from '../src/sim/state';
import { advanceDay } from '../src/sim/tick';
import { bodyIn, probeDays, shipDays } from '../src/sim/travel';
import { getWorld, rawSurface, surfaceOf } from '../src/sim/world';
import type { GameState, SurveyMission } from '../src/sim/types';
import { ground } from './ground';

const keiron = { preset: 'keiron' }, X = RULES.explore;
const run = (s: GameState, n: number) => { for (let i = 0; i < n; i++) advanceDay(s); };
const finish = (s: GameState) => { for (let i = 0; i < 4000 && s.missions.length; i++) advanceDay(s); };

test('궤도를 고르기 전에는 날짜가 흐르지 않고, 정하면 바꿀 수 없다', () => {
  const s = newGame(keiron, '2070', '배', true);
  run(s, 10);
  expect(s.day).toBe(0);
  expect(chooseOrbit(s, 'p3a1')).not.toBeNull();
  expect(chooseOrbit(s, 'p4m2')).toBeNull();
  expect(chooseOrbit(s, 'p2')).not.toBeNull();
  // 2단계가 아닌 천체에 머물면 탐사선 없이 궤도 탐사가 시작된다
  expect(s.missions).toHaveLength(1);
  finish(s);
  expect(stageOf(s, 'p4m2')).toBe(2);
});
test('도착할 때 추가 탐사선 수만큼 2단계이고 거주 영역 행성이 먼저다', () => {
  for (const [y, n] of [['2050', 1], ['2070', 2], ['2090', 3]] as const) {
    const s = newGame(keiron, y, '배', true);
    expect(bodiesOf(s).filter((b) => stageOf(s, b.id) === 2)).toHaveLength(n);
    expect(stageOf(s, 'p2')).toBe(2);
  }
});
test('조사하지 않은 칸의 지하 지형은 보이지 않고, 조사하면 참값이 나온다', () => {
  const s = newGame(keiron), raw = rawSurface(s.world, 'p2'), at = raw.land.find((i) => raw.feature[i] === 'uranium')!;
  expect(surfaceOf(s, 'p2').feature.some(isHidden)).toBe(false);
  expect(calc(surfaceOf(s, 'p2'), at, 'fission')).toBe(0);
  reveal(s, 'p2', [at]);
  expect(surfaceOf(s, 'p2').feature[at]).toBe('uranium');
  expect(calc(surfaceOf(s, 'p2'), at, 'fission')).toBeGreaterThan(0);
});
test('효율 범위는 늘 참값을 품고 폭은 문서의 식과 같다', () => {
  const s = newGame(keiron, '2050'), seen = surfaceOf(s, 'p2');
  expect(rangeWidth(s, bodyOf(s, 'p2')).width).toBeCloseTo(0.5);
  for (const i of seen.land.slice(0, 500)) {
    const v = calc(seen, i, 'ore')!, r = rangeOf(s, seen, i, 'ore', v)!;
    expect(r[0]).toBeLessThanOrEqual(v + 1e-9); expect(r[1]).toBeGreaterThanOrEqual(v - 1e-9);
    expect(r[1] / r[0]).toBeCloseTo(1.5);
    expect(rangeOf(s, seen, i, 'solar', calc(seen, i, 'solar')!)).toBeNull();
  }
});
test('이상 징후는 서로 떨어져 있고 진짜 징후 안에는 그 지형이 있다', () => {
  const kinds = { 방사선: ['uranium'], 중력: ['cavern', 'fault', 'geode'], 수분: ['aquifer', 'subocean'] };
  let fake = 0, sum = 0;
  for (let seed = 1; seed <= 25; seed++) {
    const world = { seed }, b = getWorld(world).system.bodies.find((x) => x.cols > 20)!, raw = rawSurface(world, b.id);
    for (const a of secretsOf(world, b.id).anomalies) {
      sum++; if (!a.real) fake++;
      expect([...distances(raw, [a.tile], 2).keys()].some((i) => (kinds[a.kind] as string[]).includes(raw.feature[i]!))).toBe(a.real);
    }
  }
  expect(fake / sum).toBeGreaterThan(0.12); expect(fake / sum).toBeLessThan(0.4);
});
test('궤도 탐사선은 재료를 쓰고, 관리력은 발사하면 돌아온다', () => {
  const s = newGame(keiron), ship = s.colonies[0], parts = ship.stock.parts, p = planSurvey(s, 'orbiter', 'p4m3', null);
  expect(howFor(s, 'p4m3')).toBe('orbiter');
  expect(orderSurvey(s, 'orbiter', 'p4m3', null)).toBeNull();
  expect(surveyProblem(s, 'orbiter', 'p4m3', null)).not.toBeNull();
  expect(ship.stock.parts).toBe(parts - 100);
  const m = s.missions[0] as SurveyMission, crew = () => m.crew.ai + m.crew.drone + m.crew.android + m.crew.human;
  expect(crew()).toBe(1);
  run(s, X.assembly);
  expect(crew()).toBe(0);
  run(s, p.days * 2);
  expect(s.missions).toHaveLength(0);
});
test('조립 중에 취소하면 추진제와 남은 재료를 돌려받고, 떠난 뒤에는 취소할 수 없다', () => {
  const s = newGame(keiron), ship = s.colonies[0], before = { ...ship.stock };
  orderSurvey(s, 'orbiter', 'p1', null);
  cancelMission(s, s.missions[0].id);
  expect(ship.stock).toEqual(before);
  orderSurvey(s, 'orbiter', 'p1', null);
  run(s, X.assembly + 1);
  cancelMission(s, s.missions[0].id);
  expect(s.missions).toHaveLength(1);
});
test('지상 조사는 반경 안의 칸을 공개한다. 지표 거점이 있으면 드론이 간다', () => {
  const s = newGame(keiron), at = surfaceOf(s, 'p2').land[600];
  expect(howFor(s, 'p2')).toBe('lander');
  expect(planSurvey(s, 'lander', 'p2', at).tiles.length).toBe(61);
  orderSurvey(s, 'lander', 'p2', at);
  finish(s);
  if (!s.log.some((l) => l.text.includes('끊김'))) expect(isSurveyed(s, 'p2', at)).toBe(true);
  const g = ground(keiron), c = g.colonies[0], base = c.facilities[0].tile;
  g.explored.p2.tiles = [];
  expect(howFor(g, 'p2')).toBe('field');
  expect(orderSurvey(g, 'field', 'p2', base)).toBeNull();
  const m = g.missions[0] as SurveyMission;
  expect(m.crew).toEqual({ ai: 0, human: 0, drone: 1, android: 0 });
  run(g, m.legs[0][1] + 200);
  expect(isSurveyed(g, 'p2', base)).toBe(true);
  expect(g.missions).toHaveLength(0);
});
test('지반 여유분은 미리 받고, 지반이 드러나면 정산하며, 지연은 정해진 날만큼이다', () => {
  let late = 0, reserve = 0;
  const g0 = ground(keiron), def = facilityDef('solar');
  g0.explored.p2.tiles = [];
  const s0 = surfaceOf(g0, 'p2'), raw = rawSurface(g0.world, 'p2');
  const icy = s0.land.filter((i) => groundReserve(g0, 'p2', i, def) > 0), spots = [...icy.filter((i) => raw.feature[i] === 'permafrost').slice(0, 2), ...icy.filter((i) => raw.feature[i] !== 'permafrost').slice(0, 2), ...s0.land.filter((i) => groundDelay(g0, 'p2', i, def).share > 0).slice(0, 2)];
  expect(spots).toHaveLength(6);
  for (const tile of spots) {
    const g = structuredClone(g0), c = g.colonies[0];
    c.androids = { active: 0, stored: 0, growth: 0 }; c.drones = { active: 0, stored: 0, growth: 0 };
    const k = groundReserve(g, 'p2', tile, def), { share } = groundDelay(g, 'p2', tile, def);
    expect(orderBuild(g, c, tile, 'solar')).toBeNull();
    const paid = { ...g.missions[0].paid };
    run(g, def.days);
    if (share) { late++; expect(g.missions).toHaveLength(1); run(g, Math.ceil(def.days * share)); }
    expect(g.missions).toHaveLength(0);
    const f = c.facilities.at(-1)!, v = calc(surfaceOf(g, 'p2'), tile, 'build')!;
    expect(f.tile).toBe(tile);
    expect(Math.abs(f.paid.metal! - def.cost.metal! * v)).toBeLessThanOrEqual(1);
    if (k) { reserve++; expect(paid.metal!).toBeGreaterThanOrEqual(f.paid.metal!); }
  }
  expect(late).toBeGreaterThan(0); expect(reserve).toBeGreaterThan(0);
});
test('여유분은 숨은 지형이 있든 없든 같은 조건에서 받는다', () => {
  const s = newGame(keiron), seen = surfaceOf(s, 'p2'), raw = rawSurface(s.world, 'p2'), def = facilityDef('solar');
  for (const i of raw.land) if (raw.feature[i] === 'permafrost') expect(groundReserve(s, 'p2', i, def), String(i)).toBe(X.ground.permafrost);
  expect(seen.land.some((i) => groundReserve(s, 'p2', i, def) && raw.feature[i] !== 'permafrost')).toBe(true);
});
test('이동 시간: 같은 천체계는 짧고 가장 먼 궤도는 소형 화물선으로 약 10년', () => {
  const { system } = getWorld(keiron), of = (id: string) => bodyIn(system, id);
  expect(shipDays(system, of('p2'), of('p2m1'))).toBe(15);
  expect(probeDays(system, of('p2'), of('p5m1'))).toBeLessThan(shipDays(system, of('p2'), of('p5m1')));
  const sun = { ...system, star: { ...system.star, mass: 1 } }, far = { ...of('p5'), au: 30 }, near = { ...of('p2'), au: 1 };
  expect(shipDays(sun, near, far) / 360).toBeGreaterThan(9); expect(shipDays(sun, near, far) / 360).toBeLessThan(11);
});
test('발견 레이어는 저장하고 불러와도 같다', () => {
  for (let seed = 1; seed < 400; seed++) {
    const s = newGame({ seed }), b = bodyOf(s, s.bodyId);
    if (b.kind === 'asteroid' || stageOf(s, b.id) < 2) continue;
    reveal(s, b.id, Array.from({ length: b.cols * b.rows }, (_, i) => i));
    const f = s.explored[b.id].found.find((x) => x.tiles?.length && x.kind !== 'life');
    if (!f) continue;
    const again: GameState = JSON.parse(JSON.stringify(s));
    expect(surfaceOf(again, b.id).feature).toEqual(surfaceOf(s, b.id).feature);
    expect(surfaceOf(s, b.id).feature[f.tiles![0]]).toBe(f.kind === 'vein' ? 'uranium' : f.kind);
    expect(anomaliesOf(s, b.id)).toHaveLength(0);
    return;
  }
  throw new Error('발견이 하나도 나오지 않음');
});
