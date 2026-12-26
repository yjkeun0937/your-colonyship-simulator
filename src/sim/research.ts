import { FACILITIES, RULES, TECHS, defOf, facilityDef, techById, techFor, topTier, type TechDef } from './data';
import { FIELDS, FIELD_NAME, SERIES, factor, factorRows, fieldOf, type Series } from './effects';
import { running } from './labor';
import { addLog } from './state';
import type { Colony, Field, GameState, Research } from './types';
import type { TraceRow } from '../world';
import { hash32, rng } from '../world';

/** 연구 (10장). 분야마다 기술이 한 줄로 서 있고, 앞쪽 몇 개만 고를 수 있다 */
const R = RULES.research, L = R.ladder;
export const newResearch = (departure: string): Research => {
  const start = TECHS.filter((t) => t.have && t.have <= Number(departure)).map((t) => t.id), each = <T>(v: () => T) => Object.fromEntries(FIELDS.map((f) => [f, v()])) as Record<Field, T>;
  return { done: [...start], start, progress: {}, queue: each(() => []), repeat: {}, again: each(() => false), total: 0, auto: true, first: [], last: each(() => 0) };
};
export const has = (state: GameState, id: string) => state.research.done.includes(id);
export const hasTech = (state: GameState, type: string, tier = 1) => { const t = techFor(type, tier); return !t || has(state, t.id); };
/** 지금 지을 수 있는 가장 높은 티어. 아직 연구하지 않았으면 0 */
export function openTier(state: GameState, type: string, space = false): number {
  let n = 0;
  for (let t = 1; t <= topTier(type, space); t++) if (hasTech(state, type, t)) n = t; else break;
  return n;
}
/** 거점 기지의 상위 티어에 필요한 인구 (10.10) */
export const tierProblem = (state: GameState, type: string, tier: number, colony: Colony | null): string | null => {
  const space = colony ? colony.kind !== 'surface' : false, t = techFor(type, tier);
  if (tier > topTier(type, space)) return '더 높은 티어가 없음';
  if (t && !has(state, t.id)) return `연구 필요: ${t.name}`;
  const people = facilityDef(type).unique ? RULES.tiers.basePeople[tier - 1] : 0;
  return colony && people > colony.people ? `이 거점의 깨어 있는 인구 ${people}단위 필요` : null;
};
/** 우주 거점의 고리 수와 화물선 티어의 한도 (10.10) */
export const maxRings = (state: GameState) => TECHS.reduce((v, t) => (t.rings && has(state, t.id) ? Math.max(v, t.rings) : v), 1);
export const shipTechs = (tier: number) => TECHS.filter((t) => t.ship === tier);
export const shipProblem = (state: GameState, tier: number): string | null => { const lack = shipTechs(tier).filter((t) => !has(state, t.id)); return lack.length ? `연구 필요: ${lack.map((t) => t.name).join(', ')}` : null; };
export const canOrder = (state: GameState, kind: 'energy' | 'all') => TECHS.some((t) => (t.order === kind || t.order === 'all') && has(state, t.id));

// ───────────────────────── 줄과 필요 연구량
const basic = Object.fromEntries(FIELDS.map((f) => [f, TECHS.filter((t) => t.field === f)])) as Record<Field, TechDef[]>;
const slot = new Map(FIELDS.flatMap((f) => basic[f].map((t, i) => [t.id, L.slots - basic[f].length + i + 1])));
const ladder = (k: number) => Math.round(L.base * L.step ** (k - 1) / 100) * 100;
export const topCost = ladder(L.slots);
/** 먼저 개발해야 하는 기술: 같은 시설의 앞 티어를 여는 기술과 따로 정한 기술 */
export const needsOf = (t: TechDef): string[] => [...new Set([...t.needs ?? [], ...(t.unlock ?? []).flatMap(([f, tier]) => (tier > 1 ? [techFor(f, tier - 1)?.id ?? ''] : [])), ...(t.rings && t.rings > 2 ? TECHS.filter((x) => x.rings === t.rings! - 1).map((x) => x.id) : [])])].filter((x) => x);
/** 티어 사이의 간격 규칙 (10.6 나): 같은 시설의 앞뒤 티어 기술 사이에 셋 이상 */
function spaced(line: TechDef[]) {
  const at = new Map(line.map((t, i) => [t.id, i]));
  return line.every((t, i) => needsOf(t).every((id) => !at.has(id) || !t.unlock || i - at.get(id)! > 3));
}
const lines = new Map<string, TechDef[]>();
/** 그 분야의 줄. 가지고 시작한 기술이 앞에 모이고, 섞기 옵션이면 단계 안에서 순서가 바뀐다 */
export function lineOf(state: GameState, f: Field): TechDef[] {
  const key = `${f}|${state.departure}|${state.options.shuffle ? state.world.seed ?? 0 : ''}`, old = lines.get(key);
  if (old) return old;
  const owned = basic[f].filter((t) => state.research.start.includes(t.id)), rest = basic[f].filter((t) => !state.research.start.includes(t.id));
  let line = [...owned, ...rest];
  if (state.options.shuffle) for (let n = 0; n < 400; n++) {
    const r = rng(hash32(state.world.seed ?? 0, 'techs', f, n)), key2 = new Map(rest.map((t) => [t.id, r()])), next = [...owned, ...[...rest].sort((a, b) => a.stage - b.stage || key2.get(a.id)! - key2.get(b.id)!)];
    if (spaced(next)) { line = next; break; }
  }
  lines.set(key, line);
  return line;
}
export const seriesById = new Map(SERIES.map((s) => [s.id, s]));
/** 지식 DB가 없으면 모든 연구가 더 오래 걸린다 (10.6) */
export function needRows(state: GameState): TraceRow[] {
  const db = state.colonies.flatMap((c) => c.facilities).find((f) => f.type === 'knowledgeDB');
  return [...(state.colonies.some((c) => c.kind === 'ship') ? (!db ? [['지식 DB를 철거함', '×', R.database.gone] as TraceRow] : db.broken ? [['지식 DB가 파손됨', '×', R.database.broken] as TraceRow] : []) : []), ...factorRows(state, 'research.need')];
}
export const needFactor = (state: GameState) => needRows(state).reduce((a, r) => a * r[2], 1);
export function costOf(state: GameState, id: string, k = needFactor(state)): number {
  const s = seriesById.get(id);
  return Math.round((s ? topCost * R.repeat.first * R.repeat.step ** (state.research.repeat[id] ?? 0) : ladder(slot.get(id)!)) * k);
}
export const nameOfResearch = (state: GameState, id: string) => { const s = seriesById.get(id); return s ? `${s.name} ${(state.research.repeat[id] ?? 0) + 1}` : techById.get(id)!.name; };
export interface Choice { id: string; ratio: number }
/** 앞의 것이 모두 끝났다고 볼 때 고를 수 있는 기술과 쌓임 비율 (10.6) */
export function choices(state: GameState, f: Field, plan: string[] = []): Choice[] {
  const done = new Set([...state.research.done, ...plan]), line = lineOf(state, f), out: Choice[] = [];
  let last = -1;
  line.forEach((t, i) => { if (done.has(t.id)) last = i; });
  let ahead = 0;
  line.forEach((t, i) => {
    if (done.has(t.id) || needsOf(t).some((x) => !done.has(x))) return;
    const ratio = i < last ? 1 : R.ratios[Math.min(ahead, R.ratios.length - 1)];
    if (i > last) ahead++;
    if (out.length < R.open || state.research.progress[t.id]) out.push({ id: t.id, ratio });
  });
  if (!out.length) for (const s of SERIES) if (s.field === f && !capped(state, s, plan)) out.push({ id: s.id, ratio: 1 });
  return out;
}
/** 줄이는 계열은 −50%에 닿으면 더 고를 수 없다 */
const capped = (state: GameState, s: Series, plan: string[] = []) => s.step < 0 && -s.step * ((state.research.repeat[s.id] ?? 0) + plan.filter((x) => x === s.id).length) >= R.repeat.cap - 1e-9;
export const allDone = (state: GameState, f: Field) => basic[f].every((t) => has(state, t.id));
export type TechState = 'done' | 'open' | 'later' | 'locked';
export function techState(state: GameState, t: TechDef, open = choices(state, t.field)): TechState {
  if (has(state, t.id)) return 'done';
  if (open.some((c) => c.id === t.id)) return 'open';
  return needsOf(t).some((x) => !has(state, x)) ? 'locked' : 'later';
}

// ───────────────────────── 대기열
/** 앞의 예약이 끝난 것으로 보고 고를 수 없는 것을 뺀다 */
function tidy(state: GameState, f: Field, list: string[]) {
  const out: string[] = [];
  for (const id of list) if (choices(state, f, out).some((c) => c.id === id) && (seriesById.has(id) || !out.includes(id))) out.push(id);
  return out.slice(0, R.queue);
}
/** only = 이것 하나만, add = 끝에 넣거나 뺌, first = 맨 앞으로 (13.18) */
export function pickResearch(state: GameState, id: string, how: 'only' | 'add' | 'first'): string | null {
  const f = seriesById.get(id)?.field ?? techById.get(id)!.field, q = state.research.queue[f];
  if (has(state, id)) return '이미 개발한 기술';
  let next: string[];
  if (how === 'add' && q.includes(id)) next = q.filter((x) => x !== id);
  else if (how === 'add' && q.length >= R.queue) return '예약이 다 찼음';
  else next = how === 'add' ? [...q, id] : how === 'first' ? [id, ...q.filter((x) => x !== id)] : [id];
  const fixed = tidy(state, f, next);
  if (!fixed.includes(id) && next.includes(id)) return techById.has(id) && needsOf(techById.get(id)!).some((x) => !has(state, x) && !q.includes(x)) ? '먼저 개발해야 하는 기술이 있음' : '아직 차례가 아닌 기술';
  state.research.queue[f] = fixed;
  return null;
}

// ───────────────────────── 매달의 연구
/** 시설 하나가 운용하며 내는 연구 (12.4) */
export function facilityShare(state: GameState, colony: Colony): Record<Field, { n: number; sum: number }> {
  const out = Object.fromEntries(FIELDS.map((f) => [f, { n: 0, sum: 0 }])) as Record<Field, { n: number; sum: number }>, V = R.facility;
  const k = factor(state, 'research.site', colony.id);
  for (const f of colony.facilities) {
    const d = defOf(f);
    if (d.research || !running(f) || d.place === 'ship' && !d.unique) continue;
    const x = out[fieldOf(f.type)];
    x.n++; x.sum += (V as unknown as Record<string, number>)[d.tech] * (d.grade === 'auto' ? V.auto : 1) * RULES.tiers.output[(f.tier ?? 1) - 1] * k;
  }
  return out;
}
export interface Income { labs: number; share: Record<Field, number>; site: Record<Field, number>; bonus: Record<Field, number>; total: Record<Field, number>; count: Record<Field, number> }
/** 한 달에 분야마다 쌓일 연구: 연구소 몫을 나눈 것 + 시설 몫. labs는 모든 거점의 연구소 산출 합계 */
export function incomeOf(state: GameState, labs: number): Income {
  const out = { labs, share: {}, site: {}, bonus: {}, total: {}, count: {} } as Income, sums = state.colonies.filter((c) => !c.abandoned).map((c) => facilityShare(state, c));
  const whole = labs * factor(state, 'research.all'), focus = FIELDS.map((f) => factor(state, `focus.${f}`)), extra = focus.findIndex((v) => v > 1);
  FIELDS.forEach((f, i) => {
    const even = whole / FIELDS.length, n = sums.reduce((a, s) => a + s[f].n, 0), sum = sums.reduce((a, s) => a + s[f].sum, 0);
    out.share[f] = extra < 0 ? even : i === extra ? even * focus[i] : (whole - even * focus[extra]) / (FIELDS.length - 1);
    out.count[f] = n; out.site[f] = n ? sum / n * n ** R.facility.power : 0;
    out.bonus[f] = Math.max(0, factor(state, `research.${f}`) + 0);
    out.total[f] = (out.share[f] + out.site[f]) * out.bonus[f];
  });
  return out;
}
function finish(state: GameState, id: string) {
  const s = seriesById.get(id), name = nameOfResearch(state, id), r = state.research;
  delete r.progress[id];
  if (s) r.repeat[id] = (r.repeat[id] ?? 0) + 1; else r.done.push(id);
  state.rev++;
  const f = s?.field ?? techById.get(id)!.field;
  r.queue[f] = r.queue[f].filter((x) => x !== id);
  if (s && r.again[f] && !capped(state, s)) r.queue[f].unshift(id);
  const t = techById.get(id);
  addLog(state, 'good', `${FIELD_NAME[f]} 연구 완료: ${name}. ${t?.text ?? s!.text}`, undefined, undefined, 'research');
}
/** 그 분야의 지금 대상에 연구를 쌓는다. ratio가 거짓이면 쌓임 비율을 쓰지 않는다. 쌓지 못한 양을 돌려준다 */
export function study(state: GameState, f: Field, amount: number, plain = false): number {
  const r = state.research, k = needFactor(state);
  for (let n = 0; amount > 1e-9 && n < 12; n++) {
    const fit = tidy(state, f, r.queue[f]);
    if (fit.length !== r.queue[f].length) { const gone = r.queue[f].filter((x) => !fit.includes(x)); if (gone.length) addLog(state, 'info', `${FIELD_NAME[f]} 예약에서 뺌: ${gone.map((x) => nameOfResearch(state, x)).join(', ')} (고를 수 없음)`); r.queue[f] = fit; }
    const id = r.queue[f][0];
    if (!id) return amount;
    const ratio = plain ? 1 : choices(state, f).find((c) => c.id === id)?.ratio ?? 1, need = costOf(state, id, k), left = need - (r.progress[id] ?? 0), put = amount * ratio;
    if (put < left - 1e-6) { r.progress[id] = (r.progress[id] ?? 0) + put; r.total += put; return 0; }
    r.total += left; amount -= left / ratio;
    finish(state, id);
    if (plain) return 0;
  }
  return amount;
}
/** 대상이 없는 분야에서 저절로 고를 것: 줄에서 가장 앞의 기술, 다 마쳤으면 가장 싼 반복 연구 */
export function nextPick(state: GameState, f: Field): string | null {
  const list = choices(state, f), line = lineOf(state, f).map((t) => t.id);
  if (!list.length) return null;
  return list.reduce((a, b) => (seriesById.has(a.id) ? costOf(state, b.id) < costOf(state, a.id) : line.indexOf(b.id) < line.indexOf(a.id)) ? b : a).id;
}
/** 매달 1일: 연구를 나눠 쌓는다 (10.5) */
export function researchMonth(state: GameState, labs: number) {
  const income = incomeOf(state, labs), r = state.research;
  for (const f of FIELDS) {
    const lost = study(state, f, income.total[f]);
    r.last[f] = income.total[f];
    if (r.queue[f].length) continue;
    const pick = r.auto ? nextPick(state, f) : null;
    if (pick) r.queue[f] = [pick];
    if (lost >= 0.5) addLog(state, 'warn', `${FIELD_NAME[f]} 연구 ${Math.round(lost)}이 버려짐${pick ? `. 자동으로 고름: ${nameOfResearch(state, pick)}` : ''}`, undefined, undefined, !pick && 'research');
  }
}
/** 이 기술을 끝내면 열리는 것의 이름 */
export const opensOf = (t: TechDef) => (t.unlock ?? []).filter(([id]) => FACILITIES.some((f) => f.id === id)).map(([id, tier]) => ({ type: id, tier, def: facilityDef(id, tier) }));
/** 생활 기술의 도달 단계 (11.1): 아직 연구하지 않은 것 가운데 가장 낮은 단계 */
export const reached = (state: GameState, f: Field) => Math.min(...basic[f].filter((t) => !has(state, t.id)).map((t) => t.stage), 5);
