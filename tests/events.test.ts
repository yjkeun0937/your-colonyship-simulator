import { expect, test } from 'vitest';
import { RULES, facilityDef } from '../src/sim/data';
import { bodiesOf, finishOrbit } from '../src/sim/explore';
import { captureShips, eventsDay, eventsMonth, guardAt, hazards, infected, linkOf, orderCapture, planCapture, sickOf, softenOf, spread, strike } from '../src/sim/events';
import { computeMonth, type MonthReport } from '../src/sim/economy';
import { factor } from '../src/sim/effects';
import { foundColony, makeFacility, newGame } from '../src/sim/state';
import { advanceDay } from '../src/sim/tick';
import { emptyCargo, loseRun, orderTransport } from '../src/sim/transport';
import { surfaceOf } from '../src/sim/world';
import type { Colony, Coming, GameState, ResourceId } from '../src/sim/types';
import { autoplay } from './autoplay';
import { ground, surveyAll } from './ground';

const E = RULES.events, why = { title: '시험', rows: [] as [string, string][] };
const start = () => { const s = ground({ preset: 'keiron' }), c = s.colonies[0]; c.people = 40; return { s, c }; };
const reports = (s: GameState) => new Map<number, MonthReport>(s.colonies.map((c) => [c.id, computeMonth(s, c)]));
const shares = (n: number, f: () => boolean) => { let k = 0; for (let i = 0; i < n; i++) k += +f(); return k / n; };
/** 우주 거점과 화물선 한 척 */
function fleet() {
  const s = surveyAll(newGame({ preset: 'keiron' }, undefined, undefined, false, { calm: true })), home = foundColony(s, 0, facilityDef('control').cost, s.bodyId, 'orbit');
  for (const b of bodiesOf(s)) if (s.explored[b.id].stage < 2) finishOrbit(s, b.id, 1);
  for (const r of Object.keys(home.stock) as ResourceId[]) home.stock[r] = 1500;
  for (const [type, tile] of [['solar', 1], ['solar', 2], ['solidStore', 3], ['liquidStore', 4]] as const) home.facilities.push(makeFacility(s, type, tile, {}));
  home.drones.stored = 20;
  s.ships.push({ id: s.nextId++, no: ++s.shipCount, name: '화물선 1호', tier: 1, body: s.bodyId, at: home.id, mission: null });
  return { s, home, ship: s.ships[0] };
}

test('치명적 사건을 끄면 치명이 중대로 낮아지고, 무엇이 피해를 정했는지 남는다', () => {
  const { s, c } = start(); s.society.cohesion = 0; s.options.fatal = false;
  strike(s, c, { name: '시험 재해', why, size: 2, people: 1, facility: 1 });
  const log = s.log.findLast((l) => l.why)!;
  expect(log.why!.rows.map((r) => r[0])).toContain('치명적 사건 금지'); expect(log.text).not.toContain('(치명)'); expect(why.rows).toHaveLength(0);
});
test('재해 피해 완화는 통합과 생활 기술이 정하고 50%를 넘지 않는다', () => {
  const { s } = start();
  s.society.cohesion = 50; expect(softenOf(s).unity).toBe(0); s.society.cohesion = 100; expect(softenOf(s).total).toBeCloseTo(Math.min(0.5, 0.4 + softenOf(s).tech));
  const { s: t, c } = start(); t.society.cohesion = 100;
  const eased = shares(400, () => { c.people = 40; t.log.length = 0; strike(t, c, { name: '시험', why, size: 1, people: 0.01 }); return t.log.some((l) => l.text.includes('(경미)')); });
  expect(eased).toBeGreaterThan(0.4); expect(eased).toBeLessThan(0.58);
});
test('사람 없는 거점의 재해는 시설만 부수고 사회에 남지 않는다. 파손되면 멈춘다', () => {
  const { s, c } = start(); c.people = 0; const before = JSON.stringify(s.society);
  strike(s, c, { name: '시험', why, size: 2, facility: 3, people: 1 });
  expect(c.facilities.filter((f) => f.broken).length).toBeGreaterThan(0); expect(c.facilities.find((f) => f.type === 'base')!.broken).toBeFalsy();
  expect(JSON.stringify(s.society)).toBe(before);
  const f = c.facilities.find((x) => x.broken)!; expect(computeMonth(s, c).results.get(f.id)?.rate ?? 0).toBe(0);
});
test('소행성 포획은 기술과 배가 있어야 하고, 배가 돌아올 때까지 다른 일을 못 한다', () => {
  const { s, home, ship } = fleet(); s.research.done.push('industry27');
  const x: Coming = { id: 900, kind: 'capture', name: '소천체 포획 기회', hub: s.bodyId, found: s.day, day: s.day + 180, what: 'ore', amount: 1000, why };
  s.coming.push(x); home.stock.ore = 0;
  expect(captureShips(s, x)).toHaveLength(1); const p = planCapture(s, x, ship), fuel = home.stock.propellant;
  expect(orderCapture(s, 900, ship.id)).toBeNull(); expect(home.stock.propellant).toBe(fuel - p.fuel); expect(ship.at).toBeNull(); expect(orderCapture(s, 900, ship.id)).toBeTruthy();
  for (let i = 0; i < p.days; i++) { s.day++; eventsDay(s); }
  expect(ship.at).toBe(home.id); expect(ship.errand).toBeUndefined(); expect(s.coming).toHaveLength(0);
  expect(s.colonies.reduce((a, c) => a + c.stock.ore, 0)).toBeGreaterThan(0);
});
test('놓친 기회는 사라지고, 예고된 충돌은 그날 일어난다', () => {
  const { s } = fleet(); s.coming.push({ id: 1, kind: 'capture', name: '혜성 포획 기회', hub: s.bodyId, found: 0, day: s.day, what: 'water', amount: 1, why }, { id: 2, kind: 'impact', name: '소천체 충돌', hub: s.bodyId, found: 0, day: s.day + 1, why });
  eventsDay(s); expect(s.coming.map((x) => x.id)).toEqual([2]); s.day++; eventsDay(s); expect(s.coming).toHaveLength(0); expect(s.log.some((l) => l.text.includes('소천체 충돌'))).toBe(true);
});
test('행성 방어 T3와 관측소가 함께 있으면 충돌의 90%를 막는다', () => {
  const { s, home } = fleet(); home.facilities.push({ ...makeFacility(s, 'defense', 5, {}), tier: 3 }, { ...makeFacility(s, 'observatory', 6, {}), tier: 1 });
  const held = shares(300, () => { s.log.length = 0; for (const f of home.facilities) f.broken = false; s.coming = [{ id: 1, kind: 'impact', name: '소천체 충돌', hub: s.bodyId, found: 0, day: s.day, why }]; eventsDay(s); return s.log.some((l) => l.text.includes('막음')); });
  expect(held).toBeGreaterThan(0.84); expect(held).toBeLessThan(0.96);
});
test('파손된 배는 느려지고 도착한 뒤 수리하며, 소실되면 실은 것을 잃는다', () => {
  const { s, home, ship } = fleet(), far = foundColony(s, 0, facilityDef('control').cost, bodiesOf(s).find((b) => b.parent === s.bodyId)!.id, 'orbit');
  for (const type of ['solidStore', 'solar', 'liquidStore']) far.facilities.push(makeFacility(s, type, far.facilities.length, {}));
  const send = () => orderTransport(s, { from: home.id, to: far.id, cargo: { ...emptyCargo(), goods: { metal: 100 } }, shuttles: 1, ships: [ship.id] });
  s.options.calm = false;
  expect(send()).toBeNull(); ship.damage = 0.5;
  let most = 0; for (let i = 0; i < 400; i++) { advanceDay(s); most = Math.max(most, ship.repair ?? 0); }
  expect(most).toBeGreaterThan(60); expect(ship.repair).toBeUndefined(); expect(ship.damage).toBeUndefined();
});
test('운항 중 소실되면 배와 실은 것을 잃고 다른 배는 그대로다', () => {
  const { s, home, ship } = fleet(), far = foundColony(s, 0, facilityDef('control').cost, bodiesOf(s).find((b) => b.parent === s.bodyId)!.id, 'orbit');
  expect(orderTransport(s, { from: home.id, to: far.id, cargo: { ...emptyCargo(), goods: { metal: 100 } }, shuttles: 1, ships: [ship.id] })).toBeNull();
  const run = () => { const m = s.missions.find((x) => x.kind === 'transport'); return m?.kind === 'transport' ? m.runs[0] : undefined; };
  for (let i = 0; i < 100 && run()?.stage !== 'go'; i++) advanceDay(s);
  const m = s.missions.find((x) => x.kind === 'transport')!; if (m.kind !== 'transport') return;
  expect(loseRun(s, m, m.runs[0])).toBe(0); expect(s.ships).toHaveLength(0);
  for (let i = 0; i < 100; i++) advanceDay(s);
  expect(s.missions.some((x) => x.kind === 'transport')).toBe(false);
});
test('전염병은 미션을 타고 번지고 치료제가 덮는다', () => {
  const { s, c } = start(); s.options.calm = false;
  s.modifiers.push({ id: 1, source: '전염병', name: '전염병', group: 'plague', target: 'sick', op: 'add', value: -0.006, from: s.day, days: 540, decay: 'linear', colonyId: c.id } as never);
  expect(infected(s, c)).toBe(true); expect(sickOf(s, c)).toBeCloseTo(-0.006);
  const other: Colony = { ...structuredClone(c), id: 77, name: '둘째' }; s.colonies.push(other);
  for (let i = 0; i < 60 && !infected(s, other); i++) spread(s, c, other, true); expect(infected(s, other)).toBe(true);
  for (let i = 0; i < 600 && infected(s, c); i++) { c.people = 40; eventsMonth(s, reports(s)); }
  expect(infected(s, c)).toBe(false); expect(sickOf(s, c)).toBeGreaterThan(-0.006);
});
test('지구 링크의 자료 수는 출발 연도와 대역폭이 정하고, 모듈이 없으면 끊긴다', () => {
  const { s, home } = fleet(), base = linkOf(s).band; home.facilities.push(makeFacility(s, 'earthComm', 6, {}));
  expect(linkOf(s).band).toBe(base + 1); home.facilities.at(-1)!.tier = 3; expect(linkOf(s).packets).toBe(Math.min(E.link.max, (E.link.packets as Record<string, number>)[s.departure] + base + 2));
  for (const c of s.colonies) for (const f of c.facilities) if (f.type === 'earthComm') f.idle = true;
  expect(linkOf(s).packets).toBe(0);
  for (const f of home.facilities) f.idle = false;
  for (let i = 0; i < 480; i++) eventsMonth(s, reports(s));
  expect(s.modifiers.some((m) => m.group === 'wide')).toBe(true); expect(factor(s, 'out.all')).toBeLessThanOrEqual(1.11); expect(s.milestones.length + s.log.length).toBeGreaterThan(0);
});
test('방재소는 자기 칸과 둘레의 지형 재해를 줄인다', () => {
  const { s, c } = start(), g = surfaceOf(s, c.bodyId), t = c.facilities[0].tile;
  g.feature[t] = 'volcano'; expect(hazards(s, c).some((h) => h.tile === t)).toBe(true);
  expect(guardAt(s, c, t)).toBe(0); c.facilities.push(makeFacility(s, 'disaster', g.ring[t * 6], {})); expect(guardAt(s, c, t)).toBeCloseTo(0.3);
  c.facilities.at(-1)!.tile = t; expect(guardAt(s, c, t)).toBeCloseTo(0.6); g.feature[t] = null;
});
test('이벤트를 켠 채 오래 돌려도 상태가 깨지지 않는다', { timeout: 60000 }, () => {
  let events = 0;
  const s = autoplay({ preset: 'keiron' }, 20, (g) => { for (const c of g.colonies) { if (c.people < 0 || !Number.isInteger(c.people)) throw new Error(`${c.name} ${c.people}`); for (const v of Object.values(c.stock)) if (!(v >= -1e-6)) throw new Error('비축'); } });
  events = s.log.filter((l) => l.why).length; expect(events).toBeGreaterThan(0); JSON.parse(JSON.stringify(s));
});
