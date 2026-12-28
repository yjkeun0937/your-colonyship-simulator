import { describe, expect, it } from 'vitest';
import { FACILITIES, RULES, facilityDef, topTier } from '../src/sim/data';
import { computeMonth, type MonthReport } from '../src/sim/economy';
import { coolingRows, heatPlaces, radiatorRows } from '../src/sim/heat';
import { twinsOf } from '../src/sim/once';
import { newGame } from '../src/sim/state';
import { advanceDay } from '../src/sim/tick';
import type { WorldOptions } from '../src/sim/types';
import { effectsOf } from '../src/ui/effects';

const WORLD = { seed: 7 } as unknown as WorldOptions;
const tiers = FACILITIES.flatMap((d) => Array.from({ length: Math.max(topTier(d.id), topTier(d.id, true)) }, (_, i) => ({ d: facilityDef(d.id, i + 1), tier: i + 1 })));
/** 객체 안의 모든 숫자 */
const numbers = (x: unknown): number[] => (typeof x === 'number' ? [x] : x && typeof x === 'object' ? Object.values(x).flatMap(numbers) : []);

describe('시설 설명의 숫자', () => {
  it('어느 시설, 어느 티어의 값에도 소수 계산의 찌꺼기가 없다', () => {
    const odd = tiers.flatMap(({ d, tier }) => numbers(d).filter((v) => String(v).replace(/^\d+\.?/, '').length > 5).map((v) => `${d.id} T${tier}: ${v}`));
    expect(odd).toEqual([]);
  });
  it('설명에 티어마다 달라지는 숫자를 적지 않는다', () => {
    expect(FACILITIES.filter((d) => topTier(d.id) > 1 && /\d+(%|대|\.\d(?! G))/.test(d.desc ?? '')).map((d) => d.id)).toEqual([]);
  });
  it('이착륙장은 티어마다 셔틀을 1, 2, 3대 늘린다', () => {
    expect([1, 2, 3].map((t) => effectsOf(facilityDef('shuttlePad', t), t)[0][1])).toEqual(['+1대', '+2대', '+3대']);
  });
});

describe('방열 모듈', () => {
  it('우주에서는 티어마다 지표의 3배를 내보낸다', () => {
    const s = newGame(WORLD), ship = s.colonies[0], before = computeMonth(s, ship).radiated;
    ship.facilities.push({ id: 9002, type: 'radiator', tile: 9002, idle: false, demolishing: false, paid: {} });
    const r = computeMonth(s, ship);
    expect(r.radiated - before).toBeCloseTo(9 * r.results.get(9002)!.rate, 6);
    const text = (space: boolean) => [1, 2, 3].map((t) => effectsOf(facilityDef('radiator', t), t, space)[0][1]);
    expect(text(false)).toEqual(['3', '4.5', '6']);
    expect(text(true)).toEqual(['9', '13.5', '18']);
  });
});

describe('겹쳐도 소용없는 시설', () => {
  it('같은 천체계의 관제소를 지었거나 지을 예정이면 찾는다', () => {
    const s = newGame(WORLD), c = s.colonies[0];
    expect(twinsOf(s, 'spaceControl', c.bodyId, c)).toEqual([]);
    c.facilities.push({ id: 9001, type: 'spaceControl', tier: 2, tile: 9001, idle: false, demolishing: false, paid: {} });
    expect(twinsOf(s, 'spaceControl', c.bodyId, null, [{ type: 'spaceControl', tier: 3 }]).map((x) => [x.tier, x.now])).toEqual([[3, '지을 예정'], [2, '가동 중']]);
    expect(twinsOf(s, 'mine', c.bodyId, c)).toEqual([]);
  });
});

describe('방열 정보', () => {
  it('매달 쌓이는 양이 실제로 쌓이는 열과 같다', () => {
    const s = newGame(WORLD), days = RULES.time.daysPerMonth;
    s.heat = { ship: 500 };
    for (let n = 0; n < 3; n++) {
      while (s.day % days !== days - 1) advanceDay(s);
      const before = structuredClone(s), reports = new Map<number, MonthReport>();
      advanceDay(s, (c, r) => { reports.set(c.id, r); });
      for (const h of heatPlaces(before, reports)) expect(s.heat[h.key]).toBeCloseTo(h.stock + h.net, 6);
      for (const x of before.colonies) {
        const m = computeMonth(before, x), k = coolingRows(before, x).reduce((v, row) => (row[1] === '×' ? v * row[2] : v + row[2]), 0);
        expect(radiatorRows(before, x, m).reduce((v, row) => v + row[2], 0)).toBeCloseTo(m.radiated, 6);
        expect(Math.abs(k - heatPlaces(before, reports).find((h) => h.list.some((y) => y.colony === x))!.cooling)).toBeLessThan(0.06);
      }
      const c = before.colonies[0], r = computeMonth(before, c), sum = r.heatRows.filter((x) => x[1] === '+').reduce((a, x) => a + x[2], 0), k = r.heatRows.filter((x) => x[1] === '×').reduce((a, x) => a * x[2], 1);
      expect(sum * k).toBeCloseTo(r.heatIn, 6);
      advanceDay(s);
    }
  });
});
