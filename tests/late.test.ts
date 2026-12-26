import { expect, test } from 'vitest';
import { beamEfficiency, beamProblem, orderBeam, setBeam, swarmEnergy } from '../src/sim/beam';
import { MEGA, RULES, TECHS, entries, facilityDef } from '../src/sim/data';
import { computeMonth } from '../src/sim/economy';
import { factor } from '../src/sim/effects';
import { bodiesOf, finishOrbit } from '../src/sim/explore';
import { cancelMega, elevatorAt, finished, megaProblem, siteLack, startMega, stageCost, supportOf } from '../src/sim/mega';
import { orderSwarm, startWaiting } from '../src/sim/missions';
import { siteOf } from '../src/sim/site';
import { charted, sight, toggleWatch } from '../src/sim/stars';
import { foundColony, makeFacility, newGame, recommendSite } from '../src/sim/state';
import { advanceDay } from '../src/sim/tick';
import { oneOrder, orderTransport, emptyCargo, planTransport } from '../src/sim/transport';
import type { Colony, GameState, MegaId, ResourceId } from '../src/sim/types';
import { surveyAll } from './ground';

const keiron = { preset: 'keiron', seed: 7 } as never;
const fill = (c: Colony, v: number) => { for (const r of Object.keys(c.stock) as ResourceId[]) c.stock[r] = v; };
/** 모든 기술을 마치고 우주 거점과 지표 거점이 있는 후반. 일손은 넉넉하다 */
function late(calm = true) {
  const s = surveyAll(newGame(keiron, '2090', '개척선', false, { calm })), home = foundColony(s, 0, {}, s.bodyId, 'orbit'), land = foundColony(s, recommendSite(s), {});
  for (const b of bodiesOf(s)) if (s.explored[b.id].stage < 2) finishOrbit(s, b.id, 1);
  s.research.done = TECHS.map((t) => t.id); s.rev++;
  home.rings = 4; home.androids.stored = 60; land.drones.stored = 30;
  for (let i = 1; i < 12; i++) home.facilities.push(makeFacility(s, 'solidStore', i, {}));
  for (let i = 40; i < 60; i++) home.facilities.push(makeFacility(s, 'solar', i, {}));
  for (let i = 12; i < 16; i++) home.facilities.push(makeFacility(s, 'battery', i, {}));
  return { s, home, land };
}
/** 사이트를 바로 채워 가며 거대 미션 하나를 끝낸다 */
function build(s: GameState, kind: MegaId, host: Colony, until = 99, each?: () => void): number {
  const why = startMega(s, kind, host);
  if (why) throw new Error(`${kind}: ${why}`);
  const m = s.megas.at(-1)!;
  for (let i = 0; i < 30000 && m.finished === undefined && m.step < until; i++) {
    for (const [r, v] of entries(siteLack(s, m))) m.stock[r] = (m.stock[r] ?? 0) + v;
    if (s.missions.some((x) => x.kind === 'mega' && x.status === 'waiting')) startWaiting(s, host.id);
    host.stock.energy = 500; host.stock.parts = 1000; host.stock.precision = 1000; host.stock.polymer = 1000;
    delete s.record.alone; // 깨어 있는 사람이 없어도 결말로 끝나지 않게 한다
    each?.(); advanceDay(s);
  }
  if (m.finished === undefined && until > 90) throw new Error(`${kind} 단계 ${m.step}: ${s.missions.filter((x) => x.kind === 'mega').map((x) => `${x.status} ${x.missing}`)}`);
  return m.id;
}

test('에너지 전송: 같은 천체계는 티어 효율, 보낸 만큼 줄고 손실은 폐열이 된다', () => {
  const { s, home, land } = late();
  expect(beamProblem(s, home.id, land.id)).toContain('전송소');
  home.facilities.push(makeFacility(s, 'powerLink', 20, {})); land.facilities.push(makeFacility(s, 'powerLink', land.facilities[0].tile + 1, {}));
  expect(beamEfficiency(s, home.id, land.id)).toBe(0.25);
  for (const c of [home, land]) c.facilities.at(-1)!.tier = 2;
  expect(beamEfficiency(s, home.id, land.id)).toBe(0.5);
  for (let i = 0; i < 40; i++) advanceDay(s);
  home.stock.energy = 400;
  const before = computeMonth(s, home).heatIn, got = computeMonth(s, land).produced.energy;
  expect(orderBeam(s, home.id, land.id, 60)).toBeNull();
  expect(orderBeam(s, land.id, home.id, 5)).toContain('돌려보내는');
  const r = computeMonth(s, home);
  expect(r.beamOut).toBeCloseTo(60, 6);
  expect(r.heatIn - before).toBeCloseTo(30 * factor(s, 'heat.body'), 6);
  expect(computeMonth(s, land).produced.energy - got).toBeCloseTo(30, 6);
  while (s.day % 30) advanceDay(s);
  expect(s.beams[0].got).toBeCloseTo(s.beams[0].sent * 0.5, 9);
  setBeam(s, s.beams[0].id, 0);
  expect(s.beams.length).toBe(0); expect(land.beamIn).toBe(0);
});
test('다른 천체계로는 T1이 닿지 않고, 거리에 따라 직선으로 줄어든다', () => {
  const { s, home } = late(), far = bodiesOf(s).find((b) => b.kind === 'planet' && b.cols && b.id !== s.bodyId)!, c = foundColony(s, 0, {}, far.id, 'orbit');
  for (const x of [home, c]) x.facilities.push(makeFacility(s, 'powerLink', 2, {}));
  expect(beamEfficiency(s, home.id, c.id)).toBe(0);
  for (const x of [home, c]) x.facilities.at(-1)!.tier = 3;
  const v = beamEfficiency(s, home.id, c.id);
  expect(v).toBeGreaterThan(0); expect(v).toBeLessThan(0.75);
});
test('다이슨 스웜: 발사대가 구획을 올리고, 전송으로만 꺼내 쓴다', () => {
  const { s, home } = late(), moon = bodiesOf(s).find((b) => b.kind === 'moon' && b.atm === 'none' && b.cols)!, c = foundColony(s, recommendSite(s, moon.id), {}, moon.id);
  const pad = makeFacility(s, 'swarmLauncher', c.facilities[0].tile + 1, {});
  c.facilities.push(pad); c.androids.stored = 5; fill(c, 500);
  expect(orderSwarm(s, c, pad.id, 9, 3)).toBeNull();
  expect(s.missions.at(-1)).toMatchObject({ kind: 'swarm', batch: 2 });
  for (let i = 0; i < 200; i++) { c.stock.energy = 500; c.stock.parts = 100; c.stock.polymer = 100; c.stock.precision = 100; advanceDay(s); }
  expect(s.swarm).toBe(6); expect(s.missions.some((m) => m.kind === 'swarm')).toBe(false);
  expect(c.stock.swarm).toBeCloseTo(494, 6);
  expect(swarmEnergy(s, c, { tile: pad.tile, tier: 3 }).value).toBeLessThan(swarmEnergy(s, c, pad).value);
  home.facilities.push({ ...makeFacility(s, 'powerLink', 20, {}), tier: 3 }); s.swarm = 100;
  expect(orderBeam(s, null, home.id, 999)).toBeNull();
  expect(s.beams[0].amount).toBe(200);
  expect(home.beamIn).toBeCloseTo(200 * s.beams[0].eff, 6);
});
test('거대 조선소: 사이트가 다 차야 시작하고, 거점 비축에서 저절로 채운다', () => {
  const { s, home, land } = late();
  expect(megaProblem(s, 'megayard', land)).toContain('우주 거점');
  expect(megaProblem(s, 'habitat', home)).toContain('조선소');
  fill(home, 100); home.stock.energy = 400;
  expect(startMega(s, 'megayard', home)).toBeNull();
  const m = s.megas[0];
  expect(m.stock.metal).toBeCloseTo(100, 6);
  expect(s.missions.find((x) => x.kind === 'mega')!.status).toBe('waiting');
  home.stock.metal = 400; home.stock.parts = 400; advanceDay(s);
  expect(s.missions.find((x) => x.kind === 'mega')!.status).toBe('active');
  expect(cancelMega(s, m.id)).toBeNull(); expect(s.megas.length).toBe(0);
});
test('사이트로 가는 수송은 저장 상한에 걸리지 않고, 다 차면 끝난다', () => {
  const { s, home, land } = late();
  fill(home, 0); fill(land, 2900); home.stock.energy = 400; land.stock.energy = 100; home.stock.polymer = 500; home.stock.precision = 500;
  startMega(s, 'megayard', home);
  const o = { ...oneOrder(), mode: 'fill' as const, site: s.megas[0].id };
  expect(planTransport(s, { from: land.id, to: home.id, cargo: emptyCargo(), shuttles: 1, order: o }).slots).toBeGreaterThan(400);
  expect(orderTransport(s, { from: land.id, to: home.id, cargo: emptyCargo(), shuttles: 1, order: o })).toBeNull();
  for (let i = 0; i < 400 && s.megas[0].step < 1; i++) { land.stock.propellant = 2000; home.stock.polymer = home.stock.precision = 500; advanceDay(s); }
  expect(s.megas[0].step).toBe(1);
});
test('조선소, 탐사선, 개척선, 거주구를 끝까지 짓는다', () => {
  const { s, home } = late();
  build(s, 'megayard', home);
  expect(finished(s, 'megayard')).toBe(true); expect(factor(s, 'yard.speed')).toBeGreaterThanOrEqual(1.5);
  expect(home.facilities.some((f) => f.type === 'megayard' && f.tile === -1)).toBe(true);
  const pick = () => { const m = s.megas.at(-1)!; if (m.kind === 'probe' || m.kind === 'ark') m.star ??= m.kind === 'ark' ? 'earth' : s.stars[0].id; if (m.kind === 'ark') { m.load ??= { size: 1, asleep: false }; home.people = Math.max(home.people, m.crowd ? 0 : 60); home.stock.food = home.stock.water = home.stock.goods = 2000; } };
  build(s, 'probe', home, 99, pick);
  expect(s.farProbes.length).toBe(1);
  const morale = s.modifiers.length;
  build(s, 'ark', home, 99, pick);
  expect(s.arks).toMatchObject([{ star: 'earth', size: 1, asleep: false }]); expect(s.modifiers.length).toBeGreaterThan(morale);
  expect(s.megas.at(-1)!.crowd).toBe(50);
  const id = build(s, 'habitat', home), c = s.colonies.at(-1)!;
  expect(c.habitat).toBe(true); expect(s.megas.find((m) => m.id === id)!.colony).toBe(c.id);
  expect(computeMonth(s, c).housing).toBe(150);
  const site = siteOf(s, c);
  expect(site.env).toBe(1); expect(site.problem(99, facilityDef('solar'))).toBeNull(); expect(site.problem(100, facilityDef('dome'))).toBe('없는 칸'); expect(site.problem(20, facilityDef('solar'))).toContain('바깥');
  expect(supportOf(s, 'ark')).toBeLessThan(supportOf(s, 'elevator') + 30);
});
test('우주 엘리베이터: 비용은 중력에 비례, 지상 앵커 뒤 시험 운용, 완성하면 셔틀 대신 에너지를 쓴다', () => {
  const { s, home, land } = late();
  const moon = bodiesOf(s).find((b) => b.kind === 'moon')!;
  expect(stageCost(s, { kind: 'elevator', body: moon.id }, 1).alloy).toBe(Math.round(1500 * (0.3 + 0.7 * moon.gravity)));
  build(s, 'elevator', home, 5);
  expect(elevatorAt(s, home.bodyId)).toMatchObject({ slots: RULES.elevator.slots * RULES.elevator.trial, people: false });
  expect(land.facilities.some((f) => f.type === 'anchor')).toBe(true);
  s.megas[0].step = 7; s.megas[0].finished = s.day; s.rev++;
  land.stock.energy = 200; land.stock.metal = 1000; home.stock.energy = 200;
  const d = { from: land.id, to: home.id, cargo: { ...emptyCargo(), goods: { metal: 500 } }, shuttles: 1 };
  const up = planTransport(s, d), down = planTransport(s, { ...d, from: home.id, to: land.id });
  expect(up.quote.driven).toBe(500); expect(up.quote.energy).toBeGreaterThan(0); expect(down.quote.driven).toBe(500);
  expect(siteOf(s, home).problem(30, facilityDef('heatPipe'))).toBeNull();
  const cool = siteOf(s, land).cooling; home.facilities.push(makeFacility(s, 'heatPipe', 30, {}));
  expect(siteOf(s, land).cooling).toBe(cool + 50);
});
test('망원경 관측과 연산 센터의 부분 효과', () => {
  const { s, home } = late();
  build(s, 'megayard', home); build(s, 'telescope', home, 5);
  expect(sight(s)).toBe('plain'); expect(s.stars.length).toBeGreaterThanOrEqual(4); expect(s.stars.some(charted)).toBe(false);
  toggleWatch(s, s.stars[0].id);
  for (let i = 0; i < 30 * 24 && s.watch.length; i++) advanceDay(s);
  expect(charted(s.stars[0])).toBe(true); expect(s.stars[0].guess!.fine).toBe(false);
  const { s: t, home: h } = late();
  build(t, 'compute', h, 2);
  const f = h.facilities.find((x) => x.type === 'compute')!;
  expect(f.share).toBe(0.4); expect(factor(t, 'research.all')).toBeGreaterThanOrEqual(1.1);
  h.stock.energy = 500; h.stock.precision = 100;
  expect(computeMonth(t, h).results.get(f.id)!.research).toBeGreaterThan(30);
});
test('거대 미션마다 기술과 단계가 있고, 사건 단계에는 문장이 있다', () => {
  for (const d of MEGA.list) { expect(TECHS.some((t) => t.mega?.includes(d.id))).toBe(true); expect(d.stages.length).toBeGreaterThan(1); for (const x of d.stages) if (x.star) expect(x.star[1].length).toBeGreaterThan(10); }
  expect(TECHS.flatMap((t) => t.unlock ?? []).filter(([id]) => ['powerLink', 'antimatter', 'accelerator', 'swarmFactory', 'swarmLauncher'].includes(id)).length).toBe(15);
});
