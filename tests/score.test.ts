import { expect, test } from 'vitest';
import { SCORE, TECHS } from '../src/sim/data';
import { depart, recommended } from '../src/sim/departure';
import { bodiesOf } from '../src/sim/explore';
import { finish, headcount, reachOf, scoreOf } from '../src/sim/score';
import { foundColony, makeFacility, newGame } from '../src/sim/state';
import { orderThaw } from '../src/sim/missions';
import { advanceDay } from '../src/sim/tick';

const fresh = (rules = {}) => newGame({ preset: 'keiron', seed: 7 } as never, '2070', '개척선', false, { calm: true, ...rules });
const part = (s: ReturnType<typeof fresh>, id: string) => scoreOf(s).parts.find((p) => p.id === id)!.value;
test('출발한 그대로면 0점이고, 인구 30배면 성장이 만점이다', () => {
  const s = fresh();
  s.boarded = headcount(s).total;
  expect(scoreOf(s).total).toBe(0);
  s.colonies[0].people += s.boarded / 100 * 29;
  expect(part(s, 'growth')).toBeCloseTo(SCORE.growth.max, 6);
  s.colonies[0].people = 0; expect(part(s, 'growth')).toBe(0);
});
test('기술은 현지에서 마친 것만, 반복 연구는 20점까지', () => {
  const s = fresh(), left = TECHS.filter((t) => !s.research.start.includes(t.id));
  s.research.done.push(...left.slice(0, 57).map((t) => t.id));
  expect(part(s, 'tech')).toBeCloseTo(80 * 57 / left.length, 6);
  s.research.done = TECHS.map((t) => t.id); s.research.repeat = { a: 15, b: 15 };
  expect(part(s, 'tech')).toBe(100);
});
test('개척은 처음 정착한 천체를 빼고, 시설이 5개 이상 도는 거점만 센다', () => {
  const s = fresh(), all = bodiesOf(s), first = foundColony(s, 0, {}, s.bodyId, 'orbit'), far = all.find((b) => b.kind === 'planet' && b.id !== s.bodyId && b.type !== 'gas')!, c = foundColony(s, 0, {}, far.id, 'orbit');
  for (let i = 1; i < 5; i++) { first.facilities.push(makeFacility(s, 'solidStore', i, {})); if (i < 4) c.facilities.push(makeFacility(s, 'solidStore', i, {})); }
  expect(reachOf(s)).toMatchObject({ bodies: [], systems: [], stations: ['행성·위성 궤도'] });
  c.facilities.push(makeFacility(s, 'solidStore', 5, {}));
  expect(reachOf(s).bodies).toEqual([far.name]);
  expect(part(s, 'expand')).toBe(25 + 30 + 15);
  s.swarm = 1; s.arks.push({ day: 0, star: 'earth', size: 1, asleep: false });
  expect(part(s, 'expand')).toBe(85); expect(part(s, 'arks')).toBe(150);
  c.facilities[1].idle = true; expect(reachOf(s).bodies).toEqual([]);
});
test('보정은 등급, 연도, 운을 곱하고 0.6~3.0으로 묶는다', () => {
  const s = fresh(); s.arks = [1, 2, 3, 4].map((day) => ({ day, star: 'earth', size: 1, asleep: false }));
  s.grade = 0; s.luck = -60; expect(scoreOf(s).factor).toBeCloseTo(2.86, 6);
  s.grade = 6; s.luck = 60; expect(scoreOf(s).factor).toBe(0.6);
  s.grade = 3; s.luck = 0; expect(scoreOf(s)).toMatchObject({ total: 300, verdict: '평범한 결말' });
});
test('점수 연도에 점수가 나오고 계속할 수 있다. 끝내면 멈춘다', () => {
  const s = fresh({ goal: 1 });
  for (let i = 0; i < 360; i++) advanceDay(s);
  expect(s.end).toMatchObject({ kind: 'year', day: 360, seen: false }); expect(s.over).toBe(false);
  advanceDay(s); expect(s.day).toBe(361);
  finish(s, 'quit'); advanceDay(s); expect(s.day).toBe(361); expect(s.end!.kind).toBe('quit');
});
test('사람이 모두 사라지면: 기계가 남으면 10년 뒤 AI만 생존, 잠든 사람만 남으면 잠든 배, 아무것도 없으면 전멸', () => {
  for (const kind of ['machines', 'asleep', 'wiped'] as const) {
    const s = fresh(), ship = s.colonies[0];
    ship.people = 0;
    const hold = () => { ship.people = 0; for (const f of ship.facilities) { if (f.pods) f.pods.full = kind === 'asleep' ? f.pods.full : 0; if (kind === 'wiped' && f.type === 'mainAI') f.broken = true; } if (kind === 'wiped') { ship.drones.active = ship.drones.stored = ship.androids.active = ship.androids.stored = 0; } if (kind === 'asleep') ship.stock.energy = 500; };
    let n = 0; for (; n < 3700 && !s.over; n++) { hold(); advanceDay(s); }
    expect(s.end?.kind).toBe(kind); expect(n).toBe(kind === 'wiped' ? 30 : 3630);
  }
});
test('항해의 총점이 운 보정이 된다', () => {
  const s = depart({ world: { preset: 'keiron' }, departure: '2070', shipName: 'x', load: recommended('2070'), rush: 0, luck: 'blessed', crew: false, rules: {} } as never, 5);
  expect(s.luck).toBeGreaterThan(20); expect(scoreOf(s).factors[2][1]).toBeCloseTo(1 - s.luck / 200, 9);
});
test('자재와 인원을 덜어 내기 전의 미션은 총인구를 바꾸지 않는다', () => {
  const s = fresh(), before = headcount(s);
  expect(before.asleep).toBeGreaterThan(200);
  expect(orderThaw(s, s.colonies[0], 200)).toBeNull();
  const m = s.missions.find((x) => x.kind === 'thaw')!;
  m.status = 'waiting'; m.paidUp = false;
  expect(headcount(s)).toEqual(before);
});
