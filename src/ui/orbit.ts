import type { layout } from './scene';

/** 항성계 화면의 자리와 길 (13.7). 화면을 그리지 않는 계산만 둔다. 각은 공전 방향으로 늘어난다 */
type Plan = Pick<ReturnType<typeof layout>, 'placed'>;
export interface Dot { x: number; z: number }
/** from을 depart일에 떠나 to에 arrive일에 닿는 길. bent = 가던 길에서 틀었을 때의 앞길과 튼 날 */
export interface Leg { from: string; to: string; depart: number; arrive: number; bent?: Omit<Leg, 'bent'> & { day: number } }
const TURN = 2 * Math.PI;
export function placeAt(plan: Plan, mass: number, id: string, day: number): Dot {
  const { body, orbit } = plan.placed.get(id)!;
  // 위성의 실제 주기는 며칠이라 빠른 배속에서 눈으로 좇을 수 없다. 화면에서는 늦춰 돌린다
  if (body.kind === 'moon') { const home = placeAt(plan, mass, body.parent!, day), a = body.phase + TURN * day / (40 * orbit ** 0.8); return { x: home.x + Math.cos(a) * orbit, z: home.z - Math.sin(a) * orbit }; }
  const a = body.phase + TURN * day / (360 * Math.sqrt(body.au ** 3 / mass));
  return { x: Math.cos(a) * orbit, z: -Math.sin(a) * orbit };
}
const hub = (plan: Plan, id: string) => { const b = plan.placed.get(id)!.body; return b.kind === 'moon' ? b.parent! : id; };
/** 길 위의 자리를 주는 함수 (0 = 출발, 1 = 도착). 떠난 날의 출발 천체와 닿는 날의 도착 천체를 잇는다.
 *  같은 천체계 안의 길은 행성과 함께 움직인다. frozen = 공전을 멈춘 화면에서는 보이는 자리끼리 잇는다 */
export function pathOf(plan: Plan, mass: number, leg: Leg, day: number, frozen = false): (t: number) => Dot {
  const center = hub(plan, leg.from), local = center === hub(plan, leg.to), at = (id: string, when: number): Dot => { const p = placeAt(plan, mass, id, frozen ? day : when); if (!local) return p; const c = placeAt(plan, mass, center, frozen ? day : when); return { x: p.x - c.x, z: p.z - c.z }; };
  const now = local ? placeAt(plan, mass, center, day) : { x: 0, z: 0 }, old = leg.bent;
  let a = at(leg.from, leg.depart);
  if (old) { const p = pathOf(plan, mass, old, old.day, frozen)(shareOf(old, old.day)), c = local ? placeAt(plan, mass, center, frozen ? day : old.day) : now; a = { x: p.x - c.x, z: p.z - c.z }; }
  const b = at(leg.to, leg.arrive), ra = Math.hypot(a.x, a.z), rb = Math.hypot(b.x, b.z);
  const qb = rb < 1e-6 ? Math.atan2(-a.z, a.x) : Math.atan2(-b.z, b.x), qa = ra < 1e-6 ? qb : Math.atan2(-a.z, a.x);
  // 공전 방향으로 돈다. 바로 뒤에 있는 곳까지 한 바퀴를 돌지는 않는다
  let turn = ((qb - qa) % TURN + TURN) % TURN;
  if (turn > TURN - 0.35) turn -= TURN;
  return (t) => { const r = ra + (rb - ra) * (t * t * (3 - 2 * t)), q = qa + turn * t; return { x: now.x + Math.cos(q) * r, z: now.z - Math.sin(q) * r }; };
}
export const shareOf = (leg: { depart: number; arrive: number }, day: number) => Math.max(0, Math.min(1, (day - leg.depart) / Math.max(1e-9, leg.arrive - leg.depart)));
