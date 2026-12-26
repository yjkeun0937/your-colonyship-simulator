import { expect, test } from 'vitest';
import { RULES, TECHS } from '../src/sim/data';
import { computeMonth, type MonthReport } from '../src/sim/economy';
import { factor, medicalOf } from '../src/sim/effects';
import { POLICIES, changeCost, lockOf, optionId, optionOf } from '../src/sim/policy';
import { AXES, MEMORIES, afterDisaster, axesOf, cohesionRows, jobGroups, legitRows, losePeople, meanMorale, memoryRows, moraleRows, polarRows, remember, setPolicy, sum } from '../src/sim/society';
import { makeFacility, newGame } from '../src/sim/state';
import { advanceDay } from '../src/sim/tick';
import type { GameState } from '../src/sim/types';
import { ground } from './ground';

const start = () => { const s = ground({ preset: 'keiron' }); return { s, c: s.colonies[0] }; };
const days = (s: GameState, n: number) => { for (let i = 0; i < n; i++) advanceDay(s); };
const reports = (s: GameState) => new Map<number, MonthReport>(s.colonies.map((c) => [c.id, computeMonth(s, c)]));

test('정책 선택지의 기본값과 여는 기술이 모두 있고, 기술이 여는 정책도 모두 있다', () => {
  for (const p of POLICIES) { expect(p.options.some((o) => o.id === p.base), p.name).toBe(true); expect(lockOf(p.id, p.options.find((o) => o.id === p.base)!)).toBeUndefined(); }
  const locks = new Set(POLICIES.flatMap((p) => p.options.map((o) => `${p.id}.${o.lock ?? o.id}`)));
  for (const t of TECHS) for (const k of t.policy ?? []) expect(locks, `${t.name}: ${k}`).toContain(k);
});
test('첫해에는 정책이 바로 바뀌고 불이익이 없다. 그 뒤에는 협의라 석 달 걸리고 다시 바꾸면 불이익이 붙는다', () => {
  const { s, c } = start(), water = () => computeMonth(s, c).lines.find((l) => l.label === '주민 소비' && l.resource === 'food')!.amount, before = water();
  expect(setPolicy(s, 'food', 'low')).toBeNull(); expect(water() / before).toBeCloseTo(0.8); expect(s.modifiers).toHaveLength(0);
  s.day = 720; setPolicy(s, 'food', 'base'); expect(optionId(s, 'food')).toBe('low'); expect(s.policy.next).toHaveLength(1);
  days(s, 90); expect(optionId(s, 'food')).toBe('base'); expect(s.modifiers.some((m) => m.source === '정책 변경')).toBe(false);
  expect(changeCost(s, 'food', null).share).toBeCloseTo(1); setPolicy(s, 'food', 'high'); days(s, 90);
  expect(changeCost(s, 'food', null).share).toBeCloseTo(1); expect(s.modifiers.filter((m) => m.source === '정책 변경').map((m) => m.target).sort()).toEqual(['legit', 'morale', 'polar']);
  expect(s.modifiers.find((m) => m.source === '정책 변경' && m.target === 'morale')!.value).toBeLessThan(0);
});
test('거점마다 다른 정책은 그 거점에만 듣고, 연구하지 않은 선택지는 고를 수 없다', () => {
  const s = newGame({ seed: 5 }, '2050'), c = s.colonies[0];
  expect(setPolicy(s, 'work', '12')).toContain('연구 필요');
  expect(setPolicy(s, 'work', '6', c.id)).toBeNull();
  expect(factor(s, 'labor.human', c.id)).toBeCloseTo(0.8); expect(factor(s, 'labor.human')).toBe(1);
  expect(setPolicy(s, 'decision', 'delegate', c.id)).toBeTruthy();
  setPolicy(s, 'work', null, c.id); expect(factor(s, 'labor.human', c.id)).toBe(1);
});
test('지표는 목표를 향해 매달 정한 빠르기로 다가간다', () => {
  const { s, c } = start(); s.colonies[0].morale = 20; s.society.cohesion = 10; s.day = 29;
  const goal = sum(moraleRows(s, c, computeMonth(s, c)));
  days(s, 1); expect(c.morale).toBeCloseTo(20 + (goal - 20) * RULES.society.speed.morale, 0);
  expect(s.society.cohesion).toBeGreaterThan(10);
  for (const v of [s.society.legit, s.society.polar, meanMorale(s)]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(100); }
});
test('사기가 산출을 바꾸고, 부족하면 사기 목표가 내려가며 배급은 그냥 모자라는 것보다 낫다', () => {
  const { s, c } = start(); c.morale = 90; const a = computeMonth(s, c).lifeFactor; c.morale = 30; expect(a).toBeGreaterThan(computeMonth(s, c).lifeFactor);
  c.stock.food = 0; for (const f of c.facilities) if (f.type !== 'base') f.idle = true;
  const r = computeMonth(s, c), short = sum(moraleRows(s, c, r)); expect(r.life.food).toBeGreaterThan(0);
  setPolicy(s, 'food', 'low'); expect(sum(moraleRows(s, c, computeMonth(s, c)))).toBeGreaterThan(short - 6);
});
test('사회 기억은 이어지면 단계가 오르고, 시간이 지나면 사라지며, 합계는 한도를 넘지 않는다', () => {
  const { s } = start();
  afterDisaster(s, true); afterDisaster(s, true); expect(s.modifiers.filter((m) => m.group === 'bad').every((m) => m.name === MEMORIES.bad2.name)).toBe(true);
  expect(sum(memoryRows(s, 'morale'))).toBeCloseTo(-4);
  afterDisaster(s, false); expect(s.society.good).toBe(1); expect(s.society.bad).toBe(0);
  for (const id of ['asleep', 'news2', 'grief', 'shift3', 'dark']) remember(s, id);
  expect(sum(memoryRows(s, 'morale'))).toBeGreaterThanOrEqual(-RULES.society.memoryCap - 1e-9);
  s.day += 40 * 360; expect(memoryRows(s, 'morale')).toEqual([]);
});
test('사건으로 잃은 사람은 차오름에서 빠지고, 많이 잃으면 추모의 기억이 남는다', () => {
  const { s, c } = start(); c.people = 20; const deaths = s.deaths;
  expect(losePeople(s, c, 150)).toBe(150); expect(s.deaths - deaths).toBe(150); days(s, 30);
  expect(c.people).toBe(19); expect(s.modifiers.some((m) => m.name === MEMORIES.mourn.name)).toBe(true);
  expect(moraleRows(s, c, computeMonth(s, c)).some((r) => r[0] === '사고로 떠난 사람들' && r[1] < 0)).toBe(true);
});
test('의료 센터는 인구 증가를 높이고, 기계 우선은 쉬는 사람을 늘린다', () => {
  const { s, c } = start(), born = computeMonth(s, c).born;
  c.facilities.push(makeFacility(s, 'medical', 400, {})); expect(medicalOf(s, c)).toBe(1); expect(computeMonth(s, c).born).toBeGreaterThan(born);
  const rest = computeMonth(s, c).idlePeople; setPolicy(s, 'hands', 'machines'); days(s, 30); expect(computeMonth(s, c).idlePeople).toBeGreaterThanOrEqual(rest);
  expect(jobGroups(s, reports(s)).reduce((a, g) => a + g[1], 0)).toBeCloseTo(c.people, 0);
});
test('사회 지표의 항과 성향은 모두 유한한 값이고 해마다 경험이 쌓인다', () => {
  const { s, c } = start(); days(s, 720);
  for (const rows of [moraleRows(s, c, computeMonth(s, c)), cohesionRows(s, reports(s)), legitRows(s), polarRows(s, reports(s))]) for (const [n, v] of rows) expect(Number.isFinite(v), n).toBe(true);
  for (const a of AXES) { expect(s.society.past[a]).toHaveLength(2); expect(Math.abs(axesOf(s)[a])).toBeLessThanOrEqual(95); }
  expect(s.society.natives).toBeGreaterThan(0); expect(s.society.seen).toContain('cry'); expect(optionOf(s, 'work').id).toBe('8');
});
