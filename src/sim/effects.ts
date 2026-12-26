import { FACILITIES, MEGA, RULES, TECHS, techFor, facilityDef } from './data';
import { POLICIES, optionOf } from './policy';
import type { Colony, Field, FacilityDef, GameState, Modifier } from './types';
import { cycleOf } from './world';
import type { TraceRow } from '../world';

/** 기술, 반복 연구, 모디파이어(12.3)가 주는 효과를 대상 이름마다 모은다. 상태를 바꾸지 않는다 */
export const FIELDS: Field[] = ['life', 'energy', 'industry', 'space'];
export const FIELD_NAME: Record<Field, string> = { life: '생활', energy: '에너지', industry: '산업', space: '우주' };
interface Effect { label: string; op: 'mul' | 'add'; value: number; colonyId?: number; /** 거점을 가리지 않을 때만 센다 */ wide?: boolean }

/** 반복 연구의 계열 (10.7). 이름의 앞에 분야를 붙인다 */
export interface Series { id: string; field: Field; name: string; target: string; step: number; text: string }
const common = (f: Field): Series[] => [
  ...(f === 'industry' ? [{ id: 'extract', name: '채취 효율 개선', target: 'out.채취', text: '채취 시설 산출 +5%' }, { id: 'produce', name: '가공 효율 개선', target: 'out.생산', text: '생산 시설 산출 +5%' }] : [{ id: 'output', name: `${FIELD_NAME[f]} 효율 개선`, target: `out.${f}`, text: '이 분야 시설 산출 +5%' }]).map((x) => ({ ...x, step: 0.05 })),
  { id: 'labor', name: `${FIELD_NAME[f]} 자동화`, target: `labor.${f}`, step: -0.05, text: '이 분야 시설의 요구 관리력 −5%' },
  { id: 'upkeep', name: `${FIELD_NAME[f]} 공정 재활용 프로세스 개선`, target: `upkeep.${f}`, step: -0.05, text: '이 분야 시설 유지비 −5%' },
  { id: 'cost', name: `${FIELD_NAME[f]} 시공 표준화`, target: `cost.${f}`, step: -0.05, text: '이 분야 시설 건설 비용 −5%' },
].map((x) => ({ ...x, id: `${f}.${x.id}`, field: f }));
export const SERIES: Series[] = [
  ...common('life'), { id: 'life.support', field: 'life', name: '정착민 생활 지원 개선', target: 'need.support', step: -0.03, text: '사람의 소비재와 편의 요구 −3%' },
  ...common('energy'), { id: 'energy.heat', field: 'energy', name: '에너지 폐열 저감', target: 'heat.energy', step: -0.05, text: '에너지 시설이 만드는 폐열 −5%' },
  ...common('industry'),
  ...common('space'), { id: 'space.fuel', field: 'space', name: '우주 추진제 절감', target: 'fuel', step: -0.03, text: '우주 미션 추진제 −3%' },
];
/** 시설의 연구 분야: T1을 여는 기술의 분야. 개척선 전용 시설은 하는 일로 정한다 */
const fields = new Map<string, Field>();
export function fieldOf(type: string): Field {
  let f = fields.get(type);
  if (!f) fields.set(type, f = techFor(type)?.field ?? (facilityDef(type).category === '에너지' ? 'energy' : facilityDef(type).category === '특수' ? 'space' : 'life'));
  return f;
}
/** 지금 남아 있는 크기 (12.3): 그대로 / 직선으로 줄어듦 / 지수로 줄어듦 */
export function strengthOf(m: Modifier, day: number): number {
  if (m.days === null) return 1;
  const past = (day - m.from) / m.days;
  if (past >= 1) return 0;
  return m.decay === 'flat' ? 1 : m.decay === 'linear' ? 1 - past : Math.exp(-3 * past);
}
export const amountOf = (m: Modifier, day: number) => (m.op === 'mul' ? 1 + (m.value - 1) * strengthOf(m, day) : m.value * strengthOf(m, day));
const memo = new WeakMap<GameState, { key: string; map: Map<string, Effect[]> }>();
function effectsOf(state: GameState): Map<string, Effect[]> {
  const key = `${state.rev}|${Math.floor(state.day / RULES.time.daysPerMonth)}|${state.modifiers.length}`, old = memo.get(state);
  if (old?.key === key) return old.map;
  const map = new Map<string, Effect[]>(), put = (target: string, e: Effect) => { const list = map.get(target); if (list) list.push(e); else map.set(target, [e]); };
  const done = new Set(state.research.done);
  for (const t of TECHS) if (t.effects && done.has(t.id)) for (const [target, value] of t.effects) put(target, { label: t.name, op: target === 'gravity' ? 'add' : 'mul', value });
  for (const s of SERIES) { const n = state.research.repeat[s.id] ?? 0; if (n) put(s.target, { label: `${s.name} ${n}회`, op: 'mul', value: Math.max(1 - RULES.research.repeat.cap, 1 + s.step * n) }); }
  for (const m of state.modifiers) { const v = amountOf(m, state.day); if (v !== (m.op === 'mul' ? 1 : 0)) put(m.target, { label: m.name, op: m.op, value: v, colonyId: m.colonyId }); }
  if (!state.options.calm) put('out.solar', { label: '항성 활동 주기', op: 'mul', value: 1 + RULES.events.cycle.solar * cycleOf(state) });
  // 거대 구조물 (3.5): 쉬게 한 것은 세지 않는다
  for (const m of state.megas) {
    const s = m.step - 1, on = m.facility === undefined || !state.colonies.some((c) => c.facilities.some((f) => f.id === m.facility && f.idle)), G = RULES.mega;
    if (!on || s < 1) continue;
    if (m.kind === 'megayard') { const v = G.yard[s]; if (v !== 1 && v) put('yard.speed', { label: '우주 거대 조선소', op: 'mul', value: v }); }
    if (m.kind === 'compute') put('research.all', { label: '우주 연산 센터', op: 'mul', value: 1 + G.computeAll * MEGA.share[s] });
    if (m.kind === 'supercomputer' && s === 3) put('research.all', { label: '중앙 슈퍼컴퓨터', op: 'mul', value: 1 + G.superAll });
  }
  for (const p of POLICIES) {
    const one = (c: number | undefined, wide = false) => { for (const [target, value] of optionOf(state, p.id, c).effects ?? []) put(target, { label: `정책: ${p.name} ${optionOf(state, p.id, c).name}`, op: 'mul', value, ...(c !== undefined ? { colonyId: c } : {}), ...(wide ? { wide } : {}) }); };
    if (!state.colonies.some((c) => state.policy.here[c.id]?.[p.id] !== undefined)) one(undefined);
    else { one(undefined, true); for (const c of state.colonies) one(c.id); }
  }
  memo.set(state, { key, map });
  return map;
}
const NONE: Effect[] = [];
/** colony를 주면 그 거점에만 걸린 효과도 함께 센다 */
const listOf = (state: GameState, target: string, colony?: number) => { const all = effectsOf(state).get(target); return all ? all.filter((e) => e.wide ? colony === undefined : e.colonyId === undefined || e.colonyId === colony) : NONE; };
/** 곱하는 효과를 모두 곱한 값 */
export const factor = (state: GameState, target: string, colony?: number) => { let v = 1; for (const e of listOf(state, target, colony)) if (e.op === 'mul') v *= e.value; return v; };
/** 더하는 효과의 합 */
export const bonus = (state: GameState, target: string, colony?: number) => { let v = 0; for (const e of listOf(state, target, colony)) if (e.op === 'add') v += e.value; return v; };
export const factorRows = (state: GameState, target: string, colony?: number): TraceRow[] => listOf(state, target, colony).filter((e) => e.op === 'mul').map((e) => [e.label, '×', e.value]);
export const bonusRows = (state: GameState, target: string, colony?: number): TraceRow[] => listOf(state, target, colony).filter((e) => e.op === 'add').map((e) => [e.label, '+', e.value]);
/** 시설 산출에 곱하는 효과의 대상 이름들 */
export const outputTargets = (def: FacilityDef) => { const f = fieldOf(def.id); return ['out.all', f === 'industry' ? `out.${def.category}` : `out.${f}`, `out.${def.id}`]; };
export function addModifier(state: GameState, m: Omit<Modifier, 'id' | 'from'> & { from?: number }): Modifier {
  const next = { ...m, id: state.nextId++, from: m.from ?? state.day };
  state.modifiers.push(next); state.rev++;
  return next;
}
/** 다 사라진 모디파이어를 치운다 */
export function dropModifiers(state: GameState) {
  const left = state.modifiers.filter((m) => m.days === null || state.day - m.from < m.days);
  if (left.length !== state.modifiers.length) { state.modifiers = left; state.rev++; }
}
/** 이 거점에 미치는 의료 시설의 가장 높은 티어. 원격 의료망이 있으면 같은 천체의 것도 친다. 없으면 0 */
export function medicalOf(state: GameState, colony: Colony): number {
  const wide = factor(state, 'medical.wide') > 1;
  return Math.max(0, ...state.colonies.filter((c) => c === colony || wide && !c.abandoned && c.bodyId === colony.bodyId).flatMap((c) => c.facilities.filter((f) => facilityDef(f.type).medical && !f.idle && !f.demolishing && !f.broken).map((f) => f.tier ?? 1)));
}
const NAMES: Record<string, string> = {
  elevator: '우주 엘리베이터 용량', swarm: '다이슨 스웜 에너지',
  sick: '전염병으로 줄어드는 인구 (매달)', 'debris.chance': '우주 쓰레기 확률', 'flare.harm': '플레어 피해', 'flare.chance': '플레어 빈도',
  morale: '사기', cohesion: '통합', legit: '정당성', polar: '양극화', birth: '자연 증가', comfort: '편의', 'need.food': '주민 식량 소비', 'need.water': '주민 물 소비', 'need.goods': '주민 소비재 소비', 'need.support': '주민의 소비재와 편의 요구',
  'labor.human': '사람 관리력', 'labor.drone': '드론 관리력', 'labor.android': '안드로이드 관리력', 'labor.ai': '메인 AI 관리력', 'labor.all': '시설의 요구 관리력', 'out.all': '모든 시설 산출', 'out.site': '시설 산출', 'use.site': '시설 입력', 'use.water': '시설의 물 사용', 'recycle.energy': '물 쓰는 시설의 에너지',
  'research.all': '연구소 연구', 'research.site': '시설 운용 연구', 'research.need': '필요 연구량', 'build.days': '공사 기간', 'cost.all': '건설 비용', 'accident.chance': '사고 확률', 'accident.life': '생명유지 사고 확률', 'accident.harm': '사고 피해', 'disease.chance': '질병 확률', 'disease.harm': '질병 피해', fuel: '추진제 소모', 'make.people': '인공자궁 가동', 'make.drones': '드론 생산', 'make.androids': '안드로이드 생산',
  'energy.use': '에너지 소비', 'heat.energy': '에너지 시설의 폐열', 'heat.body': '천체에 쌓이는 열', travel: '이동 시간', 'policy.penalty': '정책 변경 불이익', 'storage.energy': '에너지 저장 상한', 'machine.upkeep': '드론과 안드로이드 유지비', gravity: '중력 적응', upkeep: '유지비',
};
/** 효과 대상의 이름 */
export function targetName(t: string): string {
  if (NAMES[t]) return NAMES[t];
  const [a, b] = t.split('.'), who = (FIELD_NAME as Record<string, string>)[b] ?? (FACILITIES.some((f) => f.id === b) ? facilityDef(b).name : b);
  return a === 'out' ? `${who} 산출` : a === 'cost' ? `${who} 건설 비용` : a === 'labor' ? `${who} 요구 관리력` : a === 'upkeep' ? `${who} 유지비` : a === 'focus' ? `${who} 연구 몫` : a === 'research' ? `${who} 연구` : t;
}
export const effectText = (m: { op: 'mul' | 'add'; target: string }, v: number) => `${targetName(m.target)} ${m.op === 'mul' ? `${v < 1 ? '−' : '+'}${Math.abs((v - 1) * 100).toFixed(Math.abs(v - 1) < 0.1 ? 1 : 0)}%` : `${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(1)}`}`;
