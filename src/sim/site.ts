import { calc, type Body, type Surface, type TraceRow } from '../world';
import shipJson from '../data/ship.json';
import { RULES, clamp, entries, facilityDef } from './data';
import { environment, environmentRows, extractionEnergy, getWorld, hydroEnergy, lowGravity, placeProblem, surfaceOf, tileValue, buildFactor } from './world';
import type { Amounts, Colony, FacilityDef, GameState } from './types';

export type CellKind = 'cargo' | 'ext' | 'engine' | 'radiator' | 'tank' | 'shield' | 'strut';
/** 개척선 칸. first = 도착할 때 놓여 있는 시설, step = 해체 단계 */
export interface ShipCell { x: number; y: number; kind: CellKind; first: string; step: number }
const parse = (list: (number | string)[][]) => list.map(([x, y, kind, v]): ShipCell => ({ x, y, kind, first: typeof v === 'string' ? v : '', step: typeof v === 'number' ? v : 0 }) as ShipCell);
const ships = Object.fromEntries(Object.entries(shipJson as unknown as Record<string, (number | string)[][]>).map(([k, v]) => [k, parse(v)]));
export const shipCells = (departure: string): ShipCell[] => ships[departure];
export const shipSteps = (departure: string) => Math.max(...shipCells(departure).map((c) => c.step));
export function shipLeft(state: GameState, ship: Colony, kind?: CellKind) {
  return shipCells(state.departure).filter((c, i) => (!kind || c.kind === kind) && !ship.hull!.removed.includes(i)).length;
}

export const isShip = (c: Colony) => c.kind === 'ship';
/** 거점 종류(지표, 개척선)에 따라 달라지는 값을 한곳에서 읽는다 */
export interface Site {
  body: Body; surface: Surface | null; /** 생활·건설·유지비 배율 */ env: number; /** env의 근거 */ envRows: TraceRow[]; extraction: number; lowG: number;
  value(tile: number, metric: string, trace?: TraceRow[]): number;
  hydro(tile: number): number;
  problem(tile: number, def: FacilityDef): string | null;
  /** 건설비 배율. def를 주면 대형 구조물의 보정까지 넣는다 */
  factor(tile: number, trace?: TraceRow[], def?: FacilityDef): number;
  /** 거주 시설의 편의 배율 */
  comfort: number; /** 매달 저절로 식는 양 */ cooling: number; /** 방열소 효율 */ radiator: number; /** 폐열을 쌓는 곳 */ heatKey: string;
  /** 찬 포드 1단위의 매달 에너지 */
  podEnergy: number;
}
const surfaceMemo = new WeakMap<Surface, Site>();
export function surfaceSite(s: Surface): Site {
  let site = surfaceMemo.get(s);
  if (!site) {
    const b = s.body, near = b.flux >= 1 ? 1 : b.flux >= 0.3 ? 0.67 : b.flux >= 0.04 ? 0.33 : 0;
    surfaceMemo.set(s, site = {
      body: b, surface: s, env: environment(b), envRows: environmentRows(b), extraction: extractionEnergy(b), lowG: lowGravity(b),
      value: (tile, metric, trace) => tileValue(s, tile, metric, trace), hydro: (tile) => hydroEnergy(s, tile),
      problem: (tile, def) => placeProblem(s, tile, def), factor: (tile, trace, def) => buildFactor(s, tile, trace, def),
      comfort: 1, cooling: b.heat, radiator: b.atm === 'none' ? 1 : RULES.heat.radiatorInAir, heatKey: b.id,
      podEnergy: RULES.pods.perUnit * (1 + (near + (b.atm === 'none' ? 0 : b.atm === 'suit' ? 0.5 : 1)) / 2),
    });
  }
  return site;
}
const SHIP_ENV = 1.3; // 대기 없음 (5.14). 중력 보정은 거주 편의와 고테크 보너스가 대신한다
export function siteOf(state: GameState, colony: Colony): Site {
  if (!isShip(colony)) return surfaceSite(surfaceOf(state, colony.bodyId));
  const body = getWorld(state.world).system.bodies.find((b) => b.id === colony.bodyId)!, cells = shipCells(state.departure), removed = colony.hull!.removed;
  const solar = body.flux * RULES.ship.solar;
  return {
    body, surface: null, env: SHIP_ENV, envRows: [['대기 없음', '×', SHIP_ENV]], extraction: 1, lowG: 1 + RULES.environment.lowGravityBonus,
    value(_, metric, trace) { if (metric !== 'solar') return 1; trace?.push(['항성 거리', '', body.flux], ['우주용 보정', '×', RULES.ship.solar]); return solar; },
    hydro: () => 1,
    problem(tile, def) {
      const cell = cells[tile];
      if (!cell || removed.includes(tile)) return '없는 칸';
      if (cell.kind !== 'cargo' && cell.kind !== 'ext') return '항해기능부에는 지을 수 없음';
      return def.space ? null : '개척선에는 지을 수 없음';
    },
    factor(_, trace) { trace?.push(['대기 없음', '', SHIP_ENV]); return SHIP_ENV; },
    comfort: RULES.ship.comfort, cooling: (cells.length - removed.length) * RULES.ship.heatPerCell, radiator: 1, heatKey: 'ship', podEnergy: RULES.pods.perUnit,
  };
}
export const nameIn = (colony: Colony | null, type: string) => { const d = facilityDef(type); return colony && isShip(colony) ? d.space ?? d.name : d.name; };
export function costAt(site: Site, tile: number, def: FacilityDef): Amounts {
  const k = site.factor(tile, undefined, def);
  return Object.fromEntries(entries(def.cost).map(([r, v]) => [r, Math.round(v * k)]));
}

/** 지표에서 궤도까지의 Δv (km/s). 궤도 속도에 대기와 중력 손실을 더한다 */
export const liftSpeed = (b: Body) => 7.9 * b.gravity + (b.gravity > 0.3 ? 1.5 : 0.7) * (b.atm === 'none' ? 0.8 : 1);
/** 그 거점의 거점 기지와 이착륙장 타일 가운데 가장 높은 발사 효율 */
export function launchEfficiency(state: GameState, colony: Colony | null, trace?: TraceRow[]): number {
  if (!colony || isShip(colony)) return 1;
  const s = surfaceOf(state, colony.bodyId);
  let best = 0.1, at = -1;
  for (const f of colony.facilities) if (facilityDef(f.type).shuttles) { const v = calc(s, f.tile, 'launch') ?? 1; if (v > best) { best = v; at = f.tile; } }
  if (trace && at >= 0) calc(s, at, 'launch', trace);
  return best;
}
/** 셔틀 한 번에 드는 추진제 = (화물 + 선체) × Δv ÷ 분사 속도 × 규모 계수. 한쪽은 빈 채로 다닌다. */
export function tripParts(state: GameState, up: boolean, slots: number, pad: Colony | null) {
  const S = RULES.shuttle, body = getWorld(state.world).system.bodies.find((b) => b.id === state.bodyId)!;
  const lift = liftSpeed(body), land = body.atm === 'none' ? lift : lift * S.aerobrake, hull = S.capacity * S.hull;
  const efficiency = launchEfficiency(state, pad), k = S.scale / S.exhaust;
  const ups = (hull + (up ? slots : 0)) * lift / efficiency * k, downs = (hull + (up ? 0 : slots)) * land * k;
  return { hull, lift, land, efficiency, ups, downs, total: ups + downs };
}
export const tripPropellant = (state: GameState, up: boolean, slots: number, pad: Colony | null) => tripParts(state, up, slots, pad).total;
export const inRange = (range: number[], roll: number) => range[0] + (range[1] - range[0]) * clamp(roll, 0, 1);
