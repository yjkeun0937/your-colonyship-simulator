import type { Body } from '../world';
import { RULES, clamp, defOf, facilityDef } from './data';
import { computeMonth } from './economy';
import { factor } from './effects';
import { running } from './labor';
import { colonyOf } from './missions';
import { hasTech } from './research';
import { liftSpeed } from './site';
import { hubOf } from './travel';
import { getWorld, surfaceOf } from './world';
import type { Amounts, Beam, Colony, Facility, GameState } from './types';

/** 에너지 전송과 다이슨 스웜 (9.5~9.7) */
const B = RULES.beam, W = RULES.swarm, YEAR = RULES.time.daysPerMonth * RULES.time.monthsPerYear;
export const linksOf = (c: Colony) => c.facilities.filter((f) => running(f) && defOf(f).beam);
/** 전송소의 가장 높은 티어. 없으면 0 */
export const linkTier = (c: Colony) => Math.max(0, ...linksOf(c).map((f) => f.tier ?? 1));
export const linkRoom = (c: Colony) => linksOf(c).reduce((a, f) => a + defOf(f).beam!, 0);
/** 보내고 받는 양을 합쳐 쓰고 있는 전송 용량 */
export const linkUsed = (state: GameState, c: Colony, except?: Beam) => state.beams.reduce((a, b) => a + (b !== except && (b.from === c.id || b.to === c.id) ? b.amount : 0), 0);
const bodyAt = (state: GameState, id: string) => getWorld(state.world).system.bodies.find((b) => b.id === id)!;
/** 별에서 본 자리 (AU). 위성은 행성의 자리로 본다 */
function placeOf(state: GameState, id: string, day: number) {
  const { system } = getWorld(state.world), b = bodyAt(state, id), hub: Body = bodyAt(state, hubOf(b)), a = hub.phase + 2 * Math.PI * day / (YEAR * Math.sqrt(hub.au ** 3 / system.star.mass));
  return { hub: hub.id, au: hub.au, x: Math.cos(a) * hub.au, y: Math.sin(a) * hub.au };
}
/** 전송 거리. 같은 천체계면 0, from이 null이면 별 둘레의 스웜 */
export function beamDistance(state: GameState, from: number | null, to: number, day = Math.floor(state.day / YEAR) * YEAR): number {
  const b = placeOf(state, colonyOf(state, to).bodyId, day);
  if (from === null) return b.au;
  const a = placeOf(state, colonyOf(state, from).bodyId, day);
  return a.hub === b.hub ? 0 : Math.max(1e-3, Math.hypot(a.x - b.x, a.y - b.y));
}
/** 낮은 쪽 티어로 센다. 거리에 따라 직선으로 줄어든다 (9.6) */
export function beamEfficiency(state: GameState, from: number | null, to: number): number {
  const tier = Math.min(from === null ? 3 : linkTier(colonyOf(state, from)), linkTier(colonyOf(state, to))), d = beamDistance(state, from, to);
  if (!tier) return 0;
  const fall = B.perAu[tier - 1];
  return d === 0 ? B.base[tier - 1] : fall === null ? 0 : Math.max(0, B.base[tier - 1] - fall * d);
}
/** 거리 때문에 받지 못하는지까지 살핀다 */
export function beamProblem(state: GameState, from: number | null, to: number): string | null {
  if (from === to) return '같은 거점';
  const a = from === null ? null : colonyOf(state, from), b = colonyOf(state, to);
  if (a ? !linkTier(a) : !state.swarm) return a ? `${a.name}에 에너지 전송소가 없음` : '다이슨 스웜이 없음';
  if (!linkTier(b)) return `${b.name}에 에너지 전송소가 없음`;
  if (state.beams.some((x) => x.from === from && x.to === to)) return '이미 전송하고 있음';
  const seen = new Set<number>(), goes = (id: number): boolean => id === from || !seen.has(id) && !!seen.add(id) && state.beams.some((x) => x.from === id && goes(x.to));
  if (from !== null && goes(to)) return '서로 돌려보내는 전송은 만들 수 없음';
  return beamEfficiency(state, from, to) > 0 ? null : '전송 티어에 비해 거리가 너무 멂';
}
export const swarmPower = (state: GameState) => state.swarm * W.energy * factor(state, 'swarm');
/** 새 전송에 넣을 수 있는 가장 큰 양 */
export function beamMost(state: GameState, from: number | null, to: number, own?: Beam): number {
  const b = colonyOf(state, to), room = linkRoom(b) - linkUsed(state, b, own), a = from === null ? null : colonyOf(state, from);
  return Math.max(0, Math.floor(Math.min(room, a ? linkRoom(a) - linkUsed(state, a, own) : swarmPower(state) - state.beams.reduce((v, x) => v + (x.from === null && x !== own ? x.amount : 0), 0))));
}
export function orderBeam(state: GameState, from: number | null, to: number, amount: number): string | null {
  const why = beamProblem(state, from, to), n = Math.min(amount, beamMost(state, from, to));
  if (why) return why;
  if (n < 1) return '남은 전송 용량이 없음';
  state.beams.push({ id: state.nextId++, from, to, amount: n, eff: beamEfficiency(state, from, to), sent: 0, got: 0 });
  previewBeams(state);
  return null;
}
export function setBeam(state: GameState, id: number, amount: number) {
  const b = state.beams.find((x) => x.id === id);
  if (!b) return;
  b.amount = clamp(Math.round(amount), 0, beamMost(state, b.from, b.to, b));
  if (!b.amount) state.beams = state.beams.filter((x) => x !== b);
  previewBeams(state);
}
/** 전송소가 멈췄거나 거점이 없어진 전송은 쉰다 */
const alive = (state: GameState, b: Beam) => b.eff > 0 && [b.from, b.to].every((id) => id === null || state.colonies.some((c) => c.id === id && !c.abandoned && linkTier(c)));
/** 그 거점이 이번 달에 보낼 양 */
export const beamPlan = (state: GameState, c: Colony) => Math.min(linkRoom(c), state.beams.reduce((a, b) => a + (b.from === c.id && alive(state, b) ? b.amount : 0), 0));
/** 보내는 거점이 받는 거점보다 먼저 오게 줄을 세운다 */
export function beamOrder(state: GameState): Colony[] {
  if (!state.beams.length) return state.colonies;
  const out: Colony[] = [], put = (c: Colony) => { if (out.includes(c)) return; for (const b of state.beams) if (b.to === c.id && b.from !== null) { const a = state.colonies.find((x) => x.id === b.from); if (a) put(a); } out.push(c); };
  for (const c of state.colonies) put(c);
  return out;
}
/** 달을 시작할 때 스웜이 보내는 에너지를 정한다 */
export function startBeams(state: GameState) {
  if (state.day % YEAR === 0) for (const b of state.beams) b.eff = [b.from, b.to].every((id) => id === null || state.colonies.some((c) => c.id === id)) ? beamEfficiency(state, b.from, b.to) : 0;
  state.beams = state.beams.filter((b) => [b.from, b.to].every((id) => id === null || state.colonies.some((c) => c.id === id && !c.abandoned)));
  for (const c of state.colonies) c.beamIn = 0;
  let left = swarmPower(state);
  for (const b of state.beams) { b.sent = b.got = 0; if (b.from === null && alive(state, b)) { b.sent = Math.min(left, b.amount); left -= b.sent; arrive(state, b); } }
}
function arrive(state: GameState, b: Beam) { b.got = b.sent * b.eff; const c = colonyOf(state, b.to); c.beamIn = (c.beamIn ?? 0) + b.got; }
/** 거점의 달 계산이 끝난 뒤, 실제로 보낸 양을 전송마다 나눈다. 손실은 보내는 쪽의 폐열이다 */
export function sendBeams(state: GameState, c: Colony, sent: number) {
  const list = state.beams.filter((b) => b.from === c.id && alive(state, b)), all = list.reduce((a, b) => a + b.amount, 0);
  for (const b of list) { b.sent = all ? sent * b.amount / all : 0; arrive(state, b); }
}
export const beamLoss = (state: GameState, c: Colony, sent: number) => { const list = state.beams.filter((b) => b.from === c.id && alive(state, b)), all = list.reduce((a, b) => a + b.amount, 0); return all ? list.reduce((a, b) => a + sent * b.amount / all * (1 - b.eff), 0) : 0; };
/** 전송을 바꾼 뒤 화면에 보일 다음 달 양을 미리 센다 */
export function previewBeams(state: GameState) {
  startBeams(state);
  if (state.beams.length) for (const c of beamOrder(state)) if (!c.abandoned && state.beams.some((b) => b.from === c.id)) sendBeams(state, c, computeMonth(state, c).beamOut);
}

// ───────────────────────── 스웜 발사 (9.7)
/** 구획 하나를 올리는 에너지: 항성과의 거리, 천체의 중력, 발사대의 위도와 고도로 보정한다 */
export function swarmEnergy(state: GameState, c: Colony, f: Pick<Facility, 'tile' | 'tier'>) {
  const D = RULES.space.driver, s = surfaceOf(state, c.bodyId), hub = bodyAt(state, hubOf(s.body));
  const rows: [string, '' | '×', number][] = [['기준', '', W.launch], [`항성까지 ${hub.au.toFixed(2)} AU`, '×', 1 + W.perAu * hub.au], ['천체 중력', '×', 1 + W.perLift * liftSpeed(s.body)], ['위도', '×', 1 - D.equator * Math.cos(s.lat[Math.floor(f.tile / s.w)])], ['고도', '×', s.elev[f.tile] >= 2 ? 1 - D.high : 1], ['발사대 티어', '×', RULES.tiers.launchEnergy[(f.tier ?? 1) - 1]]];
  return { value: rows.reduce((a, r) => (r[1] ? a * r[2] : r[2]), 1), rows };
}
export const batchOf = (f: Pick<Facility, 'tier'>) => W.batch * RULES.tiers.swarm[(f.tier ?? 1) - 1];
export function launchCost(state: GameState, c: Colony, facilityId: number, batch: number): Amounts {
  const f = c.facilities.find((x) => x.id === facilityId);
  return f ? { swarm: batch, energy: Math.ceil(swarmEnergy(state, c, f).value * batch) } : { swarm: batch };
}
export const canSwarm = (state: GameState) => hasTech(state, 'swarmLauncher') && !!facilityDef('swarmLauncher');
