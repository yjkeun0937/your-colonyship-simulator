import { FACILITIES, RULES, defOf, facilityDef, resource } from '../sim/data';
import { factorRows, factor } from '../sim/effects';
import { aiLabor, crewOf, crewSize, fullSupply, laborRoom, mightOf } from '../sim/labor';
import { spareLabor } from '../sim/missions';
import { linksOf } from '../sim/beam';
import { nameIn } from '../sim/site';
import type { Colony, Facility, FacilityDef, ResourceId } from '../sim/types';
import type { TraceRow } from '../world';
import { reportOf, state } from '../app/store';
import { exact, num, signedInt, times, traceValue } from './format';

/** 여러 창이 함께 쓰는 산출 내역 (13.14). 한 줄은 [이름, 값] */
export type Lines = [string, string][];
export const lines = (rows: TraceRow[]): Lines => rows.map((x) => [x[0], traceValue(x, '')]);
/** 같은 시설끼리 묶어 더한다 */
function byType(c: Colony, value: (f: Facility) => number, show: (v: number) => string = (v) => `+${num(v)}`): Lines {
  return FACILITIES.flatMap((d) => { const list = c.facilities.filter((f) => f.type === d.id && value(f)), v = list.reduce((a, f) => a + value(f), 0); return v ? [[`${nameIn(c, d.id)}${list.length > 1 ? ` ×${list.length}` : ''}`, show(v)] as [string, string]] : []; });
}
const resultOf = (c: Colony, f: Facility) => reportOf(c).results.get(f.id);
export const housingRows = (c: Colony): Lines => byType(c, (f) => resultOf(c, f)?.housing ?? 0);
export function comfortRows(c: Colony): Lines {
  const r = reportOf(c), idle = RULES.people.idleComfort;
  return [...byType(c, (f) => resultOf(c, f)?.comfort ?? 0), ...(r.idlePeople ? [[`쉬는 사람 ${num(r.idlePeople)} × ${idle}`, `+${num(r.idlePeople * idle)}`] as [string, string]] : []), ...(r.heatLoss ? [['과열', times(1 - r.heatLoss)] as [string, string]] : []), ...lines(factorRows(state(), 'comfort', c.id))];
}
/** 비율 1.00에 드는 편의 */
const comfortNeed = (c: Colony) => { const r = reportOf(c); return r.comfortRatio ? r.comfort / r.comfortRatio : c.people; };
export const housingRatioRows = (c: Colony): Lines => [['총 거주', num(reportOf(c).housing)], ['주민', `÷ ${c.people}단위`]];
export const comfortRatioRows = (c: Colony): Lines => [['총 편의', num(reportOf(c).comfort)], [`필요한 편의 (주민 ${c.people} × 환경·중력 ${(comfortNeed(c) / (c.people || 1)).toFixed(2)})`, `÷ ${num(comfortNeed(c))}`]];
export const ratioText = (v: number | null) => v?.toFixed(2) ?? '-';
export function supplyRows(c: Colony): Lines {
  const g = state(), k = mightOf(g), machine = (name: string, m: { active: number; stored: number }, x: number): [string, string] => [x === 1 ? name : `${name} ${m.active + m.stored} ${times(x)}`, num((m.active + m.stored) * x)], human = factor(g, 'labor.human', c.id);
  return [['메인 AI', num(aiLabor(g, c))], [human === 1 ? '사람' : `사람 ${c.people} ${times(human)}`, num(c.people * human)], machine('드론', c.drones, k.drone), machine('안드로이드', c.androids, k.android)];
}
export function roomRows(c: Colony): { rows: Lines; total: string; note?: string } {
  const g = state(), crew = crewOf(g.missions, c.id), room = laborRoom(g, c);
  return { rows: [...supplyRows(c), ['시설이 필요한 양', `−${num(reportOf(c).labor.need)}`], ['공사에 묶임', `−${num(crewSize(crew))}`]], total: signedInt(room.balance), note: room.human < 0 ? '사람만 할 수 있는 일자리에 사람이 모자라, 그 모자란 수를 보입니다.' : undefined };
}
/** 시설이 필요한 관리력 */
export const needRows = (c: Colony): Lines => byType(c, (f) => reportOf(c).labor.fill.get(f.id)?.need ?? 0, num);
/** 시설과 공사에 쓰는 몫과 낼 수 있는 몫 */
export function usedRows(c: Colony, k: 'human' | 'drone' | 'android' | 'ai', all: number): Lines { return [['시설에 배치', num(reportOf(c).labor.used[k])], ['공사에 묶임', num(crewOf(state().missions, c.id)[k])], ['낼 수 있는 관리력', num(all)]]; }
export const growRows = (c: Colony, kind: 'people' | 'drones' | 'androids'): Lines => byType(c, (f) => (facilityDef(f.type).grows === kind ? resultOf(c, f)?.grows ?? 0 : 0), (v) => `+${v.toFixed(3)}`);
/** 자원의 저장 상한 */
export function capRows(c: Colony, id: ResourceId): Lines {
  const k = id === 'energy' ? factor(state(), 'storage.energy') : 1, group = resource[id].storage, total = reportOf(c).caps[id];
  const own = (f: Facility) => { const d = defOf(f); return f.demolishing || f.broken ? 0 : (d.baseCap ?? 0) + (d.storage && !f.idle && d.storage.group === group ? d.storage.amount * k : 0); };
  const rest = total - c.facilities.reduce((a, f) => a + own(f), 0);
  return [...byType(c, own), ...(rest > 0.5 ? [['함께 쓰는 화물 구획과 탱크의 빈 몫', `+${num(rest)}`] as [string, string]] : [])];
}
/** 시설 하나가 매달 쓰는 자원 */
export function useRows(d: FacilityDef, id: ResourceId, need: number, got: number): Lines {
  const base = d.inputs[id] ?? 0;
  return [['기준 입력', exact(base)], ...(base && Math.abs(need / base - 1) > 0.004 ? [[d.raw.includes(id) ? '정책과 연구' : '환경, 정책과 연구', times(need / base)] as [string, string]] : []), ...(need && Math.abs(got / need - 1) > 0.004 ? [['가동률', times(got / need)] as [string, string]] : [])];
}
/** 사람 일이나 안드+ 일을 더 맡을 수 있는 몫 */
export function gradeRoomRows(c: Colony, grade: 'human' | 'android'): Lines {
  const s = fullSupply(state(), c), fill = reportOf(c).labor.fill, need = (g: string) => c.facilities.reduce((a, f) => a + (facilityDef(f.type).grade === g ? fill.get(f.id)?.need ?? 0 : 0), 0), all = laborRoom(state(), c).drone;
  const own: Lines = grade === 'human' ? [['사람의 관리력', num(s.human)], ['사람만 하는 일자리', `−${num(need('human'))}`]] : [['사람, 메인 AI, 안드로이드의 관리력', num(s.human + s.ai + s.android)], ['사람만 하는 일자리와 안드+ 일자리', `−${num(need('human') + need('android'))}`]];
  return [...own, ['넘을 수 없는 전체 남는 관리력', signedInt(all)]];
}
/** 시설 하나의 거주나 편의. k = 가동률과 완성도 */
export const liveRows = (base: number, now: number, k: number): Lines => [['기준값', exact(base)], ...(Math.abs(k - 1) > 0.004 ? [['가동률', times(k)] as [string, string]] : []), ...(k && Math.abs(now / base / k - 1) > 0.004 ? [['자리의 편의', times(now / base / k)] as [string, string]] : [])];
/** 공사에 새로 넣을 수 있는 관리력 */
export function spareRows(c: Colony): Lines { const s = spareLabor(state(), c); return [['메인 AI', num(s.ai)], ['사람', num(s.human)], ['드론', num(s.drone)], ['안드로이드', num(s.android)]]; }
/** 전송소들이 다룰 수 있는 양과 지금 쓰는 양 */
export function linkRows(c: Colony): Lines {
  const g = state(), end = (id: number | null) => (id === null ? '다이슨 스웜' : g.colonies.find((x) => x.id === id)?.name ?? '');
  return [...byType(c, (f) => (linksOf(c).includes(f) ? defOf(f).beam! : 0)), ...g.beams.filter((b) => b.from === c.id || b.to === c.id).map((b): [string, string] => [b.from === c.id ? `보냄: ${end(b.to)}` : `받음: ${end(b.from)}`, `−${num(b.amount)}`])];
}
