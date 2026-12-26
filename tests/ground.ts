import { emptyStock, entries, facilityDef } from '../src/sim/data';
import { settleLabor } from '../src/sim/missions';
import { surfaceSite } from '../src/sim/site';
import { foundColony, makeFacility, newGame, recommendSite } from '../src/sim/state';
import { surfaceOf } from '../src/sim/world';
import type { GameState, WorldOptions } from '../src/sim/types';

/** 머무는 천체를 모두 지상 조사한 것으로 한다. 숨은 지반 때문에 공사가 늦어지지 않는다 */
export function surveyAll(state: GameState): GameState {
  const e = state.explored[state.bodyId];
  e.tiles = Array.from({ length: surfaceOf(state, state.bodyId).N }, (_, i) => i);
  return state;
}
/** 지표 거점의 경제와 공사만 보기 위한 상태: 거점 하나에 기본 시설, 자원, 사람이 갖춰져 있고 개척선은 없다 */
export function ground(options: WorldOptions): GameState {
  const state = surveyAll(newGame(options, undefined, undefined, false, { calm: true })), tile = recommendSite(state), s = surfaceOf(state, state.bodyId), site = surfaceSite(s);
  state.colonies = [];
  const c = foundColony(state, tile, facilityDef('base').cost);
  c.stock = emptyStock();
  for (const [r, v] of entries({ energy: 100, metal: 4000, polymer: 3000, parts: 2000, precision: 400, goods: 750, food: 750, water: 1750, volatiles: 1000, propellant: 2000 })) c.stock[r] = v;
  c.people = 5; c.drones.stored = 10; c.androids.stored = 4;
  for (const type of ['solar', 'solar', 'solidStore', 'sleep']) {
    const def = facilityDef(type), seen = new Set([tile]);
    let edge = [tile], place = -1;
    while (place < 0) {
      edge = edge.flatMap((x) => [0, 1, 2, 3, 4, 5].map((k) => s.ring[x * 6 + k])).filter((j) => j >= 0 && !seen.has(j) && !!seen.add(j));
      const free = edge.filter((j) => !c.facilities.some((f) => f.tile === j) && !site.problem(j, def));
      if (free.length) place = free.reduce((a, b) => (def.tile && site.value(b, def.tile) > site.value(a, def.tile) ? b : a));
    }
    c.facilities.push(makeFacility(state, type, place, def.cost));
  }
  settleLabor(state, c);
  return state;
}
