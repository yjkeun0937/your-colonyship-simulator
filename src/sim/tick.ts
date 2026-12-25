import { RULES, resource } from './data';
import { computeMonth } from './economy';
import { missionsDay, settleGrowth, startWaiting } from './missions';
import { addLog } from './state';
import { getWorld } from './world';
import type { Colony, GameState, ResourceId } from './types';

const { daysPerMonth, monthsPerYear } = RULES.time;
export function dateOf(state: GameState, day = state.day) {
  const months = Math.floor(day / daysPerMonth);
  return { year: state.startYear + Math.floor(months / monthsPerYear), month: months % monthsPerYear + 1, day: day % daysPerMonth + 1 };
}
const LIFE: ResourceId[] = ['food', 'water', 'goods', 'energy'];

function monthOf(state: GameState, colony: Colony) {
  const r = computeMonth(state, colony);
  colony.stock = r.after;
  colony.upkeep = r.upkeep;
  colony.wasteHeat = r.wasteHeat;
  const before = colony.people;
  colony.peopleGrowth += r.growth.people;
  colony.drones.growth += r.growth.drones;
  colony.androids.growth += r.growth.androids;
  settleGrowth(state, colony);
  if (colony.people < before) addLog(state, 'bad', `굶주림과 갈증으로 주민 ${(before - colony.people) * 100}명을 잃음`, colony.id);
  // 부족 알림: 시작될 때, 이어지면 6개월마다
  const now: Partial<Record<ResourceId, number>> = {};
  const lack: [ResourceId, number][] = [['food', r.life.food], ['water', r.life.water], ['goods', r.life.goods], ['energy', r.shortage.energy ?? 0]];
  for (const [id, v] of lack) {
    if (v <= 0) continue;
    const months = (colony.shortages[id] ?? 0) + 1;
    now[id] = months;
    if (months % RULES.economy.reminderMonths === 1) addLog(state, id === 'goods' ? 'warn' : 'bad', `${resource[id].name} 부족 ${Math.round(v * 100)}%`, colony.id);
  }
  colony.shortages = now;
  colony.history.push({ day: state.day, stock: { ...colony.stock }, people: colony.people });
  if (colony.history.length > 120) colony.history.shift();
  return r;
}
/** 1일 계산 뒤 지금 상태 그대로 다음 달을 미리 계산해 바닥날 자원을 알린다 (6.6) */
function forecast(state: GameState, colony: Colony) {
  const r = computeMonth(state, colony);
  const soon = LIFE.filter((id) => (id === 'energy' ? r.shortage.energy ?? 0 : r.life[id as 'food' | 'water' | 'goods']) > 0);
  const fresh = soon.filter((id) => !colony.shortages[id] && !colony.forecast.includes(id));
  if (fresh.length) addLog(state, 'warn', `다음 달 부족 예고: ${fresh.map((id) => resource[id].name).join(', ')}`, colony.id);
  colony.forecast = soon;
}
export function advanceDay(state: GameState) {
  if (state.over) return;
  state.day++;
  missionsDay(state);
  if (state.day % daysPerMonth !== 0) return;
  const heat: Record<string, number> = {};
  for (const c of state.colonies) {
    const r = monthOf(state, c);
    heat[c.bodyId] = (heat[c.bodyId] ?? 0) + r.heatIn - r.radiated;
  }
  for (const [id, v] of Object.entries(heat)) {
    const body = getWorld(state.world).system.bodies.find((b) => b.id === id)!;
    state.heat[id] = Math.max(0, (state.heat[id] ?? 0) + v - body.heat);
  }
  for (const c of state.colonies) { startWaiting(state, c.id); forecast(state, c); }
  const alive = state.sleepers + state.colonies.reduce((a, c) => a + c.people, 0) + state.missions.reduce((a, m) => a + (m.kind === 'thaw' ? m.people : 0), 0);
  if (alive === 0) { state.over = true; addLog(state, 'bad', '살아 있는 사람이 없음'); }
}
/** 지금 변화가 이어지면 몇 달 뒤 바닥나는지. 줄지 않으면 null */
export function monthsLeft(stock: number, net: number) { return net < -1e-6 ? stock / -net : null; }

