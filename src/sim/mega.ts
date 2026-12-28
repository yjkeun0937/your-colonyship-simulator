import { MEGA, RULES, TECHS, clamp, emptyStock, entries, megaDef, scale, type MegaStage } from './data';
import { addModifier, factor } from './effects';
import { bodyOf } from './explore';
import { noCrew, running } from './labor';
import { colonyOf, reserveOf, sleepersOf, startWaiting, tileTaken } from './missions';
import { has } from './research';
import { inSpace, isShip, siteOf } from './site';
import { axesOf, meanMorale, milestone, remember, startMorale, systemOf, AXIS, type Row } from './society';
import { computeMonth } from './economy';
import { charted, EARTH, sendFar, starName } from './stars';
import { addLog, makeFacility } from './state';
import { addGoods, surfaceColony } from './transport';
import { surfaceOf } from './world';
import type { Amounts, Colony, GameState, Mega, MegaId, MegaMission } from './types';

/** 거대 미션 (3.5, 12.5). 단계마다 별개의 건설 미션이고 자재는 건설 사이트가 따로 모은다 */
const G = RULES.mega, L = RULES.elevator, DAYS = RULES.time.daysPerMonth, YEAR = DAYS * RULES.time.monthsPerYear;
export const megaOf = (state: GameState, id: number) => state.megas.find((m) => m.id === id)!;
/** 지금 하고 있는 단계. 다 끝났으면 null */
export const stageNow = (m: Mega): MegaStage | null => (m.step === 0 ? MEGA.prep : megaDef(m.kind).stages[m.step - 1] ?? null);
export const isDone = (m: Mega) => !stageNow(m);
/** 그 구조물에서 끝낸 단계 수(사이트 준비는 빼고). 없으면 0 */
export const builtSteps = (state: GameState, kind: MegaId, body?: string) => Math.max(0, ...state.megas.filter((m) => m.kind === kind && (!body || m.body === body)).map((m) => m.step - 1));
export const finished = (state: GameState, kind: MegaId, body?: string) => builtSteps(state, kind, body) >= megaDef(kind).stages.length;
export const megaTechs = (kind: MegaId) => TECHS.filter((t) => t.mega?.includes(kind));
/** 그 단계에 드는 자재. 새 개척선은 고른 화물이 더해진다 */
export function stageCost(state: GameState, m: Pick<Mega, 'kind' | 'body' | 'load'>, step: number): Amounts {
  const def = megaDef(m.kind), s = step === 0 ? MEGA.prep : def.stages[step - 1];
  if (!s) return {};
  const k = factor(state, 'cost.all') * (m.kind === 'elevator' && step ? 0.3 + 0.7 * bodyOf(state, m.body).gravity : 1), out = Object.fromEntries(entries(s.cost).map(([r, v]) => [r, Math.round(v * k)])) as Amounts;
  if (m.kind === 'ark' && step === 5) for (const [r, v] of entries(MEGA.ark.cargo)) out[r] = (out[r] ?? 0) + v * MEGA.ark.sizes[m.load?.size ?? 0].k;
  return out;
}
export const siteNeed = (state: GameState, m: Mega): Amounts => stageCost(state, m, m.step);
export const siteLack = (state: GameState, m: Mega): Amounts => Object.fromEntries(entries(siteNeed(state, m)).map(([r, v]) => [r, Math.max(0, v - (m.stock[r] ?? 0))]).filter(([, v]) => (v as number) > 1e-6));
export const siteShare = (state: GameState, m: Mega) => { const need = entries(siteNeed(state, m)), all = need.reduce((a, [, v]) => a + v, 0); return all ? need.reduce((a, [r, v]) => a + Math.min(v, m.stock[r] ?? 0), 0) / all : 1; };
/** 기간의 배율: 우주 엘리베이터가 있는 천체계의 궤도 거대 미션은 짧아진다 */
export const stageFactor = (state: GameState, m: Mega) => (m.kind !== 'supercomputer' && m.kind !== 'elevator' && state.megas.some((x) => x.kind === 'elevator' && isDone(x) && systemOf(state, x.body) === systemOf(state, m.body)) ? L.orbitWork : 1);
export const megaDays = (state: GameState, x: MegaMission) => { const m = megaOf(state, x.mega); return stageNow(m)!.months * DAYS * stageFactor(state, m); };
export const megaName = (state: GameState, m: Mega) => { const d = megaDef(m.kind), n = state.megas.filter((x) => x.kind === m.kind && x.id <= m.id).length; return d.many ? `${d.name} ${n}호` : d.name; };

// ───────────────────────── 착수
/** 앵커를 놓을 적도 타일: 적도에서 가까운 빈 육지 */
export function anchorTile(state: GameState, body: string): number | null {
  const c = surfaceColony(state, body);
  if (!c) return null;
  const s = surfaceOf(state, body), mid = (s.h - 1) / 2, reach = Math.max(1, Math.round(s.h / 12));
  const free = s.land.filter((i) => Math.abs(Math.floor(i / s.w) - mid) <= reach && s.cover[i] !== 'lavaSea' && !tileTaken(state, c, i) && !state.megas.some((m) => m.tile === i && m.body === body && !m.facility));
  return free.length ? free.reduce((a, b) => (Math.abs(Math.floor(b / s.w) - mid) < Math.abs(Math.floor(a / s.w) - mid) ? b : a)) : null;
}
function freeTile(state: GameState, c: Colony): number | null {
  if (!inSpace(c)) { const s = surfaceOf(state, c.bodyId), mine = new Set(c.facilities.map((f) => f.tile)); for (const i of [...mine].flatMap((t) => [0, 1, 2, 3, 4, 5].map((k) => s.ring[t * 6 + k]))) if (i >= 0 && !s.water[i] && s.cover[i] !== 'lavaSea' && !tileTaken(state, c, i)) return i; return null; }
  const { problem } = siteOf(state, c), def = { place: 'land', space: '-', tile: null } as never;
  for (let i = 0; i < 400; i++) if (!tileTaken(state, c, i) && !problem(i, def)) return i;
  return null;
}
export function megaProblem(state: GameState, kind: MegaId, host: Colony | null): string | null {
  const def = megaDef(kind), lack = megaTechs(kind).filter((t) => !has(state, t.id));
  if (lack.length) return `연구 필요: ${lack.map((t) => t.name).join(', ')}`;
  if (def.needs && !finished(state, def.needs) || def.where === 'megayard' && !finished(state, 'megayard')) return '우주 거대 조선소를 먼저 완성해야 함';
  if (!def.many && state.megas.some((m) => m.kind === kind && (kind !== 'elevator' || m.body === host?.bodyId))) return kind === 'elevator' ? '이 행성에 이미 있음' : '이미 짓고 있거나 완성함';
  if (def.many && state.megas.some((m) => m.kind === kind && !isDone(m))) return '짓고 있는 것을 먼저 끝내야 함';
  if (!host) return '맡을 거점을 골라야 함';
  if (host.abandoned) return '버려진 거점';
  if (def.where === 'tile') return isShip(host) ? '개척선에는 지을 수 없음' : freeTile(state, host) === null ? '빈 타일이 없음' : null;
  if (host.kind !== 'orbit' || host.habitat) return '우주 거점이 맡아야 함';
  if (def.where === 'megayard') return state.megas.some((m) => m.kind === 'megayard' && m.host === host.id) ? null : '우주 거대 조선소가 있는 우주 거점이 맡아야 함';
  if (kind === 'elevator') { const b = bodyOf(state, host.bodyId); return !b.cols || b.kind === 'asteroid' ? '땅이 있는 행성과 위성에만 지을 수 있음' : !surfaceColony(state, b.id) || surfaceColony(state, b.id)!.abandoned ? '이 천체의 지표에 거점이 있어야 함' : anchorTile(state, b.id) === null ? '적도 근처에 빈 타일이 없음' : null; }
  return null;
}
/** 그 미션을 맡을 수 있는 거점 */
export const hostsFor = (state: GameState, kind: MegaId) => state.colonies.filter((c) => !c.abandoned && (megaDef(kind).where === 'tile' ? !isShip(c) : megaDef(kind).where === 'megayard' ? state.megas.some((m) => m.kind === 'megayard' && m.host === c.id) : c.kind === 'orbit' && !c.habitat));
/** 지지율 (12.5)의 항 */
export function supportRows(state: GameState, kind: MegaId): Row[] {
  const S = G.support, def = megaDef(kind), axes = axesOf(state), rows: Row[] = [['기본', S.base], ['정당성', S.legit * (state.society.legit - 50)], ['사기', S.morale * (meanMorale(state) - 55)]];
  for (const [a, k] of Object.entries(def.axes) as [keyof typeof AXIS, number][]) rows.push([`성향: ${AXIS[a].name}`, S.axis * k * axes[a]]);
  if (state.society.crisis) rows.push(['위기', S.crisis]);
  if (state.modifiers.some((m) => m.group === 'bad' && m.name !== '재해 피해')) rows.push(['큰 재해의 기억', S.disaster]);
  if (kind === 'ark' || kind === 'habitat') { const homes = state.colonies.filter((c) => c.people && !c.abandoned), n = homes.reduce((a, c) => a + c.people, 0), room = homes.reduce((a, c) => a + computeMonth(state, c).housing, 0); if (n && room / n < S.crowdUnder) rows.push(['과밀', S.crowd]); }
  const last = state.arks.at(-1);
  if (kind === 'ark' && last) { const v = S.after + (state.day - last.day) / YEAR * -S.after / S.afterYears; if (v < 0) rows.push(['앞서 떠난 배', v]); }
  return rows;
}
export const supportOf = (state: GameState, kind: MegaId) => clamp(supportRows(state, kind).reduce((a, r) => a + r[1], 0), 0, 100);
/** 지지율이 50%보다 낮을 때 붙는 사기, 정당성 */
export function supportCost(kind: MegaId, support: number): [number, number] {
  const k = Math.max(0, G.support.line - support) / 10, [a, b] = megaDef(kind).size === 'big' ? G.support.big : G.support.small;
  return [a * k, b * k];
}
export function startMega(state: GameState, kind: MegaId, host: Colony): string | null {
  const why = megaProblem(state, kind, host), def = megaDef(kind);
  if (why) return why;
  const support = supportOf(state, kind), m: Mega = { id: state.nextId++, kind, host: host.id, body: host.bodyId, step: 0, stock: {}, fill: true, begun: state.day, support };
  if (kind === 'elevator') m.tile = anchorTile(state, host.bodyId)!;
  if (def.where === 'tile') m.tile = freeTile(state, host)!;
  state.megas.push(m); state.rev++;
  const [morale, legit] = supportCost(kind, support);
  for (const [target, value] of [['morale', morale], ['legit', legit]] as const) if (value) addModifier(state, { source: '거대 미션', name: `낮은 지지율로 착수: ${def.name}`, target, op: 'add', value, days: G.support.years * YEAR, decay: 'linear' });
  addLog(state, 'info', `거대 미션 착수: ${megaName(state, m)}`, host.id);
  queueStage(state, m);
  return null;
}
function queueStage(state: GameState, m: Mega) {
  if (isDone(m)) return;
  state.missions.push({ kind: 'mega', mega: m.id, step: m.step, hands: stageNow(m)!.crew, id: state.nextId++, colonyId: m.host, status: 'waiting', progress: 0, invest: 1, paid: {}, paidUp: true, crew: noCrew(), missing: [] });
  feed(state, m);
  startWaiting(state, m.host);
}

// ───────────────────────── 건설 사이트
/** 거점 비축에서 사이트로 옮긴다. 보호량은 남긴다 */
function feed(state: GameState, m: Mega): boolean {
  if (!m.fill) return false;
  const c = colonyOf(state, m.host);
  let moved = false;
  for (const [r, v] of entries(siteLack(state, m))) { const x = Math.min(v, Math.max(0, c.stock[r] - reserveOf(state, c, r))); if (x > 1e-6) { c.stock[r] -= x; m.stock[r] = (m.stock[r] ?? 0) + x; moved = true; } }
  return moved && !entries(siteLack(state, m)).length;
}
/** 도착한 화물을 저장 상한에 걸리기 전에 사이트가 먼저 받는다 */
export function takeForSites(state: GameState, c: Colony) {
  for (const m of state.megas) if (m.host === c.id && waiting(state, m) && feed(state, m)) startWaiting(state, c.id);
}
const missionFor = (state: GameState, m: Mega) => state.missions.find((x): x is MegaMission => x.kind === 'mega' && x.mega === m.id);
/** 아직 시작하지 않아 자재를 모으고 있는 단계 */
export const waiting = (state: GameState, m: Mega) => { const x = missionFor(state, m); return !!x && x.status === 'waiting' && !x.progress; };
export const megaMission = missionFor;
/** 시작하지 못하는 까닭 (관리력은 빼고) */
export function stageMissing(state: GameState, x: MegaMission): string[] {
  const m = megaOf(state, x.mega), out: string[] = [];
  if (x.progress > 0 || x.paid && entries(x.paid).length) return out;
  const lack = entries(siteLack(state, m));
  if (m.kind === 'ark' && m.step === 5) {
    const c = colonyOf(state, m.host);
    if (!m.load || !m.star) out.push('화물과 개척민, 목적지 고르기');
    else { const n = MEGA.ark.sizes[m.load.size].units, now = m.load.asleep ? Math.floor(sleepersOf(c) / 100) : c.people; if (now < n) out.push(`${m.load.asleep ? '동면 인원' : '주민'} ${((n - now) * 100).toLocaleString()}명`); }
  }
  if (m.kind === 'probe' && m.step === 4 && !m.star) out.push('목적지 고르기');
  if (lack.length) out.push('사이트 자재');
  return out;
}
/** 단계를 시작한다. 사이트의 자재를 쓰고, 개척선이면 사람을 태운다 */
export function beginStage(state: GameState, x: MegaMission) {
  const m = megaOf(state, x.mega), need = siteNeed(state, m);
  if (entries(x.paid).length || x.progress) return;
  x.paid = need;
  for (const [r, v] of entries(need)) m.stock[r] = Math.max(0, (m.stock[r] ?? 0) - v);
  if (m.kind === 'ark' && m.step === 5 && m.load) {
    const c = colonyOf(state, m.host); m.crowd = MEGA.ark.sizes[m.load.size].units;
    if (!m.load.asleep) c.people -= m.crowd;
    else { let n = m.crowd * 100; for (const f of c.facilities.filter((q) => q.pods?.full)) { const k = Math.min(n, f.pods!.full); f.pods!.full -= k; n -= k; } }
  }
}
/** 거대 미션을 그만둔다. 사이트의 자재와 태운 사람은 돌아오고, 끝낸 단계는 사라진다 */
export function cancelMega(state: GameState, id: number): string | null {
  const m = megaOf(state, id), c = colonyOf(state, m.host), x = missionFor(state, m);
  if (isDone(m)) return '이미 완성함';
  if (m.colony !== undefined) return '거주구가 돌기 시작해 그만둘 수 없음';
  state.missions = state.missions.filter((q) => q !== x); state.megas = state.megas.filter((q) => q !== m); state.rev++;
  for (const k of state.colonies) k.facilities = k.facilities.filter((f) => f.id !== m.facility && !(m.kind === 'elevator' && f.type === 'anchor' && k.bodyId === m.body));
  if (m.crowd && m.load) { if (m.load.asleep) { let n = m.crowd * 100; for (const f of c.facilities.filter((q) => q.pods)) { const k = Math.min(n, 1e9, podSpace(f)); f.pods!.full += k; n -= k; } c.people += Math.round(n / 100); } else c.people += m.crowd; }
  addGoods(state, c, { ...m.stock }, '저장 상한을 넘어');
  if (x) addGoods(state, c, scale(x.paid, 1 - x.progress * RULES.construction.cancelLoss), '저장 상한을 넘어');
  addLog(state, 'warn', `거대 미션 중단: ${megaDef(m.kind).name}`, c.id);
  startWaiting(state, c.id);
  return null;
}
const podSpace = (f: Colony['facilities'][number]) => 1000 - f.pods!.full - f.pods!.empty;

// ───────────────────────── 단계 완공
export function finishStage(state: GameState, x: MegaMission) {
  const m = megaOf(state, x.mega), def = megaDef(m.kind), host = colonyOf(state, m.host), stage = stageNow(m)!, name = megaName(state, m), s = m.step;
  const add = (c: Colony, type: string, tile: number) => { const f = makeFacility(state, type, tile, {}); c.facilities.push(f); return f; };
  m.step++; m.stock = {}; state.rev++;
  addLog(state, 'good', `${name}: ${stage.name} 완료`, host.id, undefined, 'work').sound = 'none';
  if (stage.star || s === def.stages.length) milestone(state, `mega${m.id}.${s}`, `${name}: ${stage.star?.[0] ?? stage.name}`);
  if (stage.star) state.scene = { title: stage.star[0], text: stage.star[1], icon: def.icon };
  const body = bodyOf(state, m.body).name;
  if (m.kind === 'elevator' && s === 4) { const c = surfaceColony(state, m.body); if (c) add(c, 'anchor', !tileTaken(state, c, m.tile!) ? m.tile! : anchorTile(state, m.body) ?? m.tile!); m.facility = add(host, 'elevator', -1).id; }
  if (m.kind === 'elevator' && s === 6) { if (state.megas.filter((q) => q.kind === 'elevator' && isDone(q)).length === 1) remember(state, 'elevator'); }
  if (m.kind === 'megayard' && s === 4 || m.kind === 'telescope' && s === 4) m.facility = add(host, m.kind, -1).id;
  if (m.kind === 'supercomputer' && s === 3) m.facility = add(host, 'supercomputer', m.tile!).id;
  if (m.kind === 'compute' && s) { const f = s === 1 ? add(host, 'compute', -1) : host.facilities.find((q) => q.id === m.facility); if (f) { m.facility = f.id; if (s < 4) f.share = MEGA.share[s]; else delete f.share; } }
  if (m.kind === 'habitat' && s === 5) {
    const c: Colony = { ...structuredClone(host), id: state.nextId++, name: `${body} 거대 거주구`, habitat: true, rings: 8, facilities: [], stock: emptyStock(), people: 0, peopleGrowth: 0, drones: { active: 0, stored: 0, growth: 0 }, androids: { active: 0, stored: 0, growth: 0 }, reserve: {}, wasteHeat: 0, shortages: {}, forecast: [], alerts: {}, autoThaw: 0, history: [], losses: [], morale: startMorale(false), beamIn: 0, launched: 0 };
    const f = add(c, 'habitatCore', 0); f.share = 0; m.facility = f.id; m.colony = c.id; state.colonies.push(c);
  }
  if (m.kind === 'habitat' && s === 7) { const f = state.colonies.find((c) => c.id === m.colony)?.facilities.find((q) => q.id === m.facility); if (f) delete f.share; remember(state, 'habitat'); }
  if (m.kind === 'probe' && s === 4) { sendFar(state, m.star!); addLog(state, 'good', `${name}이 ${starName(state, m.star!)}을 향해 떠남`, host.id).sound = 'none'; }
  if (m.kind === 'ark' && s === 6) {
    state.arks.push({ day: state.day, star: m.star!, size: m.load!.size, asleep: m.load!.asleep });
    addLog(state, 'good', `${name}이 ${(m.crowd! * 100).toLocaleString()}명을 태우고 ${starName(state, m.star!)}을 향해 출항함 (${MEGA.ark.sizes[m.load!.size].name})`, host.id, undefined, true).sound = 'none';
    remember(state, 'leavers'); if (m.load!.asleep) remember(state, 'asleep');
  }
  if (isDone(m)) m.finished = state.day; else queueStage(state, m);
}
/** 매일: 비축이 생기면 사이트를 채운다 */
export function megaDay(state: GameState) {
  for (const m of state.megas) if (m.fill && !isDone(m) && waiting(state, m) && feed(state, m)) startWaiting(state, m.host);
}
/** 새 개척선과 탐사선의 목적지로 고를 수 있는 별 */
export const targetsFor = (state: GameState, kind: MegaId) => (kind === 'probe' ? state.stars.filter((s) => !s.known && !state.farProbes.some((p) => p.star === s.id)).map((s) => s.id) : [...state.stars.filter(charted).map((s) => s.id), EARTH]);
/** 우주 엘리베이터가 매달 옮기는 칸 (사고와 시험 운용을 셈). 없으면 null */
export function elevatorAt(state: GameState, body: string) {
  const m = state.megas.find((x) => x.kind === 'elevator' && x.body === body && x.step > 4), f = m && colonyOf(state, m.host).facilities.find((x) => x.id === m.facility);
  return m && f && running(f) ? { slots: L.slots * (isDone(m) ? 1 : L.trial) * factor(state, 'elevator'), people: isDone(m) } : null;
}
export const lackOfSite = (state: GameState, id: number): Amounts => { const m = state.megas.find((x) => x.id === id); return m && !isDone(m) ? (waiting(state, m) ? siteLack(state, m) : {}) : {}; };
