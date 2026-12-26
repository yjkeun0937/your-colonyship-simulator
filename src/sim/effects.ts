import { RULES, TECHS, techFor, facilityDef } from './data';
import type { Field, FacilityDef, GameState, Modifier } from './types';
import type { TraceRow } from '../world';

/** 기술, 반복 연구, 모디파이어(12.3)가 주는 효과를 대상 이름마다 모은다. 상태를 바꾸지 않는다 */
export const FIELDS: Field[] = ['life', 'energy', 'industry', 'space'];
export const FIELD_NAME: Record<Field, string> = { life: '생활', energy: '에너지', industry: '산업', space: '우주' };
interface Effect { label: string; op: 'mul' | 'add'; value: number; colonyId?: number }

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
  memo.set(state, { key, map });
  return map;
}
const NONE: Effect[] = [];
/** colony를 주면 그 거점에만 걸린 효과도 함께 센다 */
const listOf = (state: GameState, target: string, colony?: number) => { const all = effectsOf(state).get(target); return all ? all.filter((e) => e.colonyId === undefined || e.colonyId === colony) : NONE; };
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
