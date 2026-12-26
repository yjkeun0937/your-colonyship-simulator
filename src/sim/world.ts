import { ATM, calc, generateSurface, generateSystem, gravityBuild, isHabitable } from '../world/generator.js';
import type { Body, StarSystem, Surface, TraceRow } from '../world/generator.js';
import { RULES, clamp, entries } from './data';
import type { Amounts, Colony, FacilityDef, GameState, WorldOptions } from './types';

interface World { system: StarSystem; surfaces: Map<string, Surface> }
const worlds = new Map<string, World>();
/** 항성계는 저장하지 않고 옵션(seed)으로 다시 만든다 */
export function getWorld(options: WorldOptions): World {
  const key = JSON.stringify(options);
  let world = worlds.get(key);
  if (!world) worlds.set(key, world = { system: generateSystem(options.preset ? options : { ...options, hab: 'yes' }), surfaces: new Map() });
  return world;
}
export function surfaceOf(options: WorldOptions, bodyId: string): Surface {
  const world = getWorld(options);
  let s = world.surfaces.get(bodyId);
  if (!s) {
    const body = world.system.bodies.find((b) => b.id === bodyId);
    if (!body) throw new Error(`없는 천체: ${bodyId}`);
    world.surfaces.set(bodyId, s = generateSurface(body, world.system.star));
  }
  return s;
}
export const colonySurface = (state: GameState, colony: Colony) => surfaceOf(state.world, colony.bodyId);
/** 개척선이 머무는 곳: 거주 영역의 사람이 살 수 있는 행성 */
export function homeBody(options: WorldOptions): Body {
  const { bodies } = getWorld(options).system;
  const body = bodies.find((b) => b.inHz && b.cols && isHabitable(b)) ?? bodies.find((b) => b.cols && isHabitable(b));
  if (!body) throw new Error('사람이 살 수 있는 행성이 없음');
  return body;
}

/** 대기 등급 × 중력 보정 (5.14): 생활, 건설, 유지비에 함께 쓴다 */
export const environment = (b: Body) => ATM[b.atm].build * gravityBuild(b.gravity);
export const environmentRows = (b: Body): TraceRow[] => [[`대기 ${ATM[b.atm].name}`, '×', ATM[b.atm].build], [`중력 ${b.gravity} G`, '×', gravityBuild(b.gravity)]];
/** 1 G를 넘으면 채취에 드는 에너지가 늘어남 */
export const extractionEnergy = (b: Body) => 1 + RULES.environment.gravityExtractionMax * clamp((b.gravity - 1) / 0.5, 0, 1);
/** 낮은 중력에서 고테크 생산이 오르는 비율 */
export const lowGravity = (b: Body) => 1 + RULES.environment.lowGravityBonus * clamp(1 - b.gravity, 0, 1);

export function tileValue(s: Surface, tile: number, metric: string, trace?: TraceRow[]): number {
  if (metric === 'hydro') {
    const v = [1, 0.95, 0.85][s.relief[tile]] ?? 0;
    trace?.push([`기복 ${['평탄', '완만', '험준'][s.relief[tile]]}`, '', v]);
    return v;
  }
  return calc(s, tile, metric, trace) ?? 0;
}
/** 수경재배의 냉난방 에너지: −20~50℃를 벗어난 만큼 늘고 100℃ 벗어나면 +30% (5.9) */
export function hydroEnergy(s: Surface, tile: number) {
  const t = s.temp[tile];
  return 1 + 0.3 * clamp(Math.max(-20 - t, t - 50) / 100, 0, 1);
}

/** 지을 수 없으면 이유, 지을 수 있으면 null (7.6) */
export function placeProblem(s: Surface, tile: number, def: FacilityDef): string | null {
  if (def.place === 'ship') return '개척선에만 있는 시설';
  const wet = s.water[tile] === 1, { atm, gravity } = s.body;
  if (def.place === 'water' && !wet) return '물 타일에만 지을 수 있음';
  if (wet && def.place !== 'water' && def.place !== 'any') return '물 타일에는 지을 수 없음';
  if (def.place === 'breath' && atm !== 'breathable' && atm !== 'mask') return '호흡 가능·마스크 대기에서만 지을 수 있음';
  if (def.place === 'vacuum' && atm !== 'none') return '대기 없는 천체에서만 지을 수 있음';
  if ((def.place === 'breath' && def.housing || def.place === 'human') && gravity > 1.5) return '사람이 살 수 없는 중력(1.5 G 초과)';
  if (def.tile && tileValue(s, tile, def.tile) <= 0) {
    if (def.tile === 'geo') return '화산·간헐천·단층대에만 지을 수 있음';
    if (def.tile === 'fission') return '우라늄 광맥에만 지을 수 있음';
    if (def.tile === 'carbon') return 'C형 소행성 추락지에만 지을 수 있음';
    if (def.tile === 'farm') return '경작할 수 없는 땅';
    return '이 타일의 효율이 0';
  }
  return null;
}
/** 건설비 배율 = 지형 × 대기 등급 × 중력 */
export function buildFactor(s: Surface, tile: number, trace?: TraceRow[]): number {
  if (!s.water[tile]) return calc(s, tile, 'build', trace) ?? 1;
  const v = environment(s.body);
  trace?.push(['대기 등급 × 중력', '', v]);
  return v;
}
export function buildCost(s: Surface, tile: number, def: FacilityDef): Amounts {
  const k = buildFactor(s, tile);
  return Object.fromEntries(entries(def.cost).map(([r, v]) => [r, Math.round(v * k)]));
}

