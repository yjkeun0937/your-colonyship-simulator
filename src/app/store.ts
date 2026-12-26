import { signal } from '@preact/signals';
import { RULES } from '../sim/data';
import { computeMonth, type MonthReport } from '../sim/economy';
import { lookAhead, type Shortfall } from '../sim/forecast';
import { advanceDay } from '../sim/tick';
import { settleLabor, spareLabor } from '../sim/missions';
import { newGame } from '../sim/state';
import { emptyCargo, fleet, orderExpedition, surfaceColony, type ExpeditionDraft, type TransportDraft } from '../sim/transport';
import type { Cargo, Colony, GameState, WorldOptions } from '../sim/types';
import { LIFE_WORDS, bodiesOf, bodyOf, howFor, stageOf } from '../sim/explore';
import { hasLife } from '../world';
import { loadAuto, saveAuto } from './save';

export type Screen = 'title' | 'setup' | 'game';
export type Tab = 'map' | 'facilities' | 'people' | 'resources' | 'missions';
export const screen = signal<Screen>('title');
export const tab = signal<Tab>('map');
/** 게임 상태는 그 자리에서 바뀌고, rev가 오르면 화면을 다시 그린다 */
export const rev = signal(0);
export const speed = signal(0); // 속도 단계 (0부터)
export const playing = signal(false);
export const pickedTile = signal<number | null>(null);
export const pickedFacility = signal<string | null>(null);
export const invest = signal(1);
export const heatmap = signal<string>('terrain');
export const showAll = signal(false);
export const saveFailed = signal(false);
export const pauseOnWarning = signal(true);
export const dialog = signal<{ title: string; lines: string[]; ok: string; action: () => void; /** 알리기만 하는 창. 확인 버튼 하나만 있다 */ info?: boolean } | null>(null);

let game: GameState | null = null;
export const state = () => game!;
export const hasGame = () => game !== null;
/** 보고 있는 곳: 3D 항성계, 개척선, 천체의 지표. 지표에는 아직 거점이 없을 수 있다 */
export type Place = 'system' | 'ship' | 'surface';
export const place = signal<Place>('ship');
/** 3D 항성계에서 고른 천체와, 지도로 보고 있는 천체 */
export const pickedBody = signal<string | null>(null);
export const mapBody = signal('');
/** 개척선이 머무는 천체의 지도를 보고 있는지 */
export const atHome = () => mapBody.value === game!.bodyId;
export const canMap = (id: string) => stageOf(game!, id) === 2 && bodyOf(game!, id).cols > 0;
export const shipColony = () => game!.colonies.find((c) => c.kind === 'ship')!;
/** 가동 중인 지표 거점 */
export const landColony = () => { const c = surfaceColony(game!); return c && !c.abandoned ? c : null; };
/** 탭과 상단 바가 보여 주는 거점. 지표에 거점이 없으면 개척선이다 */
export const colony = (): Colony => (place.value === 'surface' && atHome() ? landColony() : null) ?? shipColony();
export const colonyById = (id: number) => game!.colonies.find((c) => c.id === id);
export function goTo(where: Place, id = game!.bodyId) {
  if (game!.arriving) where = 'system';
  if (where === 'surface' && !canMap(id)) { pickedBody.value = id; where = 'system'; }
  if (place.value === where && (where !== 'surface' || mapBody.value === id)) return;
  place.value = where; clearPick(); pickedTile.value = null;
  if (where === 'surface') mapBody.value = id;
}
/** 3D 항성계에서 그 천체를 골라 보여 준다 */
export function showBody(id: string) { pickedBody.value = id; tab.value = 'map'; goTo('system'); }
/** 옮겨 지을 시설 */
export const moving = signal<number | null>(null);
/** 상단 바 자원: 모든 거점 합계 또는 보고 있는 거점 */
export const scope = signal<'all' | 'here'>('all');
export function setGame(next: GameState) {
  game = next;
  for (const c of next.colonies) settleLabor(next, c);
  playing.value = false; tab.value = 'map'; place.value = next.arriving ? 'system' : 'ship'; mapBody.value = next.bodyId; pickedBody.value = null; survey.value = null; draft.value = null; haul.value = null; design.value = null; clearPick(); pickedTile.value = null; heatmap.value = 'terrain';
  screen.value = 'game';
  rev.value++;
}
const lifeText = (names: string[]) => [`${LIFE_WORDS} ${names.join(', ')}에서 생명체를 직접 확인하였습니다.`, '외계 생명체의 존재를 직접 확인한 첫 사례가 되었습니다.'];
export function startGame(options: WorldOptions, departure: string, name: string) {
  setGame(newGame(options, departure, name, true));
  const alive = bodiesOf(game!).filter((b) => stageOf(game!, b.id) > 0 && hasLife(b)).map((b) => b.name);
  if (alive.length) dialog.value = { title: '생명 확인', lines: lifeText(alive), ok: '확인', info: true, action: () => {} };
  void autosave();
}
export const loadGame = loadAuto;
export function clearPick() { pickedFacility.value = null; moving.value = null; }

/** 상태를 바꾸는 조작. 이유가 돌아오면 화면 오른쪽 아래에 잠깐 보여 준다. */
export const notice = signal<{ id: number; text: string } | null>(null);
let noticeId = 0;
export function act(job: (s: GameState, c: Colony) => string | null | void) {
  const problem = job(game!, colony());
  if (problem) notice.value = { id: ++noticeId, text: problem };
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
export function openDesign(kind: 'expedition' | 'transport' | 'survey') { if (!design.value) resume = playing.value; playing.value = false; design.value = kind; }
export function closeDesign() { design.value = null; if (resume && !game!.over) playing.value = true; resume = false; }
export function newDraft(): ExpeditionDraft {
  const ship = shipColony(), land = surfaceColony(game!), spare = spareLabor(game!, ship);
  return { from: ship.id, to: land?.id ?? null, items: land?.abandoned ? [{ type: 'base', tile: land.facilities.find((f) => f.type === 'base')!.tile, repair: true }] : [],
    party: { people: 0, drones: Math.min(8, spare.drone), androids: Math.min(2, spare.android) }, ration: 1, shuttles: fleet(game!), partyBack: !!land && !land.abandoned, goodsBack: false };
}
export function openTransport(from: number, to: number, cargo: Partial<Cargo> = {}) {
  haul.value = { from, to, cargo: { ...emptyCargo(), ...cargo }, shuttles: Math.max(1, fleet(game!)) };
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
let last = 0, debt = 0, savedYear = 0;
const { secondsPerDay, speeds, daysPerMonth, monthsPerYear } = RULES.time;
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
      if (pauseOnWarning.value && fresh.some((l) => l.stop)) { playing.value = false; debt = 0; break; }
      if (performance.now() > until) { debt = Math.min(debt, 1); break; }
    }
    if (moved) rev.value++;
    const year = Math.floor(game.day / daysPerMonth / monthsPerYear);
    if (year !== savedYear) { savedYear = year; void autosave(); }
  }
  requestAnimationFrame(frame);
}
export function startLoop() {
  requestAnimationFrame((t) => { last = t; frame(t); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) void autosave(); });
}
