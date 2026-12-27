import { factor } from '../src/sim/effects';
import { expect, test } from 'vitest';
import { entries, facilityDef } from '../src/sim/data';
import { bodiesOf, bodyOf, finishOrbit } from '../src/sim/explore';
import { abandonProblem, cancelMission, orderFrame, orderScrap, orderShipBuild, orderThaw } from '../src/sim/missions';
import { drivenBy, driverOf, voyageDays, voyageFuel } from '../src/sim/ships';
import { cellCount, controlFactor, orbitCells, portOf, ringOf, siteOf } from '../src/sim/site';
import { abandonColony, foundColony, makeFacility, newGame, recommendSite } from '../src/sim/state';
import { advanceDay } from '../src/sim/tick';
import { aboard, emptyCargo, expeditionProblem, oneOrder, orderExpedition, orderShipMove, orderTransport, orbitColony, planExpedition, planTransport, surfaceColony, type ExpeditionDraft } from '../src/sim/transport';
import type { Colony, GameState, Order, ResourceId } from '../src/sim/types';
import { surveyAll } from './ground';

const keiron = { preset: 'keiron', seed: 7 } as never;
/** 시험에서는 깨어 있는 사람이 없어도 결말(1.2)로 끝나지 않게 한다 */
const run = (s: GameState, days: number, stop?: () => boolean) => { let i = 0; for (; i < days && !stop?.(); i++) { delete s.record.alone; advanceDay(s); sane(s); } return i; };
/** 매일 지켜야 하는 것: 배가 두 미션에 묶이지 않고, 비축이 음수가 되지 않는다 */
function sane(s: GameState) {
  for (const x of s.ships) {
    const own = s.missions.filter((m) => (m.kind === 'transport' || m.kind === 'expedition') && m.ships.includes(x.id) || m.kind === 'scrap' && m.ship === x.id && m.paidUp);
    if (own.length !== (x.mission === null ? 0 : 1) || own[0] && own[0].id !== x.mission) throw new Error(`${s.day}일 ${x.name}: 미션 ${x.mission}, 실제 ${own.map((m) => m.id)}`);
    if (x.at === null && x.mission === null) throw new Error(`${x.name}이 어디에도 없음`);
    if (x.at !== null && s.colonies.find((c) => c.id === x.at)?.bodyId !== x.body) throw new Error(`${x.name}의 정박지가 다른 천체`);
  }
  for (const c of s.colonies) for (const [r, v] of entries(c.stock)) if (v < -1e-6 || Number.isNaN(v)) throw new Error(`${c.name} ${r} ${v}`);
}
const heads = (s: GameState) => s.colonies.reduce((a, c) => a + c.drones.active + c.drones.stored, 0) + s.missions.reduce((a, m) => a + (m.kind === 'transport' ? aboard(m).drones : m.kind === 'expedition' ? m.party.drones : 0), 0);
const total = (s: GameState, r: ResourceId) => s.colonies.reduce((a, c) => a + c.stock[r], 0) + s.missions.reduce((a, m) => a + (m.kind === 'transport' ? aboard(m).goods[r] ?? 0 : 0), 0);
const stock = (c: Colony, v: number) => { for (const r of Object.keys(c.stock) as ResourceId[]) c.stock[r] = v; };
/** 개척선 옆에 조선소를 갖춘 우주 거점과 화물선 n척 */
function start(ships = 1) {
  const s = surveyAll(newGame(keiron)), home = foundColony(s, 0, facilityDef('control').cost, s.bodyId, 'orbit');
  for (const b of bodiesOf(s)) if (s.explored[b.id].stage < 2) finishOrbit(s, b.id, 1);
  home.rings = 2;
  for (const [type, tile] of [['solar', 7], ['solar', 8], ['solar', 9], ['shipyard', 1], ['solidStore', 2], ['solidStore', 3], ['liquidStore', 4], ['gasStore', 5]] as const) home.facilities.push(makeFacility(s, type, tile, facilityDef(type).cost));
  home.drones.stored = 20; stock(home, 1500); home.stock.energy = 100; home.stock.propellant = 2500;
  for (let i = 0; i < ships; i++) s.ships.push({ id: s.nextId++, no: ++s.shipCount, name: `화물선 ${i + 1}호`, tier: 1, body: s.bodyId, at: home.id, mission: null });
  return { s, home, main: s.colonies[0] };
}
const moonOf = (s: GameState) => bodiesOf(s).find((b) => b.parent === s.bodyId)!;
const orbitDraft = (home: Colony, body: string, o: Partial<ExpeditionDraft> = {}): ExpeditionDraft => ({ from: home.id, to: null, body, where: 'orbit', items: [{ type: 'control', tile: 0 }, { type: 'solar', tile: 1 }], party: { people: 0, drones: 4, androids: 0 }, ration: 1, shuttles: 1, partyBack: false, goodsBack: false, ...o });

test('우주 거점의 칸은 7, 19, 37칸이고 넓혀도 안쪽 번호가 그대로다', () => {
  expect([1, 2, 3].map(cellCount)).toEqual([7, 19, 37]);
  expect(orbitCells(3).slice(0, 19)).toEqual(orbitCells(2));
  expect(new Set(orbitCells(3).map((c) => `${c.x},${c.y}`)).size).toBe(37);
  expect([0, 1, 6, 7, 18, 19, 36].map(ringOf)).toEqual([0, 1, 1, 2, 2, 3, 3]);
  const { s, home } = start(), site = siteOf(s, home);
  expect(site.comfort(7)).toBe(1); expect(site.comfort(1)).toBeLessThan(1);
  expect(site.problem(1, facilityDef('solar'))).toBeTruthy(); expect(site.problem(7, facilityDef('solar'))).toBeNull();
  expect(site.problem(7, facilityDef('volatileSkimmer'))).toBeTruthy();
});
test('조선소에서 화물선을 짓고 해체한다. 조선소 하나는 한 번에 한 척', () => {
  const { s, home } = start(0);
  expect(orderShipBuild(s, home, 2)).toBeTruthy();
  expect(orderShipBuild(s, home, 1, 1, 2)).toBeNull();
  expect(s.missions.map((m) => m.status)).toEqual(['active', 'waiting']);
  expect(s.missions[1].missing).toContain('비어 있는 조선소');
  home.stock.alloy = home.stock.composite = home.stock.parts = home.stock.precision = 400;
  run(s, 320);
  expect(s.ships).toHaveLength(1);
  const before = home.stock.alloy;
  run(s, 400, () => s.ships.length > 1);
  expect(s.ships.map((x) => x.name)).toEqual(['화물선 1호', '화물선 2호']);
  expect(home.stock.alloy).toBeLessThanOrEqual(before);
  expect(orderScrap(s, s.ships[0].id, home)).toBeNull();
  run(s, 100, () => s.ships.length === 1);
  expect(s.ships).toHaveLength(1);
});
test('골조를 넓히면 고리가 늘고, 개척선에는 칸이 붙는다', () => {
  const { s, home, main } = start(0);
  expect(orderFrame(s, home)).toBeNull(); expect(orderFrame(s, home)).toBeTruthy();
  for (const r of ['alloy', 'composite'] as const) main.stock[r] = 200;
  expect(orderFrame(s, main)).toBeNull();
  run(s, 400);
  expect(home.rings).toBe(3); expect(main.hull!.added).toHaveLength(2);
  expect(orderFrame(s, home)).toBeTruthy();
});
test('화물선으로 다른 천체에 우주 거점을 세우고 계획한 날에 끝난다', () => {
  const { s, home } = start(1), far = bodiesOf(s).find((b) => b.kind === 'planet' && b.id !== s.bodyId && b.type !== 'gas')!, d = orbitDraft(home, far.id), plan = planExpedition(s, d), before = { ...home.stock }, n = heads(s);
  expect(plan.quote.ghost).toBe(false);
  expect(plan.first).toBe(voyageDays(s, 1, s.bodyId, far.id));
  expect(orderExpedition(s, d)).toBeNull();
  expect(before.propellant - home.stock.propellant).toBeCloseTo(plan.propellant + (plan.cost.propellant ?? 0), 4);
  run(s, plan.days + 3);
  const c = orbitColony(s, far.id)!;
  expect(c.facilities.map((f) => f.type)).toEqual(['control', 'solar']);
  expect(c.rings).toBe(1); expect(heads(s)).toBe(n);
  expect(s.missions.filter((m) => m.kind === 'expedition')).toHaveLength(0);
  expect(s.ships[0]).toMatchObject({ at: c.id, body: far.id, mission: null });
});
test('배보다 화물이 많으면 남은 화물이 있을 때만 되돌아온다', () => {
  const { s, home } = start(2), far = foundColony(s, 0, {}, moonOf(s).id, 'orbit');
  for (let i = 1; i < 7; i++) far.facilities.push(makeFacility(s, 'solidStore', i, {}));
  home.stock.metal = home.stock.ore = home.stock.parts = 400;
  const cargo = { ...emptyCargo(), goods: { metal: 390, ore: 390, parts: 390 } }, sum = total(s, 'metal') + total(s, 'ore');
  const plan = planTransport(s, { from: home.id, to: far.id, cargo, shuttles: 1, ships: s.ships.map((x) => x.id) });
  expect(plan.quote.voyage!.sails).toHaveLength(3);
  expect(orderTransport(s, { from: home.id, to: far.id, cargo, shuttles: 1, ships: s.ships.map((x) => x.id) })).toBeNull();
  run(s, plan.days + 40);
  expect(s.missions.filter((m) => m.kind === 'transport')).toHaveLength(0);
  expect(far.stock.metal + far.stock.ore + far.stock.parts).toBeCloseTo(1170, 3);
  expect(Math.abs(total(s, 'metal') + total(s, 'ore') - sum)).toBeLessThan(40);
  expect(s.ships.every((x) => x.at === far.id)).toBe(true);
  });
test('중력이 높은 천체의 지표에는 궤도 거점이 있어야 보낼 수 있고, 셔틀이 내려 준다', () => {
  const { s, home } = start(1), far = bodiesOf(s).find((b) => b.kind === 'planet' && b.id !== s.bodyId && b.cols && b.gravity > 0.2)!, tile = recommendSite(s, far.id);
  const d: ExpeditionDraft = { ...orbitDraft(home, far.id), where: 'surface', items: [{ type: 'base', tile }] };
  expect(expeditionProblem(s, d)).toContain('우주 거점');
  const dock = foundColony(s, 0, {}, far.id, 'orbit');
  dock.facilities.push(makeFacility(s, 'shuttlePad', 1, {}), makeFacility(s, 'solar', 2, {})); dock.drones.stored = 6; dock.stock.energy = 80;
  expect(expeditionProblem(s, d)).toBeNull();
  const plan = planExpedition(s, d);
  expect(orderExpedition(s, d)).toBeNull();
  run(s, 4000, () => !!surfaceColony(s, far.id));
  expect(surfaceColony(s, far.id)).toBeDefined();
  expect(s.day).toBeLessThan(plan.days * 1.6 + 60);
  run(s, 30);
  expect(s.ships[0].at).toBe(dock.id);
  expect(abandonProblem(s, dock)).toContain('화물선');
});
test('저중력 위성에는 화물선이 지표에 직접 내린다', () => {
  const { s, home } = start(1), low = bodiesOf(s).find((b) => b.cols && b.gravity <= 0.2 && b.kind !== 'planet')!, tile = recommendSite(s, low.id);
  expect(orderExpedition(s, { ...orbitDraft(home, low.id), where: 'surface', items: [{ type: 'base', tile }], partyBack: true })).toBeNull();
  const n = heads(s);
  run(s, 6000, () => !s.missions.some((m) => m.kind !== 'survey'));
  const c = surfaceColony(s, low.id)!;
  expect(c.facilities).toHaveLength(1);
  expect(heads(s)).toBe(n);
  expect(s.ships[0]).toMatchObject({ at: home.id, mission: null });
});
const order = (o: Partial<Order>): Order => ({ ...oneOrder(), times: 0, ...o });
test('도착지 채우기는 기준까지 보내고 끝나며, 계속 유지하면 줄 때마다 다시 보낸다', () => {
  for (const keep of [false, true]) {
    const { s, home } = start(1), far = foundColony(s, 0, {}, moonOf(s).id, 'orbit');
    far.facilities.push(makeFacility(s, 'solidStore', 1, {}));
    expect(orderTransport(s, { from: home.id, to: far.id, cargo: emptyCargo(), shuttles: 1, order: order({ mode: 'fill', levels: { metal: 200 }, keep }) })).toBeNull();
    run(s, 80);
    expect(far.stock.metal).toBeCloseTo(200, 3);
    expect(s.missions.some((m) => m.kind === 'transport')).toBe(keep);
    if (!keep) continue;
    far.stock.metal = 50;
    run(s, 80);
    expect(far.stock.metal).toBeCloseTo(200, 3);
    const m = s.missions.find((x) => x.kind === 'transport')!;
    cancelMission(s, m.id); run(s, 40);
    expect(s.missions.some((x) => x.kind === 'transport')).toBe(false);
  }
});
test('횟수, 간격, 조건식을 지켜 되풀이한다', () => {
  const { s, home, main } = start(0);
  main.stock.metal = 0; home.stock.metal = 400;
  const goods = { metal: 20 }, before = main.stock.metal;
  expect(orderTransport(s, { from: home.id, to: main.id, cargo: { ...emptyCargo(), goods }, shuttles: 1, order: order({ times: 3, every: 'months', months: 2, when: [{ kind: 'stock', colony: main.id, resource: 'metal', op: 'le', value: before + 25, pct: false }] }) })).toBeNull();
  run(s, 6); expect(main.stock.metal).toBeCloseTo(before + 20, 3);
  run(s, 40); expect(main.stock.metal).toBeCloseTo(before + 20, 3);
  run(s, 30); expect(main.stock.metal).toBeCloseTo(before + 40, 3);
  run(s, 100); expect(main.stock.metal).toBeCloseTo(before + 40, 3);
  main.stock.metal = before; run(s, 30);
  expect(main.stock.metal).toBeCloseTo(before + 20, 3);
  expect(s.missions.some((m) => m.kind === 'transport')).toBe(false);
});
test('배가 없으면 기다리고, 가는 중에 취소하면 도착한 뒤 끝난다', () => {
  const { s, home } = start(0), far = foundColony(s, 0, {}, moonOf(s).id, 'orbit'), cargo = { ...emptyCargo(), goods: { metal: 100 } };
  far.facilities.push(makeFacility(s, 'solidStore', 1, {}));
  expect(orderTransport(s, { from: home.id, to: far.id, cargo, shuttles: 1 })).toBeNull();
  expect(s.missions.at(-1)!.missing.join()).toContain('화물선');
  s.ships.push({ id: s.nextId++, no: ++s.shipCount, name: 'a', tier: 1, body: s.bodyId, at: home.id, mission: null });
  run(s, 31);
  const m = s.missions.find((x) => x.kind === 'transport')!;
  expect(m.status).toBe('active'); cancelMission(s, m.id); run(s, 30);
  expect(far.stock.metal).toBeCloseTo(100, 3);
  expect(s.missions.some((x) => x.kind === 'transport')).toBe(false);
});
test('새 거점으로 가는 중에 취소하면 지나온 날만큼 걸려 돌아온다', () => {
  const { s, home } = start(1), far = bodiesOf(s).find((b) => b.kind === 'planet' && b.id !== s.bodyId)!, n = heads(s), metal = home.stock.metal, fuel = home.stock.propellant;
  orderExpedition(s, orbitDraft(home, far.id)); run(s, 50);
  cancelMission(s, s.missions.find((m) => m.kind === 'expedition')!.id);
  expect(run(s, 200, () => !s.missions.some((m) => m.kind === 'transport'))).toBeLessThanOrEqual(51);
  expect(heads(s)).toBe(n); expect(metal - home.stock.metal).toBeLessThan(15); expect(home.stock.propellant).toBeLessThan(fuel);
  expect(s.ships[0]).toMatchObject({ at: home.id, mission: null });
});
test('빈 배를 옮기면 추진제가 들고, 버린 우주 거점은 언젠가 떨어진다', () => {
  const { s, home } = start(1), far = foundColony(s, 0, {}, moonOf(s).id, 'orbit'), fuel = home.stock.propellant;
  expect(orderShipMove(s, s.ships[0], far.id)).toBeNull();
  expect(home.stock.propellant).toBeLessThan(fuel);
  run(s, 60); expect(s.ships[0]).toMatchObject({ at: far.id, mission: null });
  expect(abandonColony(s, far)).toBeTruthy();
  far.stock.propellant = 100; expect(orderShipMove(s, s.ships[0], home.id)).toBeNull(); run(s, 60);
  expect(abandonColony(s, far)).toBeNull();
  run(s, 121 * 30);
  expect(s.colonies).not.toContain(far);
  expect(s.debris[far.bodyId]?.length ?? 0).toBe(['none', 'suit'].includes(bodyOf(s, far.bodyId).atm) ? 1 : 0);
});
test('질량 발사대는 발사 추진제를 에너지로 바꾸고, 우주 관제소는 추진제를 줄인다', () => {
  const { s, home } = start(0), low = bodiesOf(s).find((b) => b.kind === 'moon' && b.cols && b.gravity <= 0.2 && b.atm === 'none') ?? moonOf(s), tile = recommendSite(s, low.id), c = foundColony(s, tile, {}, low.id);
  stock(c, 200); c.stock.energy = 100;
  c.facilities.push(makeFacility(s, 'massDriver', tile + 1, {}));
  expect(driverOf(s, c)!.room).toBe(500);
  const got = drivenBy(s, c, 100, 0);
  expect(got.slots).toBe(100); expect(got.energy).toBeGreaterThan(0);
  c.launched = 450; expect(drivenBy(s, c, 100, 0).slots).toBe(50);
  const a = portOf(s, c)!, b = portOf(s, home)!, plain = voyageFuel(s, 1, a, b, 100).amount;
  expect(voyageFuel(s, 1, a, b, 100, 100).amount).toBeLessThan(plain);
  home.facilities.push(makeFacility(s, 'spaceControl', 6, {}));
  expect(controlFactor(s, home.bodyId) / factor(s, 'fuel')).toBeCloseTo(0.9);
});
test('아무 수송이나 섞어 보내고 취소해도 배, 드론, 화물이 새지 않는다', () => {
  let opened = 0;
  for (let seed = 1; seed <= 6; seed++) {
    let u = seed * 7919;
    const pick = (n: number) => { u = (Math.imul(u, 1103515245) + 12345) >>> 0; return (u >>> 12) % n; };
    const { s, home, main } = start(3), all = bodiesOf(s), far = foundColony(s, 0, {}, moonOf(s).id, 'orbit'), planet = all.find((b) => b.kind === 'planet' && b.id !== s.bodyId && b.cols)!, dock = foundColony(s, 0, {}, planet.id, 'orbit'), land = foundColony(s, recommendSite(s, planet.id), {}, planet.id), list = [home, main, far, dock, land];
    for (const c of [far, dock, land]) { stock(c, 800); c.drones.stored = 10; }
    const n = heads(s);
    for (let i = 0; i < 60; i++) {
      for (const c of s.colonies) for (const r of ['metal', 'parts', 'alloy', 'composite', 'propellant'] as const) c.stock[r] = Math.max(c.stock[r], 2000);
      const from = list[pick(5)], to = list[pick(5)], k = pick(10);
      if (k < 5 && from !== to) orderTransport(s, { from: from.id, to: to.id, cargo: { ...emptyCargo(), goods: { metal: pick(300), ore: pick(300), parts: 5 }, drones: pick(3) }, shuttles: 1 + pick(2), round: !pick(2), order: pick(2) ? undefined : order({ times: 1 + pick(3), every: pick(2) ? 'back' : 'months', months: 1 + pick(5) }) });
      else if (k < 7 && s.missions.length) cancelMission(s, s.missions[pick(s.missions.length)].id);
      else if (k === 7) { const free = s.ships.filter((x) => x.mission === null); if (free.length) orderShipMove(s, free[pick(free.length)], to.id); }
      else if (k === 8 && from !== to) orderTransport(s, { from: from.id, to: to.id, cargo: emptyCargo(), shuttles: 1, order: order({ mode: pick(2) ? 'fill' : 'drain', levels: { metal: 500 + pick(500) } }) });
      else if (k === 9) { const b = all[pick(all.length)], old = orbitColony(s, b.id); if (b.kind !== 'asteroid') orderExpedition(s, orbitDraft(from, b.id, { to: old && !old.abandoned && old !== from ? old.id : null, items: old ? [{ type: 'solidStore', tile: 1 + pick(6) }] : [{ type: 'control', tile: 0 }], partyBack: !pick(2), goodsBack: !pick(2), ration: 1 + pick(2) })); }
      run(s, pick(120));
    }
    for (const c of list) c.stock.propellant = 2900;
    for (const m of [...s.missions]) if (m.status === 'waiting') cancelMission(s, m.id); else if (m.kind === 'transport' && m.order.times !== 1) cancelMission(s, m.id);
    for (let i = 0; i < 200 && s.missions.some((m) => m.kind === 'transport' || m.kind === 'expedition'); i++) { for (const c of list) c.stock.propellant = 2900; run(s, 30); for (const m of [...s.missions]) if (m.status === 'waiting') cancelMission(s, m.id); }
    expect(s.missions.filter((m) => m.kind === 'transport' || m.kind === 'expedition').map((m) => [seed, m.kind, m.status, m.via, m.missing, m.ships.map((x) => s.ships.find((y) => y.id === x)), m.runs])).toEqual([]);
    expect(s.ships.every((x) => x.mission === null)).toBe(true);
    expect(heads(s)).toBe(n);
    opened += s.colonies.length - 5;
  }
  expect(opened).toBeGreaterThan(0);
}, 60000);

test('가진 것보다 많이 싣는 수송도 만들 수 있고, 모이면 떠난다', () => {
  const { s, home, main } = start(), cargo = { ...emptyCargo(), goods: { metal: 200 } };
  main.stock.metal = 0; home.stock.metal = 50;
  const when = [{ kind: 'stock' as const, colony: main.id, resource: 'metal' as const, op: 'le' as const, value: 1000, pct: false }];
  expect(orderTransport(s, { from: home.id, to: main.id, cargo, shuttles: 1, order: order({ times: 1, when }) })).toBeNull();
  const m = s.missions.find((x) => x.kind === 'transport')!;
  expect(m.missing.join()).toMatch(/금속/);
  home.stock.metal = 1000;
  run(s, 31, () => m.kind === 'transport' && m.rounds === 1);
  expect(m.kind === 'transport' && m.rounds).toBe(1);
  expect(main.stock.metal).toBeLessThan(1000);
});
test('해동한 사람을 깨어나는 날 바로 다른 거점으로 보낸다', () => {
  const { s, home, main } = start(), from = main.people, to = home.people;
  s.accident = 0; stock(main, 900);
  expect(orderThaw(s, main, 500, home.id)).toBeNull();
  expect(abandonProblem(s, { ...home, people: 0, facilities: [] })).toMatch(/해동한 사람/);
  const sent = () => s.missions.find((x) => x.kind === 'transport');
  run(s, 200, () => { stock(main, 900); return !!sent(); });
  const m = sent()!;
  expect(m.kind === 'transport' && [m.to, m.cargo.people]).toEqual([home.id, 5]);
  run(s, 60, () => { stock(main, 900); return !s.missions.some((x) => x.kind === 'transport'); });
  expect(home.people).toBeGreaterThanOrEqual(to + 5);
  expect(main.people).toBeLessThanOrEqual(from + 1);
});
