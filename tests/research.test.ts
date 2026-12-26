import { expect, test } from 'vitest';
import { FACILITIES, RULES, TECHS, defOf, entries, facilityDef, techById, techFor, topTier } from '../src/sim/data';
import { computeMonth } from '../src/sim/economy';
import { FIELDS, SERIES, factor, fieldOf } from '../src/sim/effects';
import { cancelMission, orderBuild, orderRefit, orderShipBuild, orderUpgrade, tileProblem, upgradeCost, upgradeDays } from '../src/sim/missions';
import { allDone, choices, costOf, incomeOf, lineOf, needsOf, newResearch, openTier, pickResearch, researchMonth, study } from '../src/sim/research';
import { foundColony, makeFacility, newGame } from '../src/sim/state';
import { advanceDay } from '../src/sim/tick';
import { colonySurface } from '../src/sim/world';
import type { Colony, GameState } from '../src/sim/types';
import { ground } from './ground';

const start = () => { const s = ground({ preset: 'keiron' }); return { s, c: s.colonies[0] }; };
const learn = (s: GameState, ...ids: string[]) => { for (const id of ids) if (!s.research.done.includes(id)) s.research.done.push(id); s.rev++; };
const days = (s: GameState, n: number) => { for (let i = 0; i < n; i++) advanceDay(s); };
const spot = (s: GameState, c: Colony, type: string) => { const land = colonySurface(s, c); for (let i = 0; i < land.N; i++) if (!tileProblem(s, c, i, type)) return i; return -1; };

test('기술이 여는 시설과 먼저 필요한 기술이 모두 있고, 기술마다 줄에 자리가 있다', () => {
  for (const t of TECHS) for (const id of needsOf(t)) { const n = techById.get(id)!; expect(n, `${t.name} ← ${id}`).toBeDefined(); expect(n.stage).toBeLessThanOrEqual(t.stage); }
  for (const d of FACILITIES) for (let n = 1; n <= Math.max(topTier(d.id), topTier(d.id, true)); n++) if (n > 1) expect(techFor(d.id, n), `${d.name} T${n}`).toBeDefined();
  expect(new Set(TECHS.map((t) => t.id)).size).toBe(TECHS.length);
});
test('출발 연도가 늦을수록 기술을 많이 가지고 시작하고, 앞선 기술이 빠지지 않는다', () => {
  const n = ['2050', '2070', '2090'].map((y) => newResearch(y).done.length);
  expect(n[0]).toBeLessThan(n[1]); expect(n[1]).toBeLessThan(n[2]);
  for (const y of ['2050', '2070', '2090']) { const r = newResearch(y); for (const id of r.done) for (const x of needsOf(techById.get(id)!)) expect(r.done, `${y} ${techById.get(id)!.name}`).toContain(x); }
});
test('앞에서부터 차례로 고르면 모든 분야를 끝까지 연구할 수 있다 (섞기 옵션 포함)', () => {
  for (const shuffle of [false, true]) for (const y of ['2050', '2090']) {
    const s = newGame({ seed: 11 }, y, '개척선', false, { shuffle });
    for (const f of FIELDS) {
      expect([...lineOf(s, f)].map((t) => t.id).sort()).toEqual(TECHS.filter((t) => t.field === f).map((t) => t.id).sort());
      for (let i = 0; i < 60 && !allDone(s, f); i++) for (const g of FIELDS) { const c = choices(s, g)[0]; if (c && techById.has(c.id)) s.research.done.push(c.id); }
      expect(allDone(s, f), `${f} ${y}`).toBe(true);
      expect(choices(s, f).map((c) => c.id)).toEqual(SERIES.filter((x) => x.field === f).map((x) => x.id));
    }
  }
});
test('연구가 쌓여 기술이 끝나고, 남은 연구는 예약한 다음 기술로 넘어간다', () => {
  const s = newGame({ seed: 5 }), [a, b] = choices(s, 'life'), need = costOf(s, a.id);
  expect(pickResearch(s, a.id, 'only')).toBeNull(); expect(pickResearch(s, b.id, 'add')).toBeNull();
  expect(study(s, 'life', need + 50)).toBe(0);
  expect(s.research.done).toContain(a.id);
  expect(s.research.queue.life).toEqual([b.id]);
  expect(s.research.progress[b.id]).toBeCloseTo(50 * choices(s, 'life').find((c) => c.id === b.id)!.ratio);
});
test('Shift, Ctrl, 그냥 클릭의 예약 규칙', () => {
  const s = newGame({ seed: 5 }), ids = choices(s, 'industry').map((c) => c.id);
  pickResearch(s, ids[0], 'add'); pickResearch(s, ids[1], 'add'); pickResearch(s, ids[2], 'add');
  expect(s.research.queue.industry).toEqual(ids.slice(0, 3));
  expect(pickResearch(s, ids[3], 'add')).toBeTruthy();
  pickResearch(s, ids[2], 'first'); expect(s.research.queue.industry).toEqual([ids[2], ids[0], ids[1]]);
  pickResearch(s, ids[3], 'first'); expect(s.research.queue.industry).toEqual([ids[3], ids[2], ids[0]]);
  pickResearch(s, ids[2], 'add'); expect(s.research.queue.industry).toEqual([ids[3], ids[0]]);
  pickResearch(s, ids[1], 'only'); expect(s.research.queue.industry).toEqual([ids[1]]);
});
test('연구소와 시설 운용이 연구를 내고, 지식 DB가 없으면 더 오래 걸린다', () => {
  const s = newGame({ seed: 5 }), c = s.colonies[0], base = incomeOf(s, 0);
  expect(FIELDS.every((f) => base.site[f] >= 0)).toBe(true);
  const more = incomeOf(s, 40); for (const f of FIELDS) expect(more.total[f]).toBeGreaterThan(base.total[f]);
  const id = choices(s, 'life')[0].id, before = costOf(s, id);
  c.facilities = c.facilities.filter((f) => f.type !== 'knowledgeDB');
  expect(costOf(s, id) / before).toBeCloseTo(RULES.research.database.gone);
  researchMonth(s, 40); expect(FIELDS.every((f) => s.research.queue[f].length === 1)).toBe(true);
});
test('반복 연구는 쌓일수록 비싸지고 줄이는 효과는 절반에서 멈춘다', () => {
  const s = newGame({ seed: 5 }); learn(s, ...TECHS.map((t) => t.id));
  const x = SERIES.find((k) => k.step === -0.05)!, a = costOf(s, x.id);
  s.research.repeat[x.id] = 1; expect(costOf(s, x.id)).toBeGreaterThan(a);
  s.research.repeat[x.id] = 10; s.rev++;
  expect(factor(s, x.target)).toBeCloseTo(1 - RULES.research.repeat.cap);
  expect(choices(s, x.field).some((c) => c.id === x.id)).toBe(false);
});
test('연구하지 않은 시설과 티어는 짓지 못한다', () => {
  const { s, c } = start(), t = techFor('farm', 2)!;
  if (s.research.done.includes(t.id)) s.research.done = s.research.done.filter((x) => x !== t.id);
  s.rev++;
  const tile = spot(s, c, 'farm');
  expect(orderBuild(s, c, tile, 'farm', 1, 2)).toContain('연구 필요');
  learn(s, t.id);
  expect(openTier(s, 'farm')).toBeGreaterThanOrEqual(2);
  expect(orderBuild(s, c, tile, 'farm', 1, 2)).toBeNull();
});
test('업그레이드는 차액만 내고, 끝나면 산출이 오르며, 취소하면 원래대로 돌아간다', () => {
  const { s, c } = start(); learn(s, techFor('mine', 2)!.id, techFor('mine', 3)!.id);
  const f = makeFacility(s, 'mine', spot(s, c, 'mine'), facilityDef('mine').cost); c.facilities.push(f);
  for (const r of ['alloy', 'composite', 'precision'] as const) c.stock[r] = 300;
  const before = computeMonth(s, c).results.get(f.id)!.outputs.ore!, cost = upgradeCost(s, c, f.tile, 'mine', 1, 2), metal = c.stock.metal, paid = { ...f.paid };
  expect(cost.metal!).toBeLessThan(facilityDef('mine', 2).cost.metal! * 3);
  expect(orderUpgrade(s, c, f.id, 2)).toBeNull();
  expect(c.stock.metal).toBeCloseTo(metal - cost.metal!); expect(f.demolishing).toBe(true);
  cancelMission(s, s.missions[0].id); expect(f.demolishing).toBe(false); expect(f.tier ?? 1).toBe(1);
  c.stock.metal = 4000; expect(orderUpgrade(s, c, f.id, 2)).toBeNull();
  days(s, Math.ceil(upgradeDays('mine', 1, 2)) + 1);
  expect(f.tier).toBe(2); expect(f.demolishing).toBe(false); expect(f.paid.metal!).toBeGreaterThan(paid.metal!);
  expect(computeMonth(s, c).results.get(f.id)!.outputs.ore! / before).toBeCloseTo(RULES.tiers.output[1], 1);
});
test('티어가 높을수록 시설의 산출, 비용, 기간이 커진다', () => {
  for (const d of FACILITIES) for (let n = 2; n <= topTier(d.id); n++) {
    const a = facilityDef(d.id, n - 1), b = facilityDef(d.id, n);
    for (const [r, v] of entries(b.outputs)) expect(v, `${d.name} ${r}`).toBeGreaterThan(a.outputs[r] ?? 0);
    expect(b.cost.metal ?? 1).toBeGreaterThanOrEqual(a.cost.metal ?? 1); expect(b.days).toBeGreaterThanOrEqual(a.days);
  }
  for (const d of FACILITIES) expect(FIELDS).toContain(fieldOf(d.id));
});
test('상위 화물선은 기술과 상위 조선소가 있어야 짓고, 개조는 차액만 든다', () => {
  const s = newGame({ preset: 'keiron', seed: 7 }), home = foundColony(s, 0, facilityDef('control').cost, s.bodyId, 'orbit');
  home.rings = 2; const yard = makeFacility(s, 'shipyard', 1, facilityDef('shipyard').cost);
  home.facilities.push(yard, makeFacility(s, 'solar', 7, {}), makeFacility(s, 'solar', 8, {}));
  home.drones.stored = 20; home.androids.stored = 10;
  for (const r of Object.keys(home.stock) as (keyof typeof home.stock)[]) home.stock[r] = 3000;
  s.ships.push({ id: s.nextId++, no: ++s.shipCount, name: '화물선 1호', tier: 1, body: s.bodyId, at: home.id, mission: null });
  s.research.done = s.research.done.filter((id) => !(techById.get(id)!.ship! > 1)); s.rev++;
  expect(orderShipBuild(s, home, 2)).toContain('연구 필요');
  learn(s, ...TECHS.filter((t) => t.ship === 2).map((t) => t.id));
  expect(orderRefit(s, s.ships[0].id, home, 2)).toBeNull();
  expect(s.missions[0].missing.join()).toContain('티어 2 조선소');
  yard.tier = 2; home.stock.alloy = 3000; days(s, 30);
  expect(s.missions[0].status).toBe('active');
  days(s, 400);
  expect(s.ships[0]).toMatchObject({ tier: 2, mission: null });
});
test('2090년 개척선은 상위 티어의 시설을 싣고 온다', () => {
  const s = newGame({ seed: 5 }, '2090');
  expect(s.colonies[0].facilities.some((f) => (f.tier ?? 1) > 1)).toBe(true);
  for (const f of s.colonies[0].facilities) expect(defOf(f).days).toBeGreaterThan(0);
  days(s, 720); expect(s.over).toBe(false);
});
