import type { Body, StarSystem } from '../world';
import { RULES } from './data';

/** 천체 사이의 이동 시간과 추진제 (4.3, 4.4). 공전 위상과 발사 창은 무시한다 */
const T = RULES.travel, X = RULES.explore;
/** 같은 천체계인지: 행성과 그 위성들. 네임드 소행성은 하나하나가 따로다 */
export const hubOf = (b: Body) => (b.kind === 'moon' ? b.parent! : b.id);
export const bodyIn = (sys: StarSystem, id: string) => sys.bodies.find((b) => b.id === id)!;
/** 소형 화물선의 편도 기간. 호만 전이의 거리 거듭제곱을 줄여 가장 먼 궤도가 약 10년이 되게 한다 */
export function shipDays(sys: StarSystem, a: Body, b: Body): number {
  if (hubOf(a) === hubOf(b)) return T.sameSystemDays;
  return Math.round(360 * 0.5 * ((a.au + b.au) / 2) ** T.power / Math.sqrt(sys.star.mass)) + T.sameSystemDays;
}
export const probeDays = (sys: StarSystem, a: Body, b: Body) => Math.ceil(shipDays(sys, a, b) * T.probe);
/** 낮은 궤도의 속도 (km/s) */
const orbitSpeed = (b: Body) => 7.9 * Math.sqrt(b.gravity * b.radius);
const ESCAPE = Math.SQRT2 - 1;
/** 원 궤도 r1(속도 v1)에서 r2로 옮겨 타는 Δv */
function hohmann(v1: number, r1: number, r2: number): number {
  const a = r2 / r1;
  return Math.abs(v1 * (Math.sqrt(2 * a / (1 + a)) - 1)) + Math.abs(v1 / Math.sqrt(a) * (1 - Math.sqrt(2 / (1 + a))));
}
/** 구간별 Δv. land를 주면 그 천체에 내리는 Δv를 더한다 */
export function legsOf(sys: StarSystem, a: Body, b: Body, land = 0, rise = 0): [string, number][] {
  const out: [string, number][] = rise ? [[`${a.name}에서 떠오르기`, rise]] : [], hub = (x: Body) => bodyIn(sys, hubOf(x));
  if (a.id !== b.id) {
    if (hubOf(a) === hubOf(b)) {
      const p = hub(a), at = (x: Body) => (x.kind === 'moon' ? x.dist! : 1), low = Math.min(at(a), at(b)), high = Math.max(at(a), at(b));
      out.push([`${p.name} 둘레 이동`, hohmann(orbitSpeed(p) / Math.sqrt(low), low, high) + [a, b].reduce((s, x) => s + (x.kind === 'moon' ? ESCAPE * orbitSpeed(x) : 0), 0)]);
    } else {
      const free = (x: Body) => ESCAPE * orbitSpeed(x) + (x.kind === 'moon' ? ESCAPE * orbitSpeed(hub(x)) / Math.sqrt(x.dist!) : 0);
      out.push([`${a.name} 궤도를 벗어나기`, free(a)], ['천체계 사이 이동', hohmann(29.8 * Math.sqrt(sys.star.mass / a.au), a.au, b.au)], [`${b.name} 궤도에 들어가기`, free(b)]);
    }
  }
  if (land) out.push([`${b.name}에 내리기`, land]);
  return out;
}
/** 탐사선 추진제: 10칸짜리 배와 같은 식 (4.3) */
export function probeFuel(legs: [string, number][], save = 1) {
  const mass = X.probeSlots * (1 + RULES.shuttle.hull), speed = legs.reduce((a, [, v]) => a + v, 0);
  return { mass, speed, amount: Math.ceil(mass * speed / X.probeExhaust * RULES.shuttle.scale * save) };
}
