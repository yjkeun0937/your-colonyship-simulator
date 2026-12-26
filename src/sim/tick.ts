import { RULES, resource } from './data';
import { computeMonth, type MonthReport } from './economy';
import { foresee } from './forecast';
import { missionsDay, orderThaw, settleGrowth, sleepersOf, startWaiting } from './missions';
import { beamOrder, sendBeams, startBeams } from './beam';
import { dropModifiers } from './effects';
import { starsMonth } from './stars';
import { eventsDay, eventsMonth } from './events';
import { researchMonth } from './research';
import { societyMonth } from './society';
import { siteOf } from './site';
import { addLog, binomial, fallStations } from './state';
import { aboard } from './transport';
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
  state.deaths += (r.starved + r.sick) * 100; state.society.dead += r.starved + r.sick;
  if (r.sick) colony.losses.push([state.day, r.sick]);
  settleGrowth(colony);
  if (colony.people < before) addLog(state, 'bad', `${r.starved >= r.sick ? '굶주림과 갈증으로' : '전염병으로'} 주민 ${(before - colony.people) * 100}명을 잃음`, colony.id);
  // 부족 알림: 시작될 때, 이어지면 6개월마다
  const now: Partial<Record<ResourceId, number>> = {};
  const lack: [ResourceId, number][] = [['food', r.life.food], ['water', r.life.water], ['goods', r.life.goods], ['energy', colony.people || r.podShort ? r.shortage.energy ?? 0 : 0]];
  for (const [id, v] of lack) {
    if (v <= 0) continue;
    const months = (colony.shortages[id] ?? 0) + 1;
    now[id] = months;
    if (months % RULES.economy.reminderMonths === 1) addLog(state, id === 'goods' ? 'warn' : 'bad', `${resource[id].name} 부족 ${Math.round(v * 100)}%`, colony.id, undefined, true);
  }
  colony.shortages = now;
  // 동면 포드: 노화와 정전 (8.6)
  let lost = 0;
  for (const f of colony.facilities) if (f.pods?.full) {
    const n = Math.min(f.pods.full, binomial(state, f.pods.full, RULES.pods.aging + RULES.pods.powerLoss * r.podShort));
    f.pods.full -= n; f.pods.empty += n; lost += n;
  }
  state.deaths += lost;
  if (lost && r.podShort > 0) addLog(state, 'bad', `포드에 보낼 에너지가 모자라 동면 인원 ${lost}명을 잃음`, colony.id, undefined, true);
  colony.history.push({ day: state.day, stock: { ...colony.stock }, people: colony.people });
  if (colony.history.length > 120) colony.history.shift();
  return r;
}
/** 1일 계산 뒤 지금 상태 그대로 다음 달을 미리 계산해 바닥날 자원을 알린다 (6.6) */
function forecast(state: GameState, colony: Colony) {
  const r = computeMonth(state, colony);
  const soon = LIFE.filter((id) => !colony.alerts[id]).filter((id) => (id === 'energy' ? r.shortage.energy ?? 0 : r.life[id as 'food' | 'water' | 'goods']) > 0);
  const fresh = soon.filter((id) => !colony.shortages[id] && !colony.forecast.includes(id));
  if (fresh.length) addLog(state, 'warn', `다음 달 부족 예고: ${fresh.map((id) => resource[id].name).join(', ')}`, colony.id, undefined, true);
  colony.forecast = soon;
}
/** 반복 해동 (8.6): 거주와 식량이 될 때만 매달 1일에 새로 건다 */
function thawAgain(state: GameState, c: Colony) {
  if (!c.autoThaw || state.missions.some((m) => m.kind === 'thaw' && m.colonyId === c.id && m.status === 'waiting')) return;
  const r = computeMonth(state, c), coming = state.missions.reduce((a, m) => a + (m.kind === 'thaw' && m.colonyId === c.id ? m.people / 100 : 0), 0);
  const left = monthsLeft(c.stock.food, r.after.food - c.stock.food), units = Math.min(c.autoThaw, Math.floor(r.housing - c.people - coming + 1e-9));
  if (units > 0 && !r.life.food && !r.life.water && (left === null || left > RULES.economy.warningMonths)) orderThaw(state, c, units * 100);
}
/** watch를 주면 매달 거점마다 계산 결과를 알려 준다 (앞날을 미리 돌려 볼 때) */
export function advanceDay(state: GameState, watch?: (c: Colony, r: MonthReport) => void) {
  if (state.over || state.arriving) return;
  state.day++;
  if (!watch && !state.options.calm) eventsDay(state);
  missionsDay(state);
  if (state.day % daysPerMonth !== 0) return;
  fallStations(state);
  dropModifiers(state);
  let labs = 0;
  const reports = new Map<number, MonthReport>();
  const heat: Record<string, number> = {};
  const cooling: Record<string, number> = { [state.bodyId]: 0 };
  startBeams(state);
  for (const c of beamOrder(state)) {
    const site = siteOf(state, c);
    cooling[site.heatKey] = site.cooling;
    c.launched = 0;
    if (c.abandoned) continue;
    const r = monthOf(state, c);
    if (r.beamOut) sendBeams(state, c, r.beamOut);
    reports.set(c.id, r); watch?.(c, r); labs += r.research;
    heat[site.heatKey] = (heat[site.heatKey] ?? 0) + r.heatIn - r.radiated;
  }
  for (const [id, v] of Object.entries(cooling)) state.heat[id] = Math.max(0, (state.heat[id] ?? 0) + (heat[id] ?? 0) - v);
  if (!watch && !state.options.calm) eventsMonth(state, reports);
  societyMonth(state, reports);
  researchMonth(state, labs);
  if (!watch) starsMonth(state);
  for (const c of state.colonies) if (!c.abandoned) { thawAgain(state, c); startWaiting(state, c.id); }
  if (!watch) { foresee(state); for (const c of state.colonies) if (!c.abandoned) forecast(state, c); }
  const alive = state.colonies.reduce((a, c) => a + c.people + sleepersOf(c), 0)
    + state.missions.reduce((a, m) => a + (m.kind === 'thaw' ? m.people : m.kind === 'transport' ? aboard(m).people + aboard(m).full : m.kind === 'expedition' ? m.party.people : 0), 0);
  if (alive === 0) { state.over = true; addLog(state, 'bad', '살아 있는 사람이 없음'); }
}
/** 지금 변화가 이어지면 몇 달 뒤 바닥나는지. 줄지 않으면 null */
export function monthsLeft(stock: number, net: number) { return net < -1e-6 ? stock / -net : null; }

