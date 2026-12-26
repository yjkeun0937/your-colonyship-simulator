import { signal } from '@preact/signals';
import { RULES, resource } from '../sim/data';
import { FIELDS, FIELD_NAME } from '../sim/effects';
import { captureProblem, captureShips, hubName, linkOf, orderCapture, planCapture } from '../sim/events';
import { tierOf } from '../sim/site';
import { answerReturn } from '../sim/transport';
import type { Coming, ExpeditionMission, Why } from '../sim/types';
import { act, hasGame, rev, screen, state } from '../app/store';
import { Bar, Row, Tip } from './bits';
import { dateText, num } from './format';

/** 사건과 지구 링크의 화면 (11장, 13.14) */
export const WhyTip = ({ why }: { why: Why }) => <div class="trace wide why"><b>왜? {why.title}</b>{why.rows.map(([a, b], i) => <div key={i} class={a === '손실' ? 'loss' : ''}><span>{a}</span><span>{b}</span></div>)}</div>;
/** 포획선을 고르는 창 */
export const chase = signal<{ event: number; ship: number | null } | null>(null);
export const comingIcon = (x: Coming) => (x.kind === 'impact' ? '☄️' : x.kind === 'flare' ? '🌞' : '🪝');
export function Chase() {
  rev.value;
  const d = chase.value, g = state(), x = d && g.coming.find((v) => v.id === d.event);
  if (!d || !x) return null;
  const close = () => { chase.value = null; }, ships = captureShips(g, x), ship = ships.find((s) => s.id === d.ship) ?? ships[0], why = captureProblem(g, x, ship), p = ship && planCapture(g, x, ship);
  return <div class="shade" onClick={close}><div class="dialog" role="dialog" aria-label={x.name} onClick={(e) => e.stopPropagation()}><h2>{comingIcon(x)} {hubName(g, x.hub)} {x.name}</h2>
    <Row name="얻는 자원">{resource[x.what!].icon} {resource[x.what!].name} {num(x.amount!)}</Row><Row name="기한">{dateText(g, x.day)} ({num(x.day - g.day)}일 남음)</Row>
    {ships.length ? <div class="choices">{ships.map((s) => <button key={s.id} class={s === ship ? 'on' : ''} onClick={() => { chase.value = { ...d, ship: s.id }; }}>{s.name} <small>{tierOf(s).name}</small></button>)}</div> : <p class="warn">기한 안에 닿을 수 있는 놀고 있는 화물선이 없습니다.</p>}
    {p && <><Row name="가는 데 / 모두">{num(p.go)}일 / {num(p.days)}일</Row><Row name="추진제">{num(p.fuel)} <small class="muted">(운항 {num(p.move)}, 끌어오기 {num(p.pull)})</small></Row><Row name="받는 거점">{p.to?.name ?? '-'}</Row></>}
    {ships.length > 0 && why && <p class="warn">{why}</p>}
    <footer><button onClick={close}>닫기</button><button class="main" disabled={!!why} onClick={() => { act((s) => orderCapture(s, x.id, ship!.id)); close(); }}>포획선 보내기</button></footer></div></div>;
}
/** 복귀 확인 (4.2): 돌아오는 인원과 자원을 정한 대로 할지 묻는다 */
export function ReturnAsk() {
  rev.value;
  if (!hasGame() || screen.value !== 'game') return null;
  const g = state(), m = g.missions.find((x): x is ExpeditionMission => x.kind === 'expedition' && !!x.ask);
  if (!m) return null;
  const name = (id: number | null) => g.colonies.find((c) => c.id === id)?.name ?? '-', answer = (go: boolean) => act(() => answerReturn(m, go)), who = `사람 ${m.party.people} · 드론 ${m.party.drones} · 안드로이드 ${m.party.androids}단위`;
  return <div class="shade"><div class="dialog" role="dialog" aria-label="복귀 확인"><h2>공사를 마쳤습니다</h2><Row name="목표 거점">{name(m.to)}</Row><Row name="출발 거점">{name(m.colonyId)}</Row><Row name="인원">{who} <b>{m.partyBack ? '돌아옴' : '남음'}</b></Row><Row name="남은 자원"><b>{m.goodsBack ? '돌아옴' : '남음'}</b></Row>
    <p class="muted">복귀를 취소하면 인원과 자원이 모두 목표 거점에 남습니다. 이 확인은 메뉴에서 끌 수 있습니다.</p><footer><button onClick={() => answer(false)}>복귀 취소</button><button class="main" onClick={() => answer(true)}>정한 대로 복귀</button></footer></div></div>;
}
/** 지구 링크의 상태와 자료 요청 (11.7) */
export function EarthLink() {
  const g = state(), { band, packets } = linkOf(g), L = RULES.events.link, link = g.link;
  return <span class="earth"><Tip class="calc" body={() => <div class="trace wide"><b>📡 지구 링크</b><div><span>대역폭 (지구 통신 모듈)</span><span>{band}</span></div><div><span>출발 연도 {g.departure}년의 자료</span><span>해마다 {(L.packets as Record<string, number>)[g.departure]}건</span></div><div class="sum"><span>해마다 받는 자료</span><span>{packets}건 (한도 {L.max})</span></div><p>통신 모듈은 우주 거점과 개척선에 더 짓거나 티어를 올릴 수 있습니다. 대역폭이 2 이상이면 분야를 정해 자료를 요청할 수 있습니다.</p></div>}>📡 {!band ? '지구 통신 없음' : link?.silent ? '지구 침묵 중' : `지구 자료 해마다 ${packets}건`}</Tip>
    {band >= 2 && <select aria-label="지구에 요청할 분야" value={link?.ask ?? ''} onChange={(e) => act((s) => { if (s.link) s.link.ask = (e.currentTarget.value || null) as typeof s.link.ask; })}><option value="">요청 없음</option>{FIELDS.map((f) => <option key={f} value={f}>{FIELD_NAME[f]} 요청</option>)}</select>}</span>;
}
/** 진행 요약의 다가오는 사건 */
export function ComingLines() {
  const g = state();
  return <>{[...g.coming].sort((a, b) => a.day - b.day).map((x) => { const ship = g.ships.find((s) => s.id === x.ship); return <button class="work" key={x.id} onClick={() => { if (x.kind === 'capture' && x.ship === undefined) chase.value = { event: x.id, ship: null }; }}>
    <Tip body={() => <WhyTip why={x.why} />}><span class={x.kind === 'capture' ? 'pos' : 'bad'}>{comingIcon(x)} {x.hub === 'star' ? '' : `${hubName(g, x.hub)} `}{x.name}</span>{ship && <small> {ship.name}</small>}</Tip><small>{num(ship?.errand ? Math.max(0, ship.errand.left - (ship.errand.days - ship.errand.go)) : x.day - g.day)}일</small><Bar value={(g.day - x.found) / (x.day - x.found)} kind={x.kind === 'capture' ? 'good' : ''} /></button>; })}
    {!g.coming.length && <div class="flight"><small>경보 없음</small></div>}</>;
}
