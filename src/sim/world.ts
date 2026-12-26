import { ATM, calc, generateSurface, generateSystem, gravityBuild, isHabitable, isHidden } from '../world';
import type { Body, StarSystem, Surface, TraceRow } from '../world';
import { RULES, clamp, entries } from './data';
import type { Amounts, Colony, Explored, FacilityDef, GameState, WorldOptions } from './types';

interface World { system: StarSystem; surfaces: Map<string, Surface> }
const worlds = new Map<string, World>();
/** 항성계는 저장하지 않고 옵션(seed)으로 다시 만든다 */
export function getWorld(options: WorldOptions): World {
  const key = JSON.stringify(options);
  let world = worlds.get(key);
  if (!world) worlds.set(key, world = { system: generateSystem(options), surfaces: new Map() });
  return world;
}
/** seed로 만든 그대로의 표면. 숨은 지형까지 들어 있으므로 화면과 계획에는 surfaceOf를 쓴다 */
export function rawSurface(options: WorldOptions, bodyId: string): Surface {
  const world = getWorld(options);
  let s = world.surfaces.get(bodyId);
  if (!s) {
    const body = world.system.bodies.find((b) => b.id === bodyId);
    if (!body) throw new Error(`없는 천체: ${bodyId}`);
    world.surfaces.set(bodyId, s = generateSurface(body, world.system.star));
  }
  return s;
}
const seen = new WeakMap<Explored, { tiles: number[]; found: Explored['found']; s: Surface }>();
/** 지금 아는 표면: 조사하지 않은 칸의 지하 특이 지형은 빼고, 발견 레이어(5.13)를 덮는다. 시설이 있는 칸은 늘 조사된 칸이라 계산에도 그대로 쓴다 */
export function surfaceOf(state: GameState, bodyId: string): Surface {
  const e = state.explored[bodyId], old = seen.get(e);
  if (old && old.tiles === e.tiles && old.found === e.found) return old.s;
  const raw = rawSurface(state.world, bodyId), known = new Uint8Array(raw.N), s: Surface = { ...raw, feature: [...raw.feature] };
  for (const i of e.tiles) known[i] = 1;
  if (e.found.length) { s.bonus = raw.bonus.slice(); s.research = raw.research.slice(); }
  for (const f of e.found) {
    if (f.kind === 'rich') s.rich = { [f.metric!]: RULES.explore.finds.richBonus };
    f.tiles?.forEach((t, k) => {
      if (f.kind === 'life') { s.life = t; s.research[t] = f.bonus![k]; }
      else { s.feature[t] = f.kind === 'vein' ? 'uranium' : f.kind as 'aquifer' | 'cavern'; s.bonus[t] = f.bonus![k]; s.research[t] = f.kind === 'cavern' ? 0.15 : 0; }
    });
  }
  for (let i = 0; i < s.N; i++) if (!known[i] && isHidden(s.feature[i])) s.feature[i] = null;
  seen.set(e, { tiles: e.tiles, found: e.found, s });
  return s;
}
export const colonySurface = (state: GameState, colony: Colony) => surfaceOf(state, colony.bodyId);
/** 머무르기를 추천하는 천체: 거주 영역의 사람이 살 수 있는 행성부터 */
export function homeBody(options: WorldOptions): Body {
  const { bodies } = getWorld(options).system;
  const land = bodies.filter((b) => b.cols && b.kind !== 'asteroid'), planets = land.filter((b) => b.kind === 'planet');
  return land.find((b) => b.inHz && isHabitable(b)) ?? land.find(isHabitable) ?? planets.find((b) => b.gravity <= 1.5) ?? land[0];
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
  if (def.place === 'ship' || def.place === 'space') return '우주에만 있는 시설';
  if (def.place === 'asteroid' && s.body.kind !== 'asteroid') return '소행성에만 지을 수 있음';
  if (s.cover[tile] === 'lavaSea') return '용암 바다에는 지을 수 없음';
  const wet = s.water[tile] === 1, { atm, gravity } = s.body;
  if (s.waterKind[tile] === 'open' && def.id !== 'waterPump') return '드러난 바다에는 수자원 채취소만 지을 수 있음';
  if (def.place === 'water' && !wet) return '물 타일에만 지을 수 있음';
  if (wet && def.place !== 'water' && def.place !== 'any') return '물 타일에는 지을 수 없음';
  if (def.place === 'breath' && atm !== 'breathable' && atm !== 'mask') return '호흡 가능·마스크 대기에서만 지을 수 있음';
  if (def.place === 'gas') return '가스 행성 궤도의 우주 거점에만 지을 수 있음';
  if (def.place === 'lowg' && gravity > RULES.space.lowGravity) return `중력 ${RULES.space.lowGravity} G 이하인 천체와 우주에만 지을 수 있음`;
  if (def.place === 'vacuum' && atm !== 'none') return '대기 없는 천체에서만 지을 수 있음';
  if ((def.place === 'breath' && def.housing || def.place === 'human') && gravity > 1.5) return '사람이 살 수 없는 중력(1.5 G 초과)';
  if (def.tile && tileValue(s, tile, def.tile) <= 0) {
    if (def.tile === 'geo') return '화산·간헐천·단층대에만 지을 수 있음';
    if (def.tile === 'fission') return '우라늄 광맥과 소행성에만 지을 수 있음';
    if (def.tile === 'carbon') return '소행성과 C형 소행성 추락지에만 지을 수 있음';
    if (def.tile === 'farm') return '경작할 수 없는 땅';
    return '이 타일의 효율이 0';
  }
  return null;
}
/** 건설비 배율 = 지형 × 대기 등급 × 중력 */
export function buildFactor(s: Surface, tile: number, trace?: TraceRow[], def?: FacilityDef): number {
  if (!s.water[tile]) {
    const v = calc(s, tile, 'build', trace) ?? 1, k = def && def.crew >= 2 && s.feature[tile] === 'fault' ? 1 + RULES.explore.ground.fault : 1;
    if (k > 1) trace?.push(['단층대 위의 대형 구조물', '×', k]);
    return v * k;
  }
  const v = environment(s.body);
  trace?.push(['대기 등급 × 중력', '', v]);
  return v;
}
export function buildCost(s: Surface, tile: number, def: FacilityDef): Amounts {
  const k = buildFactor(s, tile, undefined, def);
  return Object.fromEntries(entries(def.cost).map(([r, v]) => [r, Math.round(v * k)]));
}

export const starOf = (state: { world: WorldOptions }) => getWorld(state.world).system.star;
/** 별의 활동이 센 정도. −1에서 1 (11.2 항성 활동 주기) */
export function cycleOf(state: { world: WorldOptions; day: number }, day = state.day) { return Math.sin(2 * Math.PI * (day / 360 / (RULES.events.cycle as unknown as Record<string, number>)[starOf(state).cls] + (Number(state.world.seed ?? 7) % 97) / 97)); }
