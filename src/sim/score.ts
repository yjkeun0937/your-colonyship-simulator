import { SCORE, TECHS } from './data';
import { GRADES } from './departure';
import { bodyOf } from './explore';
import { running } from './labor';
import { finished } from './mega';
import { sleepersOf } from './missions';
import { addLog } from './state';
import { systemOf } from './society';
import { aboard } from './transport';
import type { Colony, EndId, GameState } from './types';

/** 점수와 결말 (1.2, 13.13) */
export const ENDS: Record<EndId, { name: string; icon: string; text: string }> = {
  wiped: { name: '전멸', icon: '🕯️', text: '깨어 있는 사람도, 잠든 사람도, 기계도 남지 않았습니다.' },
  machines: { name: 'AI만 생존', icon: '🤖', text: '사람이 사라진 뒤에도 기계는 10년 동안 불을 켜 두었습니다. 돌아올 사람은 없습니다.' },
  asleep: { name: '잠든 배', icon: '❄️', text: '아무도 깨어 있지 않은 채 10년이 지났습니다. 포드 속 사람들은 아직 도착한 줄 모릅니다.' },
  year: { name: '점수 연도', icon: '🏛️', text: '정한 해가 되었습니다. 이 해의 정착지를 역사에 적습니다. 이야기는 계속됩니다.' },
  quit: { name: '여기까지', icon: '📖', text: '정착지의 기록을 여기서 덮습니다.' },
};
export const isFailure = (kind: EndId) => kind === 'wiped' || kind === 'machines' || kind === 'asleep';

/** 이동하는 사람까지 모두 센 인구(명) */
export function headcount(state: GameState) {
  let awake = 0, asleep = 0;
  for (const c of state.colonies) { awake += c.people * 100; asleep += sleepersOf(c); }
  // 아직 자재와 인원을 덜어 내지 않은 미션의 사람은 거점에서 이미 셌다
  for (const m of state.missions) {
    if (m.status === 'waiting' && !m.paidUp) continue;
    if (m.kind === 'thaw') asleep += m.people;
    else if (m.kind === 'transport') { const x = aboard(m); awake += x.people * 100; asleep += x.full; }
    else if (m.kind === 'expedition') awake += m.party.people * 100;
  }
  return { awake, asleep, total: awake + asleep };
}
/** 가동 중인 시설이 충분한 거점 (1.2 개척) */
const working = (c: Colony) => !c.abandoned && c.kind !== 'ship' && c.facilities.filter(running).length >= SCORE.expand.facilities;
/** 처음 정착한 천체 밖으로 넓힌 곳 */
export function reachOf(state: GameState) {
  const home = state.home ?? state.bodyId, list = state.colonies.filter(working), name = (id: string) => (id === 'belt' ? '소행성대' : `${bodyOf(state, id).name} 천체계`);
  const bodies = [...new Set(list.map((c) => c.bodyId))].filter((id) => id !== home), systems = [...new Set(bodies.map((id) => systemOf(state, id)))].filter((id) => id !== systemOf(state, home));
  const gas = (c: Colony) => bodyOf(state, c.bodyId).type === 'gas', stations = [
    ...(list.some((c) => c.kind === 'orbit' && !c.habitat && !gas(c)) ? ['행성·위성 궤도'] : []), ...(list.some((c) => c.kind === 'orbit' && !c.habitat && gas(c)) ? ['가스 행성 궤도'] : []),
    ...(state.swarm > 0 ? ['다이슨 스웜'] : []), ...(state.colonies.some((c) => c.habitat && !c.abandoned) ? ['우주 거대 거주구'] : [])];
  return { bodies: bodies.map((id) => bodyOf(state, id).name), systems: systems.map(name), stations };
}
export interface Part { id: 'growth' | 'tech' | 'expand' | 'arks'; name: string; value: number; max: number; rows: [string, string][] }
export interface Result { parts: Part[]; sum: number; factors: [string, number][]; factor: number; total: number; verdict: string; tags: string[] }
const n = (v: number) => Math.round(v).toLocaleString('en-US');
export function scoreOf(state: GameState): Result {
  const S = SCORE, now = headcount(state).total, from = Math.max(100, state.boarded), grown = now / from, X = S.expand;
  const growth = now > from ? Math.min(S.growth.max, S.growth.max * Math.log(grown) / Math.log(S.growth.times)) : 0;
  const start = new Set(state.research.start), all = TECHS.filter((t) => !start.has(t.id)), done = all.filter((t) => state.research.done.includes(t.id)).length, repeats = Object.values(state.research.repeat).reduce((a, v) => a + v, 0);
  const know = all.length ? S.tech.max * done / all.length : 0, again = Math.min(S.tech.repeat, repeats), r = reachOf(state), some = (list: string[]) => (list.length ? list.join(', ') : '없음');
  const worlds = Math.min(X.bodyMax, r.bodies.length * X.body), systems = Math.min(X.systemMax, r.systems.length * X.system), stations = Math.min(X.stationMax, r.stations.length * X.station);
  const parts: Part[] = [
    { id: 'growth', name: '성장', value: growth, max: S.growth.max, rows: [['출발 인구', `${n(from)}명`], ['지금 인구', `${n(now)}명 (×${grown.toFixed(2)})`], ['만점', `${S.growth.times}배`]] },
    { id: 'tech', name: '기술', value: know + again, max: S.tech.max + S.tech.repeat, rows: [['현지에서 마친 기술', `${done} / ${all.length} (${n(know)}점)`], ['반복 연구', `${repeats}회 (${again}점)`]] },
    { id: 'expand', name: '개척', value: worlds + systems + stations, max: X.bodyMax + X.systemMax + X.stationMax, rows: [['다른 천체', `${some(r.bodies)} (${worlds}점)`], ['다른 천체계', `${some(r.systems)} (${systems}점)`], ['우주 거점의 종류', `${some(r.stations)} (${stations}점)`], ['세는 거점', `가동 중인 시설 ${X.facilities}개 이상`]] },
    { id: 'arks', name: '새 개척선', value: S.arks[Math.min(S.arks.length - 1, state.arks.length)], max: S.arks.at(-1)!, rows: [['출항한 새 개척선', `${state.arks.length}척`]] },
  ];
  const sum = parts.reduce((a, p) => a + p.value, 0), factors: [string, number][] = [[`출발 여건: ${GRADES[state.grade][0]}`, S.grade[state.grade]], [`${state.departure}년 출발`, (S.era as Record<string, number>)[state.departure] ?? 1], ['항해의 운', 1 - state.luck / S.luck]];
  const factor = Math.max(S.limit[0], Math.min(S.limit[1], factors.reduce((a, [, v]) => a * v, 1))), total = Math.round(sum * factor);
  return { parts, sum, factors, factor, total, verdict: (S.verdicts as [number, string][]).find(([v]) => total >= v)![1], tags: tagsOf(state, r.bodies.length) };
}
function tagsOf(state: GameState, worlds: number): string[] {
  const habitats = state.colonies.filter((c) => c.habitat && !c.abandoned).length;
  return [
    ...(state.arks.length ? [`새 개척선 ${state.arks.length}척`] : []), ...(worlds ? [`개척한 천체 ${worlds}곳`] : []), ...(state.swarm > 0 ? [`다이슨 스웜 ${n(state.swarm)}구획`] : []),
    ...(finished(state, 'elevator') ? ['우주 엘리베이터'] : []), ...(habitats ? [`우주 거대 거주구 ${habitats}곳`] : []), ...(finished(state, 'telescope') ? ['거대 우주 망원경'] : []), ...(finished(state, 'compute') ? ['우주 연산 센터'] : []), ...(finished(state, 'supercomputer') ? ['중앙 슈퍼컴퓨터'] : []),
    state.link ? (state.link.silent ? '지구 링크 침묵' : '지구와 연결됨') : '지구 링크 없음', ...(state.rush ? [`긴급 출발 (준비 ${state.rush}년)`] : []), ...(state.options.fatal ? [] : ['치명적 사건 끔'])];
}
/** 결말을 적는다. 점수는 이때의 값으로 굳는다 */
export function finish(state: GameState, kind: EndId) {
  state.end = { kind, day: state.day, seen: false, result: scoreOf(state) };
  if (kind !== 'year') state.over = true;
  addLog(state, isFailure(kind) ? 'bad' : 'info', `${ENDS[kind].name}: ${ENDS[kind].text}`);
}
/** 매달 1일: 최고 기록을 남기고 끝날 때가 되었는지 본다 */
export function endMonth(state: GameState, energy: number) {
  const p = headcount(state), R = state.record, main = state.colonies.some((c) => !c.abandoned && c.facilities.some((f) => f.type === 'mainAI' && !f.broken)), machines = main || state.colonies.some((c) => c.drones.active + c.drones.stored + c.androids.active + c.androids.stored > 0);
  R.people = Math.max(R.people, p.awake); R.energy = Math.max(R.energy, energy); R.colonies = Math.max(R.colonies, state.colonies.filter((c) => !c.abandoned && c.kind !== 'ship').length);
  if (p.awake > 0) { delete R.alone; } else {
    if (!p.asleep && !machines) { finish(state, 'wiped'); return; }
    R.alone ??= state.day;
    if (state.day - R.alone >= SCORE.alone * 360) { finish(state, p.asleep ? 'asleep' : 'machines'); return; }
  }
  const goal = state.options.goal ?? SCORE.years;
  if (goal && !state.end && state.day === goal * 360) finish(state, 'year');
}
