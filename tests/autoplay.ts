import { RULES, facilityDef } from '../src/sim/data';
import { computeMonth } from '../src/sim/economy';
import { cancelMission, orderBuild, orderThaw, setIdle, spareLabor, tileProblem } from '../src/sim/missions';
import { newGame, recommendSite } from '../src/sim/state';
import { cargoSlots, emptyCargo, fleet, freeShuttles, orderExpedition, orderTransport, surfaceColony, type ExpeditionDraft } from '../src/sim/transport';
import { surfaceOf } from '../src/sim/world';
import { sleepersOf, orderDismantle } from '../src/sim/missions';
import { surfaceSite } from '../src/sim/site';
import { entries } from '../src/sim/data';
import { advanceDay } from '../src/sim/tick';
import { colonySurface, tileValue } from '../src/sim/world';
import type { Colony, GameState, ResourceId, WorldOptions } from '../src/sim/types';

/** 그 시설을 지을 수 있는 가장 좋은 타일 */
export function bestTile(state: GameState, colony: Colony, type: string): number {
  const s = colonySurface(state, colony), def = facilityDef(type);
  let best = -1, value = -Infinity;
  for (let i = 0; i < s.N; i++) {
    const v = (def.tile ? tileValue(s, i, def.tile) : 0) - (s.water[i] ? 0.3 : tileValue(s, i, 'build') * 0.4);
    if (v > value && !tileProblem(state, colony, i, type)) { best = i; value = v; }
  }
  return best;
}
/** 첫 묶음: 거점 기지 둘레의 가까운 땅에서 효율이 좋은 칸을 고른다 */
export function firstBundle(state: GameState, types = ['base', 'solar', 'solar', 'waterPump', 'farm', 'house', 'mine', 'smelter']): ExpeditionDraft {
  const s = surfaceOf(state.world, state.bodyId), site = surfaceSite(s), at = recommendSite(state.world), items: ExpeditionDraft['items'] = [];
  const near = new Set([at]);
  for (let d = 0; d < 6; d++) for (const x of [...near]) for (let k = 0; k < 6; k++) { const j = s.ring[x * 6 + k]; if (j >= 0) near.add(j); }
  for (const type of types) {
    const def = facilityDef(type), used = new Set(items.map((x) => x.tile));
    const free = type === 'base' ? [at] : [...near].filter((i) => !used.has(i) && !site.problem(i, def));
    const worth = (i: number) => (def.tile ? site.value(i, def.tile) : 0) - site.factor(i) * 0.4;
    if (free.length) items.push({ type, tile: free.reduce((a, b) => (worth(b) > worth(a) ? b : a)) });
  }
  const ship = state.colonies[0];
  return { from: ship.id, to: null, items, party: { people: 0, drones: Math.min(8, ship.drones.stored), androids: Math.min(2, ship.androids.stored) }, ration: 1, shuttles: fleet(state), partyBack: false, goodsBack: false };
}
const OPENING = ['polymerPlant', 'volatileWell', 'mine', 'smelter', 'partsFactory', 'goodsFactory', 'house'];
/** 도착부터 진행하는 단순한 자동 진행. 첫 묶음을 내리고, 짐과 사람을 옮기고, 그 뒤에는 가장 모자란 것을 짓는다 */
export function autoplay(options: WorldOptions, years: number, onYear?: (s: GameState) => void, departure = '2070') {
  const state = newGame(options, departure), ship = state.colonies[0];
  const why = orderExpedition(state, firstBundle(state));
  if (why) throw new Error(why);
  const pending = () => state.missions.filter((m) => m.kind === 'build');
  let step = 0;
  for (let day = 0; day < years * 360; day++) {
    const land = surfaceColony(state);
    if (day % 30 === 1 && land) manage(land);
    if (day % 30 === 1) ferry(land);
    advanceDay(state);
    if (state.day % 360 === 0) onYear?.(state);
  }
  return state;
  function ferry(land?: Colony) {
    const settled = land && !state.missions.some((m) => m.kind === 'expedition');
    // 짐이 모자라 떠나지 못한 수송은 다시 짠다
    for (const m of state.missions) if (m.kind === 'transport' && m.status === 'waiting') cancelMission(state, m.id);
    if (settled && freeShuttles(state) && !state.missions.some((m) => m.kind === 'transport')) {
      const cargo = emptyCargo(), r = computeMonth(state, land);
      cargo.people = Math.max(0, Math.min(ship.people, Math.floor(r.housing - land.people)));
      if (land.people + cargo.people >= 3) { cargo.drones = Math.max(0, ship.drones.stored - 2); cargo.androids = ship.androids.stored; }
      for (const [id, v] of entries(ship.stock)) {
        if (['energy', 'propellant', 'fissionFuel', 'fusionFuel'].includes(id)) continue;
        const n = Math.floor(Math.min(v - (id === 'food' || id === 'water' ? 30 : 15), r.caps[id] - land.stock[id], 400));
        if (n >= 20) cargo.goods[id] = n;
      }
      if (cargoSlots(cargo) >= 10) orderTransport(state, { from: ship.id, to: land.id, cargo, shuttles: fleet(state) });
    }
    const ship1 = computeMonth(state, ship);
    if (settled && ship.hull!.steps < 1 && ship1.radiated - ship1.heatIn > 20 && !state.missions.some((m) => m.kind === 'dismantle')) orderDismantle(state, ship, ship.hull!.steps + 1);
    const housing = land ? computeMonth(state, land).housing - land.people : 5;
    if (sleepersOf(ship) && ship.people < 5 && housing > ship.people && !state.missions.some((m) => m.kind === 'thaw') && (!land || spareTotal(land) < 12 && net(land, 'food') > 1 && net(land, 'water') > 0)) {
      orderThaw(state, ship, Math.min(5, Math.floor(housing - ship.people), Math.floor(ship.stock.energy / 3)) * 100);
    }
  }
  function spareTotal(c: Colony) { const x = spareLabor(state, c); return x.human + x.drone + x.android; }
  // 모든 시설이 다 돌 때의 월 수지 (짓고 있는 것 포함)
  function net(colony: Colony, id: ResourceId) {
    const r = computeMonth(state, colony);
    let v = (RULES.people.consume as Partial<Record<ResourceId, number>>)[id] ?? 0;
    v *= -(colony.people + 3);
    for (const f of colony.facilities) { const d = facilityDef(f.type), x = r.results.get(f.id); v += (d.outputs[id] ?? 0) * (x?.tiles[id] ?? 1) - (x?.need[id] ?? 0); }
    for (const m of pending()) if (m.kind === 'build') { const d = facilityDef(m.type); v += (d.outputs[id] ?? 0) - (d.inputs[id] ?? 0); }
    return v;
  }
  function manage(colony: Colony) {
    const build = (type: string) => { const tile = bestTile(state, colony, type); if (tile >= 0) orderBuild(state, colony, tile, type); };
      const r = computeMonth(state, colony);
      const sum = (key: 'housing') => r[key] + pending().reduce((a, m) => a + (m.kind === 'build' ? facilityDef(m.type)[key] ?? 0 : 0), 0);
      if (!pending().some((m) => m.status === 'waiting') && pending().length < 3) {
        if (step < OPENING.length) build(OPENING[step++]);
        else if (net(colony, 'energy') < 5) build('solar');
        else if (net(colony, 'food') < 2) build('farm');
        else if (net(colony, 'water') < 2) build('waterPump');
        else if (net(colony, 'ore') < 0) build('mine');
        else if (net(colony, 'metal') < 12) build('smelter');
        else if (net(colony, 'volatiles') < 0) build('volatileWell');
        else if (net(colony, 'polymer') < 6) build('polymerPlant');
        else if (net(colony, 'goods') < 0) build('goodsFactory');
        else if (net(colony, 'parts') < 5) build('partsFactory');
        else if (sum('housing') < colony.people + 3) build('house');
        else build('smelter');
      }
      // 금속을 쓰는 공장은 비축이 넉넉하면 쉬게 한다
      for (const [type, id, enough] of [['partsFactory', 'parts', 600], ['goodsFactory', 'goods', 600]] as const) {
        for (const f of colony.facilities) if (f.type === type) setIdle(state, colony, f.id, colony.stock[id] > enough);
      }
  }
}
