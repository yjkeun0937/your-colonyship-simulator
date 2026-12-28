import { RULES, clamp, defOf, entries, facilityDef, resource } from './data';
import { addModifier, bonus, factor, medicalOf } from './effects';
import type { MonthReport } from './economy';
import { reveals } from './departure';
import { bodyOf } from './explore';
import { cancelMission, colonyOf, isLocal, missionCrew, settleGrowth } from './missions';
import { has, reached, study } from './research';
import { FIELD_NAME, FIELDS } from './effects';
import { idleShips, shipOf, voyageDays, voyageFuel } from './ships';
import { hubFacilities, inSpace, isShip, nameIn, portOf, shipLeft, siteOf } from './site';
import { afterDisaster, losePeople, milestone, remember, systemOf } from './society';
import { addLog, random } from './state';
import { addGoods, bend, isHaul, loseRun, surfaceColony } from './transport';
import { cycleOf, getWorld, starOf, surfaceOf } from './world';
import type { Colony, Coming, Facility, Field, GameState, LogKind, ResourceId, Ship, Why } from './types';

/** 이벤트 (11장). 연간 확률을 매달 ÷12로 굴린다. 사건마다 확률과 주사위, 완화, 손실을 남겨 '왜?'로 보여 준다 */
const E = RULES.events, DAYS = RULES.time.daysPerMonth;
export const SIZE = ['경미', '중대', '치명'];
const live = (state: GameState) => state.colonies.filter((c) => !c.abandoned);
const span = (state: GameState, r: number[]) => r[0] + (r[1] - r[0]) * random(state);
const pct = (v: number) => `${(v * 100).toFixed(v < 0.1 ? 2 : 0).replace(/\.?0+$/, '') || '0'}%`;
const times = (v: number) => `×${v.toFixed(2)}`;
function pickBy<T>(state: GameState, list: T[], weight: (x: T) => number): T {
  let u = random(state) * list.reduce((a, x) => a + weight(x), 0);
  for (const x of list) if ((u -= weight(x)) < 0) return x;
  return list.at(-1)!;
}
/** 확률의 근거를 모으며 이번 달에 일어났는지 굴린다 */
function happens(state: GameState, title: string, base: number, factors: [string, number][]): Why | null {
  const rate = factors.reduce((a, [, k]) => a * k, base), dice = random(state);
  if (rate <= 0 || dice >= rate / 12) return null;
  return { title, rows: [['기준 확률', `연 ${pct(base)}`], ...factors.filter(([, k]) => Math.abs(k - 1) > 1e-6).map(([n, k]): [string, string] => [n, times(k)]), ['이달의 확률', pct(rate / 12)], ['주사위', pct(dice)]] };
}
const note = (state: GameState, kind: LogKind, text: string, why: Why, c?: Colony, tile?: number, stop = true) => addLog(state, kind, text, c?.id, tile, stop, why);

// ───────────────────────── 대비 시설 (11.4)
const running = (f: Facility) => !f.idle && !f.demolishing && !f.broken;
/** 항성계에서 도는 그 시설의 가장 높은 티어. 없으면 0 */
export const bestTier = (state: GameState, type: string) => Math.max(0, ...live(state).flatMap((c) => c.facilities.filter((f) => f.type === type && running(f)).map((f) => f.tier ?? 1)));
const hubTier = (state: GameState, body: string, type: string) => Math.max(0, ...hubFacilities(state, body, type).map((f) => f.tier ?? 1));
/** 앞쪽 방어벽과 둘레 방어벽이 개척선을 지켜 주는 몫 (3.2) */
export function shieldOf(state: GameState, c: Colony): number {
  if (!isShip(c)) return 0;
  const left = shipLeft(state, c, 'shield');
  return left ? E.shield[Math.min(1, (c.hull!.steps >= 1 ? 1 : 0) + (state.weakShield ? 1 : 0))] : E.shield[2];
}
/** 재해 피해 완화: 통합 몫 + 생활 기술 몫 (11.1) */
export function softenOf(state: GameState) {
  const S = E.soften, unity = clamp((state.society.cohesion - S.from) / 100, 0, S.cohesion), tech = S.tech[reached(state, 'life') - 1];
  return { unity, tech, total: Math.min(S.cap, unity + tech) };
}

// ───────────────────────── 재해 하나 (11.1의 판정 순서)
interface Blow {
  name: string; why: Why; /** 재난의 소리. 없으면 시설 파손 */ sound?: 'impact' | 'flare'; /** 피해 크기의 확률 */ sizes?: number[]; /** 피해 크기를 이미 굴렸을 때 */ size?: number;
  /** 부분마다의 피해 배율. 없으면 그 피해는 없다 */ people?: number; facility?: number; machines?: number; stock?: number; /** 시설 피해의 비율 */ share?: number[][];
  /** 이 칸의 시설만 */ tiles?: number[]; /** 거점 전체 피해를 줄이는 몫 */ guard?: [string, number][]; /** 막을 수 있었는데 대비하지 않음 */ careless?: boolean; /** 추가로 할 일 */ then?: (size: number) => string[];
}
interface Card { id: string; name: string; times: number; dead?: number; weight: (s: GameState, size: number, careless: boolean) => number }
export const CARDS: Card[] = [
  { id: 'citizens', name: '시민의 활약', times: 0.7, weight: (s) => 3 + s.society.cohesion / 30 },
  { id: 'hero', name: '영웅의 선물', times: 0.5, dead: 1, weight: (s, size) => (size === 2 && s.options.fatal ? 1 + s.society.cohesion / 50 : 0) },
  { id: 'leader', name: '참 리더', times: 0.8, weight: (s) => 0.5 + s.society.legit / 50 },
  { id: 'inept', name: '무능한 지도부', times: 1.15, weight: (s, _, careless) => 1 + Math.max(0, 60 - s.society.legit) / 20 + (careless ? 2 : 0) },
  { id: 'mutual', name: '서로 돕기', times: 0.85, weight: (s) => 2 + s.society.cohesion / 40 },
  { id: 'fault', name: '책임 공방', times: 1, weight: (s) => 1 + s.society.polar / 20 },
  { id: 'machine', name: '기계의 판단', times: 0.75, weight: (s) => (live(s).some((c) => c.drones.active + c.androids.active > 0) ? 1 + Math.max(0, s.society.marks.ai + s.society.born.ai) / 50 : 0) },
  { id: 'plain', name: '평범한 수습', times: 1, weight: () => 4 },
];
function drawCard(state: GameState, size: number, careless: boolean): Card {
  const plain = CARDS.at(-1)!, last = Math.max(-1e9, ...Object.values(state.cards));
  if (state.day - last < E.cards.gap * DAYS) return plain;
  return pickBy(state, CARDS.filter((c) => c === plain || state.cards[c.id] === undefined || state.day - state.cards[c.id] >= E.cards.again * DAYS), (c) => c.weight(state, size, careless));
}
/** 공사 중인 칸이 재해를 입음: 진행률을 잃거나 공사가 무산된다 (4.6) */
function hitWork(state: GameState, c: Colony, id: number, size: number): string {
  const m = state.missions.find((x) => x.id === id)!;
  if (size === 2) { const pay = m.paid; cancelMission(state, id); return `공사 무산 (${nameOf(state, c, m)}, 자재 일부 회수 ${entries(pay).length ? '' : '없음'})`.replace(' )', ')'); }
  m.progress = Math.max(0, m.progress - E.site[size]);
  return `${nameOf(state, c, m)} 공사 진행률 −${E.site[size] * 100}%`;
}
const nameOf = (_: GameState, c: Colony, m: { kind: string }) => ('type' in m ? nameIn(c, m as unknown as { type: string }) : '');
export function strike(state: GameState, c: Colony, b: Blow): { size: number; harmed: boolean } {
  const why: Why = { title: b.why.title, rows: [...b.why.rows] }, rows = why.rows, L = E.loss, dice = random(state), odds = b.sizes ?? E.sizes, workers = c.people;
  let size = b.size ?? (dice < odds[0] ? 0 : dice < odds[0] + odds[1] ? 1 : 2);
  rows.push(['굴린 피해 크기', SIZE[size]]);
  if (size === 2 && !state.options.fatal) { size = 1; rows.push(['치명적 사건 금지', '치명 → 중대']); }
  if (size && workers) {
    const s = softenOf(state), roll = random(state);
    rows.push(['완화 확률 (통합 + 생활 기술)', `${pct(s.unity)} + ${pct(s.tech)}`]);
    if (roll < s.total) { size--; rows.push(['재해 피해 완화', `${SIZE[size + 1]} → ${SIZE[size]}`]); }
  }
  const card = size && workers ? drawCard(state, size, !!b.careless) : null, special = card && card.id !== 'plain' ? card : null;
  if (special) { rows.push([`후속: ${special.name}`, times(special.times)]); state.cards[special.id] = state.day; }
  const guard = (b.guard ?? []).reduce((a, [n, k]) => { if (k !== 1) rows.push([n, times(k)]); return a * k; }, 1), k = (special?.times ?? 1) * guard, lost: string[] = [];
  const small = (ref: number, n: number) => Math.min(1, Math.sqrt(ref / Math.max(1, n)));
  // 시설: 거점의 중심과 개척선 동력로는 피해를 입지 않는다
  let tile: number | undefined;
  if (b.facility) {
    const on = (t: number) => !b.tiles || b.tiles.includes(t), hits = [...c.facilities.filter((f) => !f.broken && on(f.tile) && !defOf(f).unique && !defOf(f).mega && !(defOf(f).place === 'ship' && defOf(f).category === '에너지')).map((f) => ({ f, m: state.missions.find((m) => 'facilityId' in m && m.facilityId === f.id && m.status !== 'waiting')?.id })), ...state.missions.filter((m) => m.kind === 'build' && m.colonyId === c.id && m.status !== 'waiting' && on(m.tile)).map((m) => ({ f: null, m: m.id }))];
    const share = b.tiles ? [0.3, 0.6, 1][size] : span(state, (b.share ?? L.facility)[size]), scale = b.tiles ? 1 : small(E.scale.facilities, c.facilities.length), want = hits.length * share * scale * b.facility * k;
    if (hits.length && scale < 1) rows.push(['거점 규모 (시설)', times(scale)]);
    let n = Math.min(hits.length, Math.floor(want) + (random(state) < want % 1 ? 1 : 0));
    const broken = new Map<string, number>();
    for (; n > 0; n--) {
      const x = hits.splice(Math.floor(random(state) * hits.length), 1)[0];
      if (x.m !== undefined) { lost.push(hitWork(state, c, x.m, size)); continue; }
      x.f!.broken = true; tile ??= x.f!.tile; const name = nameIn(c, x.f!); broken.set(name, (broken.get(name) ?? 0) + 1);
    }
    if (broken.size) { lost.push(`파손: ${[...broken].map(([name, v]) => (v > 1 ? `${name} ${v}개` : name)).join(', ')}`); addGoods(state, c, {}, '파손으로 저장 상한이 내려가'); }
  }
  let dead = special?.dead ?? 0;
  if (workers && b.people) {
    const scale = small(E.scale.people, workers), medical = medicalOf(state, c), heal = medical ? RULES.society.medical.harm[medical - 1] : 1, safe = factor(state, 'accident.harm'), share = span(state, L.people[size]) * scale * b.people * k * heal * safe;
    if (scale < 1) rows.push(['거점 규모 (사람)', times(scale)]); if (heal < 1) rows.push(['의료 시설', times(heal)]); if (safe !== 1) rows.push(['안전 기술', times(safe)]);
    dead += Math.round(workers * 100 * share);
  }
  dead = losePeople(state, c, dead);
  if (dead) lost.push(`사망 ${Math.round(dead).toLocaleString()}명`);
  if (b.machines) for (const [m, name] of [[c.drones, '드론'], [c.androids, '안드로이드']] as const) {
    const n = (m.active + m.stored) * span(state, L.machines[size]) * small(E.scale.facilities, c.facilities.length) * b.machines * k;
    if (n > 0.005) { m.growth -= n; lost.push(`${name} −${n.toFixed(2)}`); }
  }
  if (b.stock && c.people) {
    const months = span(state, L.stockMonths[size]), gone: string[] = [];
    for (const [r, v] of entries(RULES.people.consume)) { if (r === 'energy') continue; const x = Math.min(c.stock[r] * L.stockCap[size], v * c.people * months * b.stock * k); if (x >= 1) { c.stock[r] -= x; gone.push(`${resource[r].name} ${Math.round(x).toLocaleString()}`); } }
    if (gone.length) lost.push(`비축 손실: ${gone.join(', ')}`);
  }
  lost.push(...b.then?.(size) ?? []);
  settleGrowth(c);
  for (const x of lost) rows.push(['손실', x]);
  const harmed = lost.length > 0;
  const entry = note(state, !harmed ? 'info' : size ? 'bad' : 'warn', `${c.name}: ${b.name} (${SIZE[size]}). ${harmed ? lost.join('. ') : '피해 없음'}${special ? `. 후속: ${special.name}` : ''}`, why, c, tile);
  if (b.sound || harmed) entry.sound = b.sound ?? 'breakdown';
  if (workers && (size || !harmed)) afterDisaster(state, harmed);
  if (special) remember(state, special.id);
  return { size, harmed };
}

// ───────────────────────── 소천체, 혜성 (11.2)
const belt = (state: GameState) => getWorld(state.world).system.bodies.some((b) => b.kind === 'belt' || b.kind === 'asteroid');
const hubsOf = (state: GameState) => [...new Set(live(state).map((c) => systemOf(state, c.bodyId)))];
export const hubName = (state: GameState, hub: string) => (hub === 'belt' ? '소행성대' : bodyOf(state, hub).name);
const colonies = (state: GameState, hub: string) => live(state).filter((c) => systemOf(state, c.bodyId) === hub);
/** 미행성을 다루는 기술의 단계 (0~3) */
export const catchLevel = (state: GameState) => ['industry27', 'industry34', 'industry39'].filter((id) => has(state, id)).length;
function impact(state: GameState, hub: string, name: string, why: Why) {
  const list = colonies(state, hub);
  if (!list.length) return;
  const watch = bestTier(state, 'observatory'), body = list[0].bodyId, guard = hubTier(state, body, 'defense');
  if (guard) {
    const p = (watch ? E.defense.with : E.defense.without)[guard - 1], dice = random(state);
    why.rows.push([`행성 방어 (관측소 ${watch ? '있음' : '없음'})`, pct(p)], ['주사위', pct(dice)]);
    if (dice < p) { note(state, 'good', `${hubName(state, hub)}: 행성 방어가 ${name}의 충돌을 막음`, why, list[0]); if (list.some((c) => c.people)) afterDisaster(state, false); return; }
  }
  const c = pickBy(state, list, (x) => x.facilities.length + 1), shield = shieldOf(state, c);
  strike(state, c, { name: `${name} 충돌`, sound: 'impact', why, people: watch ? E.observatory.harm[watch - 1] : 1, facility: 1, machines: 1, stock: 1, careless: !guard && !watch, guard: [['방어벽', 1 - shield]] });
}
function skies(state: GameState) {
  const A = E.asteroid, hubs = hubsOf(state);
  if (!hubs.length) return;
  const watch = bestTier(state, 'observatory'), ahead = watch ? E.observatory.months[watch - 1] : 0;
  for (const comet of [false, true]) {
    const name = comet ? '혜성' : '소천체', why = happens(state, comet ? '혜성 통과' : '근접 소천체', comet ? A.comet : A.rate, comet ? [] : [['소행성대 없음', belt(state) ? 1 : A.noBelt]]);
    if (!why) continue;
    const hub = pickBy(state, hubs, (h) => colonies(state, h).length), dice = random(state), miss = comet ? A.show : A.miss, take = comet ? A.cometCapture : A.capture;
    why.rows.push([`${comet ? '장관' : '빗나감'} / 포획 기회 / 충돌`, `${pct(miss)} / ${pct(take)} / ${pct(1 - miss - take)}`], ['주사위', pct(dice)]);
    if (dice < miss) {
      if (comet) { note(state, 'good', `${hubName(state, hub)} 하늘에 혜성이 지나가며 장관을 이룸`, why, undefined, undefined, false); if (live(state).some((c) => c.people)) remember(state, 'comet'); }
      else note(state, 'info', `소천체가 ${hubName(state, hub)} 가까이 스쳐 지나감`, why, undefined, undefined, false);
    } else if (dice < miss + take) {
      if (!catchLevel(state)) { note(state, 'info', `${hubName(state, hub)}에 ${name} 포획 기회가 왔지만 포획 기술이 없음`, why, undefined, undefined, false); continue; }
      const what: ResourceId = comet ? 'volatiles' : (['ore', 'rareOre', 'volatiles'] as const)[Math.floor(random(state) * 3)], amount = Math.round(span(state, comet ? A.gas : A.amount)), day = state.day + (A.window + ahead) * DAYS;
      state.coming.push({ id: state.nextId++, kind: 'capture', name: `${name} 포획 기회`, hub, found: state.day, day, what, amount, why });
      note(state, 'good', `${hubName(state, hub)}: ${name} 포획 기회. ${resource[what].name} 약 ${amount.toLocaleString()}. ${A.window + ahead}개월 안에 포획선이 닿아야 함`, why, colonies(state, hub)[0]);
    } else if (ahead) {
      state.coming.push({ id: state.nextId++, kind: 'impact', name: `${name} 충돌`, hub, found: state.day, day: state.day + ahead * DAYS, why });
      note(state, 'bad', `관측소 경보: ${ahead}개월 뒤 ${hubName(state, hub)}에 ${name}가 충돌할 것으로 보임`.replace('혜성가', '혜성이'), why, colonies(state, hub)[0]).sound = 'alarm';
    } else impact(state, hub, name, why);
  }
}
// ───────────────────────── 포획 미션 (11.2): 배 한 척이 다녀온다
export function planCapture(state: GameState, x: Coming, ship: Ship) {
  const body = x.hub === 'belt' ? bodyOf(state, colonies(state, 'belt')[0]?.bodyId ?? ship.body) : bodyOf(state, x.hub), from = bodyOf(state, ship.body), go = Math.max(RULES.travel.sameSystemDays, voyageDays(state, ship.tier, from.id, body.id)), level = Math.max(1, catchLevel(state));
  const port = (b: typeof body) => ({ body: b, ground: false, shuttle: false, dock: null }), move = from.id === body.id ? 0 : voyageFuel(state, ship.tier, port(from), port(body), 0).amount * 2, pull = Math.ceil(x.amount! * E.asteroid.fuel * factor(state, 'fuel') / E.asteroid.yield[level - 1]);
  return { go, days: go * 2, move, pull, fuel: move + pull, late: state.day + go > x.day, to: colonies(state, x.hub).find((c) => c.kind === 'surface') ?? colonies(state, x.hub)[0] ?? null };
}
export function captureProblem(state: GameState, x: Coming, ship: Ship | undefined): string | null {
  if (x.kind !== 'capture' || x.ship !== undefined) return '이미 포획선을 보냄';
  if (!ship || ship.at === null || ship.mission !== null || ship.repair) return '놀고 있는 화물선이 없음';
  const p = planCapture(state, x, ship), dock = colonyOf(state, ship.at);
  return p.late ? `기한 안에 닿지 못함 (가는 데 ${p.go}일)` : !p.to ? '자원을 받을 거점이 없음' : dock.stock.propellant < p.fuel ? `${dock.name}의 추진제 ${p.fuel.toLocaleString()} 필요` : null;
}
export function orderCapture(state: GameState, id: number, shipId: number): string | null {
  const x = state.coming.find((v) => v.id === id), ship = shipOf(state, shipId), why = x ? captureProblem(state, x, ship) : '지나간 기회';
  if (why || !x) return why;
  const p = planCapture(state, x, ship);
  colonyOf(state, ship.at!).stock.propellant -= p.fuel;
  ship.errand = { event: id, home: ship.at!, go: p.go, left: p.days, days: p.days }; ship.at = null; x.ship = shipId;
  return null;
}
export const captureShips = (state: GameState, x: Coming) => idleShips(state, portOf(state, colonies(state, x.hub)[0] ?? state.colonies[0])).filter((s) => !planCapture(state, x, s).late);

// ───────────────────────── 항성 (11.2)
export const exposed = (state: GameState, c: Colony) => !c.habitat && inSpace(c) || bodyOf(state, c.bodyId).atm === 'none';
function flareHits(state: GameState, why: Why, size: number) {
  const F = E.flare, star = starOf(state), watch = bestTier(state, 'observatory'), harm = (F.harm as Record<string, number>)[star.cls];
  for (const c of live(state).filter((x) => exposed(state, x))) {
    const near = clamp(Math.sqrt(bodyOf(state, c.bodyId).flux), F.near[0], F.near[1]), safe = factor(state, 'flare.harm');
    strike(state, c, { name: '항성 플레어', sound: 'flare', why: { ...why, rows: [...why.rows, [`별 ${star.cls}형의 세기`, times(harm)], ['항성과의 거리', times(near)]] }, size, share: F.facility, facility: harm * near, people: F.people * (watch ? E.observatory.harm[watch - 1] : 1), guard: [['플레어 대비 기술', safe]], careless: !watch,
      then: (n) => { const cut = clamp(span(state, F.outage[n]) * harm * near * safe, 0, 0.9), months = F.months[n]; addModifier(state, { source: '재해', name: '플레어로 멈춘 태양광 설비', target: 'out.solar', op: 'mul', value: 1 - cut, days: months * DAYS, decay: 'flat', colonyId: c.id }); return c.facilities.some((f) => f.type === 'solar') ? [`태양광 산출 −${Math.round(cut * 100)}% (${months}개월)`] : []; } });
  }
}
function flares(state: GameState) {
  const F = E.flare, star = starOf(state);
  if (!live(state).some((c) => exposed(state, c))) return;
  const why = happens(state, '항성 플레어', (F.rate as Record<string, number>)[star.cls], [['항성 활동 주기', 1 + E.cycle.flare * cycleOf(state)], ['항해 중 관측보다 강한 활동', factor(state, 'flare.chance')]]);
  if (!why) return;
  const dice = random(state), size = dice < F.sizes[0] ? 0 : dice < F.sizes[0] + F.sizes[1] ? 1 : 2;
  if (bestTier(state, 'observatory')) {
    state.coming.push({ id: state.nextId++, kind: 'flare', name: `항성 플레어 (${SIZE[size]})`, hub: 'star', found: state.day, day: state.day + F.warn, size, why });
    note(state, size ? 'bad' : 'warn', `관측소 경보: ${F.warn}일 안에 ${SIZE[size]} 규모의 항성 플레어가 닿을 것으로 보임`, why).sound = 'alarm';
  } else flareHits(state, why, size);
}

// ───────────────────────── 궤도, 지형, 거점의 사고 (11.2)
function debris(state: GameState) {
  const D = E.debris;
  for (const hub of hubsOf(state)) {
    const list = colonies(state, hub).filter(inSpace), over = list.length - D.free;
    if (over <= 0) continue;
    const tier = hubTier(state, list[0].bodyId, 'spaceControl'), why = happens(state, '우주 쓰레기', D.rate * over, [['우주 관제소', tier ? 1 - D.cut[tier - 1] : 1], ['궤도 잔해 관리', factor(state, 'debris.chance')]]);
    if (!why) continue;
    const c = pickBy(state, list, (x) => x.facilities.length + 1);
    strike(state, c, { name: '우주 쓰레기 충돌', why, facility: 1, people: 0.5, machines: 0.5, careless: !tier, guard: [['방어벽', 1 - shieldOf(state, c)]] });
  }
  // 운항 중인 배 (4.3, 4.6)
  for (const m of [...state.missions]) {
    if (!isHaul(m)) continue;
    for (const run of [...m.runs]) {
      const ship = shipOf(state, run.ship);
      if (!['go', 'back', 'join'].includes(run.stage) || ship.damage) continue;
      const tier = hubTier(state, ship.body, 'spaceControl'), why = happens(state, '운항 중 사고', D.ship, [['우주 관제소', tier ? 1 - D.cut[tier - 1] : 1], ['궤도 잔해 관리', factor(state, 'debris.chance')]]);
      if (!why) continue;
      const lost = random(state) < D.lost, gone = lost && state.options.fatal;
      why.rows.push(['소실 확률', pct(D.lost)], ['결과', gone ? '소실' : '파손']);
      if (gone) { state.record.ships++; const people = loseRun(state, m, run); note(state, 'bad', `${ship.name}이 운항 중 소실됨. 실은 것을 모두 잃음${people ? `. 타고 있던 ${people.toLocaleString()}명 사망` : ''}`, why, state.colonies.find((c) => c.id === m.colonyId)).sound = 'breakdown'; if (people) remember(state, 'lostShip'); continue; }
      run.bent = bend(state, m, run); ship.damage = lost ? D.damage[1] : span(state, D.damage); run.days += run.left * (D.slow - 1); run.left *= D.slow;
      why.rows.push(['파손 정도', pct(ship.damage)]);
      note(state, 'warn', `${ship.name}이 운항 중 파손됨 (${pct(ship.damage)}). 남은 길을 느리게 가고, 도착하면 ${Math.round(ship.damage * D.repairMonths * DAYS)}일 동안 수리함`, why, state.colonies.find((c) => c.id === m.colonyId)).sound = 'breakdown';
    }
  }
}
export const QUAKES = { volcano: '화산 분화', fault: '지진', delta: '홍수', crevasse: '얼음 균열' } as const;
/** 그 타일의 지형 재해를 줄이는 몫 (방재소) */
export function guardAt(state: GameState, c: Colony, tile: number): number {
  const s = surfaceOf(state, c.bodyId), D = E.disaster;
  let best = 0;
  for (const f of c.facilities) if (f.type === 'disaster' && running(f)) {
    const t = (f.tier ?? 1) - 1, near = (from: number, n: number): boolean => from === tile || n > 0 && [0, 1, 2, 3, 4, 5].some((k) => { const j = s.ring[from * 6 + k]; return j >= 0 && near(j, n - 1); });
    if (near(f.tile, D.range[t])) best = Math.max(best, Math.min(D.cap, D.cut[t] * (f.tile === tile ? 2 : 1)));
  }
  return best;
}
/** 시설이 있거나 맞닿은 위험한 특이 지형 */
export function hazards(state: GameState, c: Colony) {
  if (c.kind !== 'surface') return [];
  const s = surfaceOf(state, c.bodyId), out = new Map<number, keyof typeof QUAKES>(), used = new Set(c.facilities.map((f) => f.tile));
  for (const t of used) for (const j of [t, ...[0, 1, 2, 3, 4, 5].map((k) => s.ring[t * 6 + k])]) { const f = j >= 0 ? s.feature[j] : null; if (f && f in QUAKES && (f !== 'delta' && f !== 'crevasse' || used.has(j))) out.set(j, f as keyof typeof QUAKES); }
  return [...out].map(([tile, kind]) => ({ tile, kind, name: QUAKES[kind] }));
}
function ground(state: GameState, c: Colony) {
  const C = E.crust, s = c.kind === 'surface' ? surfaceOf(state, c.bodyId) : null, found = state.explored[c.bodyId].found;
  for (const h of hazards(state, c)) {
    const cut = guardAt(state, c, h.tile), crust = h.kind === 'volcano' || h.kind === 'fault' ? found.some((f) => f.kind === 'unstable') ? C.unstable : found.some((f) => f.kind === 'stable') ? C.stable : 1 : 1;
    const why = happens(state, h.name, C[h.kind], [['방재소', 1 - cut], ['천체의 지각', crust]]);
    if (why) strike(state, c, { name: h.name, why, tiles: [h.tile, ...[0, 1, 2, 3, 4, 5].map((k) => s!.ring[h.tile * 6 + k]).filter((j) => j >= 0)], facility: 1, people: C.people, careless: !cut, guard: [['방재소', 1 - cut]] });
  }
}
/** 과밀이 질병을 부르는 몫. 0에서 1 */
export const crowding = (r: MonthReport) => (r.housingRatio === null ? 0 : clamp((E.disease.from - r.housingRatio) / E.disease.width, 0, 1));
export const sickOf = (state: GameState, c: Colony) => Math.min(0, bonus(state, 'sick', c.id));
function plague(state: GameState, c: Colony, from?: Colony) {
  const D = E.disease;
  addModifier(state, { source: '전염병', name: '전염병', group: 'plague', target: 'sick', op: 'add', value: D.plagueRate, days: D.plagueMonths * DAYS, decay: 'linear', colonyId: c.id });
  if (from) addLog(state, 'bad', `${from.name}에서 온 미션을 타고 ${c.name}에 전염병이 번짐`, c.id, undefined, true);
}
export const infected = (state: GameState, c: Colony) => state.modifiers.some((m) => m.group === 'plague' && m.colonyId === c.id) && !state.modifiers.some((m) => m.group === 'cure' && m.colonyId === c.id);
/** 전염병 거점에서 온 미션이 닿음 (11.6) */
export function spread(state: GameState, from: Colony, to: Colony, people: boolean) {
  if (from === to || !to.people || !infected(state, from) || infected(state, to)) return;
  if (random(state) < E.disease.spread * (people ? 1 : E.disease.cargo)) plague(state, to, from);
}
function disease(state: GameState, c: Colony, r: MonthReport) {
  const D = E.disease, tier = medicalOf(state, c), M = RULES.society.medical;
  if (infected(state, c)) {
    const lab = c.facilities.some((f) => defOf(f).research && running(f));
    if (random(state) < D.cure * (tier ? D.cureUp : 1) * (lab ? D.cureUp : 1)) {
      const old = state.modifiers.filter((m) => m.group === 'plague' && m.colonyId === c.id).at(-1)!, left = old.days! - (state.day - old.from);
      addModifier(state, { source: '치료제', name: '치료제', group: 'cure', target: 'sick', op: 'add', value: -old.value * left / old.days! * D.cureBy, days: left, decay: 'linear', colonyId: c.id });
      addLog(state, 'good', `${c.name}에서 전염병 치료제를 만듦`, c.id, undefined, true);
    }
    return;
  }
  const crowd = crowding(r), why = happens(state, '질병', D.rate + D.crowd * crowd, [['의료 시설', tier ? 1 - M.disease[tier - 1] : 1], ['위생 기술과 안전 정책', factor(state, 'disease.chance', c.id)]]);
  if (!why) return;
  if (crowd) why.rows.unshift([`과밀 (거주 비율 ${r.housingRatio!.toFixed(2)})`, `+${pct(D.crowd * crowd)}`]);
  const heal = tier ? M.harm[tier - 1] : 1, skill = factor(state, 'disease.harm'), dead = Math.round(losePeople(state, c, Math.round(c.people * 100 * span(state, D.people) * heal * skill))), wide = c.people >= D.plaguePeople && random(state) < D.plague;
  settleGrowth(c);
  addModifier(state, { source: '재해', name: '질병', target: 'morale', op: 'add', value: D.morale, days: D.months * DAYS, decay: 'linear', colonyId: c.id });
  why.rows.push(['손실', `사망 ${dead}명`]);
  if (wide) plague(state, c);
  note(state, 'bad', `${c.name}에 ${wide ? '전염병' : '질병'}이 퍼짐. 사망 ${dead}명${wide ? '. 치료제가 나올 때까지 인구가 줄어듦' : ''}`, why, c);
  afterDisaster(state, true);
}
function lifeSupport(state: GameState, c: Colony, r: MonthReport) {
  const L = E.life, b = bodyOf(state, c.bodyId), open = !inSpace(c) && b.atm === 'breathable', harsh = inSpace(c) || b.atm === 'none' || b.atm === 'hostile';
  const why = happens(state, '생명유지 사고', L.rate, [['가혹한 환경', harsh ? L.harsh : 1], ['정전', open ? 1 : 1 + L.dark * r.blackout], ['근무 시간', factor(state, 'accident.life', c.id)], ['안전 정책', factor(state, 'accident.chance', c.id)]]);
  if (why) strike(state, c, { name: '생명유지 사고', why, people: L.people, facility: L.facility });
}
function launchers(state: GameState, c: Colony) {
  const n = c.facilities.filter((f) => running(f) && (defOf(f).launches || f.type === 'swarmLauncher')).length, near = colonies(state, systemOf(state, c.bodyId)).filter(inSpace);
  if (!n || !near.length) return;
  const why = happens(state, '발사 궤도 사고', E.launcher.rate * n, [['안전 정책', factor(state, 'accident.chance', c.id)]]);
  if (why) strike(state, pickBy(state, near, (x) => x.facilities.length + 1), { name: '발사 궤도 사고', why, people: E.launcher.people, facility: 0.5 });
}
/** 우주 엘리베이터의 케이블 사고 (11.2): 한동안 용량이 줄어든다 */
function cables(state: GameState) {
  const X = RULES.elevator;
  for (const m of state.megas) {
    if (m.kind !== 'elevator' || m.finished === undefined || state.modifiers.some((x) => x.group === 'cable')) continue;
    const c = state.colonies.find((x) => x.id === m.host)!, why = happens(state, '케이블 사고', X.accident, [['안전 정책', factor(state, 'accident.chance', c.id)]]);
    if (!why) continue;
    const dice = random(state), size = dice < E.sizes[0] ? 0 : dice < E.sizes[0] + E.sizes[1] ? 1 : 2;
    why.rows.push(['굴린 피해 크기', SIZE[size]]);
    addModifier(state, { source: '이벤트', group: 'cable', name: '케이블 사고', target: 'elevator', op: 'mul', value: X.cut[size], days: X.months[size] * DAYS, decay: 'flat' });
    note(state, size ? 'bad' : 'warn', `${bodyOf(state, m.body).name} 우주 엘리베이터: 케이블 사고 (${SIZE[size]}). 용량 −${Math.round((1 - X.cut[size]) * 100)}%, ${X.months[size]}개월`, why, c).sound = 'breakdown';
  }
}
/** 스웜이 많아지면 행성의 햇빛을 가리는 일이 생긴다. 궤도를 고치며 서서히 되돌아온다 (9.7) */
function shade(state: GameState) {
  const X = RULES.swarm, over = state.swarm - X.shadeFrom;
  if (over <= 0 || state.modifiers.some((x) => x.group === 'shade')) return;
  const why = happens(state, '행성 차광', X.shadeChance, [[`스웜 ${state.swarm.toLocaleString()}구획`, 1 + over / X.shadeFrom]]);
  if (!why) return;
  const hub = systemOf(state, state.bodyId), value = X.shade[1] - (X.shade[1] - X.shade[0]) * Math.min(1, over / (X.shadeFrom * 3));
  for (const c of colonies(state, hub)) addModifier(state, { source: '이벤트', group: 'shade', name: '행성 차광', target: 'out.solar', op: 'mul', value, days: X.shadeMonths * DAYS, decay: 'linear', colonyId: c.id });
  note(state, 'warn', `다이슨 스웜의 그림자가 ${hubName(state, hub)}에 걸침. 태양광 산출 −${Math.round((1 - value) * 100)}%, ${X.shadeMonths / 12}년에 걸쳐 되돌아옴`, why);
}
/** 공사 사고 (4.6) */
function workAccidents(state: GameState) {
  const W = E.work;
  for (const m of [...state.missions]) {
    if (m.status !== 'active' || !(isLocal(m) || m.kind === 'expedition' && m.landed > 0)) continue;
    const c = colonyOf(state, m.kind === 'expedition' && m.to !== null ? m.to : m.colonyId), home = colonyOf(state, m.colonyId), atm = m.kind === 'expedition' && m.where === 'surface' ? bodyOf(state, m.body).atm : inSpace(c) ? 'none' : bodyOf(state, c.bodyId).atm, air = (W.air as Record<string, number>)[atm] ?? 1;
    const why = happens(state, '공사 사고', W.rate, [['투입 배율', m.invest], ['환경', air], ['안전 정책', factor(state, 'accident.chance', c.id)]]);
    if (!why) continue;
    const dice = random(state);
    let size = dice < W.sizes[0] ? 0 : dice < W.sizes[0] + W.sizes[1] ? 1 : 2;
    if (size === 2 && !state.options.fatal) size = 1;
    why.rows.push(['피해 크기', SIZE[size]]);
    let text = '';
    if (!size) { if (m.kind === 'expedition') { const x = m.items.find((i) => !i.done && i.progress > 0); if (x) x.progress = Math.max(0, x.progress - W.delay); } else m.progress = Math.max(0, m.progress - W.delay); text = `진행률 −${W.delay * 100}%`; }
    else {
      const share = span(state, W.dead[size - 1]) * factor(state, 'accident.harm'), crew = m.kind === 'expedition' ? { human: m.party.people, drone: m.party.drones, android: m.party.androids } : missionCrew(m) ? m.crew : { human: 0, drone: 0, android: 0 }, dead = Math.round(losePeople(state, home, Math.round(crew.human * 100 * share)));
      home.drones.growth -= crew.drone * share; home.androids.growth -= crew.android * share; settleGrowth(home);
      text = [dead && `사망 ${dead}명`, crew.drone && `드론 −${(crew.drone * share).toFixed(2)}`, crew.android && `안드로이드 −${(crew.android * share).toFixed(2)}`].filter(Boolean).join(', ') || '피해 없음';
    }
    why.rows.push(['손실', text]);
    note(state, size ? 'bad' : 'warn', `${c.name} 공사 사고 (${SIZE[size]}): ${text}`, why, c, undefined, size > 0).sound = 'breakdown';
  }
}

// ───────────────────────── 지구 링크 (11.7)
export function linkOf(state: GameState) {
  const L = E.link, band = live(state).reduce((a, c) => a + c.facilities.reduce((n, f) => n + (f.type === 'earthComm' && running(f) ? L.tier[(f.tier ?? 1) - 1] : 0), 0), 0);
  return { band, packets: band ? Math.min(L.max, (L.packets as Record<string, number>)[state.departure] + band - 1) : 0 };
}
function earth(state: GameState) {
  const L = E.link, { band, packets } = linkOf(state);
  if (!band) { state.link = null; return; }
  const link = state.link ??= { silent: false, until: 0, ask: null };
  if (link.silent) { if (state.day < link.until) return; link.silent = false; remember(state, 'voice'); milestone(state, 'voice', '지구와 다시 연결됨'); addLog(state, 'good', '지구와의 연락이 다시 이어짐', undefined, undefined, true); }
  if (random(state) >= packets / 12) return;
  if (band >= 2 && link.ask && random(state) < 0.5) { front(state, link.ask, '응답 자료'); return; }
  const kind = pickBy(state, Object.entries(L.odds), (x) => x[1])[0];
  if (kind === 'ready') {
    const types = [...new Set(live(state).flatMap((c) => c.facilities.filter((f) => !defOf(f).unique && (entries(defOf(f).outputs).length || defOf(f).research)).map((f) => f.type)))];
    if (!types.length) return;
    const type = types[Math.floor(random(state) * types.length)], v = Math.round(span(state, L.ready) * 100) / 100;
    addModifier(state, { source: '지구 링크', name: `현지 최적화 자료: ${facilityDef(type).name}`, target: `out.${type}`, op: 'mul', value: v, days: null, decay: 'flat' });
    addLog(state, 'good', `지구의 현지 최적화 자료: ${facilityDef(type).name} 산출 +${Math.round((v - 1) * 100)}% (영구)`);
  } else if (kind === 'short') {
    const open = FIELDS.filter((f) => state.research.queue[f].length), f = open[Math.floor(random(state) * open.length)];
    if (f) { addLog(state, 'good', `지구의 연구 자료: ${FIELD_NAME[f]} 연구에 ${L.short.toLocaleString()}이 쌓임`); study(state, f, L.short, true); }
  } else if (kind === 'front') front(state, FIELDS[Math.floor(random(state) * 4)], '최전선 자료');
  else if (kind === 'wide') {
    const n = state.modifiers.filter((m) => m.group === 'wide').length;
    if (n * L.wide < L.wideCap - 1e-9) addModifier(state, { source: '지구 링크', name: '범용 자료', group: 'wide', target: 'out.all', op: 'mul', value: 1 + L.wide, days: null, decay: 'flat' });
    addLog(state, 'info', `지구의 범용 자료를 받음${n * L.wide < L.wideCap - 1e-9 ? `: 모든 시설 산출 +${L.wide * 100}%` : ' (더할 수 있는 한도에 닿음)'}`);
  } else if (kind === 'good' || kind === 'bad') { if (live(state).some((c) => c.people)) remember(state, kind === 'good' ? 'news1' : 'news2'); }
  else { link.silent = true; link.until = state.day + Math.round(span(state, L.silence) * 360); addLog(state, 'warn', '지구에서 오던 신호가 끊김', undefined, undefined, true); }
}
function front(state: GameState, f: Field, name: string) {
  const L = E.link;
  addModifier(state, { source: '지구 링크', name: `${name} (${FIELD_NAME[f]})`, target: `research.${f}`, op: 'add', value: L.front, days: L.frontYears * 360, decay: 'flat' });
  addLog(state, 'good', `지구의 ${name}: ${L.frontYears}년 동안 ${FIELD_NAME[f]} 연구 +${L.front * 100}%`);
}

// ───────────────────────── 하루와 한 달
/** 배의 수리와 포획, 예고된 사건 */
export function eventsDay(state: GameState) {
  if (state.hidden.length) reveals(state);
  for (const s of state.ships) {
    if (s.repair && --s.repair <= 0) { delete s.repair; delete s.stuck; addLog(state, 'info', `${s.name} 수리를 마침`, s.at ?? undefined); }
    if (!s.errand) continue;
    const e = s.errand, x = state.coming.find((v) => v.id === e.event);
    e.left--;
    if (e.left === e.days - e.go && x) {
      const to = colonies(state, x.hub).find((c) => c.kind === 'surface') ?? colonies(state, x.hub)[0];
      if (to) { addLog(state, 'good', `${s.name}이 ${x.name.split(' ')[0]}를 붙잡아 ${to.name}에 ${resource[x.what!].name} ${x.amount!.toLocaleString()}을 보냄`.replace('혜성를', '혜성을'), to.id, undefined, true); addGoods(state, to, { [x.what!]: x.amount! }, '저장 상한을 넘어'); }
      state.coming = state.coming.filter((v) => v !== x);
    }
    if (e.left <= 0) { const home = state.colonies.find((c) => c.id === e.home && !c.abandoned); s.at = home?.id ?? null; if (home) s.body = home.bodyId; delete s.errand; }
  }
  for (const x of state.coming.filter((v) => v.day <= state.day)) {
    if (x.kind === 'capture') { if (x.ship === undefined) { state.coming = state.coming.filter((v) => v !== x); addLog(state, 'info', `${hubName(state, x.hub)}의 ${x.name}를 놓침`); } continue; }
    state.coming = state.coming.filter((v) => v !== x);
    if (x.kind === 'flare') flareHits(state, x.why, x.size!); else impact(state, x.hub, x.name.replace(' 충돌', ''), x.why);
  }
}
export function eventsMonth(state: GameState, reports: Map<number, MonthReport>) {
  skies(state); flares(state); debris(state); workAccidents(state); cables(state); shade(state);
  for (const c of live(state)) {
    const r = reports.get(c.id);
    ground(state, c); launchers(state, c);
    if (c.people && r) { lifeSupport(state, c, r); disease(state, c, r); }
  }
  earth(state);
}
export { surfaceColony, siteOf };
