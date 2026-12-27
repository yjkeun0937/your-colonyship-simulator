import { entries, facilityDef, MEGA, RULES } from '../src/sim/data';
import { computeMonth, type MonthReport } from '../src/sim/economy';
import { hostsFor, isDone, megaMission, megaProblem, startMega, targetsFor } from '../src/sim/mega';
import { cancelMission, fullCost, orderBuild, orderDismantle, orderRepair, orderThaw, orderUpgrade, setIdle, sleepersOf, spareLabor, tileProblem } from '../src/sim/missions';
import { hasTech, openTier, tierProblem } from '../src/sim/research';
import { newGame } from '../src/sim/state';
import type { Load } from '../src/sim/departure';
import { advanceDay } from '../src/sim/tick';
import { cargoSlots, emptyCargo, fleet, freeShuttles, orderExpedition, orderTransport, surfaceColony } from '../src/sim/transport';
import { colonySurface, tileValue } from '../src/sim/world';
import type { Colony, GameOptions, GameState, ResourceId, WorldOptions } from '../src/sim/types';
import { firstBundle } from './autoplay';

/** 밸런싱용 자동 진행. 사람이 하듯 일손, 거주, 산업 사슬, 연구소, 티어 올리기를 차례로 늘린다 */
export interface Diary { year: number; why: string }
export function play(options: WorldOptions, years: number, o: { departure?: string; rules?: Partial<GameOptions>; onYear?: (s: GameState, notes: Record<string, number>) => void; labs?: number; metalRush?: number; refuel?: boolean; megas?: boolean; /** 산업보다 해동을 앞세운다 */ rush?: boolean; load?: Load; /** 새로 짓는 것은 늘 1티어로 */ first?: boolean; study?: boolean; onDay?: (s: GameState) => void } = {}) {
  const s = newGame(options, o.departure ?? '2070', '개척선', false, o.rules ?? {}, o.load ? { load: o.load } : {}), ship = s.colonies[0], notes: Record<string, number> = {}, note = (k: string) => { notes[k] = (notes[k] ?? 0) + 1; };
  const why = orderExpedition(s, firstBundle(s));
  if (why) throw new Error(why);
  const ranks = new Map<string, number[]>();
  const spot = (c: Colony, type: string) => {
    const w = colonySurface(s, c), def = facilityDef(type), key = `${c.id}|${type}`;
    let list = ranks.get(key);
    if (!list) { const v = (i: number) => (def.tile ? tileValue(w, i, def.tile) : 0) - (w.water[i] ? 0.3 : tileValue(w, i, 'build') * 0.4); list = Array.from({ length: w.N }, (_, i) => [i, v(i)] as const).sort((a, b) => b[1] - a[1]).map((x) => x[0]); ranks.set(key, list); }
    // 앞쪽의 못 쓰는 칸은 버려 다시 찾지 않는다. 자리는 다시 비는 일이 드물다
    let k = 0; while (k < list.length && tileProblem(s, c, list[k], type)) k++;
    if (k) list.splice(0, k);
    return list[0] ?? -1;
  };
  const works = (c: Colony) => s.missions.filter((m) => m.kind === 'build' && m.colonyId === c.id);
  /** 모두 돌 때의 월 수지. 짓고 있는 것까지 센다 */
  function balance(c: Colony, r: MonthReport) {
    const v = {} as Record<ResourceId, number>, add = (id: ResourceId, x: number) => { v[id] = (v[id] ?? 0) + x; };
    for (const f of c.facilities) { if (f.idle || f.broken) continue; const d = facilityDef(f.type, f.tier), x = r.results.get(f.id); for (const [id, n] of entries(d.outputs)) add(id, n * (x?.tiles[id] ?? 1)); for (const [id, n] of entries(x?.need ?? d.inputs)) add(id, -n); }
    for (const m of works(c)) if (m.kind === 'build' && m.status !== 'waiting') { const d = facilityDef(m.type, m.tier); for (const [id, n] of entries(d.outputs)) add(id, n * 0.9); for (const [id, n] of entries(d.inputs)) add(id, -n); }
    for (const [id, n] of entries(RULES.people.consume)) add(id, -n * c.people);
    const dr = c.drones.active + c.drones.stored, an = c.androids.active + c.androids.stored;
    for (const [id, n] of entries(RULES.drones.consume)) add(id, -n * dr); for (const [id, n] of entries(RULES.androids.consume)) add(id, -n * an);
    return v;
  }
  const MAKER: [ResourceId, string[]][] = [['energy', ['fusion', 'fission', 'geothermal', 'wind', 'solar']], ['food', ['farm', 'hydroponics']], ['water', ['waterPump']], ['ore', ['mine']], ['metal', ['smelter']], ['volatiles', ['volatileWell']], ['polymer', ['polymerPlant']], ['goods', ['goodsFactory']], ['parts', ['partsFactory']], ['rareOre', ['rareMine']], ['precision', ['precisionFab']], ['carbon', ['carbonMine', 'carbonPlant']], ['alloy', ['alloyPlant']], ['composite', ['compositePlant']], ['frame', ['frameFactory']], ['fusionFuel', ['fusionExtractor', 'fusionRefinery']]];
  const produces = (c: Colony, id: ResourceId, type: string) => { const t = spot(c, type); if (t < 0) return 0; const d = facilityDef(type); return (d.outputs[id] ?? 0) * (d.tile ? tileValue(colonySurface(s, c), t, d.tile) : 1); };
  const maker = (c: Colony, id: ResourceId) => MAKER.find((x) => x[0] === id)![1].filter((t) => hasTech(s, t) && (id !== 'energy' || t !== 'fusion' || c.stock.fusionFuel > 300) && (t !== 'fission' || c.stock.fissionFuel > 1000)).map((t) => [t, produces(c, id, t)] as const).filter((x) => x[1] > 0.3).sort((a, b) => b[1] - a[1])[0]?.[0];
  const size = (c: Colony) => c.facilities.length;
  function manage(c: Colony) {
    const r = computeMonth(s, c), stuck = works(c).filter((m) => m.status === 'waiting'), w = works(c).filter((m) => m.status !== 'waiting'), b = balance(c, r);
    for (const f of c.facilities) if (f.broken) orderRepair(s, c, f.id);
    const spare = spareLabor(s, c), hands = spare.human + spare.ai + spare.drone + spare.android - w.length * 0.5;
    for (const m of stuck) { if ('missing' in m) for (const x of m.missing) note(`기다림: ${x.replace(/ [\d,.]+.*/, '')}`); cancelMission(s, m.id); }
    if (w.length - stuck.length >= 2 + size(c) / 15) return;
    const room = r.housing + w.reduce((a, m) => a + (m.kind === 'build' ? facilityDef(m.type).housing ?? 0 : 0), 0) - c.people, k = 1 + size(c) / 25;
    const put = (type: string, deep = false): boolean => { const t = hasTech(s, type) ? spot(c, type) : -1; if (t < 0) { note(`자리 없음: ${type}`); return false; } const top = o.first ? 1 : Math.max(1, openTier(s, type)); let tier = 0; for (let k = top; k >= 1 && !tier; k--) if (entries(fullCost(s, c, t, type, k)).every(([id, v]) => c.stock[id] >= v)) tier = k; if (!tier) { const miss = entries(fullCost(s, c, t, type)).filter(([id, v]) => c.stock[id] < v).map(([id]) => id); for (const id of miss) note(`모자람: ${id}`); if (!deep) for (const id of miss) if ((b[id] ?? 0) < 15 * k) { const m = maker(c, id === 'metal' && (b.ore ?? 0) < 15 && c.stock.ore < 500 ? 'ore' : id === 'polymer' && (b.volatiles ?? 0) < 5 && c.stock.volatiles < 500 ? 'volatiles' : id); if (m && m !== type) { note(`대신 ${m}`); if (put(m, true)) return true; } } return false; } const e = orderBuild(s, c, t, type, 1, tier); if (!e) note(`지음: ${type}`); return !e; };
    const need = (id: ResourceId) => { const t = maker(c, id); return !!t && put(t); };
    const has = (type: string) => c.facilities.filter((f) => f.type === type).length + w.filter((m) => m.kind === 'build' && m.type === type).length;
    const opening = ['partsFactory', 'volatileWell', 'polymerPlant', 'goodsFactory', 'smelter', 'mine'].filter((t) => !has(t));
    if ((b.energy ?? 0) < 8 * k) { if (need('energy')) return; if (b.energy < 0) { note('에너지 적자로 대기'); return; } }
    if (opening[0] === 'partsFactory' && size(c) >= 7) { put('partsFactory', true); return; }
    if (opening.length && size(c) >= 7) { for (const t of opening) if (put(t)) return; return; }
    if ((b.food ?? 0) < 4 * k && need('food')) return;
    if ((b.water ?? 0) < 3 * k && need('water')) return;
    if (r.overheat > 0.2 && put('radiator')) return;
    // 일손이 모자라면 거주지와 기계 공장
    if (hands < 2) { note('일손 부족'); if (room < 4 && put(hasTech(s, 'dome') && size(c) > 25 ? 'dome' : 'house')) return; if (sleepersOf(ship) || c.people < 10) { /* 사람을 옮기는 중 */ } if (has('droneFactory') < size(c) / 25 && b.parts > 2 && put('droneFactory')) return; if (has('androidFactory') < size(c) / 40 && (b.precision ?? 0) > 3 && put('androidFactory')) return; if (hands < 0.5) return; }
    // 동면 인원을 지킬 연료와 연구의 바탕
    if (o.refuel !== false && size(c) >= 9 && sleepersOf(ship) > 2000 && spot(c, 'fissionRefinery') >= 0 && !has('fissionRefinery') && ship.stock.fissionFuel > 0) { if (put('fissionRefinery')) return; return; }
    if (size(c) >= 13) for (const t of ['rareMine', 'precisionFab', 'methaneRefinery', 'lab']) if (!has(t)) { if (put(t)) return; if (c.stock.metal < 700) return; }
    // 중합체가 마르면 거의 모든 건설이 멈추므로 먼저 잇는다
    if (size(c) >= 9 && c.stock.polymer < 400 && (b.polymer ?? 0) < 6 && put(c.stock.volatiles > 400 || (b.volatiles ?? 0) > 5 ? 'polymerPlant' : 'volatileWell')) return;
    // 데려올 때 한 단위마다 소비재 4~5가 든다
    if (sleepersOf(ship) > 500 && size(c) >= 12 && c.stock.goods < c.people * 4 + 100 && (b.goods ?? 0) < 12) { if (put('goodsFactory')) return; if (c.stock.goods < 60 && w.length) return; }
    // 연구를 챙기는 진행: 시설 열두 채마다 연구소 하나
    if (o.study && size(c) >= 16 && has('lab') < size(c) / 12) { if (put('lab', true)) return; if ((b.precision ?? 0) < 8 && put('precisionFab')) return; }
    // 동면 인원이 남아 있고 일손이 넉넉하지 않으면 집을 지어 깨울 자리를 만든다. 돈이 모자라면 모은다
    if (sleepersOf(ship) > 500 && size(c) >= 12 && room < 5 && (o.rush || hands < 10) && has('house') + has('dome') < size(c) * (o.rush ? 0.6 : 0.35)) { put(hasTech(s, 'dome') && size(c) > 25 ? 'dome' : 'house', true); return; }
    // 일손이 남으면 금속부터 늘린다
    const metalWant = 14 * k + Math.max(0, hands - 4) * (o.metalRush ?? 1);
    if (hands > 4 && (b.metal ?? 0) < metalWant && c.stock.metal < 1500) { if ((b.ore ?? 0) < 28 ? need('ore') : need('metal')) return; return; }
    if (room < 3 && (hands < 6 || (r.housingRatio ?? 9) < 0.7) && put(hasTech(s, 'dome') && size(c) > 25 ? 'dome' : 'house')) return;
    if ((r.comfortRatio ?? 9) < 1.2 && c.people > 8 && put('amenity')) return;
    const want: [ResourceId, number][] = [['ore', 0], ['metal', 14 * k], ['volatiles', 0], ['polymer', 7 * k], ['goods', sleepersOf(ship) ? 6 : 3], ['parts', 7 * k], ['rareOre', 0], ['precision', 3 * k], ...(size(c) > 25 ? [['alloy', 3 * k], ['carbon', 0], ['composite', 2 * k]] as [ResourceId, number][] : []), ...(size(c) > 45 && hasTech(s, 'frameFactory') ? [['frame', 2 * k]] as [ResourceId, number][] : [])];
    for (const [id, n] of want) { if (c.stock[id] >= r.caps[id] * 0.9 && n > 0) continue; if ((b[id] ?? 0) < n && need(id)) return; }
    for (const g of ['solid', 'liquid', 'gas'] as const) { const full = (Object.keys(c.stock) as ResourceId[]).some((id) => ['metal', 'polymer', 'alloy'].includes(id) && c.stock[id] >= r.caps[id] * 0.95); if (g === 'solid' && full && has('solidStore') < size(c) / 20 && put('solidStore')) return; }
    if (has('battery') < size(c) / 40 && put('battery')) return;
    if (has('medical') < 1 && c.people > 15 && put('medical')) return;
    if (has('disaster') < 1 && size(c) > 20 && put('disaster')) return;
    if (has('lab') < (o.labs ?? 0.2) * size(c) && put('lab')) return;
    // 티어 올리기
    for (const f of c.facilities) { const t = (f.tier ?? 1) + 1; if (t <= 3 && !f.broken && !f.demolishing && !tierProblem(s, f.type, t, c) && !orderUpgrade(s, c, f.id, t)) { note(`T${t}로`); return; } }
    if (sleepersOf(ship) > 0 || room < c.people * 0.4) { put(hasTech(s, 'dome') && size(c) > 25 ? 'dome' : 'house'); return; }
    put('lab');
  }
  function ferry(land: Colony) {
    for (const f of ship.facilities) if (f.broken) { orderRepair(s, ship, f.id); note('개척선 복구'); }
    for (const m of s.missions) if (m.kind === 'transport' && m.status === 'waiting') { for (const x of m.missing) note(`수송 못 함: ${x.replace(/ [\d,.]+.*/, '')}`); cancelMission(s, m.id); }
    if (s.missions.some((m) => m.kind === 'expedition')) { note('묶음 진행 중'); return; }
    const r = computeMonth(s, land), x = computeMonth(s, ship), room = r.housing - land.people;
    for (const m of s.missions) if (m.kind === 'thaw' && m.status === 'waiting') { note(`해동 못 함: ${m.missing.join(' ')}`); cancelMission(s, m.id); }
    const gift = Math.max(0, Math.min(150, Math.floor(land.stock.goods - land.people * 4 - 20)));
    if ((ship.stock.food < 60 || ship.stock.water < 40 || ship.stock.goods < 60 && gift >= 40) && (ship.people || sleepersOf(ship)) && !s.missions.some((m) => m.kind === 'transport' && m.colonyId === land.id) && land.stock.food > 300 && land.stock.propellant > 400) orderTransport(s, { from: land.id, to: ship.id, cargo: { ...emptyCargo(), goods: { food: 150, water: 100, ...(gift >= 10 ? { goods: gift } : {}) } }, shuttles: 1 });
    if (freeShuttles(s) && !s.missions.some((m) => m.kind === 'transport')) {
      const cargo = emptyCargo();
      cargo.people = Math.max(0, Math.min(ship.people - (sleepersOf(ship) ? 1 : 0), Math.floor(room), Math.floor(ship.stock.goods / 5)));
      if (land.people + cargo.people >= 3) { cargo.drones = Math.max(0, ship.drones.stored - 1); cargo.androids = Math.max(0, ship.androids.stored - 1); }
      for (const [id, v] of entries(ship.stock)) { if (['energy', 'fissionFuel', 'fusionFuel'].includes(id) && ship.people + sleepersOf(ship) > 0 || (id === 'propellant' && land.stock.propellant > 600)) continue; const n = Math.floor(Math.min(v - (id === 'propellant' ? 1500 : ['food', 'water', 'goods'].includes(id) ? (sleepersOf(ship) ? 200 : 60) : ['metal', 'parts', 'precision'].includes(id) && sleepersOf(ship) ? 220 : 30), r.caps[id] - land.stock[id], 400)); if (n >= 20) cargo.goods[id] = n; }
      if (cargoSlots(cargo) >= 10) { const e = orderTransport(s, { from: ship.id, to: land.id, cargo, shuttles: fleet(s) }); if (e) note(`수송 거절: ${e}`); }
    }
    const fuel = Math.floor(Math.min(400, land.stock.fissionFuel - 20));
    if (fuel >= 60 && ship.stock.fissionFuel < 600 && land.stock.propellant > 250) { const e = orderTransport(s, { from: land.id, to: ship.id, cargo: { ...emptyCargo(), goods: { fissionFuel: fuel } }, shuttles: 1 }); note(e ? `연료 못 보냄: ${e}` : '연료 보냄'); }
    if (sleepersOf(ship)) note(`해동 ${room <= ship.people + 1 ? '방 없음' : land.stock.food <= 200 ? '식량' : x.after.energy <= 60 ? '배 에너지' : '가능'} ${Math.floor(s.day / 3600)}`);
    if (sleepersOf(ship) && room > ship.people + 1 && land.stock.food > 200 && x.after.energy > 60 && !s.missions.some((m) => m.kind === 'thaw')) { const n = Math.min(5, Math.floor(room - ship.people), Math.max(1, Math.floor(x.housing + 5 - ship.people))) * 100, e = orderThaw(s, ship, n); if (e) note(`해동 거절 ${n} ${e}`); }
    if (ship.hull!.steps < (sleepersOf(ship) || ship.people ? 1 : 6) && (ship.hull!.steps || x.radiated - x.heatIn > 20) && !s.missions.some((m) => m.kind === 'dismantle')) { const e = orderDismantle(s, ship, ship.hull!.steps + 1); if (e) note(`해체: ${e}`); };
  }
  let done = 0;
  // 시작한 미션의 수. 기다리기만 하다 취소한 것은 세지 않는다. 되풀이 수송은 회차마다 센다
  const seen = new Set<string>(), begun: Record<string, number>[] = [], woken = { n: 0 };
  const tally = () => { for (const m of s.missions) { if (m.status === 'waiting') continue; const key = `${m.id}|${m.kind === 'transport' ? m.rounds : 0}`; if (seen.has(key)) continue; seen.add(key); const y = Math.floor(s.day / 360), row = begun[y] ??= {}; row[m.kind] = (row[m.kind] ?? 0) + 1; if (m.kind === 'thaw') woken.n += m.people; } };
  for (let day = 0; day < years * 360 && !s.over; day++) {
    if (day % 30 === 1) { const land = surfaceColony(s); if (land) { ferry(land); if (done !== land.id) done = land.id; for (let n = 0, was = -1; n < 4 && was !== s.missions.length; n++) { was = s.missions.length; manage(land); } for (const [type, id] of [['partsFactory', 'parts'], ['goodsFactory', 'goods'], ['precisionFab', 'precision'], ['polymerPlant', 'polymer']] as const) for (const f of land.facilities) if (f.type === type) setIdle(s, land, f.id, land.stock[id] > 700 || !!f.idle && land.stock[id] > 400); } }
    if (o.megas && day % 360 === 5) for (const d of MEGA.list) for (const c of hostsFor(s, d.id)) if (!megaProblem(s, d.id, c) && !s.megas.some((m) => !isDone(m))) startMega(s, d.id, c);
    for (const m of s.megas) if ((m.kind === 'ark' || m.kind === 'probe') && !m.star) { m.star = targetsFor(s, m.kind)[0]; m.load ??= { size: 1, asleep: false }; void megaMission; }
    tally(); advanceDay(s); tally(); o.onDay?.(s);
    if (s.day % 360 === 0) o.onYear?.(s, notes);
  }
  return { s, notes, begun, woken };
}
