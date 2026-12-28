import { Watcher } from './cues';
import { prefs } from './prefs';
import { cue, news } from './sound';
import { signal } from '@preact/signals';
import { RULES } from '../sim/data';
import { computeMonth, type MonthReport } from '../sim/economy';
import { lookAhead, type Shortfall } from '../sim/forecast';
import { advanceDay } from '../sim/tick';
import { settleLabor, spareLabor } from '../sim/missions';
import { arrive, depart, type Trip } from '../sim/departure';
import { dropEdit, emptyCargo, fleet, oneOrder, orderExpedition, surfaceColony, orbitColony, type ExpeditionDraft, type TransportDraft } from '../sim/transport';
import { inSpace } from '../sim/site';
import { voyageDays } from '../sim/ships';
import type { Cargo, Colony, GameState } from '../sim/types';
import { LIFE_WORDS, bodiesOf, bodyOf, howFor, stageOf } from '../sim/explore';
import { hasLife } from '../world';
import { loadAuto, saveAuto } from './save';

export type Screen = 'title' | 'setup' | 'load' | 'voyage' | 'game';
export type Tab = 'map' | 'facilities' | 'people' | 'resources' | 'missions' | 'ships' | 'research' | 'policy' | 'stats' | 'mega';
export const screen = signal<Screen>('title');
export const tab = signal<Tab>('map');
/** 게임 상태는 그 자리에서 바뀌고, rev가 오르면 화면을 다시 그린다 */
export const rev = signal(0);
export const speed = signal(prefs.value.speed); // 속도 단계 (0부터)
export const playing = signal(false);
export const pickedTile = signal<number | null>(null);
export const pickedFacility = signal<string | null>(null);
export const invest = signal(1);
export const heatmap = signal<string>('terrain');
export const showAll = signal(false);
export const saveFailed = signal(false);
export const dialog = signal<{ title: string; lines: string[]; ok: string; action: () => void; /** 알리기만 하는 창. 확인 버튼 하나만 있다 */ info?: boolean; /** 확인 버튼을 위험한 조작으로 칠하지 않는다 */ good?: boolean } | null>(null);

let game: GameState | null = null;
/** 화면을 그리는 중에 부르면 그 부품은 하루가 지나거나 조작이 있을 때마다 다시 그려진다.
 *  Preact의 신호 연결은 받은 값이 같은 부품을 건너뛰므로, 상태를 보는 부품은 모두 여기서 rev를 읽어야 한다 */
export const state = () => { void rev.value; return game!; };
export const hasGame = () => game !== null;
/** 보고 있는 곳: 3D 항성계, 개척선이나 우주 거점, 천체의 지표. 뒤의 둘에는 아직 거점이 없을 수 있다 */
export type Place = 'system' | 'space' | 'surface';
export const place = signal<Place>('space');
/** 보고 있는 개척선이나 우주 거점. null이면 mapBody 궤도에 세울 우주 거점의 자리 */
export const spaceId = signal<number | null>(null);
/** 마지막으로 본 거점. 항성계를 보는 동안 상단 바가 보여 준다 */
const lastColony = signal(0);
/** 3D 항성계에서 고른 천체와, 지도로 보고 있는 천체 */
export const pickedBody = signal<string | null>(null);
/** 3D 항성계에서 고른 개척선이나 우주 거점. 고른 천체를 돌고 있을 때만 뜻이 있다 */
export const pickedCraft = signal<number | null>(null);
export const mapBody = signal('');
export const canMap = (id: string) => stageOf(game!, id) === 2 && bodyOf(game!, id).cols > 0;
export const shipColony = () => game!.colonies.find((c) => c.kind === 'ship')!;
export const craftNow = () => game!.colonies.find((c) => c.id === pickedCraft.value && c.kind !== 'surface' && c.bodyId === pickedBody.value) ?? null;
export const colonyById = (id: number | null) => game!.colonies.find((c) => c.id === id);
/** 보고 있는 자리의 거점. 버려진 거점도 돌려준다 */
export const hereColony = (): Colony | null => (place.value === 'surface' ? surfaceColony(game!, mapBody.value) : place.value === 'space' ? colonyById(spaceId.value) : undefined) ?? null;
/** 보고 있는 자리에서 가동 중인 거점 */
export const liveHere = () => { const c = hereColony(); return c && !c.abandoned ? c : null; };
/** 탭과 상단 바가 보여 주는 거점. 보고 있는 자리에 거점이 없으면 마지막으로 본 거점이다 */
export const colony = (): Colony => { state(); const c = liveHere(); if (c) return c; const last = colonyById(lastColony.value); return last && !last.abandoned ? last : shipColony(); };
/** 그 거점에 자재와 사람을 보내기 가장 가까운 다른 거점. 같은 천체, 개척선, 빨리 닿는 순서. docked면 놀고 있는 화물선이 있는 곳을 먼저 본다 */
export function nearest(body: string, not: number | null = null, docked = false): Colony | null {
  const list = game!.colonies.filter((c) => !c.abandoned && c.id !== not), days = (c: Colony) => voyageDays(game!, 1, c.bodyId, body) + (inSpace(c) ? 0 : 0.5) + (c.kind === 'ship' ? -0.1 : 0) + (docked && c.bodyId !== body && !game!.ships.some((x) => x.at === c.id && x.mission === null) ? 1e5 : 0);
  return list.length ? list.reduce((a, c) => (days(c) < days(a) ? c : a)) : null;
}
export const colonyIcon = (c: Colony) => (c.habitat ? '🏞️' : { ship: '🚀', orbit: '🛰', surface: '🏙' }[c.kind]);
export function goTo(where: Place, id = game!.bodyId) {
  if (game!.arriving) where = 'system';
  if (where === 'surface' && !canMap(id)) { pickedBody.value = id; where = 'system'; }
  if (place.value === where && (where !== 'surface' || mapBody.value === id)) return;
  const now = liveHere();
  if (now) lastColony.value = now.id;
  if (where === 'space') { visitColony(shipColony()); return; }
  place.value = where; clearPick(); pickedTile.value = null;
  if (where === 'surface') { mapBody.value = id; swapDraft(); }
}
/** 그 거점의 지도로 간다 */
export function visitColony(c: Colony) {
  if (c.kind === 'surface') { goTo('surface', c.bodyId); return; }
  if (game!.arriving || place.value === 'space' && spaceId.value === c.id) return;
  const now = liveHere();
  lastColony.value = c.abandoned ? now?.id ?? lastColony.value : c.id;
  place.value = 'space'; spaceId.value = c.id; clearPick(); pickedTile.value = null; swapDraft();
}
/** 아직 없는 우주 거점의 칸을 보며 함께 실을 모듈을 고른다 */
export function planOrbit(body: string) {
  const c = orbitColony(game!, body);
  if (c) { visitColony(c); return; }
  const now = liveHere();
  if (now) lastColony.value = now.id;
  place.value = 'space'; spaceId.value = null; mapBody.value = body; clearPick(); pickedTile.value = null; swapDraft();
  draft.value ??= newDraft();
}
/** 3D 항성계에서 그 천체를 골라 보여 준다 */
export function showBody(id: string) { pickedBody.value = id; pickedCraft.value = null; tab.value = 'map'; goTo('system'); }
/** 항성계에서 고른 거점이나 천체의 지도를 연다. 지표 지도가 없으면 그 궤도의 거점을 연다 */
export function openPicked() {
  const id = pickedBody.value, say = refuse;
  if (!id) { say('천체나 거점을 먼저 고르세요'); return; }
  const c = craftNow() ?? (canMap(id) ? null : game!.colonies.find((x) => x.bodyId === id && x.kind !== 'surface'));
  if (game!.arriving || !c && !canMap(id)) { say(game!.arriving ? '머무를 궤도를 정한 뒤 볼 수 있음' : bodyOf(game!, id).cols ? '궤도 탐사를 마치면 지도가 나옴' : '표면이 없는 천체'); return; }
  if (c) visitColony(c); else goTo('surface', id);
  tab.value = 'map';
}
/** 옮겨 지을 시설 */
export const moving = signal<number | null>(null);
/** 상단 바 자원: 모든 거점 합계 또는 보고 있는 거점 */
export const scope = signal<'all' | 'here'>('all');
/** 항성계 화면을 보는 동안은 보고 있는 거점이 없으므로 늘 모든 거점이다. 나가면 고른 값으로 돌아간다 */
export const watching = () => tab.value === 'map' && place.value === 'system';
export const scopeNow = () => (watching() ? 'all' : scope.value);
export function setGame(next: GameState) {
  game = next; ears.reset(next);
  for (const c of next.colonies) settleLabor(next, c);
  playing.value = false; tab.value = 'map'; stash.clear(); draftKey = ''; place.value = next.arriving ? 'system' : 'space'; spaceId.value = lastColony.value = next.colonies[0].id; mapBody.value = next.bodyId; pickedBody.value = null; pickedCraft.value = null; survey.value = null; draft.value = null; haul.value = null; design.value = null; clearPick(); pickedTile.value = null; heatmap.value = 'terrain';
  screen.value = next.voyage && !next.voyage.done ? 'voyage' : 'game';
  rev.value++;
}
const lifeText = (names: string[]) => [`${LIFE_WORDS} ${names.join(', ')}에서 생명체를 직접 확인하였습니다.`, '외계 생명체의 존재를 직접 확인한 첫 사례가 되었습니다.'];
/** 출발: 항해에서 일어날 일을 정하고 항해 화면을 연다 */
export function launch(t: Trip) { setGame(depart(t, Math.floor(Math.random() * 4294967296))); void autosave(); }
/** 항해를 마치고 머무를 궤도를 고르러 간다 */
export function enterSystem() {
  arrive(game!); setGame(game!);
  const alive = bodiesOf(game!).filter((b) => stageOf(game!, b.id) > 0 && hasLife(b)).map((b) => b.name);
  if (alive.length) dialog.value = { title: '생명 확인', lines: lifeText(alive), ok: '확인', info: true, action: () => {} };
  void autosave();
}
export const loadGame = loadAuto;
export function clearPick() { pickedFacility.value = null; moving.value = null; }

/** 상태를 바꾸는 조작. 이유가 돌아오면 화면 오른쪽 아래에 잠깐 보여 준다. */
export const notice = signal<{ id: number; text: string } | null>(null);
let noticeId = 0;
const ears = new Watcher();
/** 할 수 없는 까닭을 알린다 */
export function refuse(text: string) { notice.value = { id: ++noticeId, text }; cue('deny'); }
export function act(job: (s: GameState, c: Colony) => string | null | void) {
  const problem = job(game!, colony());
  if (problem) refuse(problem);
  const heard = ears.look(game!);
  for (const x of heard.works) cue(x);
  news(heard.news, 1);
  rev.value++;
  return !problem;
}

let cached = { rev: -1, reports: new Map<number, MonthReport>() };
/** 지금 상태로 다음 달 1일을 계산한 값. 화면의 월 변동과 가동률은 모두 이 값이다. */
export function reportOf(c: Colony): MonthReport {
  if (cached.rev !== rev.value) cached = { rev: rev.value, reports: new Map() };
  let r = cached.reports.get(c.id);
  if (!r) cached.reports.set(c.id, r = computeMonth(game!, c));
  return r;
}
export const report = () => reportOf(colony());

/** 미션 설계 창 (13.16). 건설 묶음은 창을 닫고 지도에서 시설을 더하는 동안에도 남아 있다 */
export const design = signal<'expedition' | 'transport' | 'survey' | null>(null);
export const draft = signal<ExpeditionDraft | null>(null);
export const haul = signal<TransportDraft | null>(null);
/** 탐사 설계: 궤도 탐사는 여러 천체, 지상 조사는 천체 하나와 중심 타일 */
export interface SurveyDraft { ground: boolean; targets: string[]; target: string | null; tile: number | null }
export const survey = signal<SurveyDraft | null>(null);
export function openSurvey(id: string | null = null, tile: number | null = null) {
  const how = id ? howFor(game!, id) : null, ground = how === 'lander' || how === 'field';
  survey.value = { ground, targets: how === 'orbiter' ? [id!] : [], target: ground ? id : null, tile };
  openDesign('survey');
}
let resume = false;
export function openDesign(kind: 'expedition' | 'transport' | 'survey') { if (!design.value) resume = playing.value; if (prefs.value.design) playing.value = false; design.value = kind; }
export function closeDesign() {
  const d = haul.value;
  if (design.value === 'transport' && d?.edit) { const e = d.edit; haul.value = { ...d, edit: undefined }; act((s) => dropEdit(s, e)); }
  design.value = null; if (resume && !game!.over) playing.value = true; resume = false;
}
/** 자리마다 따로 담아 두는 건설 묶음. 다른 거점을 보고 와도 남아 있다 */
const stash = new Map<string, ExpeditionDraft>();
let draftKey = '';
function swapDraft() {
  const key = place.value === 'surface' ? `s${mapBody.value}` : spaceId.value === null ? `o${mapBody.value}` : `c${spaceId.value}`;
  if (key === draftKey) return;
  if (draft.value?.items.length) stash.set(draftKey, draft.value); else stash.delete(draftKey);
  draftKey = key; draft.value = stash.get(key) ?? null;
}
/** 보고 있는 자리에 지을 묶음. 자재는 가까운 거점이 낸다 */
export function newDraft(): ExpeditionDraft {
  const here = hereColony(), orbit = place.value === 'space', body = here?.bodyId ?? mapBody.value, from = nearest(body, here?.id, true)!, spare = spareLabor(game!, from), center = orbit ? 'control' : 'base';
  return { from: from.id, to: here?.id ?? null, body, where: orbit ? 'orbit' : 'surface', items: here?.abandoned ? [{ type: center, tile: here.facilities.find((f) => f.type === center)!.tile, repair: true }] : here || !orbit ? [] : [{ type: center, tile: 0 }],
    party: { people: 0, drones: Math.min(8, spare.drone), androids: Math.min(2, spare.android) }, ration: 1, shuttles: Math.max(1, fleet(game!, body)), partyBack: !!here && !here.abandoned, goodsBack: false, ships: [] };
}
export function openTransport(from: number, to: number, cargo: Partial<Cargo> = {}, ships: number[] = []) {
  haul.value = { from, to, cargo: { ...emptyCargo(), ...cargo }, shuttles: Math.max(1, fleet(game!, colonyById(from)!.bodyId)), ships, round: false, order: oneOrder() };
  openDesign('transport');
}
/** 이 묶음을 시작했을 때 완공 뒤 24개월 안에 바닥날 자원 */
export function foretell(d: ExpeditionDraft): Shortfall[] {
  const copy: GameState = structuredClone({ ...game!, log: [], colonies: game!.colonies.map((c) => ({ ...c, history: [] })) });
  if (orderExpedition(copy, d)) return [];
  const m = copy.missions.at(-1)!;
  if (m.status !== 'active') return [];
  return lookAhead(copy, RULES.forecast.designMonths, (s) => !s.missions.some((x) => x.id === m.id)).shortfalls.filter((x) => copy.colonies.find((c) => c.id === x.colonyId)?.kind !== 'ship');
}

export async function autosave() { if (game) saveFailed.value = !(await saveAuto(game)); }
/** 이 게임에서 처음 확인한 생명인지. 도착할 때 이미 알던 천체가 있으면 아니다 */
const firstLife = (logId: number) => { const g = game!, found = bodiesOf(g).filter((b) => stageOf(g, b.id) > 0 && hasLife(b)); return found.length === 1 && !g.log.some((l) => l.id < logId && l.text.startsWith(LIFE_WORDS)); };
let last = 0, debt = 0, savedAt = 0;
/** 하루 안의 흐름까지 담은 날짜. 천체를 부드럽게 움직이는 데 쓴다 */
export const smoothDay = () => game!.day + Math.min(1, debt);
const { secondsPerDay, speeds, daysPerMonth } = RULES.time;
function frame(now: number) {
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  if (game && playing.value && screen.value === 'game' && !dialog.value && !game.over) {
    debt += dt * speeds[speed.value] / secondsPerDay;
    const lastLog = game.log.at(-1)?.id ?? 0, until = performance.now() + 25;
    let moved = false;
    while (debt >= 1) {
      debt--; moved = true;
      advanceDay(game);
      const fresh = game.log.filter((l) => l.id > lastLog);
      const life = fresh.find((l) => l.text.startsWith(LIFE_WORDS));
      if (life) { dialog.value = { title: '생명 확인', lines: firstLife(life.id) ? [life.text, '외계 생명체의 존재를 직접 확인한 첫 사례가 되었습니다.'] : [life.text], ok: '확인', info: true, action: () => {} }; debt = 0; break; }
      if (game.end && !game.end.seen || fresh.some((l) => l.stop && prefs.value.stop[l.stop])) { playing.value = false; debt = 0; break; }
      if (performance.now() > until) { debt = Math.min(debt, 1); break; }
    }
    if (moved && spaceId.value !== null && !colonyById(spaceId.value)) visitColony(shipColony()); // 보고 있던 우주 거점이 추락함
    if (moved) { const heard = ears.look(game); news([...heard.news, ...heard.works], speeds[speed.value]); rev.value++; }
    const turn = prefs.value.save ? Math.floor(game.day / daysPerMonth / prefs.value.save) : savedAt;
    if (turn !== savedAt) { savedAt = turn; void autosave(); }
  }
  requestAnimationFrame(frame);
}
export function startLoop() {
  requestAnimationFrame((t) => { last = t; frame(t); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) void autosave(); });
}
