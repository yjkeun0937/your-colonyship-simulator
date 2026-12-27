import { DENSITY_RATE, SWARM_RESOURCE, calc, giantOrbit, gravityBuild, type Body, type Surface, type TraceRow } from '../world';
import shipJson from '../data/ship.json';
import { RESOURCES, RULES, clamp, defOf, entries, facilityDef } from './data';
import { factor, fieldOf } from './effects';
import { environment, environmentRows, extractionEnergy, getWorld, hydroEnergy, lowGravity, placeProblem, surfaceOf, tileValue, buildFactor } from './world';
import type { Amounts, Colony, FacilityDef, GameState, Ship } from './types';

export type CellKind = 'cargo' | 'ext' | 'engine' | 'radiator' | 'tank' | 'shield' | 'strut';
/** 개척선 칸. first = 도착할 때 놓여 있는 시설, step = 해체 단계 */
export interface ShipCell { x: number; y: number; kind: CellKind; first: string; step: number }
const parse = (list: (number | string)[][]) => list.map(([x, y, kind, v]): ShipCell => ({ x, y, kind, first: typeof v === 'string' ? v : '', step: typeof v === 'number' ? v : 0 }) as ShipCell);
const ships = Object.fromEntries(Object.entries(shipJson as unknown as Record<string, (number | string)[][]>).map(([k, v]) => [k, parse(v)]));
export const shipCells = (departure: string): ShipCell[] => ships[departure];
/** 개척선의 지금 칸: 도착할 때의 칸 + 새로 붙인 골조 */
export const hullCells = (state: GameState, ship: Colony): ShipCell[] => (ship.hull!.added.length ? [...shipCells(state.departure), ...ship.hull!.added.map(([x, y]): ShipCell => ({ x, y, kind: 'ext', first: '', step: 0 }))] : shipCells(state.departure));
export const shipSteps = (departure: string) => Math.max(...shipCells(departure).map((c) => c.step));
export function shipLeft(state: GameState, ship: Colony, kind?: CellKind) {
  return hullCells(state, ship).filter((c, i) => (!kind || c.kind === kind) && !ship.hull!.removed.includes(i) && !ship.hull!.broken?.includes(i)).length;
}

export const isShip = (c: Colony) => c.kind === 'ship';
/** 개척선과 우주 거점. 우주 모듈을 짓고 배가 정박한다 */
export const inSpace = (c: Pick<Colony, 'kind'>) => c.kind !== 'surface';

// ───────────────────────── 우주 거점의 칸 (4.5)
export const cellCount = (rings: number) => 1 + 3 * rings * (rings + 1);
/** 가운데에서 몇 번째 고리의 칸인지 */
export const ringOf = (tile: number) => (tile ? Math.ceil((Math.sqrt(12 * tile + 9) - 3) / 6 - 1e-9) : 0);
const STEPS = [[-1, 1], [-1, 0], [0, -1], [1, -1], [1, 0], [0, 1]];
/** 고리마다 이어서 번호를 매긴 칸의 자리. 확장해도 안쪽 칸의 번호는 그대로다 */
export function orbitCells(rings: number): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [], put = (q: number, r: number) => out.push({ x: q + (r - Math.abs(r) % 2) / 2, y: r });
  put(0, 0);
  for (let k = 1; k <= rings; k++) { let q = k, r = 0; for (const [dq, dr] of STEPS) for (let i = 0; i < k; i++) { put(q, r); q += dq; r += dr; } }
  return out;
}
/** 우주 거대 거주구 (4.5): 가운데 저중력 19칸, 회전하는 고리 78칸, 돌출부 3칸 */
export const HABITAT = { core: 19, ring: 97, cells: 100, rings: 8 };
let habitatMemo: { x: number; y: number }[] | null = null;
export function habitatCells() {
  if (!habitatMemo) { const all = orbitCells(HABITAT.rings), edge = cellCount(7); habitatMemo = [...all.slice(0, HABITAT.core), ...all.slice(cellCount(5), edge), ...[7, 23, 39].map((k) => all[edge + k])]; }
  return habitatMemo;
}
type Station = Pick<Colony, 'habitat' | 'rings'>;
export const cellsOf = (c: Station | null) => (c?.habitat ? habitatCells() : orbitCells(c?.rings ?? 1));
export const ringAt = (c: Station | null, tile: number) => (!c?.habitat || tile < HABITAT.core ? ringOf(tile) : tile < 55 ? 6 : tile < HABITAT.ring ? 7 : 8);
/** 태양광과 방열 모듈을 지을 수 있는 가장 바깥 칸 */
export const edgeAt = (c: Station | null, tile: number) => (c?.habitat ? tile >= 55 : ringOf(tile) === (c?.rings ?? 1));
export const spinAt = (c: Station | null, tile: number) => (c?.habitat ? tile >= HABITAT.core : spins(c?.rings ?? 1, tile));
/** 최외곽 고리의 회전 중력. 7칸일 때는 중력이 없다 */
export const spins = (rings: number, tile: number) => rings >= 2 && ringOf(tile) === rings;
/** 거점 종류(지표, 개척선)에 따라 달라지는 값을 한곳에서 읽는다 */
export interface Site {
  body: Body; surface: Surface | null; /** 생활·건설·유지비 배율 */ env: number; /** env 가운데 중력의 몫 */ gravity: number; /** env의 근거 */ envRows: TraceRow[]; extraction: number; /** 저중력 생산 보정 */ lowG(tile: number): number;
  value(tile: number, metric: string, trace?: TraceRow[]): number;
  hydro(tile: number): number;
  problem(tile: number, def: FacilityDef): string | null;
  /** 건설비 배율. def를 주면 대형 구조물의 보정까지 넣는다 */
  factor(tile: number, trace?: TraceRow[], def?: FacilityDef): number;
  /** 거주 시설의 편의 배율 */
  comfort(tile: number): number; /** 매달 저절로 식는 양 */ cooling: number; /** 방열소 효율. 우주의 방열 모듈은 지표보다 많이 내보낸다 */ radiator(tile: number): number; /** 폐열을 쌓는 곳 */ heatKey: string;
  /** 찬 포드 1단위의 매달 에너지 */
  podEnergy: number;
}
const surfaceMemo = new WeakMap<Surface, Site>();
export function surfaceSite(s: Surface): Site {
  let site = surfaceMemo.get(s);
  if (!site) {
    const b = s.body, near = b.flux >= 1 ? 1 : b.flux >= 0.3 ? 0.67 : b.flux >= 0.04 ? 0.33 : 0;
    surfaceMemo.set(s, site = {
      body: b, surface: s, env: environment(b), gravity: gravityBuild(b.gravity), envRows: environmentRows(b), extraction: extractionEnergy(b), lowG: () => lowGravity(b),
      value: (tile, metric, trace) => tileValue(s, tile, metric, trace), hydro: (tile) => hydroEnergy(s, tile),
      problem: (tile, def) => placeProblem(s, tile, def), factor: (tile, trace, def) => buildFactor(s, tile, trace, def),
      comfort: () => 1, cooling: b.heat, radiator: () => (b.atm === 'none' ? 1 : RULES.heat.radiatorInAir), heatKey: b.id,
      podEnergy: RULES.pods.perUnit * (1 + (near + (b.atm === 'none' ? 0 : b.atm === 'suit' ? 0.5 : 1)) / 2),
    });
  }
  return site;
}
const SHIP_ENV = 1.3; // 대기 없음 (5.14). 중력 보정은 거주 편의와 고테크 보너스가 대신한다
const LOW_G = 1 + RULES.environment.lowGravityBonus;
/** 우주 거점의 자리. 아직 세우지 않은 거점은 고리 1개로 본다 */
export function orbitSite(state: GameState, bodyId: string, rings: number, heatKey: string): Site {
  const body = getWorld(state.world).system.bodies.find((b) => b.id === bodyId)!, edge = (tile: number) => ringOf(tile) === rings;
  return {
    body, surface: null, env: SHIP_ENV, gravity: 1, envRows: [['대기 없음', '×', SHIP_ENV]], extraction: 1, lowG: (tile) => (spins(rings, tile) ? 1 : LOW_G),
    value(tile, metric, trace) {
      if (metric === 'solar') { trace?.push(['항성 거리', '', body.flux], ['우주용 보정', '×', RULES.ship.solar]); if (!edge(tile)) trace?.push(['안쪽 칸이라 가려짐', '×', 0]); return edge(tile) ? body.flux * RULES.ship.solar : 0; }
      if (body.type !== 'gas' || metric !== 'volatile' && metric !== 'fusion') return 1;
      const base = giantOrbit(body)[metric], rich = state.explored[bodyId].found.some((f) => f.kind === 'rich' && f.metric === metric);
      trace?.push([`${body.giant ?? '가스 행성'} 대기`, '', base]); if (rich) trace?.push(['특이 광상', '×', RULES.explore.finds.richBonus]);
      return base * (rich ? RULES.explore.finds.richBonus : 1);
    },
    hydro: () => 1,
    problem(tile, def) {
      if (ringOf(tile) > rings) return '없는 칸';
      if (def.place === 'gas' && body.type !== 'gas') return '가스 행성 궤도의 우주 거점에만 지을 수 있음';
      if (!def.space) return '우주에는 지을 수 없음';
      if (def.cools && !state.megas.some((m) => m.kind === 'elevator' && m.body === bodyId && m.finished !== undefined)) return '우주 엘리베이터가 있는 천체의 궤도에만 지을 수 있음';
      return (def.tile === 'solar' || def.radiates) && !edge(tile) ? '가장 바깥 칸에만 지을 수 있음' : null;
    },
    factor(_, trace) { trace?.push(['대기 없음', '', SHIP_ENV]); return SHIP_ENV; },
    comfort: (tile) => (spins(rings, tile) ? 1 : RULES.ship.comfort), cooling: cellCount(rings) * RULES.space.station.cooling, radiator: (tile) => (edge(tile) ? RULES.heat.radiatorInSpace : 0), heatKey, podEnergy: RULES.pods.perUnit,
  };
}
/** 거대 거주구는 환경 불이익이 없고 고리 전체에 중력이 있다 */
function habitatSite(state: GameState, c: Colony): Site {
  const base = orbitSite(state, c.bodyId, HABITAT.rings, `o${c.id}`);
  return {
    ...base, env: 1, envRows: [], lowG: (tile) => (spinAt(c, tile) || tile < 0 ? 1 : LOW_G),
    value(tile, metric, trace) { if (metric !== 'solar') return base.value(tile, metric, trace); trace?.push(['항성 거리', '', base.body.flux], ['우주용 보정', '×', RULES.ship.solar]); if (!edgeAt(c, tile)) trace?.push(['안쪽 칸이라 가려짐', '×', 0]); return edgeAt(c, tile) ? base.body.flux * RULES.ship.solar : 0; },
    problem(tile, def) {
      if (tile >= HABITAT.cells) return '없는 칸';
      if (!def.space) return '우주에는 지을 수 없음';
      if (def.place === 'gas' && base.body.type !== 'gas') return '가스 행성 궤도의 우주 거점에만 지을 수 있음';
      return (def.tile === 'solar' || def.radiates) && !edgeAt(c, tile) ? '가장 바깥 칸에만 지을 수 있음' : null;
    },
    factor: () => 1, comfort: (tile) => (spinAt(c, tile) ? 1 : RULES.ship.comfort), cooling: HABITAT.cells * RULES.space.station.cooling, radiator: (tile) => (edgeAt(c, tile) ? RULES.heat.radiatorInSpace : 0),
  };
}
/** 그 행성의 열을 궤도에서 식히는 엘리베이터 열 배출 모듈 (9.4) */
const pipes = (state: GameState, body: string) => (state.megas.length ? state.colonies.reduce((a, c) => a + (c.bodyId !== body || c.abandoned || c.kind !== 'orbit' ? 0 : c.facilities.reduce((n, f) => n + (f.idle || f.demolishing || f.broken ? 0 : defOf(f).cools ?? 0), 0)), 0) : 0);
export function siteOf(state: GameState, colony: Colony): Site {
  if (colony.habitat) return habitatSite(state, colony);
  if (colony.kind === 'orbit') return orbitSite(state, colony.bodyId, colony.rings!, `o${colony.id}`);
  if (!isShip(colony)) { const s = surfaceSite(surfaceOf(state, colony.bodyId)), more = pipes(state, colony.bodyId); return more ? { ...s, cooling: s.cooling + more } : s; }
  const body = getWorld(state.world).system.bodies.find((b) => b.id === colony.bodyId)!, cells = hullCells(state, colony), removed = colony.hull!.removed;
  const solar = body.flux * RULES.ship.solar;
  return {
    body, surface: null, env: SHIP_ENV, gravity: 1, envRows: [['대기 없음', '×', SHIP_ENV]], extraction: 1, lowG: () => LOW_G,
    value(_, metric, trace) { if (metric !== 'solar') return 1; trace?.push(['항성 거리', '', body.flux], ['우주용 보정', '×', RULES.ship.solar]); return solar; },
    hydro: () => 1,
    problem(tile, def) {
      const cell = cells[tile];
      if (!cell || removed.includes(tile)) return '없는 칸';
      if (cell.kind !== 'cargo' && cell.kind !== 'ext') return '항해기능부에는 지을 수 없음';
      return def.place === 'gas' ? '가스 행성 궤도의 우주 거점에만 지을 수 있음' : def.space ? null : '개척선에는 지을 수 없음';
    },
    factor(_, trace) { trace?.push(['대기 없음', '', SHIP_ENV]); return SHIP_ENV; },
    comfort: () => RULES.ship.comfort, cooling: (cells.length - removed.length) * RULES.ship.heatPerCell, radiator: () => RULES.heat.radiatorInSpace, heatKey: 'ship', podEnergy: RULES.pods.perUnit,
  };
}
const caught = new Map<string, FacilityDef>();
/** 그 천체에서의 시설 값. 미행성 포획 시설은 소행성의 미행성이 자원과 양을 정한다 (5.1) */
export function defAt(def: FacilityDef, body: Body, c?: Colony | null): FacilityDef {
  const hull = c?.hull, k = hull?.power ?? 1;
  if (hull && k !== 1 && def.place === 'ship' && def.category === '에너지') { const by = (a: Amounts) => Object.fromEntries(entries(a).map(([r, v]) => [r, v * k])) as Amounts; return { ...def, outputs: by(def.outputs), inputs: by(def.inputs), heat: (def.heat ?? 0) * k }; }
  if (hull?.room && def.id === 'control') return { ...def, housing: def.housing! + hull.room };
  if (!def.capture || !body.swarm) return def;
  const key = `${def.name}|${body.swarm.density}|${body.swarm.trait}`, old = caught.get(key), id = RESOURCES.find((r) => r.name === SWARM_RESOURCE[body.swarm!.trait])!.id;
  if (old) return old;
  const out = { ...def, outputs: { [id]: def.capture * DENSITY_RATE[body.swarm.density] } };
  caught.set(key, out);
  return out;
}
export const nameIn = (colony: Pick<Colony, 'kind'> | null, x: string | { type: string; tier?: number }) => { const d = typeof x === 'string' ? facilityDef(x) : defOf(x); return colony && inSpace(colony) ? d.space ?? d.name : d.name; };
/** 그 자리의 건설비. 시공 표준화 연구와 모디파이어도 넣는다 */
export const costFactor = (state: GameState, type: string) => factor(state, `cost.${fieldOf(type)}`) * factor(state, 'cost.all');
export function costAt(state: GameState, site: Site, tile: number, def: FacilityDef): Amounts {
  const k = site.factor(tile, undefined, def) * costFactor(state, def.id);
  return Object.fromEntries(entries(def.cost).map(([r, v]) => [r, Math.round(v * k)]));
}

/** 골조 확장 (4.5): 우주 거점은 고리 하나, 개척선은 화물탑재부 가장자리 두 칸 */
export function framePlan(c: Colony) {
  const F = RULES.space.station, H = RULES.space.hullFrame, ship = isShip(c), cells = ship ? H.cells : 6 * (c.rings! + 1), k = (ship ? 1 : cells) * SHIP_ENV;
  return { cells, cost: Object.fromEntries(entries(ship ? H.cost : F.frame).map(([r, v]) => [r, Math.round(v * k)])) as Amounts, days: ship ? H.days : cells * F.frameDays, crew: ship ? H.crew : F.crew };
}
/** 개척선에서 골조를 더 붙일 자리: 화물탑재부에 맞닿은 빈 자리 가운데 이웃이 많은 곳부터 */
export function nextHullCells(state: GameState, ship: Colony): [number, number][] {
  const cells = hullCells(state, ship), key = (x: number, y: number) => `${x},${y}`, all = new Map(cells.map((c) => [key(c.x, c.y), c])), out: [number, number][] = [];
  const around = (x: number, y: number) => { const o = Math.abs(y) % 2; return [[x + 1, y], [x - 1, y], [x + o, y - 1], [x + o - 1, y - 1], [x + o, y + 1], [x + o - 1, y + 1]]; };
  for (let n = 0; n < RULES.space.hullFrame.cells; n++) {
    let best: [number, number] | null = null, score = 0;
    for (const c of all.values()) if (c.kind === 'cargo' || c.kind === 'ext') for (const [x, y] of around(c.x, c.y)) {
      if (all.has(key(x, y))) continue;
      const near = around(x, y).map(([a, b]) => all.get(key(a, b))).filter((d) => d), good = near.filter((d) => d!.kind === 'cargo' || d!.kind === 'ext').length, v = good === near.length ? good - Math.abs(y) / 100 : 0;
      if (v > score) { score = v; best = [x, y]; }
    }
    if (!best) break;
    out.push(best); all.set(key(...best), { x: best[0], y: best[1], kind: 'ext', first: '', step: 0 });
  }
  return out;
}

// ───────────────────────── 궤도로 오르내리기와 배가 대는 곳
/** 지표에서 궤도까지의 Δv (km/s). 궤도 속도에 대기와 중력 손실을 더한다 */
export const liftSpeed = (b: Body) => 7.9 * b.gravity + (b.gravity > 0.3 ? 1.5 : 0.7) * (b.atm === 'none' ? 0.8 : 1);
export const landSpeed = (b: Body) => liftSpeed(b) * (b.atm === 'none' ? 1 : RULES.shuttle.aerobrake);
export const isLowG = (b: Body) => b.gravity <= RULES.space.lowGravity;
const bodyAt = (state: GameState, id: string) => getWorld(state.world).system.bodies.find((b) => b.id === id)!;
/** 그 거점의 거점 기지와 이착륙장 타일 가운데 가장 높은 발사 효율 */
export function launchEfficiency(state: GameState, colony: Colony | null, trace?: TraceRow[]): number {
  if (!colony || inSpace(colony)) return 1;
  const s = surfaceOf(state, colony.bodyId);
  let best = 0.1, at = -1;
  for (const f of colony.facilities) if (facilityDef(f.type).shuttles) { const v = calc(s, f.tile, 'launch') ?? 1; if (v > best) { best = v; at = f.tile; } }
  if (trace && at >= 0) calc(s, at, 'launch', trace);
  return best;
}
/** 셔틀이 가는 방향: 올라가기, 내려가기, 같은 궤도의 거점 사이 */
export type Way = 'up' | 'down' | 'level';
export const wayOf = (from: Colony | null, to: Colony | null): Way => (from && inSpace(from) ? (to && inSpace(to) ? 'level' : 'down') : 'up');
/** 같은 천체계에 우주 관제소가 돌고 있으면 떠나는 미션의 추진제가 줄어든다 (4.4) */
export function controlFactor(state: GameState, bodyId: string): number {
  return (1 - Math.max(0, ...hubFacilities(state, bodyId, 'spaceControl').map((f) => RULES.tiers.control[(f.tier ?? 1) - 1]))) * factor(state, 'fuel');
}
/** 그 천체가 든 천체계의 중심 */
export const hubOf = (state: GameState, id: string) => { const b = bodyAt(state, id); return b.kind === 'moon' ? b.parent! : b.id; };
/** 같은 천체계에서 돌고 있는 그 종류의 시설 */
export function hubFacilities(state: GameState, bodyId: string, type: string) {
  const here = hubOf(state, bodyId);
  return state.colonies.flatMap((c) => (c.abandoned || hubOf(state, c.bodyId) !== here ? [] : c.facilities.filter((f) => f.type === type && !f.idle && !f.demolishing && !f.broken)));
}
/** 셔틀 한 번에 드는 추진제 = (화물 + 선체) × Δv ÷ 분사 속도 × 규모 계수. 한쪽은 빈 채로 다닌다. */
export function tripParts(state: GameState, bodyId: string, way: Way, slots: number, pad: Colony | null) {
  const S = RULES.shuttle, body = bodyAt(state, bodyId), level = way === 'level', up = way !== 'down';
  const lift = level ? RULES.space.levelSpeed : liftSpeed(body), land = level ? lift : landSpeed(body), hull = S.capacity * S.hull;
  const efficiency = level ? 1 : launchEfficiency(state, pad), save = controlFactor(state, bodyId) * factor(state, 'fuel.lift'), k = S.scale / S.exhaust * save;
  const ups = (hull + (up ? slots : 0)) * lift / efficiency * k, downs = (hull + (up ? 0 : slots)) * land * k;
  return { hull, lift, land, efficiency, save, ups, downs, total: ups + downs };
}
/** 배가 대는 곳 (4.3). ground = 저중력 지표에 직접 착륙, shuttle = 지표까지 셔틀로 이어짐, dock = 정박하는 거점 */
export interface Port { body: Body; ground: boolean; shuttle: boolean; dock: number | null }
export const stationAt = (state: GameState, bodyId: string) => state.colonies.find((c) => inSpace(c) && !c.abandoned && !c.habitat && c.bodyId === bodyId);
/** 그 천체의 지표나 궤도로 가는 배가 대는 곳. 고중력 천체의 지표는 궤도 거점이 있어야 한다 */
export function portAt(state: GameState, bodyId: string, where: 'surface' | 'orbit', colony: Colony | null): Port | null {
  const body = bodyAt(state, bodyId), dock = colony && !colony.abandoned ? colony.id : null;
  if (where === 'orbit') return { body, ground: false, shuttle: false, dock };
  if (isLowG(body)) return { body, ground: true, shuttle: false, dock };
  const station = stationAt(state, bodyId);
  return station ? { body, ground: false, shuttle: true, dock: station.id } : null;
}
export const portOf = (state: GameState, c: Colony) => portAt(state, c.bodyId, inSpace(c) ? 'orbit' : 'surface', c);
export const tierOf = (ship: Ship) => RULES.cargoShip.tiers[ship.tier - 1];
export const inRange = (range: number[], roll: number) => range[0] + (range[1] - range[0]) * clamp(roll, 0, 1);
