import { RULES, TECHS } from './data';
import policiesJson from '../data/policies.json';
import type { GameState, PolicyState } from './types';

/** 정책 (12.4). 전역 정책이 있고, 거점마다 다르게 정할 수 있다. 효과는 effects.ts가 모은다 */
export type Axis = 'expand' | 'venture' | 'consensus' | 'ai';
export interface PolicyOption {
  id: string; name: string; text: string; effects?: [string, number][];
  /** 사기 목표에 더하는 값. buffer면 통합의 완충을 곱하고, unless의 자원이 모자라는 달에는 없다 */ morale?: number; buffer?: boolean; unless?: 'food' | 'goods';
  legit?: number; polar?: number; /** 유지하는 동안 매달 성향에 남기는 흔적 */ marks?: Partial<Record<Axis, number>>;
  /** 이 선택지를 여는 기술을 찾는 이름. 없으면 선택지 id */ lock?: string;
}
export interface PolicyDef { id: string; name: string; group: string; base: string; /** 거점마다 다르게 정할 수 없음 */ wide?: boolean; options: PolicyOption[] }
export const POLICIES = policiesJson as unknown as PolicyDef[];
const byId = new Map(POLICIES.map((p) => [p.id, p])), S = RULES.society.policy;
export const policyDef = (id: string) => byId.get(id)!;
export const newPolicies = (): PolicyState => ({ all: Object.fromEntries(POLICIES.map((p) => [p.id, p.base])), here: {}, next: [], last: {}, since: {} });
/** 거점에 지금 적용되는 선택지. 거점을 주지 않으면 전역 정책이다 */
export const optionId = (state: GameState, id: string, colony?: number) => (colony === undefined ? undefined : state.policy.here[colony]?.[id]) ?? state.policy.all[id];
export function optionOf(state: GameState, id: string, colony?: number): PolicyOption { const p = policyDef(id), k = optionId(state, id, colony); return p.options.find((o) => o.id === k) ?? p.options.find((o) => o.id === p.base)!; }
/** 이 선택지를 여는 기술 */
export const lockOf = (id: string, o: PolicyOption) => TECHS.find((t) => t.policy?.includes(`${id}.${o.lock ?? o.id}`));
export const policyProblem = (state: GameState, id: string, option: string): string | null => { const t = lockOf(id, policyDef(id).options.find((o) => o.id === option)!); return t && !state.research.done.includes(t.id) ? `연구 필요: ${t.name}` : null; };
/** 전역 정책을 따르는 거점 */
export const followers = (state: GameState, id: string) => state.colonies.filter((c) => !c.abandoned && state.policy.here[c.id]?.[id] === undefined);
export const scopeKey = (id: string, colony: number | null) => `${id}|${colony ?? ''}`;
/** 지금 바꾸면 붙는 불이익의 크기(0~1)와 이어지는 개월 (정책 변경 페널티) */
export function changeCost(state: GameState, id: string, colony: number | null) {
  const month = state.day / 30, last = state.policy.last[scopeKey(id, colony)];
  const k = month < S.freeMonths || last === undefined ? 0 : Math.max(0, 1 - (month - last / 30) / S.months);
  return { share: k, months: S.fade * k };
}
/** 시행까지 걸리는 개월. 협의면 석 달, 위임이거나 첫해면 바로 */
export const delayOf = (state: GameState) => (state.day / 30 < S.freeMonths || state.policy.all.decision === 'delegate' ? 0 : S.delay);
