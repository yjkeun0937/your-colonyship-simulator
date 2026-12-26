import { hash32 } from '../world';
import { RULES, START, defOf } from './data';
import { running } from './labor';
import { FIELDS } from './effects';
import { study } from './research';
import { milestone, remember } from './society';
import { addLog, random } from './state';
import type { FarProbe, GameState, Star, StarFacts, WorldOptions } from './types';

/** 이웃 항성계, 망원경 관측, 고속 외우주 탐사선의 자료 (3.5) */
const X = RULES.stars, DAYS = RULES.time.daysPerMonth, YEAR = DAYS * RULES.time.monthsPerYear;
export const EARTH = 'earth';
const NAMES = ['백로', '여울목', '바람개비', '은하수 여관', '푸른 등대', '겨울나루', '버들잎', '까치놀', '쇠기러기', '달무리', '먼동', '솔개', '물레', '옹달샘'];
const KINDS: [string, number, number, number][] = [['적색 왜성', 0.02, 0.35, 0.45], ['주황색 별', 0.3, 0.6, 0.9], ['노란 별', 1, 0.6, 0.9], ['황백색 별', 2.5, 0.4, 0.75]];
/** 게임을 시작할 때 모항 둘레의 별을 만든다. 처음에는 이름, 거리, 별의 종류와 밝기만 안다 */
export function neighbours(options: WorldOptions): Star[] {
  const seed = options.seed ?? 7, roll = (k: string) => (hash32(seed, `star ${k}`) >>> 0) / 4294967296;
  const count = X.count[0] + Math.floor(roll('count') * (X.count[1] - X.count[0] + 1)), names = NAMES.map((n) => [roll(n), n] as const).sort((a, b) => a[0] - b[0]);
  return Array.from({ length: count }, (_, i): Star => {
    const r = (k: string) => roll(`${i} ${k}`), pick = r('kind'), [cls, light, life, calm] = KINDS[pick < 0.55 ? 0 : pick < 0.8 ? 1 : pick < 0.93 ? 2 : 3];
    const habitable = r('life') < life, stable = r('calm') < calm, planets = 1 + Math.floor(r('planets') * 9), giant = r('giant') < 0.5, belt = r('belt') < 0.6;
    const fit = Math.min(0.95, Math.max(0.2, 0.42 + (habitable ? 0.18 : 0) + (stable ? 0.08 : -0.06) + planets * 0.01 + (belt ? 0.03 : 0) + (r('fit') - 0.5) * 0.2));
    return { id: `s${i}`, name: names[i][1], ly: Math.round((X.range[0] + (X.range[1] - X.range[0]) * r('ly')) * 10) / 10, cls, light: Number((light * (0.7 + 0.6 * r('light'))).toPrecision(2)), truth: { habitable, stable, planets, giant, belt, fit } };
  }).sort((a, b) => a.ly - b.ly);
}
export const starOf = (state: GameState, id: string) => state.stars.find((s) => s.id === id)!;
export const starName = (state: GameState, id: string) => (id === EARTH ? '지구' : starOf(state, id).name);
/** 새 개척선의 목적지로 고를 수 있는지 */
export const charted = (s: Star) => !!s.known || !!s.guess;
export const gradeIndex = (fit: number) => START.grade.cuts.filter((c) => fit >= c).length;
export const watchDays = (s: Star) => (X.watch + X.watchPerLy * s.ly) * DAYS;
/** 관측할 수 있는 정밀도: 없음 / 기본 / 간섭계 */
export function sight(state: GameState): 'none' | 'plain' | 'fine' {
  const m = state.megas.find((x) => x.kind === 'telescope'), f = m && state.colonies.flatMap((c) => c.facilities).find((x) => x.id === m.facility);
  return !m || !f || !running(f) ? 'none' : m.step > 5 ? 'fine' : 'plain';
}
export function watchProblem(state: GameState, s: Star): string | null {
  const now = sight(state);
  if (now === 'none') return '거대 우주 망원경이 관측을 시작해야 함';
  if (s.known) return '이미 실제 값을 앎';
  if (state.watch.some((w) => w.star === s.id)) return '이미 순서에 있음';
  return s.guess && (s.guess.fine || now === 'plain') ? '이미 관측함 (간섭계를 마치면 다시 볼 수 있음)' : null;
}
export function toggleWatch(state: GameState, id: string): string | null {
  if (state.watch.some((w) => w.star === id)) { state.watch = state.watch.filter((w) => w.star !== id); return null; }
  const s = starOf(state, id), why = watchProblem(state, s);
  if (!why) state.watch.push({ star: id, left: watchDays(s) });
  return why;
}
function observe(state: GameState, s: Star, fine: boolean) {
  const i = fine ? 1 : 0, t = s.truth, odds = (t.habitable ? X.seen : X.ghost)[i], roll = random(state), right = (v: boolean, p: number) => (random(state) < p ? v : !v);
  const noise = Math.sqrt(-2 * Math.log(1 - random(state))) * Math.cos(2 * Math.PI * random(state)) * X.sigma[i], fit = t.fit + noise, off = X.planets[i];
  s.guess = { look: roll < odds[0] ? 'seen' : roll < odds[0] + odds[1] ? 'trace' : 'none', stable: right(t.stable, X.stable[i]), planets: Math.max(0, t.planets + Math.round((random(state) * 2 - 1) * off)), giant: right(t.giant, X.giant[i]), belt: right(t.belt, X.belt[i]), fit: [fit - X.sigma[i], fit + X.sigma[i]], fine };
  addLog(state, 'good', `${s.name} 관측을 마침. ${LOOK[s.guess.look]}`, undefined, undefined, true);
}
export const LOOK = { seen: '거주 영역에 행성이 보임', trace: '거주 영역에 행성의 흔적이 있음', none: '거주 영역에 행성이 보이지 않음' };
export const factsText = (t: StarFacts) => [t.habitable ? '거주 영역 행성 있음' : '거주 영역 행성 없음', t.stable ? '안정된 별' : '불안정한 별', `행성 ${t.planets}개`, t.giant ? '거대행성 있음' : '거대행성 없음', t.belt ? '소행성대 있음' : '소행성대 없음'];
/** 탐사선을 떠나보낸다. 소실과 지연은 떠날 때 정하고 자료가 올 날에 드러난다 */
export function sendFar(state: GameState, id: string) {
  const s = starOf(state, id), roll = random(state), bad = roll < X.lost, late = bad && !state.options.fatal ? X.late[0] + (X.late[1] - X.late[0]) * random(state) : 0;
  const arrive = state.day + Math.round((s.ly / X.speed + late) * YEAR), p: FarProbe = { id: state.nextId++, star: id, sent: state.day, arrive, due: arrive + Math.round(s.ly * YEAR), lost: bad && state.options.fatal };
  state.farProbes.push(p);
}
export const expectedDue = (p: FarProbe, s: Star) => p.sent + Math.round(s.ly * (1 / X.speed + 1) * YEAR);
/** 매달: 망원경과 돌아오는 자료 */
export function starsMonth(state: GameState) {
  const eye = sight(state), now = state.watch[0];
  if (eye !== 'none' && now) {
    const f = state.colonies.flatMap((c) => c.facilities).find((x) => x.id === state.megas.find((m) => m.kind === 'telescope')!.facility)!;
    now.left -= DAYS * (defOf(f).mega ? 1 : 0);
    if (now.left <= 0) { state.watch.shift(); observe(state, starOf(state, now.star), eye === 'fine'); }
  }
  for (const p of state.farProbes.filter((x) => x.due <= state.day)) {
    const s = starOf(state, p.star);
    state.farProbes = state.farProbes.filter((x) => x !== p);
    if (p.lost) { addLog(state, 'bad', `${s.name}으로 보낸 탐사선의 자료가 오지 않음. 소실된 것으로 봄`, undefined, undefined, true); continue; }
    s.known = true; state.watch = state.watch.filter((w) => w.star !== s.id);
    for (const f of FIELDS) study(state, f, X.research / FIELDS.length, true);
    addLog(state, 'good', `${s.name}에서 탐사선의 자료가 도착함. ${factsText(s.truth).join(', ')}. 연구 +${X.research.toLocaleString()}`, undefined, undefined, true);
    remember(state, 'probe'); milestone(state, 'probe', '다른 항성계의 첫 자료');
  }
}
