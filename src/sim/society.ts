import { RULES, defOf } from './data';
import memoriesJson from '../data/memories.json';
import { addModifier, amountOf, factor, medicalOf } from './effects';
import type { MonthReport } from './economy';
import { crewOf } from './labor';
import { changeCost, delayOf, followers, optionId, optionOf, policyDef, policyProblem, POLICIES, scopeKey, type Axis } from './policy';
import { sleepersOf } from './missions';
import { hash32, rng } from '../world';
import { bodyOf } from './explore';
import { addLog } from './state';
import type { Colony, GameState, Society } from './types';

/** 사회 지표와 사회 기억 (12.1, 12.2). 사기는 거점마다, 나머지는 정착지 전체에 하나 */
const S = RULES.society, clip = (v: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));
export type Row = [string, number];
export const sum = (rows: Row[]) => rows.reduce((a, r) => a + r[1], 0);
export const AXES: Axis[] = ['expand', 'venture', 'consensus', 'ai'];
export const AXIS: Record<Axis, { name: string; low: string; high: string }> = { expand: { name: '확장', low: '내실', high: '확장' }, venture: { name: '모험', low: '안전', high: '모험' }, consensus: { name: '합의', low: '효율', high: '합의' }, ai: { name: 'AI', low: '사람 중심', high: 'AI 신뢰' } };
export type Gauge = 'morale' | 'cohesion' | 'legit' | 'polar';
export const GAUGE: Record<Gauge, string> = { morale: '사기', cohesion: '통합', legit: '정당성', polar: '양극화' };
const each = <T>(v: (a: Axis) => T) => Object.fromEntries(AXES.map((a) => [a, v(a)])) as Record<Axis, T>;
export function newSociety(seed: number, rush: boolean): Society {
  const r = rng(hash32(seed, 'society')), born = each(() => Math.round((r() * 2 - 1) * S.start.lean)), at = rush ? { ...S.start, ...S.rush } : S.start;
  return { cohesion: at.cohesion, legit: at.legit, polar: at.polar, born, marks: each(() => 0), past: each(() => []), track: [], crisis: 0, short: 0, dark: 0, calm: 0, natives: 0, firstBirth: null, year: { months: 0, crisis: 0, legit: 0, machine: 0, people: 0, disasters: 0, finds: 0 }, peoples: [], good: 0, bad: 0, seen: [], tier: 1, dead: 0, mourned: -1e9, base: 0, history: [] };
}
export const startMorale = (rush: boolean) => (rush ? S.rush : S.start).morale;

const live = (state: GameState) => state.colonies.filter((c) => !c.abandoned);
export const awake = (state: GameState) => live(state).reduce((a, c) => a + c.people, 0);
/** 상단 바의 사기: 인구 가중 평균. 깨어 있는 사람이 없으면 거점의 단순 평균 */
export function meanMorale(state: GameState) { const list = live(state), n = awake(state); return n ? list.reduce((a, c) => a + c.morale * c.people, 0) / n : list.reduce((a, c) => a + c.morale, 0) / list.length; }
/** 부족할 때 사기가 덜 흔들리는 정도 */
export const bufferOf = (state: GameState) => 1.3 - state.society.cohesion / 100;
export const nativeShare = (state: GameState) => { const n = awake(state); return n ? clip(state.society.natives / n, 0, 1) : 0; };

/** 사회 기억과 사건이 남긴 값. 기억은 지표마다 ±25까지만 센다 */
export function memoryRows(state: GameState, g: Gauge, colony?: number): Row[] {
  const list = state.modifiers.filter((m) => m.target === g && (m.colonyId === undefined || m.colonyId === colony)), kept = new Map<string, number>();
  for (const m of list) kept.set(m.name, (kept.get(m.name) ?? 0) + amountOf(m, state.day));
  const rows = [...kept].filter(([, v]) => Math.abs(v) > 0.005) as Row[], total = sum(rows), over = clip(total, -S.memoryCap, S.memoryCap) - total;
  return over ? [...rows, [`기억의 합계 한도 ±${S.memoryCap}`, over]] : rows;
}
const ratioRow = (name: string, v: number | null, high: number): Row[] => (v === null ? [] : [[`${name} (비율 ${v.toFixed(2)})`, v < 1 ? -S.morale.low * (1 - v) : high * (Math.min(v, RULES.people.ratioCap) - 1) / (RULES.people.ratioCap - 1)]]);
/** 최근 24개월에 사고, 재해, 전염병으로 죽은 비율 */
const deathShare = (state: GameState, c: Colony) => { const n = c.losses.filter(([day]) => state.day - day <= S.morale.deathMonths * 30).reduce((a, x) => a + x[1], 0); return n / Math.max(1, c.people + n); };
export function policyMorale(state: GameState, c: Colony, r: MonthReport): Row[] {
  return POLICIES.flatMap((p): Row[] => { const o = optionOf(state, p.id, c.id); return !o.morale || o.unless && r.life[o.unless] > 0 ? [] : [[`${p.name}: ${o.name}`, o.morale * (o.buffer ? bufferOf(state) : 1)]]; });
}
/** 거점의 사기 목표를 이루는 항 */
export function moraleRows(state: GameState, c: Colony, r: MonthReport): Row[] {
  const M = S.morale, k = bufferOf(state), rows: Row[] = [['기본', M.base], ...ratioRow('편의', r.comfortRatio, M.comfortHigh), ...ratioRow('거주', r.housingRatio, M.housingHigh)];
  for (const [id, name] of [['food', '식량'], ['water', '물'], ['goods', '소비재']] as const) if (r.life[id]) rows.push([`${name} 부족 ${Math.round(r.life[id] * 100)}% × 완충 ${k.toFixed(2)}`, -M[id] * r.life[id] * k]);
  rows.push(...policyMorale(state, c, r));
  const dead = deathShare(state, c), before = state.society.peoples.at(-5) ?? state.society.peoples[0], now = awake(state);
  if (dead) rows.push(['사고로 떠난 사람들', -Math.min(M.deathCap, M.death * dead)]);
  if (before) rows.push(['전망 (최근 5년의 인구 변화)', M.outlook * clip((now / before - 1) / M.outlookRate, -1, 1)]);
  if (state.link) rows.push(state.link.silent ? ['지구 링크 침묵', M.silence] : ['지구 링크 연결', M.link]);
  return [...rows, ...memoryRows(state, 'morale', c.id)];
}
/** 하는 일에 따른 네 묶음: 1차, 2차, 고차, 쉬는 사람 */
export function jobGroups(state: GameState, reports: Map<number, MonthReport>): [string, number][] {
  const out = { first: 0, second: 0, high: 0, rest: 0 };
  for (const c of live(state)) {
    const r = reports.get(c.id);
    if (!r) continue;
    for (const f of c.facilities) { const x = r.labor.fill.get(f.id), d = defOf(f); if (x?.human) out[d.grade === 'human' ? 'high' : d.category === '식량' || d.category === '채취' ? 'first' : 'second'] += x.human; }
    out.second += crewOf(state.missions, c.id).human; out.rest += r.idlePeople;
  }
  return [['1차 (식량, 채취)', out.first], ['2차 (생산, 에너지, 서비스, 공사)', out.second], ['고차 (사람 전용)', out.high], ['쉬는 사람', out.rest]];
}
const jobGap = (groups: [string, number][]) => { const n = groups.reduce((a, g) => a + g[1], 0); return n ? (1 - groups.reduce((a, g) => a + (g[1] / n) ** 2, 0)) / 0.75 : 0; };
/** 그 천체가 든 천체계 */
export const systemOf = (state: GameState, id: string) => { const b = bodyOf(state, id); return b.kind === 'asteroid' ? 'belt' : b.parent ?? b.id; };
/** 사람이 사는 천체계. 소행성은 모두 하나로 센다 */
export function systemsOf(state: GameState) { return new Set(live(state).filter((c) => c.people).map((c) => systemOf(state, c.bodyId))).size; }
export function cohesionRows(state: GameState, reports: Map<number, MonthReport>): Row[] {
  const C = S.cohesion, n = awake(state), rows: Row[] = [['기본', C.base]], homes = live(state).filter((c) => c.people), gap = jobGap(jobGroups(state, reports));
  if (n) rows.push([`인구 규모 (${Math.round(n * 100).toLocaleString()}명)`, C.size * clip(1 - Math.log10(n * 100 / C.sizeFrom) / 2, -0.5, 1)]);
  if (homes.length > 1) rows.push(['거점 분산', -C.spread * (1 - homes.reduce((a, c) => a + (c.people / n) ** 2, 0))]);
  const systems = systemsOf(state);
  if (systems > 1) rows.push([`천체계 ${systems}곳`, -Math.min(C.systemCap, C.system * (systems - 1))]);
  rows.push([`일자리 격차 (${gap.toFixed(2)})`, -C.jobs * gap], ['양극화', -C.polar * state.society.polar], ['사기', C.morale * (meanMorale(state) - 50)], [`현지 출생 ${Math.round(nativeShare(state) * 100)}%`, C.native * nativeShare(state)]);
  return [...rows, ...memoryRows(state, 'cohesion')];
}
export function legitRows(state: GameState): Row[] {
  const L = S.legit, rows: Row[] = [['기본', L.base], ['사기', L.morale * (meanMorale(state) - 50)]];
  if (state.society.crisis) rows.push([`위기 ${state.society.crisis}개월째`, -Math.min(L.crisisCap, L.crisis * state.society.crisis)]);
  for (const p of POLICIES) policyShare(state, p.id, 'legit').forEach((x) => rows.push(x));
  return [...rows, ...memoryRows(state, 'legit')];
}
/** 거점마다 다른 정책의 정당성, 양극화 효과는 인구 비중만큼 센다 */
function policyShare(state: GameState, id: string, key: 'legit' | 'polar'): Row[] {
  const n = awake(state), out = new Map<string, number>();
  if (policyDef(id).wide || !n) { const o = optionOf(state, id); return o[key] ? [[`${policyDef(id).name}: ${o.name}`, o[key]!]] : []; }
  for (const c of live(state)) { const o = optionOf(state, id, c.id); if (o[key] && c.people) out.set(o.name, (out.get(o.name) ?? 0) + o[key]! * c.people / n); }
  return [...out].map(([name, v]) => [`${policyDef(id).name}: ${name}`, v]);
}
export function polarRows(state: GameState, reports: Map<number, MonthReport>): Row[] {
  const P = S.polar, n = awake(state), mean = meanMorale(state), rows: Row[] = [['기본', P.base]], homes = live(state).filter((c) => c.people);
  if (mean < 50) rows.push(['낮은 사기', P.morale * (50 - mean)]);
  for (const [id, name] of [['food', '식량 부족'], ['water', '물 부족']] as const) { const v = n ? homes.reduce((a, c) => a + (reports.get(c.id)?.life[id] ?? 0) * c.people / n, 0) : 0; if (v) rows.push([name, P.short * v]); }
  if (homes.length > 1) rows.push(['거점 사이의 사기 차이', P.gap * Math.min(1, Math.sqrt(homes.reduce((a, c) => a + (c.morale - mean) ** 2 * c.people / n, 0)) / P.gapWidth)]);
  const gap = jobGap(jobGroups(state, reports)), native = nativeShare(state), axes = axesOf(state), old = state.society.track.at(-5) ?? state.society.track[0];
  rows.push([`일자리 격차 (${gap.toFixed(2)})`, P.jobs * gap], ['세대 차이', P.native * native * (1 - native)]);
  if (old) rows.push(['최근 5년의 성향 변화', P.lean * AXES.reduce((a, x, i) => a + Math.abs(axes[x] - old[i]), 0)]);
  if (state.society.cohesion < 30) rows.push(['낮은 통합', P.cohesion * (30 - state.society.cohesion)]);
  if (axes.consensus > 0) rows.push(['합의 성향', -P.consensus * axes.consensus]);
  for (const p of POLICIES) rows.push(...policyShare(state, p.id, 'polar'));
  return [...rows, ...memoryRows(state, 'polar')];
}
const mean = (list: number[]) => (list.length ? list.reduce((a, v) => a + v, 0) / list.length : null);
/** 성향 = 바탕(출발 세대와 현지 출생의 경험) + 흔적 */
export function axisRows(state: GameState, a: Axis): Row[] {
  const s = state.society, native = nativeShare(state), lived = mean(s.past[a]), local = lived === null ? s.born[a] : (s.born[a] + lived) / 2;
  return [[`출발 세대 ${Math.round((1 - native) * 100)}%의 성향 ${Math.round(s.born[a])}`, (1 - native) * s.born[a]], [`현지 출생 ${Math.round(native * 100)}%의 성향 ${Math.round(local)}`, native * local], ['정책과 사건의 흔적', s.marks[a]]];
}
export const axesOf = (state: GameState) => each((a) => clip(sum(axisRows(state, a)), -S.leanCap, S.leanCap));

// ───────────────────────── 사회 기억
interface Memory { name: string; effects: [Gauge | 'none', number, number, ('flat' | 'linear' | 'exp')?][]; marks?: Partial<Record<Axis, number>>; chain?: string }
export const MEMORIES = memoriesJson as unknown as Record<string, Memory>;
/** 기억을 남긴다. colony를 주면 사기는 그 거점에만, 나머지는 인구 비중만큼 전체에 건다 */
export function remember(state: GameState, id: string, colony?: Colony) {
  const m = MEMORIES[id], share = colony ? colony.people / Math.max(1, awake(state)) : 1;
  if (m.chain) state.modifiers = state.modifiers.filter((x) => x.group !== m.chain);
  else state.modifiers = state.modifiers.filter((x) => x.group !== id || x.colonyId !== colony?.id);
  for (const [target, value, years, decay] of m.effects) addModifier(state, { source: '사회 기억', name: m.name, group: m.chain ?? id, target, op: 'add', value: target === 'morale' ? value : value * share, days: years * 360, decay: decay ?? 'linear', ...(colony && target === 'morale' ? { colonyId: colony.id } : {}) });
  for (const [a, v] of Object.entries(m.marks ?? {})) state.society.marks[a as Axis] += v!;
  if (m.effects.some((e) => e[0] !== 'none')) addLog(state, 'info', `사회 기억: ${m.name}`, colony?.id);
}
/** 이정표 (11.8). 결말 화면에 남는다 */
export function milestone(state: GameState, id: string, name: string) { if (!state.milestones.some((m) => m.id === id)) state.milestones.push({ id, name, day: state.day }); }
const once = (state: GameState, id: string, memory = id, name = MEMORIES[memory].name) => { if (state.society.seen.includes(id)) return; state.society.seen.push(id); milestone(state, id, name); remember(state, memory); };
/** 큰 재해를 겪은 뒤. 잇따를수록 단계가 오른다 (12.2) */
export function afterDisaster(state: GameState, harmed: boolean) {
  const s = state.society; s.calm = state.day; s.year.disasters++; state.record.disasters++;
  if (harmed) { s.good = 0; s.bad = state.modifiers.some((m) => m.group === 'bad') ? Math.min(3, s.bad + 1) : 1; remember(state, `bad${s.bad}`); }
  else { s.bad = 0; s.good = state.modifiers.some((m) => m.group === 'good') ? Math.min(3, s.good + 1) : 1; remember(state, `good${s.good}`); }
}
/** 사건으로 사람을 잃는다. 수는 명 단위이고 100명이 차오름 1이다 (11.3) */
export function losePeople(state: GameState, c: Colony, persons: number) {
  const n = Math.min(persons, c.people * 100 + c.peopleGrowth * 100);
  if (n <= 0) return 0;
  c.peopleGrowth -= n / 100; c.losses.push([state.day, n / 100]); state.deaths += n; state.society.dead += n / 100;
  return n;
}

// ───────────────────────── 정책 바꾸기
/** 정책을 바꾼다. colony가 없으면 전역, option이 null이면 그 거점이 전역 정책을 따른다 */
export function setPolicy(state: GameState, id: string, option: string | null, colony: number | null = null): string | null {
  const p = state.policy, def = policyDef(id);
  if (colony !== null && def.wide) return '정착지 전체에 하나만 정하는 정책';
  const why = option && policyProblem(state, id, option);
  if (why) return why;
  p.next = p.next.filter((x) => x.id !== id || x.colony !== colony);
  if (option === (colony === null ? p.all[id] : p.here[colony]?.[id] ?? null)) return null;
  const delay = delayOf(state);
  if (delay) p.next.push({ id, option, colony, day: state.day + delay * 30 }); else enact(state, id, option, colony);
  return null;
}
function enact(state: GameState, id: string, option: string | null, colony: number | null) {
  const p = state.policy, def = policyDef(id), c = colony === null ? null : state.colonies.find((x) => x.id === colony), was = optionId(state, id, colony ?? undefined), next = option ?? p.all[id];
  const at = c ? [c] : followers(state, id), cost = changeCost(state, id, colony), since = p.since[scopeKey(id, colony)] ?? 0;
  if (colony === null) p.all[id] = next; else { p.here[colony] ??= {}; if (option === null) delete p.here[colony][id]; else p.here[colony][id] = option; }
  p.last[scopeKey(id, colony)] = p.since[scopeKey(id, colony)] = state.day; state.rev++;
  if (was === next) return;
  const name = (x: string) => def.options.find((o) => o.id === x)!.name;
  addLog(state, 'info', `정책 시행: ${def.name} ${name(was)} → ${name(next)}`, colony ?? undefined);
  if (cost.share) {
    const k = cost.share * (1.5 - state.society.legit / 100) * factor(state, 'policy.penalty'), share = at.reduce((a, x) => a + x.people, 0) / Math.max(1, awake(state)), base = { source: '정책 변경', name: `${def.name} 정책을 바꿈`, op: 'add' as const, days: Math.round(cost.months * 30), decay: 'linear' as const };
    if (colony === null && at.length === live(state).length) addModifier(state, { ...base, target: 'morale', value: S.policy.morale * k }); else for (const x of at) addModifier(state, { ...base, target: 'morale', value: S.policy.morale * k, colonyId: x.id });
    addModifier(state, { ...base, target: 'legit', value: S.policy.legit * k * share }); addModifier(state, { ...base, target: 'polar', value: S.policy.polar * k * share });
  }
  if (id === 'work' && (was === '10' || was === '12')) {
    const months = (state.day - since) / 30, [some, long] = S.policy.shift;
    if (months >= some) remember(state, was === '10' ? 'shift1' : months >= long ? 'shift3' : 'shift2', c ?? undefined);
  }
}

// ───────────────────────── 매달
export function societyMonth(state: GameState, reports: Map<number, MonthReport>) {
  const s = state.society, list = live(state), day = state.day;
  for (const x of state.policy.next.filter((n) => n.day <= day)) { state.policy.next = state.policy.next.filter((n) => n !== x); if (x.colony === null || list.some((c) => c.id === x.colony)) enact(state, x.id, x.option, x.colony); }
  // 현지 출생: 차오름으로 늘어난 만큼
  let n = awake(state);
  for (const c of list) { const r = reports.get(c.id); if (r?.born) s.natives += r.born; }
  s.natives = Math.min(s.natives, n + 1);
  if (s.firstBirth === null && s.natives >= 0.01 && n) { s.firstBirth = day; once(state, 'cry'); }
  if (s.firstBirth !== null && day - s.firstBirth >= 18 * 360) once(state, 'natives');
  for (const p of POLICIES) for (const [a, v] of Object.entries(optionOf(state, p.id).marks ?? {})) s.marks[a as Axis] += v!;
  for (const a of AXES) s.marks[a] *= 1 - S.marksFade;
  // 사기, 통합, 정당성, 양극화가 목표로 다가간다
  const goal = { cohesion: sum(cohesionRows(state, reports)), legit: sum(legitRows(state)), polar: sum(polarRows(state, reports)) };
  for (const c of list) { const r = reports.get(c.id); c.losses = c.losses.filter(([d]) => day - d <= S.morale.deathMonths * 30); if (c.people && r) c.morale = clip(c.morale + (clip(sum(moraleRows(state, c, r))) - c.morale) * S.speed.morale); }
  for (const k of ['cohesion', 'legit', 'polar'] as const) s[k] = clip(s[k] + (clip(goal[k]) - s[k]) * S.speed[k]);
  // 위기: 인구의 5% 이상이 사는 거점에서 식량·물 부족, 정전, 과열 3단계
  const bad = list.some((c) => { const r = reports.get(c.id); return r && c.people >= n * S.legit.crisisShare && c.people > 0 && (r.life.food > 0 || r.life.water > 0 || r.blackout > 0.02 || r.overheat >= RULES.heat.stages.at(-1)!.at); });
  s.crisis = bad ? s.crisis + 1 : 0;
  if (bad) s.calm = day;
  const hungry = list.some((c) => { const r = reports.get(c.id); return r && c.people && (r.life.food > 0 || r.life.water > 0); }), dark = list.some((c) => c.people && (reports.get(c.id)?.blackout ?? 0) > 0.02);
  if (hungry) s.short++; else { if (s.short >= S.winterMonths) remember(state, 'winter'); s.short = 0; }
  if (dark) s.dark++; else { if (s.dark >= S.darkMonths) remember(state, 'dark'); s.dark = 0; }
  if (s.dead >= n * S.mournShare && s.dead > 0 && n && day - s.mourned >= S.mournYears * 360) { s.mourned = day; milestone(state, 'mourn', '큰 희생을 추모함'); for (const id of ['mourn', 'grief', 'blame']) remember(state, id); }
  s.dead = 0;
  // 한 번뿐인 기억
  n = awake(state);
  const asleep = list.reduce((a, c) => a + sleepersOf(c), 0) + state.missions.reduce((a, m) => a + (m.kind === 'thaw' ? m.people : m.kind === 'transport' ? m.left.full + m.flights.reduce((b, f) => b + (f.cargo?.full ?? 0), 0) + m.runs.reduce((b, q) => b + (q.cargo?.full ?? 0), 0) : 0), 0);
  if (!s.base) s.base = asleep / 100 + n;
  if (n && !asleep) once(state, 'awake');
  for (const k of S.milestones) if (n >= s.base * k) once(state, `crowd${k}`, 'crowd', `인구가 출발할 때의 ${k}배`);
  const top = Math.max(1, ...list.flatMap((c) => c.facilities.map((f) => f.tier ?? 1)));
  for (; s.tier < top; s.tier++) { remember(state, `age${s.tier + 1}`); milestone(state, `age${s.tier + 1}`, `첫 티어 ${s.tier + 1} 시설`); }
  if (list.some((c) => c.kind === 'orbit')) milestone(state, 'orbit', '첫 우주 거점');
  if (state.ships.length) milestone(state, 'ship', '첫 화물선');
  if (list.some((c) => c.kind === 'surface' && systemOf(state, c.bodyId) !== systemOf(state, state.bodyId))) milestone(state, 'far', '다른 천체계의 첫 거점');
  if (day - s.calm >= S.calmYears * 360) { s.calm = day; remember(state, 'loose'); }
  // 한 해의 경험
  const y = s.year, labor = list.reduce((a, c) => { const u = reports.get(c.id)?.labor.used; return u ? { all: a.all + u.ai + u.drone + u.android + u.human, human: a.human + u.human } : a; }, { all: 0, human: 0 });
  y.months++; y.crisis += bad ? 1 : 0; y.legit += s.legit; y.machine += labor.all ? 1 - labor.human / labor.all : 0;
  if (y.months >= 12) {
    const crisis = y.crisis / y.months, grown = y.people ? n / y.people - 1 : 0, lived: Record<Axis, number> = {
      expand: 50 * clip(grown / 0.06, -1, 1) + (y.finds ? 30 : 0) - 30 * crisis, venture: 30 - Math.min(60, 30 * y.disasters) - 40 * crisis,
      consensus: 50 - y.legit / y.months - 20 * crisis + (n < 30 ? 20 : 0), ai: 200 * (y.machine / y.months - 0.5) };
    s.track.push(AXES.map((a) => axesOf(state)[a])); if (s.track.length > 6) s.track.shift();
    for (const a of AXES) { s.past[a].push(clip(lived[a], -100, 100)); if (s.past[a].length > S.experienceYears) s.past[a].shift(); }
    s.natives += (n - s.natives) * S.nativeTurn;
    s.peoples.push(n); if (s.peoples.length > 6) s.peoples.shift();
    s.year = { months: 0, crisis: 0, legit: 0, machine: 0, people: n, disasters: 0, finds: 0 };
  }
  if (day / 30 % 6 === 0) { s.history.push({ day, people: n, asleep: asleep / 100, morale: meanMorale(state), cohesion: s.cohesion, legit: s.legit, polar: s.polar, research: state.research.total }); if (s.history.length > 1200) s.history.shift(); }
}
/** 사람이 오면 사기를 인구 비율로 섞는다 (12.1) */
export function mixMorale(c: Colony, people: number, morale: number) { if (people > 0) c.morale = (c.morale * c.people + morale * people) / (c.people + people); }
export { medicalOf };
