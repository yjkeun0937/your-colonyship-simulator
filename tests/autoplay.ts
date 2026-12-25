import { RULES, facilityDef } from '../src/sim/data';
import { computeMonth } from '../src/sim/economy';
import { orderBuild, orderThaw, setIdle, setMachines, spareLabor, tileProblem } from '../src/sim/missions';
import { newGame } from '../src/sim/state';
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
const OPENING = ['house', 'mine', 'smelter', 'smelter', 'waterPump', 'farm', 'partsFactory', 'mine', 'smelter', 'volatileWell', 'polymerPlant', 'smelter', 'goodsFactory'];
/** 처음에는 정한 순서대로, 그 뒤에는 가장 모자란 것을 짓는 단순한 진행. 막히는 곳이 없는지 보는 데 쓴다. */
export function autoplay(options: WorldOptions, years: number, onYear?: (s: GameState) => void) {
  const state = newGame(options), colony = state.colonies[0];
  const pending = () => state.missions.filter((m) => m.kind === 'build');
  const build = (type: string) => { const tile = bestTile(state, colony, type); if (tile >= 0) orderBuild(state, colony, tile, type); };
  let step = 0;
  for (let day = 0; day < years * 360; day++) {
    if (day % 30 === 1) {
      const r = computeMonth(state, colony);
      const sum = (key: 'housing') => r[key] + pending().reduce((a, m) => a + (m.kind === 'build' ? facilityDef(m.type)[key] ?? 0 : 0), 0);
      // 모든 시설이 다 돌 때의 월 수지 (짓고 있는 것 포함)
      const net = (id: ResourceId) => {
        let v = (RULES.people.consume as Partial<Record<ResourceId, number>>)[id] ?? 0;
        v *= -(colony.people + 3);
        for (const f of colony.facilities) { const d = facilityDef(f.type), x = r.results.get(f.id); v += (d.outputs[id] ?? 0) * (x?.tiles[id] ?? 1) - (x?.need[id] ?? 0); }
        for (const m of pending()) if (m.kind === 'build') { const d = facilityDef(m.type); v += (d.outputs[id] ?? 0) - (d.inputs[id] ?? 0); }
        return v;
      };
      if (!pending().some((m) => m.status === 'waiting') && pending().length < 3) {
        if (step < OPENING.length) build(OPENING[step++]);
        else if (net('energy') < 5) build('solar');
        else if (net('food') < 2) build('farm');
        else if (net('water') < 2) build('waterPump');
        else if (net('ore') < 0) build('mine');
        else if (net('metal') < 12) build('smelter');
        else if (net('volatiles') < 0) build('volatileWell');
        else if (net('polymer') < 6) build('polymerPlant');
        else if (net('goods') < 0) build('goodsFactory');
        else if (net('parts') < 5) build('partsFactory');
        else if (sum('housing') < colony.people + 3) build('house');
        else build('smelter');
      }
      // 금속을 쓰는 공장은 비축이 넉넉하면 쉬게 한다
      for (const [type, id, enough] of [['partsFactory', 'parts', 600], ['goodsFactory', 'goods', 600]] as const) {
        for (const f of colony.facilities) if (f.type === type) setIdle(state, colony, f.id, colony.stock[id] > enough);
      }
      const spare = spareLabor(state, colony), room = Math.floor(r.housing - colony.people), hungry = net('food') < 1 || net('water') < 1;
      if (spare.human < 3 && room > 0 && !hungry && state.sleepers > 0 && !state.missions.some((m) => m.kind === 'thaw')) orderThaw(state, colony, Math.min(5, room) * 100);
      // 유지비가 비싼 기계는 사람이 모자랄 때만 켠다
      const people = Math.min(colony.people, r.labor.need + 2);
      setMachines(state, colony, 'drones', Math.max(0, r.labor.need + 2 - people));
      setMachines(state, colony, 'androids', 0);
    }
    advanceDay(state);
    if (state.day % 360 === 0) onYear?.(state);
  }
  return state;
}
