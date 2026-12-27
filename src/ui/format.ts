import { entries, resource } from '../sim/data';
import { dateOf } from '../sim/tick';
import type { TraceRow } from '../world';
import type { Amounts, Crew, GameState } from '../sim/types';

export const num = (v: number) => (Math.abs(v) < 10 && Math.abs(v % 1) > 0.049 ? v.toFixed(1) : Math.round(v).toLocaleString());
/** 설명에 적는 기준값: 소수 둘째 자리까지 그대로 */
export const exact = (v: number) => (Math.round(v * 100) / 100).toLocaleString();
export const signed = (v: number) => (Math.abs(v) < 0.05 ? '0' : (v > 0 ? '+' : '−') + num(Math.abs(v)));
export const signedInt = (v: number) => `${v < 0 ? '−' : ''}${Math.round(Math.abs(v))}`;
export const times = (v: number) => `×${v.toFixed(2)}`;
export const pct = (v: number) => `${Math.round(v * 100)}%`;
/** 효율의 글자색: 90~110% 흰색, 넘으면 녹색, 못 미치면 빨강. 화면에 보이는 자릿수로 가른다 */
export const gainTone = (v: number) => { const n = Math.round(v * 100); return n > 110 ? 'pos' : n < 90 ? 'bad' : 'even'; };
/** 비용 배율의 글자색: ×0.9~×1.1 흰색, 넘으면 빨강, 못 미치면 녹색 */
export const costTone = (v: number) => { const n = Math.round(v * 100); return n > 110 ? 'bad' : n < 90 ? 'pos' : 'even'; };
export const amounts = (a: Amounts) => entries(a).filter(([, v]) => v > 0.04).map(([r, v]) => `${resource[r].name} ${num(v)}`).join(', ') || '없음';
export function dateText(state: GameState, day = state.day) { const d = dateOf(state, day); return `${d.year}년 ${d.month}월 ${d.day}일`; }
/** 도착한 날부터 지난 기간 */
export function sinceText(state: GameState) {
  const now = dateOf(state), two = (v: number) => String(v).padStart(2, '0');
  return `+${two(now.year - state.startYear)}년 ${two(now.month - 1)}월 ${two(now.day - 1)}일`;
}
export const crewText = (c: Crew) => [['메인 AI', c.ai], ['사람', c.human], ['드론', c.drone], ['안드로이드', c.android]].filter(([, n]) => (n as number) > 0.04).map(([k, n]) => `${k} ${num(n as number)}`).join(', ') || '없음';
/** 계산 과정의 값: 비율이면 %, 기준값이면 숫자 */
export const traceValue = ([, op, v]: TraceRow, unit: string) => {
  if (op === '×') return `×${v.toFixed(2)}`;
  const text = unit === '%' ? `${Math.round(v * 100)}%` : `${num(v)}${unit}`;
  return op === '+' ? (v >= 0 ? `+${text}` : text) : text;
};
export const GRADE = { auto: '자동', drone: '드론+', android: '안드+', human: '사람' } as const;
/** 받침에 맞춘 '로/으로'. 받침이 없거나 ㄹ이면 '로' */
export const toward = (name: string) => { const c = name.charCodeAt(name.length - 1) - 0xac00, k = c >= 0 && c < 11172 ? c % 28 : 0; return `${name}${k && k !== 8 ? '으로' : '로'}`; };
