import { featureName, tileName } from '../world';
import { RULES, entries, facilityDef } from '../sim/data';
import { buildDays, cancelMission, cancelRefund, canCancel, colonyOf, dismantleRefund, isLocal, missionCost, missionCrew, missionDays, moveToTop, pauseMission, reserveOf, setInvest } from '../sim/missions';
import { cancelExpeditionRefund, cargoSlots, emptyCargo, surfaceColony } from '../sim/transport';
import { isShip, nameIn, shipCells } from '../sim/site';
import { bodyOf } from '../sim/explore';
import { surfaceOf } from '../sim/world';
import type { Amounts, Cargo, Colony, GameState, Mission } from '../sim/types';
import { act, dialog, goTo, openTransport, pickedTile, shipColony, showBody, state, tab } from '../app/store';
import { Bar, Calc, Row } from './bits';
import { amounts, crewText, num, toward } from './format';
import type { Work } from './MapView';

export const cargoText = (c: Cargo) => [c.people && `사람 ${c.people}단위`, c.drones && `드론 ${c.drones}`, c.androids && `안드로이드 ${c.androids}`, c.full && `찬 포드 ${num(c.full)}`, c.empty && `빈 포드 ${num(c.empty)}`, entries(c.goods).length && amounts(c.goods)].filter(Boolean).join(', ') || '빈 셔틀';
export const placeName = (g: GameState, to: number | null) => (to === null ? '새 거점' : colonyOf(g, to).name);
export function missionName(g: GameState, m: Mission): string {
  const c = colonyOf(g, m.colonyId);
  if (m.kind === 'thaw') return `동면 인원 ${num(m.people)}명 깨우기`;
  if (m.kind === 'transport') return `${toward(placeName(g, m.to))} 수송`;
  if (m.kind === 'expedition') return m.items[0]?.repair ? `${placeName(g, m.to)} 재건` : m.fresh ? '새 거점 열기' : `${placeName(g, m.to)}에 시설 ${m.items.length}개 건설`;
  if (m.kind === 'survey') return `${bodyOf(g, m.target).name} ${m.how === 'scan' || m.how === 'orbiter' ? '궤도 탐사' : m.how === 'field' ? '현지 조사' : '지상 조사'}`;
  if (m.kind === 'dismantle') return m.step ? `개척선 ${m.step}단계 해체` : '둘레 방어벽 떼기';
  return `${nameIn(c, m.type)} ${{ build: '건설', demolish: '철거', move: '옮겨 짓기', repair: '복구' }[m.kind]}`;
}
export const tileText = (g: GameState, c: Colony | null, tile: number) => (c && isShip(c) ? `${shipCells(g.departure)[tile].x}, ${shipCells(g.departure)[tile].y}번 칸` : (() => { const s = surfaceOf(g, g.bodyId); return `${tileName(s, tile)}${s.feature[tile] ? ` · ${featureName(s, tile)}` : ''}`; })());
const status = (m: Mission) => ('late' in m && m.late ? `지반 +${Math.ceil(m.late.left)}일` : m.status === 'paused' ? '중지' : m.status === 'waiting' ? '대기' : `${Math.floor(m.progress * 100)}%`);
/** 그 거점의 지도에 그릴 공사. 거점이 없는 지표는 null */
export function worksOf(g: GameState, c: Colony | null): Work[] {
  const out: Work[] = [], ship = !!c && isShip(c);
  for (const m of g.missions) {
    const wait = m.status !== 'active';
    if (m.kind === 'expedition' && !ship) for (const x of m.items) if (!x.done) out.push({ tile: x.tile, type: x.type, label: wait ? '대기' : x.late ? `지반 +${Math.ceil(x.late.left)}일` : x.progress ? `${Math.floor(x.progress * 100)}%` : '자재 대기', wait: wait || !x.progress, ghost: !x.repair });
    if (m.colonyId !== c?.id) continue;
    if (m.kind === 'build' || m.kind === 'move') out.push({ tile: m.tile, type: m.type, label: status(m), wait, ghost: true });
    if (m.kind === 'demolish' || m.kind === 'repair') out.push({ tile: m.tile, type: m.type, label: `${m.kind === 'repair' ? '복구' : '철거'} ${status(m)}`, wait, ghost: false });
    if (m.kind === 'dismantle') for (const t of m.tiles) out.push({ tile: t, type: '', label: `해체 ${status(m)}`, wait, ghost: false });
  }
  return out;
}
export const missionAt = (g: GameState, c: Colony | null, tile: number) => g.missions.find((m) => ((m.kind === 'build' || m.kind === 'move' || m.kind === 'demolish' || m.kind === 'repair') && m.colonyId === c?.id && m.tile === tile)
  || (m.kind === 'dismantle' && m.colonyId === c?.id && m.tiles.includes(tile)) || (m.kind === 'expedition' && !(c && isShip(c)) && m.items.some((x) => x.tile === tile && !x.done)));
export function showMission(m: Mission) {
  if (m.kind === 'survey') { if (m.tile === null) showBody(m.target); else { goTo('surface', m.target); pickedTile.value = m.tile; tab.value = 'map'; } return; }
  const tile = m.kind === 'expedition' ? m.items[0].tile : m.kind === 'dismantle' ? m.tiles[0] : m.kind === 'transport' || m.kind === 'thaw' ? null : m.tile;
  goTo(m.kind === 'expedition' ? 'surface' : isShip(colonyOf(state(), m.colonyId)) ? 'ship' : 'surface');
  pickedTile.value = tile; tab.value = 'map';
}
export function askCancel(m: Mission) {
  const g = state(), go = () => act((s) => cancelMission(s, m.id));
  if (m.status === 'waiting' && !m.paidUp) { go(); return; }
  const lines: string[] = [];
  if (m.kind === 'transport') lines.push(`아직 싣지 않은 것은 ${placeName(g, m.colonyId)}에 돌려놓습니다: ${cargoText(m.left)}.`, '이미 떠난 셔틀은 도착해서 짐을 내립니다. 추진제는 돌려받지 않습니다.');
  else if (m.kind === 'expedition') {
    const back = cancelExpeditionRefund(m), there = m.to !== null && !colonyOf(g, m.to).abandoned;
    lines.push(`${placeName(g, m.colonyId)}에 돌려놓는 자원: ${amounts(back.home)}`, `${there ? `${placeName(g, m.to)}에 내리는` : '셔틀로 되돌아오는'} 자원: ${amounts(back.away)}`, there ? '완공된 시설은 그대로 남습니다.' : '공사 인원도 함께 되돌아옵니다.');
  } else if (m.kind === 'survey') lines.push(m.how === 'field' ? '드론을 바로 불러들입니다. 쓴 부품은 돌려받지 못합니다.' : `돌려받는 자원: ${amounts(cancelRefund(m))}`);
  else lines.push(m.kind === 'demolish' ? '철거를 멈추고 시설을 다시 가동합니다.' : m.kind === 'dismantle' ? '해체를 멈춥니다. 진행한 만큼은 사라집니다.' : `돌려받는 자원: ${amounts(cancelRefund(m))}`, '묶인 관리력은 바로 풀려납니다.');
  dialog.value = { title: '미션 취소', ok: '미션 취소', lines, action: go };
}
export function InvestButtons({ days, value, onPick }: { days: (n: number) => number; value: number; onPick: (n: number) => void }) {
  return <div class="choices">{[1, 2, 3].map((n) => <button key={n} class={value === n ? 'on' : ''} onClick={() => onPick(n)}>{n}배 {Math.round(days(n))}일</button>)}</div>;
}
export function MissionInfo({ m }: { m: Mission }) {
  const g = state(), local = isLocal(m), days = missionDays(m);
  const late = m.kind === 'build' || m.kind === 'move' ? m.late : undefined, left = late ? Math.ceil(late.left) : Math.ceil(days * (1 - m.progress));
  const stage = m.status === 'paused' ? '일시 중지' : m.status === 'waiting' ? '대기' : late ? `지반 공사, ${left}일 남음` : m.kind === 'survey' ? <Calc title="남은 기간" rows={m.legs.map(([n, d], i) => [n, i < m.at ? '마침' : i === m.at ? `${d - m.days}일 남음` : `${d}일`])} total={`${left}일`}>{m.legs[m.at]?.[0]}, {left}일 남음</Calc> : local || m.kind === 'thaw' ? <Calc title="남은 기간" rows={[...(local ? [[`관리력 ${missionCrew(m) / m.invest}일 때 기간`, `${num(days * m.invest ** RULES.construction.investPower)}일`], [`투입 ${m.invest}배`, `÷ ${(m.invest ** RULES.construction.investPower).toFixed(2)}`]] as [string, string][] : [['기간', `${num(days)}일`] as [string, string]]), ['진행한 만큼', `${Math.floor(m.progress * 100)}%`]]} total={`${left}일`}>진행 중, {left}일 남음</Calc>
    : m.kind === 'expedition' && m.items.some((x) => x.progress > 0) ? '공사 중' : '나르는 중';
  return <section><h3>{missionName(g, m)}</h3>
    <Row name="상태">{stage}</Row>
    {m.status !== 'waiting' || m.progress > 0 ? <Bar value={m.progress} kind="good" /> : null}
    {m.status === 'waiting' && m.missing.length > 0 && <p class="warn">모자람: {m.missing.join(', ')}</p>}
    {late && <p class="warn">예상하지 못한 지반 ({late.why}): 공사 +{late.days}일</p>}
    {m.kind === 'survey' && m.radius > 0 && <Row name="조사 반경">{m.radius}칸</Row>}
    {m.kind === 'transport' && <><Row name="경로">{m.colonyId === m.to ? '되돌아오는 중' : `${placeName(g, m.colonyId)} → ${placeName(g, m.to)}`}</Row><Row name="화물">{num(cargoSlots(m.cargo))}칸</Row><p class="muted">{cargoText(m.cargo)}</p></>}
    {m.kind === 'expedition' && <><Row name="도착한 화물">{num(m.landed)} / {num(m.total)}칸</Row><Row name="공사 인원">{cargoText({ ...emptyCargo(), ...m.party })}</Row>
      {m.items.map((x) => <Row key={x.tile} name={`${facilityDef(x.type).icon} ${facilityDef(x.type).name}`}>{x.done ? <span class="pos">완공</span> : x.late ? <span class="warn">지반 +{Math.ceil(x.late.left)}일</span> : x.progress ? `${Math.floor(x.progress * 100)}%` : '대기'}</Row>)}</>}
    {(m.kind === 'transport' || m.kind === 'expedition') && m.status === 'active' && <Row name="쓰는 셔틀">{m.flights.length} / {m.shuttles}</Row>}
    {m.kind === 'dismantle' && <><Row name="해체할 칸">{m.tiles.length}</Row><p class="muted">끝나면 돌려받음: {amounts(dismantleRefund(g, m.tiles))}</p></>}
    {local && <><Row name="투입 관리력">{missionCrew(m)}{m.status === 'active' ? ` (${crewText(m.crew)})` : ''}</Row>
      <InvestButtons value={m.invest} days={(n) => days * (m.invest / n) ** RULES.construction.investPower} onPick={(n) => act((s) => setInvest(s, m.id, n))} /></>}
    <div class="buttons">
      {m.status === 'waiting' && <button onClick={() => act((s) => moveToTop(s, m.id))}>맨 위로</button>}
      {m.status === 'waiting' && <ShortButton m={m} />}
      {local && m.status !== 'waiting' && <button onClick={() => act((s) => pauseMission(s, m.id))}>{m.status === 'paused' ? '다시 시작' : '일시 중지'}</button>}
      {canCancel(m) && !(m.kind === 'transport' && m.colonyId === m.to) && <button class="danger" onClick={() => askCancel(m)}>취소</button>}
    </div></section>;
}
/** 모자란 자원 보내기 (4.2): 다른 거점에서 모자란 만큼만 싣는 수송을 채워서 연다 */
function ShortButton({ m }: { m: Mission }) {
  const g = state(), c = colonyOf(g, m.colonyId), other = isShip(c) ? surfaceColony(g) : shipColony();
  if (!other || other.abandoned || c.abandoned || m.paidUp || (m.kind !== 'build' && m.kind !== 'move' && m.kind !== 'repair')) return null;
  const want = shortGoods(c, m);
  return entries(want).length ? <button onClick={() => openTransport(other.id, c.id, { goods: want })}>모자란 자원 보내기</button> : null;
}
function shortGoods(c: Colony, m: Mission): Amounts {
  const out: Amounts = {};
  for (const [r, v] of entries(missionCost(state(), m))) { const lack = Math.ceil(v + reserveOf(state(), c, r) - c.stock[r]); if (lack > 0 && r !== 'energy') out[r] = lack; }
  return out;
}
export const buildTime = (type: string) => (n: number) => buildDays(type, n);
