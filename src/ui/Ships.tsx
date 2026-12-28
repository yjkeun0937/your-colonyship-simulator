import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { RULES, defOf, entries } from '../sim/data';
import { bodyOf } from '../sim/explore';
import { running } from '../sim/labor';
import { colonyOf, isYard, missionDays, orderRefit, orderScrap, refitCost, refitDays, orderShipBuild, reserveOf } from '../sim/missions';
import { idleShips, scrapRefund, shipOf, voyageDays, voyageFuel, yards } from '../sim/ships';
import { shipProblem } from '../sim/research';
import { nameIn, portOf, tierOf } from '../sim/site';
import { cargoSlots, fleet, holdRounds, isHaul, isSimple, leaveMission, orderShipMove } from '../sim/transport';
import type { Amounts, Colony, GameState, Mission, Ship } from '../sim/types';
import { act, colonyIcon, dialog, nearest, openTransport, rev, showBody, state, tab } from '../app/store';
import { Bar, Costs, Row, Step, Tip } from './bits';
import { InvestButtons, cargoText, missionName, placeName } from './Mission';
import { icons } from './Body';

import { amounts, num } from './format';

/** 우주선 화면 (13.19) */
export const shipsTab = signal<'ships' | 'shuttles'>('ships');
export const pickedShips = signal<number[]>([]);
export function openShips(ids: number[] = []) { pickedShips.value = ids; shipsTab.value = 'ships'; tab.value = 'ships'; }

export interface Spot { icon: string; name: string }
export interface Status { kind: 'idle' | 'move' | 'wait' | 'yard'; text: string; left: number; days: number; from: Spot; to: Spot | null; load: number; cargo: string }
const bodySpot = (g: GameState, id: string): Spot => { const b = bodyOf(g, id); return { icon: icons(b), name: b.name }; };
const spotAt = (g: GameState, c: Colony | undefined, body: string): Spot => (c ? { icon: colonyIcon(c), name: c.name } : bodySpot(g, body));
const STAGE = { join: '합류하러 가는 중', lift: '싣는 중 (셔틀)', go: '가는 중', drop: '내리는 중 (셔틀)', back: '돌아오는 중', stay: '공사가 끝나기를 기다림' };
/** 배 한 척의 지금 상태 */
export function shipStatus(g: GameState, ship: Ship): Status {
  const m = g.missions.find((x) => x.id === ship.mission), dock = g.colonies.find((c) => c.id === ship.at), here = spotAt(g, dock, ship.body), rest = { left: 0, days: 0, from: here, to: null, load: 0, cargo: '' };
  if (ship.errand) { const e = ship.errand, x = g.coming.find((v) => v.id === e.event); return { ...rest, kind: 'move', text: x ? '포획하러 가는 중' : '포획을 마치고 돌아오는 중', left: e.left, days: e.days }; }
  if (ship.repair) return { ...rest, kind: 'yard', text: '수리 중', left: ship.repair, days: ship.repair };
  if (!m) return g.missions.some((x) => (x.kind === 'scrap' || x.kind === 'refit') && x.ship === ship.id) ? { ...rest, kind: 'yard', text: '조선소 차례를 기다림' } : { ...rest, kind: 'idle', text: '놀고 있음' };
  if (m.kind === 'scrap' || m.kind === 'refit') { const d = missionDays(state(), m); return { ...rest, kind: 'yard', text: m.kind === 'scrap' ? '해체 중' : '개조 중', days: d, left: Math.ceil(d * (1 - m.progress)) }; }
  if (!isHaul(m)) return { ...rest, kind: 'idle', text: '놀고 있음' };
  const run = m.runs.find((x) => x.ship === ship.id), home = colonyOf(g, m.colonyId), far = m.kind === 'transport' && m.to === m.colonyId ? undefined : g.colonies.find((c) => c.id === m.to);
  if (!run) return { ...rest, kind: 'wait', text: ship.stuck ?? (m.kind === 'expedition' ? '거점이 생기기를 기다림' : m.missing.length ? m.missing.join(', ') : '출발 준비') };
  const load = run.cargo ? cargoSlots(run.cargo) : run.slots, cargo = run.cargo ? cargoText(run.cargo) : run.slots ? '공사 인원과 자재' : '';
  const base = { left: run.left, days: run.days, load, cargo, text: ship.stuck ?? `${STAGE[run.stage]}${ship.damage ? ' (파손되어 느림)' : ''}`, kind: ship.stuck || run.stage === 'stay' ? 'wait' as const : 'move' as const }, a = spotAt(g, home, home.bodyId), b = spotAt(g, far?.bodyId === m.body ? far : undefined, m.body);
  if (run.stage === 'go') return { ...base, from: a, to: b };
  if (run.stage === 'back') return { ...base, from: b, to: a };
  if (run.stage === 'join') return { ...base, from: bodySpot(g, run.from ?? ship.body), to: a };
  return { ...base, from: here, to: null };
}
/** 지금 모습: 정박하면 거점 옆에, 운항 중이면 두 곳 사이의 점선 위에 배를 놓는다 */
export function Picture({ s, tier, icon = '🚀' }: { s: Status; tier: number; icon?: string }) {
  const spot = (x: Spot) => <span class="spot"><i>{x.icon}</i><small>{x.name}</small></span>, size = `${13 + tier * 4}px`, share = s.days ? 1 - s.left / s.days : 0;
  return s.to ? <div class="trip">{spot(s.from)}<span class="path"><i style={{ left: `${8 + share * 84}%`, fontSize: size }}>{icon}</i><small>{num(s.left)}일</small></span>{spot(s.to)}</div> : <div class="trip still">{spot(s.from)}<i style={{ fontSize: size }}>{icon}</i>{s.left > 0 && <small>{num(s.left)}일</small>}</div>;
}
type Key = 'name' | 'tier' | 'status' | 'mission' | 'load';
const sort = signal<{ key: Key; up: boolean } | null>(null), moveTo = signal(0);
const ORDER = { idle: 0, wait: 1, move: 2, yard: 3 };
/** 새 배 건조 창 */
export const newShip = signal<{ yard: number; tier: number; invest: number; count: number } | null>(null);
const yardList = (g: GameState) => g.colonies.filter((c) => !c.abandoned && c.facilities.some((f) => f.type === 'shipyard'));
export const openNewShip = (yard: number) => { newShip.value = { yard, tier: 1, invest: 1, count: 1 }; };
export const NewShipButton = ({ yard }: { yard: Colony }) => <button class="main wide" onClick={() => openNewShip(yard.id)}>새 배 건조</button>;
export function NewShip() {
  const d = newShip.value, g = state();
  if (!d) return null;
  const C = RULES.cargoShip, T = C.tiers[d.tier - 1], yard = colonyOf(g, d.yard), set = (x: Partial<typeof d>) => { newShip.value = { ...d, ...x }; }, close = () => { newShip.value = null; }, list = yardList(g);
  const queue = g.missions.filter((m) => m.colonyId === yard.id && isYard(m)).length, room = yards(yard, d.tier);
  return <div class="shade" onClick={close}><div class="dialog newship" role="dialog" aria-label="새 배 건조" onClick={(e) => e.stopPropagation()}><h2>새 배 건조</h2>
    <Row name="조선소"><span class="choices">{list.map((c) => <button key={c.id} class={c.id === d.yard ? 'on' : ''} onClick={() => set({ yard: c.id })}>{colonyIcon(c)} {c.name}</button>)}</span></Row>
    <Row name="티어"><span class="choices">{C.tiers.map((t, i) => <button key={t.name} class={d.tier === i + 1 ? 'on' : ''} disabled={!!shipProblem(g, i + 1)} title={shipProblem(g, i + 1) ?? (yards(yard, i + 1) ? '' : `티어 ${i + 1} 조선소가 있어야 시작함`)} onClick={() => set({ tier: i + 1 })}>{t.name}</button>)}</span></Row>
    <Row name="화물 칸">{num(T.slots)}</Row><Row name="척수"><Step label="척수" value={d.count} min={1} max={50} onChange={(n) => set({ count: n })} /></Row>
    <h4>한 척의 비용 <small>현재량/필요량</small></h4><Costs cost={T.cost} stock={yard.stock} keep={(r) => reserveOf(g, yard, r)} />
    <Row name="공사 관리력">{T.crew * d.invest}</Row><InvestButtons days={(n) => T.days / n ** RULES.construction.investPower} value={d.invest} onPick={(n) => set({ invest: n })} />
    {room - queue < d.count && <p class="warn">{room ? `이 배를 지을 수 있는 조선소 ${room}곳, 이미 등록한 일 ${queue}개. 조선소 하나가 한 번에 한 척씩 차례로 짓습니다.` : `티어 ${d.tier} 이상의 조선소가 없거나 멈춰 있어 대기로 등록합니다.`}</p>}
    <div class="buttons"><button onClick={close}>그만두기</button><button class="main" onClick={() => { if (act((x) => orderShipBuild(x, yard, d.tier, d.invest, d.count))) close(); }}>건조 등록</button></div></div></div>;
}
/** 개조 창 (4.3): 차액의 자재와 시간으로 화물선의 티어를 올린다 */
export const refit = signal<{ ships: number[]; yard: number; tier: number; back: boolean; invest: number } | null>(null);
export function Refit() {
  const d = refit.value, g = state();
  if (!d) return null;
  const C = RULES.cargoShip, set = (x: Partial<typeof d>) => { refit.value = { ...d, ...x }; }, close = () => { refit.value = null; }, list = d.ships.filter((id) => g.ships.some((x) => x.id === id)).map((id) => shipOf(g, id)).filter((x) => x.tier < d.tier), yard = colonyOf(g, d.yard), cost: Amounts = {};
  for (const x of list) for (const [r, v] of entries(refitCost(x.tier, d.tier))) cost[r] = (cost[r] ?? 0) + v;
  const from = Math.min(...list.map((x) => x.tier)), days = (n: number) => refitDays(from, d.tier) / n ** RULES.construction.investPower, back = list.some((x) => x.mission !== null);
  return <div class="shade" onClick={close}><div class="dialog newship" role="dialog" aria-label="화물선 개조" onClick={(e) => e.stopPropagation()}><h2>화물선 개조</h2>
    <Row name="조선소"><span class="choices">{yardList(g).map((c) => <button key={c.id} class={c.id === d.yard ? 'on' : ''} onClick={() => set({ yard: c.id })}>{colonyIcon(c)} {c.name}</button>)}</span></Row>
    <Row name="올릴 티어"><span class="choices">{C.tiers.map((t, i) => i > 0 && <button key={t.name} class={d.tier === i + 1 ? 'on' : ''} disabled={!!shipProblem(g, i + 1)} title={shipProblem(g, i + 1) ?? ''} onClick={() => set({ tier: i + 1 })}>{t.name}</button>)}</span></Row>
    {list.length ? <><Row name="배">{list.map((x) => `${x.name} (${tierOf(x).name})`).join(', ')}</Row><Row name="화물 칸">{num(C.tiers[from - 1].slots)} → <b class="pos">{num(C.tiers[d.tier - 1].slots)}</b></Row>
      <h4>비용 {list.length > 1 ? `(${list.length}척)` : ''} <small>현재량/필요량</small></h4><Costs cost={cost} stock={yard.stock} keep={(r) => reserveOf(g, yard, r)} />
      <Row name="공사 관리력">{C.tiers[d.tier - 1].crew * d.invest}</Row><InvestButtons days={days} value={d.invest} onPick={(n) => set({ invest: n })} /></> : <p class="warn">고른 배가 이미 그 티어입니다.</p>}
    {back && <label class="check"><input type="checkbox" checked={d.back} onChange={(e) => set({ back: e.currentTarget.checked })} /> 끝나면 하던 반복 수송으로 돌아가기</label>}
    {!yards(yard, d.tier) && <p class="warn">티어 {d.tier} 이상의 조선소가 생길 때까지 대기합니다.</p>}
    <p class="muted">반복 수송 중인 배는 이번 회차를 마친 뒤 조선소로 갑니다.</p>
    <div class="buttons"><button onClick={close}>그만두기</button><button class="main" disabled={!list.length} onClick={() => { for (const x of list) act((s) => orderRefit(s, x.id, colonyOf(s, d.yard), d.tier, d.back, d.invest)); close(); }}>개조 등록</button></div></div></div>;
}
const Btn = ({ why, onClick, children, danger }: { why: string | null; onClick: () => void; children: ComponentChildren; danger?: boolean }) => <button class={danger ? 'danger' : ''} disabled={!!why} title={why ?? ''} onClick={onClick}>{children}</button>;
function Commands({ ships }: { ships: Ship[] }) {
  const g = state(), one = ships.length === 1 ? ships[0] : null, none = ships.length ? null : '표에서 배를 고르세요', busy = none ?? (ships.some((x) => x.mission !== null || x.at === null) ? '미션이 끝난 뒤에 할 수 있음' : null), list = g.colonies.filter((c) => !c.abandoned && portOf(g, c));
  const first = ships[0], from = first && (g.colonies.find((c) => c.id === first.at) ?? nearest(first.body)), to = from && (list.find((c) => c.id === moveTo.value && c.id !== first.at) ?? list.find((c) => c.id !== first.at)), mission = one && g.missions.find((m) => m.id === one.mission);
  const away = from ? g.colonies.filter((c) => !c.abandoned && c.bodyId !== from.bodyId).sort((a, b) => voyageDays(g, 1, from.bodyId, a.bodyId) - voyageDays(g, 1, from.bodyId, b.bodyId)) : [];
  const port = to && portOf(g, to), fuel = busy || !port ? 0 : ships.reduce((a, x) => a + (x.body === port.body.id ? 0 : voyageFuel(g, x.tier, portOf(g, colonyOf(g, x.at!))!, port, 0).amount), 0), days = busy || !port ? 0 : Math.max(...ships.map((x) => voyageDays(g, x.tier, x.body, port.body.id)));
  const repeat = mission?.kind === 'transport' && !isSimple(mission.order) ? mission : null, yard = yardList(g)[0], lowest = Math.min(3, ...ships.map((x) => x.tier)), need = one?.stuck?.match(/추진제 ([\d,]+)/)?.[1];
  const scrap = () => { const back = ships.map((x) => amounts(scrapRefund(x)))[0]; dialog.value = { title: ships.length > 1 ? `화물선 ${ships.length}척 해체` : `${one!.name} 해체`, ok: '해체', lines: [`${yard.name}의 조선소에서 해체합니다. 다른 곳에 있으면 먼저 그곳으로 갑니다.`, `한 척마다 돌려받는 자원: ${back}`], action: () => { for (const x of ships) act((s) => orderScrap(s, x.id, yard)); pickedShips.value = []; } }; };
  return <div class="ship-tools">
    <Btn why={none ?? (away.length ? null : '다른 천체에 거점이 없음')} onClick={() => openTransport(from!.id, away[0].id, {}, ships.map((x) => x.id))}>이 배로 수송</Btn>
    <span class="group"><select aria-label="옮길 곳" disabled={!!busy} value={to?.id} onChange={(e) => { moveTo.value = Number(e.currentTarget.value); }}>{list.filter((c) => c.id !== first?.at).map((c) => <option key={c.id} value={c.id}>{colonyIcon(c)} {c.name}</option>)}</select>
      <Btn why={busy ?? (to ? null : '옮길 곳이 없음')} onClick={() => { for (const x of ships) act((s) => orderShipMove(s, x, to!.id)); }}>이동{!busy && to ? days ? ` (${num(days)}일, 추진제 ${num(fuel)})` : ' (바로)' : ''}</Btn></span>
    <Btn why={none ?? (!yard ? '조선소가 없음' : lowest >= 3 ? '가장 높은 티어의 배' : shipProblem(g, lowest + 1))} onClick={() => { refit.value = { ships: ships.map((x) => x.id), yard: yard.id, tier: lowest + 1, back: true, invest: 1 }; }}>개조</Btn>
    <Btn why={none ?? (ships.every((x) => { const m = g.missions.find((y) => y.id === x.mission); return m?.kind === 'transport' && !isSimple(m.order); }) ? null : '반복 수송을 하는 배만 뺄 수 있음')} onClick={() => { for (const x of ships) act((s) => leaveMission(s, x.id)); }}>미션에서 빼기</Btn>
    {repeat && <Btn why={null} onClick={() => act((s) => holdRounds(s, repeat))}>{repeat.hold ? '다음 회차 다시 보내기' : '다음 회차 보류'}</Btn>}
    {need && one!.at !== null && nearest(one!.body, one!.at) && <Btn why={null} onClick={() => openTransport(nearest(one!.body, one!.at)!.id, one!.at!, { goods: { propellant: Number(need.replace(/,/g, '')) } })}>추진제 보내기</Btn>}
    <Btn why={mission ? null : none ?? (one ? '미션이 없음' : '한 척만 고르세요')} onClick={() => { tab.value = 'missions'; }}>미션 열기</Btn>
    <Btn why={one ? null : none ?? '한 척만 고르세요'} onClick={() => showBody(one!.body)}>3D에서 보기</Btn>
    <Btn danger why={busy ?? (yard ? null : '조선소가 없음')} onClick={scrap}>해체</Btn></div>;
}
/** 적는 동안 날짜가 지나 화면이 다시 그려져도 글자를 지우지 않는다 */
function ShipName({ ship }: { ship: Ship }) {
  const [text, setText] = useState<string | null>(null), done = () => { const v = text?.trim(); if (v) act(() => { ship.name = v; }); setText(null); };
  return <input aria-label="배 이름" maxLength={20} value={text ?? ship.name} onInput={(e) => setText(e.currentTarget.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />;
}
function ShipTable() {
  const g = state(), ids = pickedShips.value.filter((id) => g.ships.some((x) => x.id === id)), picked = ids.map((id) => shipOf(g, id)), by = sort.value, list = g.ships.map((x) => ({ x, s: shipStatus(g, x), m: g.missions.find((m) => m.id === x.mission) }));
  const name = (m?: Mission) => (m ? missionName(g, m) : ''), value = (r: typeof list[number], k: Key) => (k === 'name' ? r.x.no : k === 'tier' ? r.x.tier : k === 'status' ? ORDER[r.s.kind] * 1e6 + r.s.left : k === 'mission' ? r.x.mission ?? -1 : r.s.load);
  // 처음 순서: 놀고 있는 배가 위, 그 아래는 같은 미션끼리
  list.sort((a, b) => (by ? (value(a, by.key) - value(b, by.key)) * (by.up ? 1 : -1) : (a.x.mission ?? -1) - (b.x.mission ?? -1)) || a.x.no - b.x.no);
  const flip = (id: number) => { pickedShips.value = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]; }, count = (k: Status['kind']) => list.filter((r) => r.s.kind === k).length, yard = yardList(g)[0], building = g.missions.filter((m) => m.kind === 'shipbuild' || m.kind === 'refit');
  const Head = ({ k, children }: { k: Key; children: string }) => <th><button class="sort" onClick={() => { sort.value = by?.key !== k ? { key: k, up: true } : by.up ? { key: k, up: false } : null; }}>{children}{by?.key === k ? (by.up ? ' ▲' : ' ▼') : ''}</button></th>;
  return <><section class="card pinned"><div class="line"><b>{picked.length ? picked.length === 1 ? picked[0].name : `${picked.length}척 고름` : `화물선 ${list.length}척`}</b>
      {picked.length === 1 ? <ShipName key={picked[0].id} ship={picked[0]} /> : null}
      <span class="muted">{picked.length ? `화물 칸 합계 ${num(picked.reduce((a, x) => a + tierOf(x).slots, 0))}` : `놀고 있음 ${count('idle')} · 운항 중 ${count('move')} · 기다리는 중 ${count('wait')} · 조선소 ${count('yard')}`}</span>
      {picked.length > 0 && <button onClick={() => { pickedShips.value = []; }}>고르기 풀기</button>}
      <button class="main push" disabled={!yard} title={yard ? '' : '우주 거점, 개척선, 저중력 천체의 지표에 조선소를 먼저 지어야 함'} onClick={() => openNewShip(yard.id)}>새 배 건조</button></div><Commands ships={picked} /></section>
    {!yard && <p class="muted">화물선은 조선소에서 짓습니다. 조선소(조선 모듈)는 우주 거점이나 개척선, 중력이 {RULES.space.lowGravity} G 이하인 천체의 지표에 지을 수 있습니다.</p>}
    {building.length > 0 && <section><h3>짓는 중</h3>{building.map((m) => { const d = missionDays(state(), m); return <div class="flight-row" key={m.id}><span>{missionName(g, m)} · {placeName(g, m.colonyId)}</span><Bar value={m.progress} /><span class={m.status === 'waiting' ? 'warn' : ''}>{m.status === 'waiting' ? `대기: ${m.missing.join(', ')}` : `${num(Math.ceil(d * (1 - m.progress)))}일 남음`}</span></div>; })}</section>}
    {list.length > 0 && <table class="ships"><thead><tr><th></th><Head k="name">이름</Head><Head k="tier">티어</Head><th>지금 모습</th><Head k="status">상태</Head><Head k="mission">미션</Head><Head k="load">화물</Head></tr></thead><tbody>
      {list.map(({ x, s, m }) => <tr key={x.id} class={`pick ${ids.includes(x.id) ? 'on' : ''}`} onClick={() => flip(x.id)}><td><input type="checkbox" aria-label={x.name} checked={ids.includes(x.id)} onClick={(e) => { e.stopPropagation(); flip(x.id); }} /></td><td><b>{x.name}</b></td><td>{tierOf(x).name}</td><td><Picture s={s} tier={x.tier} /></td>
        <td class={s.kind === 'wait' ? 'warn' : s.kind === 'idle' ? 'pos' : ''}>{s.text}{x.leaving && <small class="muted"> · 정박하면 빠짐</small>}</td><td>{m ? <span>{name(m)}</span> : <span class="muted">-</span>}</td><td>{s.cargo ? <Tip body={() => <div>{s.cargo}</div>}>{num(s.load)} / {num(tierOf(x).slots)}</Tip> : `0 / ${num(tierOf(x).slots)}`}</td></tr>)}</tbody></table>}</>;
}
/** 셔틀 표: 소속 거점별로 한 대가 한 줄. 보기만 한다 */
function ShuttleTable() {
  const g = state(), D = RULES.shuttle.days, jobs = new Map<string, { s: Status; mission: string }[]>();
  for (const m of g.missions) if (isHaul(m)) {
    const add = (body: string, x: { s: Status; mission: string }) => jobs.set(body, [...jobs.get(body) ?? [], x]), name = missionName(g, m), home = colonyOf(g, m.colonyId), far = g.colonies.find((c) => c.id === m.to), a = spotAt(g, home, home.bodyId), b = spotAt(g, far, m.body);
    for (const f of m.flights) { const out = f.left > D; add(m.body, { mission: name, s: { kind: 'move', text: out ? '가는 중' : '돌아오는 중', left: out ? f.left - D : f.left, days: D, from: out ? a : b, to: out ? b : a, load: out ? f.slots : 0, cargo: out && f.cargo ? cargoText(f.cargo) : '' } }); }
    for (const q of m.runs) for (let i = 0; i < q.shuttles; i++) { const body = q.stage === 'lift' ? home.bodyId : m.body; add(body, { mission: name, s: { kind: 'move', text: q.stage === 'lift' ? '화물선에 싣는 중' : '화물선에서 내리는 중', left: q.left, days: q.days, from: bodySpot(g, body), to: null, load: 0, cargo: '' } }); }
  }
  const rows = g.colonies.filter((c) => !c.abandoned).flatMap((c) => c.facilities.filter((f) => defOf(f).shuttles && (defOf(f).unique || running(f))).flatMap((f) => Array.from({ length: defOf(f).shuttles! }, () => ({ c, f }))));
  let last = -1, no = 0;
  return <>{rows.length ? <table class="ships"><thead><tr><th>거점</th><th>셔틀</th><th>1회 용량</th><th>지금 모습</th><th>상태</th><th>미션</th></tr></thead><tbody>
    {rows.map(({ c, f }, i) => { const job = jobs.get(c.bodyId)?.shift(), s: Status = job?.s ?? { kind: 'idle', text: '놀고 있음', left: 0, days: 0, from: spotAt(g, c, c.bodyId), to: null, load: 0, cargo: '' }, head = c.id !== last; last = c.id; no = head ? 1 : no + 1;
      return <tr key={i}><td>{head && <b>{colonyIcon(c)} {c.name}</b>}</td><td>셔틀 {no} <small class="muted">{nameIn(c, f.type)}</small></td><td>{RULES.shuttle.capacity}칸</td><td><Picture s={s} tier={0} icon="🛸" /></td><td class={job ? '' : 'pos'}>{s.text}</td><td>{job?.mission ?? <span class="muted">-</span>}</td></tr>; })}</tbody></table> : <p class="muted">셔틀이 없습니다.</p>}
    <p class="muted">셔틀은 한 천체의 지표와 궤도 사이를 저절로 오갑니다. 같은 천체에 있는 거점들이 셔틀을 함께 씁니다.</p></>;
}
export function ShipsTab() {
  rev.value;
  const g = state();
  return <div class="page shipyard"><div class="buttons"><button class={shipsTab.value === 'ships' ? 'on' : ''} onClick={() => { shipsTab.value = 'ships'; }}>화물선 {g.ships.length} (Z)</button><button class={shipsTab.value === 'shuttles' ? 'on' : ''} onClick={() => { shipsTab.value = 'shuttles'; }}>셔틀 {[...new Set(g.colonies.map((c) => c.bodyId))].reduce((a, id) => a + fleet(g, id), 0)} (X)</button></div>
    {shipsTab.value === 'ships' ? <ShipTable /> : <ShuttleTable />}</div>;
}
export const shipCount = () => { const g = state(); return `${g.ships.length}(${idleShips(g, null).length})`; };
