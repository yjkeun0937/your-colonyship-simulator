import { START, RULES, RESOURCES, FACILITIES, clamp, entries, facilityDef, resource } from './data';
import { addModifier, FIELD_NAME } from './effects';
import { bodiesOf, bodyOf, finishOrbit, probeOrder, stageOf } from './explore';
import { choices, newResearch, openTier } from './research';
import { nameIn, shipCells } from './site';
import { addLog, binomial, newGame, random } from './state';
import { getWorld } from './world';
import type { Amounts, Colony, Facility, Field, GameOptions, GameState, ResourceId, Voyage, VoyageLine, WorldOptions } from './types';

/** 출발 설정, 적재, 항해 (3.1~3.3). 결과는 출발하는 순간 모두 정하고, 항해 화면은 정해 둔 줄을 차례로 보여 준다 */
export type Rush = 0 | 1 | 3 | 5;
export type Luck = 'dire' | 'bad' | 'normal' | 'good' | 'blessed' | 'random';
/** 배분 칸 하나. 시설 id이거나 기계 격납 칸이고, 화물 구획이면 담은 자원이 있다 */
export interface LoadCell { type: string; goods?: Amounts }
export type Load = Record<number, LoadCell>;
export interface Trip { world: WorldOptions; departure: string; shipName: string; load: Load; rush: Rush; luck: Luck; /** 승무원을 깨워 도착 */ crew: boolean; rules: Partial<GameOptions>; veil?: boolean }

const rushOf = (r: Rush) => (START.rush as unknown as Record<string, { survival: number; out: number; loss: number; more: number; grade: number }>)[r];
const CORE = ['control', 'mainAI', 'knowledgeDB', 'earthComm', 'reactor1', 'reactor2', 'reactor3'];
/** 플레이어가 고르는 칸의 번호 */
export const loadTiles = (departure: string) => shipCells(departure).flatMap((c, i) => (c.kind === 'cargo' && !CORE.includes(c.first) ? [i] : []));
export const MACHINE = { drones: '드론', androids: '안드로이드' } as const;
export const isMachine = (type: string): type is keyof typeof MACHINE => type in MACHINE;
export const holdGroup = (type: string) => (isMachine(type) ? null : facilityDef(type).pool?.group ?? null);
export const HOLDS = ['solidHold', 'liquidHold', 'gasHold'];
/** 그 자원이 구획에서 차지하는 자리 */
export const room = (r: ResourceId) => (RULES.ship.doubled.includes(r) ? 2 : 1);
export const usedRoom = (goods: Amounts = {}) => entries(goods).reduce((a, [r, v]) => a + v * room(r), 0);
export const CARGO = RESOURCES.filter((r) => !['energy', 'antimatter', 'swarm', 'frame'].includes(r.id));
/** 연도별 추천 적재 (3.2) */
export function recommended(departure: string): Load {
  const y = START.years[departure], cells = shipCells(departure), out: Load = {}, goods = y.holds.map((g) => ({ ...g })), machines = [...y.machines];
  for (const i of loadTiles(departure)) {
    const type = cells[i].first;
    if (!type) { const m = machines.shift(); if (m) out[i] = { type: m }; } else if (HOLDS.includes(type)) { const k = goods.findIndex((g) => resource[entries(g)[0][0]].storage === holdGroup(type)); out[i] = { type, goods: k < 0 ? {} : goods.splice(k, 1)[0] }; } else out[i] = { type };
  }
  return out;
}
export const countOf = (load: Load, type: string) => Object.values(load).filter((c) => c.type === type).length;
/** 설치 시설로 실을 수 있는지 (3.2 설치 적재 제한) */
export function moduleProblem(departure: string, type: string): string | null {
  const d = facilityDef(type), stub = { research: researchOf(departure) } as GameState;
  if (d.tech === '고테크') return '고테크 시설은 실을 수 없음';
  return openTier(stub, type, true) ? null : `${departure}년에는 만들 수 없음`;
}
const memo = new Map<string, ReturnType<typeof newResearch>>();
const researchOf = (y: string) => { let r = memo.get(y); if (!r) memo.set(y, r = newResearch(y)); return r; };
export const MODULES = FACILITIES.filter((f) => f.space && !f.unique && f.tech !== '고테크' && !['ship', 'gas', 'asteroid', 'space'].includes(f.place) && f.id !== 'sleep');
/** 그 칸에 그것을 놓을 수 없는 까닭 */
export function putProblem(departure: string, load: Load, tile: number, type: string | null): string | null {
  const [min, max] = START.years[departure].sleep, n = countOf(load, 'sleep'), was = load[tile]?.type === 'sleep';
  if (!loadTiles(departure).includes(tile)) return '바꿀 수 없는 칸';
  if (was && type !== 'sleep' && n <= min) return `동면 모듈은 ${min}칸보다 적을 수 없음`;
  if (!was && type === 'sleep' && n >= max) return `동면 모듈은 ${max}칸까지`;
  if (type === 'androids' && departure === '2050') return '안드로이드는 2070년부터';
  return type && !isMachine(type) && !HOLDS.includes(type) && type !== 'sleep' ? moduleProblem(departure, type) : null;
}
/** 구획에 자원을 담는다. 빈 자리가 있으면 채우고, 가득 차 있으면 그 자원으로 바꾼다. 맞지 않으면 그대로다 */
export function pour(cell: LoadCell, r: ResourceId, amount = Infinity): number {
  if (holdGroup(cell.type) !== resource[r].storage) return 0;
  let free = START.load.hold - usedRoom(cell.goods);
  if (free < 1 && amount === Infinity) { cell.goods = {}; free = START.load.hold; }
  const n = Math.min(amount, Math.floor(free / room(r)));
  if (n > 0) cell.goods = { ...cell.goods, [r]: (cell.goods?.[r] ?? 0) + n };
  return Math.max(0, n);
}
export function supplies(departure: string, load: Load) {
  const basic = START.years[departure].basic, extra: Amounts = {};
  for (const c of Object.values(load)) for (const [r, v] of entries(c.goods ?? {})) extra[r] = (extra[r] ?? 0) + v;
  const fuel = departure === '2090' ? 'fusionFuel' : 'fissionFuel';
  return { basic: { ...basic, [fuel]: Math.round(basic[fuel]! * powerOf(departure, countOf(load, 'sleep'))) } as Amounts, extra, fuel: fuel as ResourceId };
}
/** 기본 동면 칸일 때를 1로 본 동력로의 크기. 실은 포드에 맞춰 출력과 연료가 정해진다 (3.2) */
export function powerOf(departure: string, sleep: number) {
  const y = START.years[departure], per = facilityDef('sleep').podRoom! / 100, all = recommendedSleep(departure) * per + y.spare;
  return (sleep * per + y.spare) / all;
}
export const recommendedSleep = (departure: string) => shipCells(departure).filter((c) => c.first === 'sleep').length;
export const survivalOf = (departure: string, rush: Rush) => START.years[departure].survival * (rush ? rushOf(rush).survival : 1);

// ───────────────────────── 자재 꾸러미와 지을 수 있는 것 (13.20)
export const PLACES = [{ id: 'terra', name: '지구형', k: 1.1 }, { id: 'mars', name: '화성형', k: 1.54 }, { id: 'moon', name: '달형', k: 1.62 }] as const;
const SHELL = ['base', 'solar', 'solar', 'waterPump'], BASIC = ['mine', 'smelter', 'volatileWell', 'polymerPlant', 'partsFactory', 'goodsFactory', 'solar', 'solar'];
export const KITS = (place: string): { id: string; name: string; types: string[] }[] => { const live = [...SHELL, ...(place === 'terra' ? ['farm', 'house'] : ['hydroponics', 'dome'])]; return [{ id: 'live', name: '생존 거점', types: live }, { id: 'basic', name: '기초 가공까지', types: [...live, ...BASIC] }]; };
export function kitCost(types: string[], place: string): Amounts {
  const k = PLACES.find((p) => p.id === place)!.k, out: Amounts = {};
  for (const t of types) for (const [r, v] of entries(facilityDef(t).cost)) out[r] = (out[r] ?? 0) + Math.round(v * k);
  return out;
}
export function lackOf(departure: string, load: Load, need: Amounts): Amounts {
  const { basic, extra } = supplies(departure, load);
  return Object.fromEntries(entries(need).map(([r, v]) => [r, v - (basic[r] ?? 0) - (extra[r] ?? 0)] as const).filter(([, v]) => v > 0));
}
/** 모자란 만큼 담는다. 구획의 빈 자리를 먼저 쓰고, 모자라면 빈 칸에 구획을 놓는다. 못 담은 양을 돌려준다 */
export function addKit(departure: string, load: Load, need: Amounts): Amounts {
  const left: Amounts = {}, tiles = loadTiles(departure);
  for (const [r, v] of entries(lackOf(departure, load, need))) {
    let n = v;
    const type = HOLDS.find((h) => holdGroup(h) === resource[r].storage);
    for (const i of tiles) if (n > 0 && load[i] && holdGroup(load[i].type) === resource[r].storage) n -= pour(load[i], r, n);
    for (const i of tiles) if (n > 0 && type && !load[i]) { load[i] = { type, goods: {} }; n -= pour(load[i], r, n); }
    if (n > 0) left[r] = n;
  }
  return left;
}

// ───────────────────────── 출발 여건 등급 (3.1)
export const GRADES: [string, string][] = [['불합리한 출발', '살아남는 것 자체가 기적에 가깝습니다.'], ['가혹한 출발', '큰 희생과 퇴보를 거쳐야 자리를 잡습니다.'], ['험난한 개척', '위기가 잦고 몇 번은 벼랑 끝에 섭니다.'], ['보통의 개척', '고생과 성취가 섞입니다. 기준이 되는 출발입니다.'], ['순탄한 개척', '큰 위기는 드물고 성장이 빠릅니다.'], ['넉넉한 개척', '여유가 있어 생존보다 사회와 목적이 중심이 됩니다.'], ['옆집 이사', '정착이 거의 보장됩니다. 사람과 선택의 문제입니다.']];
export function gradeOf(world: WorldOptions, departure: string, rush: Rush, load: Load) {
  const G = START.grade, { star, bodies } = getWorld(world).system, ground = bodies.filter((b) => b.cols && b.kind !== 'belt'), y = START.years[departure];
  const live = (b: typeof bodies[number]) => (b.gravity > 1.5 ? 0 : G.air[b.atm] * (b.gravity >= 0.7 && b.gravity <= 1.3 ? 1 : b.gravity >= 0.3 ? 0.85 : 0.65));
  const home = ground.reduce((a, b) => (live(b) > live(a) || live(b) === live(a) && b.flux > a.flux ? b : a)), belt = bodies.some((b) => b.kind === 'belt'), kinds = [...new Set(bodies.map((b) => (b.kind === 'belt' || b.kind === 'asteroid' ? 'belt' : b.type)))];
  const near = (b: typeof bodies[number]) => b.parent ?? b.id, crew = countOf(load, 'sleep') / recommendedSleep(departure);
  const v: Record<string, number> = {
    거주성: live(home), 자원: [0, 1, 2, 3, 4, 5].reduce((a, i) => a + Math.max(...kinds.map((k) => G.resource[k]?.[i] ?? 0)), 0) / 6, 에너지: 0.7 * Math.min(1, home.flux) + (kinds.includes('volcanic') ? 0.3 : 0),
    접근성: Math.min(1, 1 - Math.min(1.5, home.gravity) / 3 + (ground.some((b) => b.gravity <= 0.2 && near(b) === near(home)) ? 0.3 : 0)), 안전: G.flare[star.cls] - (belt ? 0.05 : 0), 확장성: 0.7 * Math.min(1, ground.length / 12) + (belt ? 0.3 : 0),
    개척선: clamp(y.grade + 0.1 * Math.log2(Math.max(0.1, crew)) + 1.5 * (survivalOf(departure, rush) - 0.95), 0, 1), '출발 상황': rush ? rushOf(rush).grade : G.normal,
  };
  const score = Object.entries(v).reduce((a, [k, x]) => a + G.weights[k] * x, 0), index = G.cuts.filter((c) => score >= c).length;
  return { score, index, name: GRADES[index][0], desc: GRADES[index][1], parts: Object.entries(v).map(([name, value]) => ({ name, value, weight: G.weights[name] })) };
}

// ───────────────────────── 항해 이벤트 (3.3)
type Id = keyof typeof START.events;
export const EVENTS: Record<Id, { name: string; icon: string; text: string }> = {
  impact: { name: '성간 입자 충돌', icon: '☄️', text: '방어벽을 뚫고 들어온 입자가 배의 칸을 망가뜨림.' }, particle: { name: '고에너지 입자', icon: '⚡', text: '지식 DB의 일부가 지워짐.' }, nebula: { name: '성운 돌입', icon: '🌫️', text: '짙은 가스를 지나며 앞쪽 방어벽이 깎임.' },
  data: { name: '지구에서 온 데이터', icon: '📡', text: '지구가 새로 정리한 연구 자료를 받음.' }, aiUp: { name: '메인 AI 자기 개선', icon: '🧠', text: '긴 항해 동안 메인 AI가 자기 코드를 다듬음.' }, sleepFail: { name: '동면 실패', icon: '🧊', text: '동면 모듈의 냉각이 흔들려 포드 일부가 멈춤.' },
  lifeLack: { name: '생명유지 부족', icon: '🫁', text: '해동에 쓸 생명유지 장비의 일부가 고장 남.' }, expert: { name: '핵심 전문가 사망', icon: '🎓', text: '한 분야를 이끌 전문가들의 포드가 멈춘 것을 확인함.' }, foodBad: { name: '비축 식량 손상', icon: '🥀', text: '보관 온도가 흔들려 식량이 상함.' },
  foodGood: { name: '비축 식량 여유', icon: '🌾', text: '보관 상태가 좋아 예비분까지 쓸 수 있음.' }, crop: { name: '작물 질병', icon: '🦠', text: '씨앗 보관고에서 병이 발견됨.' }, droneLoss: { name: '드론 함대 손상', icon: '🤖', text: '격납 칸의 드론 일부가 굳어 움직이지 않음.' },
  womb: { name: '인공자궁 고장', icon: '👶', text: '실어 온 인공자궁 모듈이 고장 남.' }, defect: { name: '숨은 결함', icon: '❔', text: '메인 AI가 원인을 찾지 못한 기록을 남김.' }, drift: { name: 'AI 목표 표류', icon: '❔', text: '메인 AI가 원인을 찾지 못한 기록을 남김.' },
  flares: { name: '관측보다 강한 항성 활동', icon: '🌞', text: '다가갈수록 별이 예상보다 거칠게 빛남.' }, finds: { name: '관측보다 좋은 환경', icon: '🔭', text: '항성계의 천체들이 예상보다 다채로움.' }, fuel: { name: '잔여 추진제 여유', icon: '⛽', text: '감속에 추진제를 덜 씀.' },
  housing: { name: '예비 생명유지 모듈', icon: '🏠', text: '예비 장비를 거점 통제 모듈에 이어 붙임.' }, caught: { name: '근접 소천체 포획', icon: '🪨', text: '감속하던 길에 지나는 소천체를 붙잡음.' }, survey: { name: '선행 탐사 자료', icon: '🛰️', text: '먼저 지나간 무인 탐사선의 자료를 받음.' },
};
const BAD: Id[] = ['impact', 'particle', 'nebula', 'sleepFail', 'lifeLack', 'expert', 'foodBad', 'crop', 'droneLoss', 'womb', 'defect', 'drift', 'flares'], GOOD: Id[] = ['data', 'aiUp', 'foodGood', 'finds', 'fuel', 'housing', 'caught', 'survey'];
const pct = (v: number) => `${Math.round(v * 100)}%`, num = (v: number) => Math.round(v).toLocaleString();
function shuffle<T>(state: GameState, list: T[]): T[] { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random(state) * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
/** 운 단계가 정한 총점에 맞게 이벤트와 크기를 고른다 */
export function drawEvents(state: GameState, luck: Luck, skip: Id[]): { id: Id; u: number; score: number }[] {
  const levels = Object.keys(START.luck), key = luck === 'random' ? levels[Math.floor(random(state) * levels.length)] : luck, [a, b] = START.luck[key], goal = a + (b - a) * random(state);
  const bad = BAD.filter((x) => !skip.includes(x)), good = GOOD.filter((x) => !skip.includes(x));
  let best: { id: Id; u: number; score: number }[] = [], gap = Infinity;
  for (let t = 0; t < 300 && gap > 1; t++) {
    const n = 4 + Math.floor(random(state) * (Math.abs(goal) > 34 ? 4 : 3)), pool = shuffle(state, key === 'dire' ? bad : key === 'blessed' ? good : [...bad, ...good]);
    if (pool.slice(0, n).filter((x) => x === 'foodBad' || x === 'foodGood').length > 1) continue;
    const list = pool.slice(0, n).map((id) => { const u = random(state), [x, y] = START.events[id].score; return { id, u, score: x + (y - x) * u }; }), off = Math.abs(list.reduce((s, x) => s + x.score, 0) - goal);
    if (off < gap) { gap = off; best = list; }
  }
  return shuffle(state, best);
}
/** 성간 입자가 한 칸을 망가뜨린다. 실은 것의 손실은 치명적 사건 옵션이 정한다 */
function breakCell(state: GameState, ship: Colony, load: Load, tile: number): string {
  const kind = shipCells(state.departure)[tile].kind, f = ship.facilities.find((x) => x.tile === tile), c = load[tile], lose = state.options.fatal ? 1 : START.partial[0] + (START.partial[1] - START.partial[0]) * random(state);
  if (c && isMachine(c.type)) { const m = ship[c.type], n = Math.round(START.load[c.type] * lose); m.stored = Math.max(0, m.stored - n); return `${MACHINE[c.type]} −${n}`; }
  if (f) {
    f.broken = true;
    const gone = entries(c?.goods ?? {}).map(([r, v]) => { const n = Math.min(ship.stock[r], Math.round(v * lose)); ship.stock[r] -= n; return `${resource[r].name} −${num(n)}`; });
    return `${nameIn(ship, f)}${gone.length ? ` (${gone.join(', ')})` : ''}`;
  }
  (ship.hull!.broken ??= []).push(tile);
  return ({ radiator: '방열 모듈 (열 방출 −3)', tank: '연료 탱크', shield: '방어벽', engine: '추진장치', strut: '구조 골조' } as Record<string, string>)[kind] ?? '골조';
}
const FIELDS4 = [['mining', '채굴'], ['making', '제조'], ['electronics', '전자'], ['farming', '농업']] as const;
const GROUPS: Record<string, string[]> = { mining: ['mine', 'rareMine', 'volatileWell', 'carbonMine', 'fissionRefinery'], making: ['smelter', 'polymerPlant', 'goodsFactory', 'partsFactory'], electronics: ['precisionFab', 'droneFactory', 'androidFactory'], farming: ['farm', 'hydroponics'] };
const slow = (state: GameState, name: string, group: string, value: number, years: number) => { for (const type of GROUPS[group]) addModifier(state, { source: '항해', name, target: `out.${type}`, op: 'mul', value, days: years * 360, decay: 'linear' }); };
function apply(state: GameState, trip: Trip, id: Id, u: number): Pick<VoyageLine, 'effect' | 'tone' | 'cells'> {
  const ship = state.colonies[0], [a, b] = START.events[id].m, m = a + (b - a) * u, forever = { source: '항해', name: EVENTS[id].name, days: null, decay: 'flat' as const, op: 'mul' as const }, good = (effect: string) => ({ effect, tone: 'good' as const }), bad = (effect: string) => ({ effect, tone: 'bad' as const });
  const stock = (r: ResourceId, k: number) => { const was = ship.stock[r]; ship.stock[r] = Math.round(was * k); return `${resource[r].name} ${num(was)} → ${num(ship.stock[r])}`; };
  switch (id) {
    case 'impact': {
      const cells = shipCells(trip.departure), can = cells.flatMap((c, i) => (c.kind === 'ext' || c.kind === 'cargo' && (!trip.load[i] && !c.first || ['control', 'reactor1', 'reactor2', 'reactor3'].includes(c.first) || trip.load[i]?.type === 'sleep') ? [] : [i])), hit = shuffle(state, can).slice(0, Math.round(m));
      return { ...bad(`파손 ${hit.length}칸: ${hit.map((t) => breakCell(state, ship, trip.load, t)).join(', ')}`), cells: hit };
    }
    case 'particle': addModifier(state, { ...forever, target: 'research.need', value: 1 + m }); return bad(`모든 연구의 필요 연구량 +${pct(m)} (영구)`);
    case 'nebula': state.weakShield = true; return bad('방어벽의 충돌 피해 감소 −50% → −25% (수리하면 회복)');
    case 'data': { const all = Object.keys(FIELD_NAME) as Field[], f = all[Math.floor(random(state) * all.length)], c = choices(state, f)[0]; if (c) state.research.progress[c.id] = (state.research.progress[c.id] ?? 0) + Math.round(m); return good(`${FIELD_NAME[f]}의 첫 연구 대상에 연구 +${num(m)}`); }
    case 'aiUp': addModifier(state, { ...forever, target: 'labor.ai', value: 1 + m }); return good(`메인 AI 관리력 +${pct(m)} (영구)`);
    case 'sleepFail': { let gone = 0; const share = m; for (const f of ship.facilities) if (f.pods) { const n = binomial(state, f.pods.full, share); f.pods.full -= n; f.pods.empty += n; gone += n; } return bad(`동면 인원 −${num(gone)}명`); }
    case 'lifeLack': if (trip.crew) { ship.people -= Math.round(m); return bad(`도착 승무원 ${START.crew} → ${ship.people}단위`); } addModifier(state, { ...forever, target: 'thaw.accident', value: 2, days: 720 }); return bad('도착 뒤 24개월 동안 해동 사고 확률 ×2');
    case 'expert': { const [key, name] = FIELDS4[Math.floor(random(state) * 4)]; slow(state, `${name} 전문가 사망`, key, 1 - m, 10); return bad(`${name} 시설 산출 −${pct(m)}, 10년에 걸쳐 회복`); }
    case 'foodBad': return bad(`식량 −${pct(m)} (${stock('food', 1 - m)})`);
    case 'foodGood': return good(`식량 +${pct(m)} (${stock('food', 1 + m)})`);
    case 'crop': slow(state, '작물 질병', 'farming', 0.7, m); return bad(`농업 시설 산출 ×0.7, ${m.toFixed(1)}년에 걸쳐 회복`);
    case 'droneLoss': { const n = Math.max(1, Math.round(ship.drones.stored * m)), was = ship.drones.stored; ship.drones.stored = Math.max(0, was - n); return bad(`드론 ${was} → ${ship.drones.stored}단위`); }
    case 'womb': { const list = ship.facilities.filter((f) => f.type === 'womb' && !f.broken).slice(0, Math.round(m)); for (const f of list) f.broken = true; return { ...bad(`인공자궁 모듈 ${list.length}개 파손`), cells: list.map((f) => f.tile) }; }
    case 'defect': case 'drift': { const [x, y] = START.hidden[id]; state.hidden.push({ kind: id, day: Math.round((x + (y - x) * random(state)) * 360), value: m }); return { effect: '아직 알 수 없음', tone: 'unknown' }; }
    case 'flares': addModifier(state, { ...forever, target: 'flare.chance', value: m }); return bad(`항성 플레어 확률 ×${m}`);
    case 'finds': addModifier(state, { ...forever, target: 'survey.find', value: m }); return good(`탐사 때 발견 확률 ×${m}`);
    case 'fuel': return good(`추진제 +${pct(m)} (${stock('propellant', 1 + m)})`);
    case 'housing': ship.hull!.room = Math.round(m); return good(`거점 통제 모듈의 거주 +${Math.round(m)}`);
    case 'caught': { const r = (['metal', 'water', 'volatiles', 'ore', 'rareOre'] as ResourceId[])[Math.floor(random(state) * 5)]; ship.stock[r] += Math.round(m); return good(`${resource[r].name} +${num(m)}`); }
    case 'survey': return good('95% 지점에서 고르지 않은 천체 하나를 더 조사');
  }
}
/** 출발: 상태를 만들고 항해에서 일어날 일을 모두 정한다. roll은 판마다 다른 굴림의 씨앗 */
export function depart(trip: Trip, roll: number): GameState {
  const state = newGame(trip.world, trip.departure, trip.shipName, true, trip.rules, { load: trip.load, rush: trip.rush, crew: trip.crew, probes: false });
  state.rng = roll >>> 0;
  const ship = state.colonies[0], y = START.years[trip.departure], years = state.startYear - Number(trip.departure), at = (p: number) => Number(trip.departure) + Math.round(years * p / 100), sum = supplies(trip.departure, trip.load), rate = survivalOf(trip.departure, trip.rush);
  const before = { stock: { ...ship.stock }, asleep: state.boarded, drones: ship.drones.stored, androids: ship.androids.stored }, lines: VoyageLine[] = [];
  const line = (p: number, icon: string, name: string, text: string, x: Partial<VoyageLine> = {}) => lines.push({ at: p, year: at(p), icon, name, text, effect: '없음', tone: 'none', asleep: 0, ...x });
  let alive = before.asleep;
  // 포드마다 생존을 굴린다
  let lost = 0;
  for (const f of ship.facilities) if (f.pods) { const n = f.pods.full - binomial(state, f.pods.full, rate); f.pods.full -= n; f.pods.empty += n; lost += n; }
  const skip: Id[] = [...(before.drones ? [] : ['droneLoss' as const]), ...(ship.facilities.some((f) => f.type === 'womb') ? [] : ['womb' as const])];
  const spots = shuffle(state, [20, 30, 40, 50, 60, 70, 80]), drawn = drawEvents(state, trip.luck, skip).slice(0, 7).map((x, i) => ({ ...x, at: spots[i] })).sort((a, b) => a.at - b.at);
  state.luck = drawn.reduce((a, x) => a + x.score, 0);
  line(10, '✋', '가속 정지', `순항 속도인 광속 ${pct(y.speed)}에 이르러 추진을 멈춤.`);
  for (const x of drawn) {
    const E = EVENTS[x.id], hidden = x.id === 'defect' || x.id === 'drift', was = asleep(ship), effect = apply(state, trip, x.id, x.u);
    alive -= was - asleep(ship);
    line(x.at, E.icon, hidden ? '알 수 없는 이상' : x.id === 'expert' && trip.crew ? '핵심 전문가 소생 실패' : E.name, E.text, { ...effect, asleep: was - asleep(ship), good: x.id === 'survey' });
  }
  line(90, '🛰️', '탐사선 발사와 감속', '탐사선을 앞으로 보내고, 배를 180도 돌려 감속을 시작함.', { effect: '모든 천체의 1단계 정보. 95% 지점에서 추가 탐사선을 보낼 천체를 고름' });
  if (trip.crew) line(99, '🌅', '승무원 해동', '도착을 준비할 승무원을 깨움.', { effect: `승무원 ${ship.people}단위가 깨어 있음`, tone: 'good' });
  if (trip.rush) {
    const R = rushOf(trip.rush), [a, b] = START.rush.size as unknown as number[];
    addModifier(state, { source: '긴급 출발', name: `준비 기간 ${trip.rush}년`, target: 'out.all', op: 'mul', value: R.out, days: null, decay: 'flat' });
    const hurt: [string, string][] = [];
    for (const [r, v] of entries(ship.stock)) {
      const safe = r === sum.fuel || r === 'propellant' ? Math.min(v, sum.basic[r] ?? 0) : 0, open = v - safe;
      if (open <= 0) continue;
      const more = random(state) < R.more ? a + (b - a) * random(state) : 0;
      ship.stock[r] = Math.round(safe + open * (1 - R.loss) * (1 - more)); hurt.push([resource[r].name, `−${num(v - ship.stock[r])}`]);
    }
    line(100, '📦', '서둘러 실은 짐의 손상', '제대로 고정하지 못한 짐이 감속하는 동안 상함.', { effect: hurt.map((x) => x.join(' ')).join(', '), tone: 'bad' });
  }
  line(100, '🏁', '도착', '포드의 상태를 하나씩 확인함.', { effect: `포드마다 생존 ${pct(rate)}: ${num(lost)}명을 잃음. 동면 인원 ${num(asleep(ship))}명`, tone: lost ? 'bad' : 'good', asleep: lost });
  state.voyage = { lines, before, probes: (RULES.explore.voyageProbes as Record<string, number>)[state.departure], sent: null, at: 0, done: false, veil: !!trip.veil, rate, weakLoad: trip.load };
  return state;
}
export const asleep = (ship: Colony) => ship.facilities.reduce((a, f: Facility) => a + (f.pods?.full ?? 0), 0);
/** 95% 지점의 추천: 거주 영역 행성부터 (3.3) */
export const suggest = (state: GameState) => probeOrder(state.world).filter((b) => stageOf(state, b.id) === 1).slice(0, state.voyage!.probes).map((b) => b.id);
/** 고른 천체로 추가 탐사선을 보낸다. 선행 탐사 자료가 있으면 하나를 더 밝힌다 */
export function sendProbes(state: GameState, ids: string[]): string | null {
  const v = state.voyage;
  if (!v || v.sent) return '이미 탐사선을 보냄';
  if (ids.length > v.probes || new Set(ids).size !== ids.length || ids.some((id) => !bodiesOf(state).some((b) => b.id === id))) return `탐사선은 ${v.probes}대`;
  const width = (RULES.explore.widths as number[])[(RULES.explore.widthStart as Record<string, number>)[state.departure]];
  v.sent = [...ids];
  for (const id of ids) finishOrbit(state, id, width);
  if (v.lines.some((l) => l.good)) { const b = probeOrder(state.world).find((x) => stageOf(state, x.id) === 1); if (b) { finishOrbit(state, b.id, width); v.extra = b.id; } }
  return null;
}
/** 항해를 마치고 항성계에 들어선다 */
export function arrive(state: GameState) {
  const v = state.voyage!;
  if (!v.sent) sendProbes(state, suggest(state));
  v.done = true; v.at = 100;
  const names = v.sent!.map((id) => bodyOf(state, id).name);
  addLog(state, 'info', `항해 기록: ${state.departure}년에 떠나 ${state.startYear}년에 도착함. 동면 인원 ${num(v.before.asleep)} → ${num(asleep(state.colonies[0]))}명`, state.colonies[0].id, undefined, false, { title: '항해', rows: [...v.lines.map((l): [string, string] => [`${l.at}% ${l.name}`, l.effect]), ['추가 탐사선', names.join(', ') || '없음']] });
}
/** 도착한 뒤 드러나는 숨은 결함과 AI 목표 표류 (3.3) */
export function reveals(state: GameState) {
  for (const h of state.hidden.filter((x) => x.day <= state.day)) {
    state.hidden = state.hidden.filter((x) => x !== h);
    const ship = state.colonies.find((c) => c.kind === 'ship'), why = { title: '항해 중에 남은 알 수 없는 이상', rows: [['드러난 까닭', EVENTS[h.kind].name]] as [string, string][] };
    if (!ship || ship.abandoned) continue;
    if (h.kind === 'drift') { addModifier(state, { source: '항해', name: 'AI 목표 표류', target: 'labor.ai', op: 'mul', value: 1 - h.value, days: 3600, decay: 'linear' }); addLog(state, 'bad', `메인 AI의 목표가 표류함. 관리력 −${pct(h.value)}, 10년에 걸쳐 회복`, ship.id, undefined, true, why); continue; }
    const brought = [...new Set(ship.facilities.filter((f) => f.brought && !f.broken).map((f) => f.type))], type = brought.length && random(state) < 0.5 ? brought[Math.floor(random(state) * brought.length)] : null;
    if (type) { const list = ship.facilities.filter((f) => f.type === type && f.brought); for (const f of list) f.broken = true; addLog(state, 'bad', `숨은 결함이 드러나 ${nameIn(ship, list[0])} ${list.length}개가 파손됨`, ship.id, list[0].tile, true, why).sound = 'breakdown'; }
    else { ship.hull!.power = (ship.hull!.power ?? 1) * (1 - h.value); state.rev++; addLog(state, 'bad', `주 동력로의 숨은 결함이 드러나 출력이 ${pct(h.value)} 줄어듦`, ship.id, undefined, true, why).sound = 'breakdown'; }
  }
}
export type { Voyage };
