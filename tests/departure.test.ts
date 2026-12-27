import { expect, test } from 'vitest';
import { START, entries, facilityDef } from '../src/sim/data';
import { computeMonth } from '../src/sim/economy';
import { addKit, arrive, asleep, countOf, depart, drawEvents, gradeOf, kitCost, KITS, lackOf, loadTiles, pour, powerOf, putProblem, recommended, sendProbes, suggest, supplies, type Load, type Trip } from '../src/sim/departure';
import { factor } from '../src/sim/effects';
import { stageOf } from '../src/sim/explore';
import { shieldOf } from '../src/sim/events';
import { mendPlan, orderMend } from '../src/sim/missions';
import { chooseOrbit, newGame } from '../src/sim/state';
import { advanceDay } from '../src/sim/tick';

const trip = (o: Partial<Trip> = {}): Trip => ({ world: { seed: 5 }, departure: '2070', shipName: '새벽호', load: recommended(o.departure ?? '2070'), rush: 0, luck: 'normal', crew: false, rules: {}, ...o });
const YEARS = Object.keys(START.years);

test('추천 적재는 배분 칸을 모두 채우고 화물 구획을 넘치지 않는다', () => {
  for (const y of YEARS) {
    const load = recommended(y), tiles = loadTiles(y);
    expect(tiles.length).toBe({ 2050: 15, 2070: 25, 2090: 45 }[y as '2050']); expect(Object.keys(load)).toHaveLength(tiles.length); expect(powerOf(y, countOf(load, 'sleep'))).toBe(1);
    for (const c of Object.values(load)) for (const [, v] of entries(c.goods ?? {})) expect(v).toBeLessThanOrEqual(1000);
    for (const i of tiles) expect(putProblem(y, load, i, load[i].type)).toBeNull();
  }
  expect(supplies('2070', recommended('2070')).extra).toEqual({ metal: 1000, polymer: 500, parts: 500, water: 1000, volatiles: 1000, propellant: 2000 });
});
test('구획에는 맞는 묶음의 자원만 담기고, 고차 자원은 자리를 두 배로 쓴다. 가득 차면 바뀐다', () => {
  const c = { type: 'solidHold', goods: {} } as { type: string; goods: Record<string, number> };
  expect(pour(c, 'water')).toBe(0); expect(pour(c, 'precision')).toBe(500); expect(pour(c, 'metal')).toBe(1000); expect(c.goods).toEqual({ metal: 1000 });
  c.goods = { metal: 600 }; expect(pour(c, 'parts')).toBe(400);
});
test('동면 모듈은 정한 범위를 벗어날 수 없고, 늘리면 동력로와 연료도 커진다', () => {
  const load: Load = recommended('2050'), sleep = loadTiles('2050').filter((i) => load[i].type === 'sleep');
  for (const i of sleep.slice(0, 4)) { expect(putProblem('2050', load, i, null)).toBeNull(); delete load[i]; }
  expect(putProblem('2050', load, sleep[5], null)).toContain('6칸'); expect(putProblem('2050', load, sleep[0], 'androids')).toBeTruthy(); expect(putProblem('2050', load, sleep[0], 'womb')).toBeTruthy();
  const s = newGame({ preset: 'keiron' }, '2050', '배', false, {}, { load }), ship = s.colonies[0], f = ship.facilities.find((x) => x.type === 'reactor1')!, r = computeMonth(s, ship).results.get(f.id)!;
  expect(r.outputs.energy).toBeCloseTo(70); expect(ship.stock.fissionFuel / r.need.fissionFuel!).toBeCloseTo(120, 0); expect(s.boarded).toBe(6000);
});
test('자재 꾸러미는 모자란 만큼만 담고, 못 담은 양을 알린다', () => {
  const load = recommended('2050'), types = KITS('terra')[1].types, need = kitCost([...types, ...types, ...types, ...types], 'terra'), lack = lackOf('2050', load, need), left = addKit('2050', load, need);
  expect(left.metal ?? 0).toBeLessThanOrEqual(lack.metal!); expect(lackOf('2050', load, need).metal ?? 0).toBe(left.metal ?? 0);
  const empty: Load = {}; addKit('2050', empty, need); expect(lackOf('2050', empty, need)).toEqual({});
});
test('출발 여건은 늦게 떠날수록 좋고 긴급 출발이면 나쁘다', () => {
  const g = (y: string, rush: 0 | 1 = 0) => gradeOf({ preset: 'keiron' }, y, rush, recommended(y));
  expect(g('2050').score).toBeLessThan(g('2070').score); expect(g('2070').score).toBeLessThan(g('2090').score); expect(g('2070', 1).score).toBeLessThan(g('2070').score);
  const list = Array.from({ length: 120 }, (_, i) => gradeOf({ seed: i + 1 }, '2070', 0, recommended('2070')).index), share = (k: number) => list.filter((x) => x === k).length / list.length;
  expect(share(3) + share(2)).toBeGreaterThan(0.7);
});
test('운 단계가 이벤트 점수의 합을 정한다', () => {
  const s = newGame({ seed: 3 });
  for (const [luck, [a, b]] of Object.entries(START.luck)) for (let i = 0; i < 20; i++) { const sum = drawEvents(s, luck as never, []).reduce((x, e) => x + e.score, 0); expect(sum).toBeGreaterThan(a - 4); expect(sum).toBeLessThan(b + 4); }
});
test('같은 굴림이면 항해가 같고, 굴림이 다르면 다르다', () => {
  expect(JSON.stringify(depart(trip(), 11))).toBe(JSON.stringify(depart(trip(), 11))); expect(JSON.stringify(depart(trip(), 11).voyage!.lines)).not.toBe(JSON.stringify(depart(trip(), 12).voyage!.lines));
});
test('여러 번 떠나도 비축과 인원이 말이 되고, 도착하면 게임이 이어진다', { timeout: 40000 }, () => {
  const seen = new Set<string>();
  for (let i = 0; i < 90; i++) {
    const y = YEARS[i % 3], s = depart(trip({ departure: y, load: recommended(y), luck: (['dire', 'random', 'blessed'] as const)[Math.floor(i / 3) % 3], rush: ([0, 1, 3, 5] as const)[i % 4], crew: i % 2 === 0, rules: { fatal: i % 5 > 0 } }), i * 7919), ship = s.colonies[0], v = s.voyage!;
    for (const l of v.lines) seen.add(l.name);
    expect(v.lines.map((l) => l.at)).toEqual([...v.lines.map((l) => l.at)].sort((a, b) => a - b));
    for (const n of Object.values(ship.stock)) { expect(n).toBeGreaterThanOrEqual(0); expect(Number.isFinite(n)).toBe(true); }
    expect(ship.facilities.reduce((a, f) => a + (f.pods ? f.pods.full + f.pods.empty : 0), 0)).toBe(s.boarded);
    expect(ship.people).toBeGreaterThanOrEqual(i % 2 === 0 ? 3 : 0);
    const pick = suggest(s); expect(pick).toHaveLength(v.probes); expect(sendProbes(s, pick)).toBeNull(); expect(sendProbes(s, pick)).toBeTruthy(); for (const id of pick) expect(stageOf(s, id)).toBe(2);
    arrive(s); chooseOrbit(s, 'p1'); if (s.arriving) chooseOrbit(s, s.bodyId);
    if (i % 9 === 0) for (let d = 0; d < 60; d++) advanceDay(s);
  }
  expect(seen.size).toBeGreaterThan(20);
});
test('긴급 출발은 동면 생존과 효율을 깎고 동력로 연료는 건드리지 않는다', () => {
  const a = depart(trip(), 4), b = depart(trip({ rush: 1 }), 4);
  expect(asleep(b.colonies[0])).toBeLessThan(asleep(a.colonies[0])); expect(factor(b, 'out.all')).toBeCloseTo(0.9); expect(b.colonies[0].stock.fissionFuel).toBe(1980); expect(b.colonies[0].stock.metal).toBeLessThan(3100);
  expect(b.society.cohesion).not.toBe(a.society.cohesion);
});
test('상한 칸과 방어벽은 수리 공사로 되살아나고, 숨은 이상은 정한 날에 드러난다', () => {
  const s = newGame({ preset: 'keiron' }, '2070', '배'), ship = s.colonies[0], was = shieldOf(s, ship);
  s.weakShield = true; ship.hull!.broken = [0, 1]; expect(shieldOf(s, ship)).toBeLessThan(was); expect(mendPlan(s, ship).cells).toBe(3);
  s.hidden = [{ kind: 'defect', day: 300, value: 0.3 }, { kind: 'drift', day: 301, value: 0.3 }];
  ship.stock.metal = 3000; expect(orderMend(s, ship, 1)).toBeNull(); expect(orderMend(s, ship, 1)).toBeTruthy();
  for (let i = 0; i < 400; i++) advanceDay(s);
  expect(ship.hull!.broken).toBeUndefined(); expect(shieldOf(s, ship)).toBe(was); expect(s.hidden).toHaveLength(0); expect(factor(s, 'labor.ai')).toBeLessThan(1);
  expect(ship.hull!.power! < 1 || ship.facilities.some((f) => f.brought && f.broken)).toBe(true);
  expect(facilityDef('womb')).toBeDefined();
});
