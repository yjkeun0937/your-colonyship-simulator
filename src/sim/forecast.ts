import { RULES, entries, resource } from './data';
import { computeMonth, type MonthReport } from './economy';
import { isShip } from './site';
import { voyageDays } from './ships';
import { addLog } from './state';
import { advanceDay } from './tick';
import type { Alert, Colony, GameState, ResourceId } from './types';

const F = RULES.forecast, DAYS = RULES.time.daysPerMonth;
/** 그달에 모자란 생활 자원, 기계 유지비, 동력로 연료와 모자란 양 (6.6) */
function lacking(c: Colony, r: MonthReport): [ResourceId, number][] {
  const out = new Map<ResourceId, number>(), short = (id: ResourceId) => r.missing[id] ?? 0;
  for (const id of ['food', 'water', 'goods'] as const) if (r.life[id] > 0) out.set(id, short(id));
  if ((c.people || r.podShort) && r.blackout > RULES.economy.shortageNotice) out.set('energy', short('energy'));
  for (const [ok, use] of [[r.upkeep.drone, RULES.drones.consume], [r.upkeep.android, RULES.androids.consume]] as const) {
    if (ok < 1 - RULES.economy.shortageNotice) for (const id of Object.keys(use) as ResourceId[]) if (id !== 'energy' && r.shortage[id]) out.set(id, short(id));
  }
  if (isShip(c)) for (const id of ['fissionFuel', 'fusionFuel'] as const) if (r.shortage[id]) out.set(id, short(id));
  return [...out];
}
export interface Shortfall { colonyId: number; name: string; resource: ResourceId; day: number; amount: number }
/** 지금 상태를 복사해 그대로 앞날을 돌려 보고 바닥날 자원을 모은다 */
export function lookAhead(state: GameState, months: number, until?: (s: GameState) => boolean): { shortfalls: Shortfall[]; state: GameState; day: number | null } {
  const s: GameState = structuredClone({ ...state, log: [], colonies: state.colonies.map((c) => ({ ...c, history: [] })) });
  const found = new Map<string, Shortfall>();
  let done: number | null = null, left = months * DAYS;
  for (let i = 0; i < 40000 && left > 0; i++) {
    advanceDay(s, (c, r) => {
      for (const [id, amount] of lacking(c, r)) {
        const key = `${c.id}|${id}`, x = found.get(key);
        if (x) x.amount += amount; else found.set(key, { colonyId: c.id, name: c.name, resource: id, day: s.day, amount });
      }
    });
    if (until && done === null) { if (until(s)) done = s.day; } else left--;
  }
  return { shortfalls: [...found.values()], state: s, day: done };
}
/** 줄고 있는 자원이나 진행 중인 미션이 있을 때만 앞날을 돌려 본다 */
function worthLooking(state: GameState) {
  if (state.missions.some((m) => m.status === 'active' && m.kind === 'expedition')) return true;
  return state.colonies.some((c) => {
    if (c.abandoned) return false;
    // 이미 알린 것만 남아 있으면 석 달에 한 번만 다시 본다
    if (Object.keys(c.alerts).length && Math.round(state.day / DAYS) % 3 === 0) return true;
    const r = computeMonth(state, c);
    const ids: ResourceId[] = ['food', 'water', 'goods', 'energy', 'metal', 'parts', 'polymer', 'precision', ...(isShip(c) ? ['fissionFuel', 'fusionFuel'] as const : [])];
    return ids.some((id) => { if (c.alerts[id]) return false; const net = r.after[id] - c.stock[id]; return net < -0.05 && c.stock[id] / -net < F.months + 1; }) || r.life.food + r.life.water + r.life.goods > 0 && !Object.keys(c.alerts).length;
  });
}
/** 다른 거점에서 보충이 닿는 데 걸리는 가장 짧은 날 */
export const supplyDays = (state: GameState, c: Colony) => Math.min(...state.colonies.filter((x) => x !== c && !x.abandoned).map((x) => (x.bodyId === c.bodyId ? RULES.shuttle.days : voyageDays(state, 1, x.bodyId, c.bodyId))), 3600);
/** 부족이 확실해지면 바로 알린다. 한 번 알린 것은 풀리거나 다시 알릴 날이 될 때까지 조용히 둔다 */
export function foresee(state: GameState) {
  if (!worthLooking(state)) {
    if (Math.round(state.day / DAYS) % 3 === 0) for (const c of state.colonies) c.alerts = {};
    return;
  }
  const found = lookAhead(state, F.months + F.margin).shortfalls;
  for (const c of state.colonies) {
    if (c.abandoned) continue;
    const next: Partial<Record<ResourceId, Alert>> = {}, news: string[] = [];
    for (const x of found) {
      if (x.colonyId !== c.id) continue;
      const old = c.alerts[x.resource], leaveBy = x.day - supplyDays(state, c);
      const again = old?.state === 'later' && state.day >= old.leaveBy - F.remindDays;
      next[x.resource] = { day: x.day, amount: Math.ceil(x.amount), leaveBy, state: again || !old ? 'new' : old.state };
      if ((!old || again) && !c.shortages[x.resource]) news.push(`${resource[x.resource].name} ${Math.max(1, Math.round((x.day - state.day) / DAYS))}개월 뒤`);
    }
    c.alerts = next;
    if (news.length) addLog(state, 'warn', `${c.name} 부족 예보: ${news.join(', ')}`, c.id, undefined, 'lack');
  }
}
/** 예보에서 앞으로 모자랄 양. 보충 미션을 미리 채우는 데 쓴다 */
export const alertGoods = (c: Colony) => Object.fromEntries(entries(Object.fromEntries(Object.entries(c.alerts).map(([k, a]) => [k, a!.amount]))).filter(([r]) => r !== 'energy').map(([r, v]) => [r, Math.max(1, Math.ceil(v))]));
