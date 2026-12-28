import { featureName, tileName } from '../world';
import { cue } from '../app/sound';
import { RULES, entries, facilityDef, resource } from '../sim/data';
import { cancelMission, cancelRefund, canCancel, colonyOf, dismantleRefund, isLocal, missionCost, missionCrew, missionDays, moveToTop, pauseMission, reserveOf, setInvest } from '../sim/missions';
import { beginEdit, cancelExpeditionRefund, cargoSlots, emptyCargo, holdRounds, isSimple, keepOf, partySlots, underway, type TransportDraft } from '../sim/transport';
import { inSpace, nameIn } from '../sim/site';
import { shipOf } from '../sim/ships';
import { bodyOf } from '../sim/explore';
import { surfaceOf } from '../sim/world';
import type { Amounts, Cargo, Colony, GameState, Mission } from '../sim/types';
import { act, dialog, goTo, haul, nearest, openDesign, openTransport, pickedTile, planOrbit, showBody, state, tab, visitColony } from '../app/store';
import { condText } from './Design';
import { cellText } from './ShipView';
import { shipStatus } from './Ships';
import { Bar, Calc, Row } from './bits';
import { amounts, crewText, num, toward } from './format';
import type { Work } from './MapView';
import { megaName, megaOf, stageNow } from '../sim/mega';

/** 미션 종류의 색: 수송은 초록, 건설은 노랑, 탐사는 주황 (13.15) */
export const missionTone = (m: Mission) => (m.kind === 'transport' ? m.order.mode === 'multi' ? 'haul multi' : 'haul' : m.kind === 'survey' ? 'probe' : m.kind === 'thaw' ? '' : 'build');
export const cargoText = (c: Cargo) => [c.people && `사람 ${c.people}단위`, c.drones && `드론 ${c.drones}`, c.androids && `안드로이드 ${c.androids}`, c.full && `찬 포드 ${num(c.full)}`, c.empty && `빈 포드 ${num(c.empty)}`, entries(c.goods).length && amounts(c.goods)].filter(Boolean).join(', ') || '빈 배';
export const placeName = (g: GameState, to: number | null) => (to === null ? '새 거점' : colonyOf(g, to).name);
export function missionName(g: GameState, m: Mission): string {
  const c = colonyOf(g, m.colonyId);
  if (m.kind === 'thaw') return `동면 인원 ${num(m.people)}명 깨우기${m.to === undefined ? '' : `, 깨어나면 ${placeName(g, m.to)}에 보내기`}`;
  if (m.kind === 'transport') return m.colonyId === m.to ? '되돌아오는 화물' : m.rounds && !cargoSlots(m.base) && !cargoSlots(m.cargo) && isSimple(m.order) ? `${toward(placeName(g, m.to))} 배 이동` : `${toward(placeName(g, m.to))} ${isSimple(m.order) ? '수송' : m.order.mode === 'multi' ? '여러 자원 반복 보급' : '반복 수송'}`;
  if (m.kind === 'expedition') return m.items[0]?.repair ? `${placeName(g, m.to)} 재건` : m.fresh ? `${bodyOf(g, m.body).name} ${m.where === 'orbit' ? '우주 거점 세우기' : '새 거점 열기'}` : `${placeName(g, m.to)}에 시설 ${m.items.length}개 건설`;
  if (m.kind === 'survey') return `${bodyOf(g, m.target).name} ${m.how === 'scan' || m.how === 'orbiter' ? '궤도 탐사' : m.how === 'field' ? '현지 조사' : '지상 조사'}`;
  if (m.kind === 'swarm') return `스웜 ${m.batch}구획 발사${m.times === 1 ? '' : m.times ? ` (${m.times}번 남음)` : ' (계속)'}`;
  if (m.kind === 'mega') { const x = megaOf(g, m.mega); return `${megaName(g, x)}: ${stageNow(x)!.name}`; }
  if (m.kind === 'dismantle') return m.step ? `개척선 ${m.step}단계 해체` : '둘레 방어벽 떼기';
  if (m.kind === 'frame') return m.mend ? '개척선 선체 수리' : `골조 ${m.cells}칸 넓히기`;
  if (m.kind === 'shipbuild') return `${RULES.cargoShip.tiers[m.tier - 1].name} 건조`;
  if (m.kind === 'scrap') return `${shipOf(g, m.ship).name} 해체`;
  if (m.kind === 'refit') return `${shipOf(g, m.ship).name} 개조 (${RULES.cargoShip.tiers[m.tier - 1].name})`;
  if (m.kind === 'upgrade') return `${nameIn(c, m.type)} T${m.tier}로 올리기`;
  return `${nameIn(c, m)} ${{ build: '건설', demolish: '철거', move: '옮겨 짓기', repair: '복구' }[m.kind]}`;
}
export const tileText = (g: GameState, c: Colony | null, tile: number) => (!c || inSpace(c) ? cellText(g, c, tile) : (() => { const s = surfaceOf(g, c.bodyId); return `${tileName(s, tile)}${s.feature[tile] ? ` · ${featureName(s, tile)}` : ''}`; })());
const status = (m: Mission) => ('late' in m && m.late ? `지반 +${Math.ceil(m.late.left)}일` : m.status === 'paused' ? '중지' : m.status === 'waiting' ? '대기' : `${Math.floor(m.progress * 100)}%`);
/** 공사의 진행 바와 짧은 글. 진행률은 숫자로 적지 않는다 (13.6) */
const shown = (m: Mission, word = '') => { const active = m.status === 'active', text = active && !('late' in m && m.late) ? '' : status(m); return { label: [word, text].filter(Boolean).join(' '), share: active || m.progress > 0 ? m.progress : undefined }; };
/** 그 거점의 지도에 그릴 공사. 거점이 없는 지표는 null */
/** 이 자리의 시설을 짓는 원정인지. 거점이 없으면 천체와 자리로 찾는다 */
const aims = (m: Mission, c: Colony | null, body: string, at: 'surface' | 'orbit') => m.kind === 'expedition' && (c ? m.to === c.id : m.to === null && m.body === body && m.where === at);
export function worksOf(g: GameState, c: Colony | null, body = c?.bodyId ?? g.bodyId, at: 'surface' | 'orbit' = c && inSpace(c) ? 'orbit' : 'surface'): Work[] {
  const out: Work[] = [];
  for (const m of g.missions) {
    const wait = m.status !== 'active';
    if (m.kind === 'expedition' && aims(m, c, body, at)) for (const x of m.items) if (!x.done) out.push({ tile: x.tile, type: x.type, tier: x.tier, label: wait ? '대기' : x.late ? `지반 +${Math.ceil(x.late.left)}일` : x.progress ? '' : '자재 대기', share: x.progress || undefined, wait: wait || !x.progress, ghost: !x.repair });
    if (m.colonyId !== c?.id) continue;
    if (m.kind === 'build' || m.kind === 'move') out.push({ tile: m.tile, type: m.type, tier: m.tier, ...shown(m), wait, ghost: true });
    if (m.kind === 'upgrade') out.push({ tile: m.tile, type: m.type, ...shown(m, m.status === 'active' ? '' : `T${m.tier}`), wait, ghost: false });
    if (m.kind === 'demolish' || m.kind === 'repair') out.push({ tile: m.tile, type: m.type, ...shown(m, m.kind === 'repair' ? '복구' : '철거'), wait, ghost: false });
    if (m.kind === 'dismantle') for (const t of m.tiles) out.push({ tile: t, type: '', ...shown(m, '해체'), wait, ghost: false });
  }
  return out;
}
export const missionAt = (g: GameState, c: Colony | null, tile: number, body = c?.bodyId ?? g.bodyId, at: 'surface' | 'orbit' = c && inSpace(c) ? 'orbit' : 'surface') => g.missions.find((m) => ((m.kind === 'build' || m.kind === 'move' || m.kind === 'demolish' || m.kind === 'repair' || m.kind === 'upgrade') && m.colonyId === c?.id && m.tile === tile)
  || (m.kind === 'dismantle' && m.colonyId === c?.id && m.tiles.includes(tile)) || (m.kind === 'expedition' && aims(m, c, body, at) && m.items.some((x) => x.tile === tile && !x.done)));
export function showMission(m: Mission) {
  if (m.kind === 'survey') { if (m.tile === null) showBody(m.target); else { goTo('surface', m.target); pickedTile.value = m.tile; tab.value = 'map'; } return; }
  if (m.kind === 'shipbuild' || m.kind === 'scrap') { tab.value = 'ships'; return; }
  if (m.kind === 'mega') { tab.value = 'mega'; return; }
  const tile = m.kind === 'expedition' ? m.items[0].tile : m.kind === 'dismantle' ? m.tiles[0] : 'tile' in m ? m.tile : null;
  if (m.kind !== 'expedition' || m.to !== null) visitColony(colonyOf(state(), m.kind === 'expedition' ? m.to! : m.colonyId)); else if (m.where === 'orbit') planOrbit(m.body); else goTo('surface', m.body);
  pickedTile.value = tile; tab.value = 'map';
}
export function askCancel(m: Mission, edit?: { title: string; ok: string; more: string; then: () => void }) {
  const g = state(), go = () => { if (act((s) => cancelMission(s, m.id))) cue('cancel'); edit?.then(); };
  if (m.status === 'waiting' && !m.paidUp) { go(); return; }
  const lines: string[] = [];
  if (m.kind === 'transport') lines.push(`아직 싣지 않은 것은 ${placeName(g, m.colonyId)}에 돌려놓습니다: ${cargoText(m.left)}.`, `이미 떠난 ${m.via === 'ship' ? '배' : '셔틀'}는 도착해서 짐을 내립니다. ${m.via === 'ship' ? '쓰지 않은 추진제는 돌려받습니다.' : '추진제는 돌려받지 않습니다.'}`);
  else if (m.kind === 'expedition') {
    const back = cancelExpeditionRefund(m), there = m.to !== null && !colonyOf(g, m.to).abandoned;
    lines.push(`${placeName(g, m.colonyId)}에 돌려놓는 자원: ${amounts(back.home)}`, `${there ? `${placeName(g, m.to)}에 내리는` : '되돌아오는'} 자원: ${amounts(back.away)}`, there ? '완공된 시설은 그대로 남습니다.' : '공사 인원도 함께 되돌아옵니다.');
  } else if (m.kind === 'survey') lines.push(m.how === 'field' ? '드론을 바로 불러들입니다. 쓴 부품은 돌려받지 못합니다.' : `돌려받는 자원: ${amounts(cancelRefund(m))}`);
  else lines.push(m.kind === 'demolish' ? '철거를 멈추고 시설을 다시 가동합니다.' : m.kind === 'dismantle' ? '해체를 멈춥니다. 진행한 만큼은 사라집니다.' : `돌려받는 자원: ${amounts(cancelRefund(m))}`, '묶인 관리력은 바로 풀려납니다.');
  if (edit) lines.push(edit.more);
  dialog.value = { title: edit?.title ?? '미션 취소', ok: edit?.ok ?? '미션 취소', lines, action: go };
}
export function InvestButtons({ days, value, onPick }: { days: (n: number) => number; value: number; onPick: (n: number) => void }) {
  return <div class="choices">{[1, 2, 3].map((n) => <button key={n} class={value === n ? 'on' : ''} onClick={() => onPick(n)}>{n}배 {Math.round(days(n))}일</button>)}</div>;
}
export function MissionInfo({ m }: { m: Mission }) {
  const g = state(), local = isLocal(m), days = missionDays(state(), m);
  const late = m.kind === 'build' || m.kind === 'move' ? m.late : undefined, left = late ? Math.ceil(late.left) : Math.ceil(days * (1 - m.progress));
  const stage = m.status === 'paused' ? '일시 중지' : m.status === 'waiting' ? '대기' : late ? `지반 공사, ${left}일 남음` : m.kind === 'survey' ? <Calc title="남은 기간" rows={m.legs.map(([n, d], i) => [n, i < m.at ? '마침' : i === m.at ? `${d - m.days}일 남음` : `${d}일`])} total={`${left}일`}>{m.legs[m.at]?.[0]}, {left}일 남음</Calc> : local || m.kind === 'thaw' ? <Calc title="남은 기간" rows={[...(local ? [[`관리력 ${missionCrew(m) / m.invest}일 때 기간`, `${num(days * m.invest ** RULES.construction.investPower)}일`], [`투입 ${m.invest}배`, `÷ ${(m.invest ** RULES.construction.investPower).toFixed(2)}`]] as [string, string][] : [['기간', `${num(days)}일`] as [string, string]]), ['진행한 만큼', `${Math.floor(m.progress * 100)}%`]]} total={`${left}일`}>진행 중, {left}일 남음</Calc>
    : m.kind === 'expedition' && m.items.some((x) => x.progress > 0) ? '공사 중' : '나르는 중';
  return <section class="mission-info"><h3>{missionName(g, m)}</h3>
    <Row name="상태">{stage}</Row>
    {m.status !== 'waiting' || m.progress > 0 ? <Bar value={m.progress} kind="good" /> : null}
    {m.status === 'waiting' && m.missing.length > 0 && <p class="warn">모자람: {m.missing.join(', ')}</p>}
    {late && <p class="warn">예상하지 못한 지반 ({late.why}): 공사 +{late.days}일</p>}
    {m.kind === 'survey' && m.radius > 0 && <Row name="조사 반경">{m.radius}칸</Row>}
    {m.kind === 'transport' && <><Row name="경로">{m.colonyId === m.to ? '되돌아오는 중' : `${placeName(g, m.colonyId)} → ${placeName(g, m.to)}`}</Row><Row name="화물"><Calc title="화물" rows={cargoRows(m.cargo)} total={`${num(cargoSlots(m.cargo))}칸`}>{num(cargoSlots(m.cargo))}칸</Calc></Row><p class="muted">{cargoText(m.cargo)}{m.cargo.goods.energy ? ` (에너지는 ${num(m.cargo.goods.energy * keepOf('energy'))}만 도착)` : ''}</p>{!isSimple(m.order) && <OrderInfo m={m} />}</>}
    {(m.kind === 'transport' || m.kind === 'expedition') && m.via === 'ship' && m.ships.map((id) => { const x = shipOf(g, id), s = shipStatus(g, x); return <Row key={id} name={`🚀 ${x.name}`}><span class={s.kind === 'wait' ? 'warn' : ''}>{s.text}{s.left > 0 && `, ${num(s.left)}일`}</span></Row>; })}
    {(m.kind === 'transport' || m.kind === 'expedition') && m.via === 'ship' && m.fuel > 0.5 && <Row name="미리 낸 추진제">{num(m.fuel)}</Row>}
    {m.kind === 'expedition' && <><Row name="도착한 화물">{num(m.landed)} / {num(m.total)}칸</Row><Row name="공사 인원">{cargoText({ ...emptyCargo(), ...m.party })}</Row>
      {m.items.map((x) => <Row key={x.tile} name={`${facilityDef(x.type).icon} ${facilityDef(x.type).name}`}>{x.done ? <span class="pos">완공</span> : x.late ? <span class="warn">지반 +{Math.ceil(x.late.left)}일</span> : x.progress ? `${Math.floor(x.progress * 100)}%` : '대기'}</Row>)}</>}
    {(m.kind === 'transport' || m.kind === 'expedition') && m.via === 'shuttle' && m.status === 'active' && <Row name="쓰는 셔틀">{m.flights.length} / {m.shuttles}</Row>}
    {m.kind === 'dismantle' && <><Row name="해체할 칸">{m.tiles.length}</Row><p class="muted">끝나면 돌려받음: {amounts(dismantleRefund(g, m.tiles))}</p></>}
    {local && <><Row name="투입 관리력">{missionCrew(m)}{m.status === 'active' ? ` (${crewText(m.crew)})` : ''}</Row>
      <InvestButtons value={m.invest} days={(n) => days * (m.invest / n) ** RULES.construction.investPower} onPick={(n) => act((s) => setInvest(s, m.id, n))} /></>}
    <div class="buttons">
      {m.status === 'waiting' && <button onClick={() => act((s) => moveToTop(s, m.id))}>맨 위로</button>}
      {m.status === 'waiting' && <ShortButton m={m} />}
      {m.kind === 'transport' && !isSimple(m.order) && !m.ending && <button onClick={() => act((s) => holdRounds(s, m))}>{m.hold ? '다음 회차 다시 보내기' : '다음 회차 보류'}</button>}
      {m.kind === 'transport' && m.colonyId !== m.to && hasPlan(m) && <button title="이 미션의 내용을 채운 설계 창을 엽니다" onClick={() => copyTransport(m)}>복사</button>}
      {m.kind === 'transport' && canEdit(m) && <button title="설계 창에서 내용을 고칩니다" onClick={() => editTransport(m)}>수정</button>}
      {local && m.status !== 'waiting' && <button onClick={() => act((s) => pauseMission(s, m.id))}>{m.status === 'paused' ? '다시 시작' : '일시 중지'}</button>}
      {m.kind === 'mega' && <button onClick={() => { tab.value = 'mega'; }}>거대 미션 보기</button>}
      {canCancel(m) && !(m.kind === 'transport' && m.colonyId === m.to) && <button class="danger" onClick={() => askCancel(m)}>취소</button>}
    </div></section>;
}
/** 화물이 차지하는 칸의 내역 */
const cargoRows = (c: Cargo): [string, string][] => { const pods = (c.full + c.empty) / RULES.cargo.podsPerSlot; return [...entries(c.goods).map(([r, v]): [string, string] => [resource[r].name, `${num(v)}칸`]), ...(partySlots(c) ? [['사람과 기계', `${num(partySlots(c))}칸`] as [string, string]] : []), ...(pods ? [[`동면 포드 ${num(c.full + c.empty)} (한 칸에 ${RULES.cargo.podsPerSlot})`, `${num(pods)}칸`] as [string, string]] : [])]; };
type Haul = Extract<Mission, { kind: 'transport' }>;
/** 설계한 내용이 있는 수송인지 (빈 배 이동이 아님) */
const hasPlan = (m: Haul) => cargoSlots(m.base) > 0 || m.order.mode !== 'fixed';
const canEdit = (m: Haul) => m.colonyId !== m.to && !m.ending && hasPlan(m);
/** 수정: 떠나지 않은 미션은 바로 고치고, 이미 떠난 미션은 취소를 확인한 뒤 같은 내용으로 새로 짠다 */
function editTransport(m: Haul) {
  const g = state(), ships = m.picked.filter((id) => g.ships.some((x) => x.id === id));
  if (!underway(m)) { let edit: TransportDraft['edit']; act((s) => { edit = beginEdit(s, m); }); fillTransport(m, ships, edit); return; }
  askCancel(m, { title: '미션을 취소하고 수정', ok: '취소하고 수정', more: '취소한 뒤 같은 내용이 채워진 설계 창이 열립니다. 창에서 미션을 만들지 않으면 취소만 됩니다.', then: () => fillTransport(m, ships) });
}
/** 이 수송과 같은 내용으로 설계 창을 연다. 고른 배는 놀고 있을 때만 그대로 둔다 */
function copyTransport(m: Haul) { const g = state(); fillTransport(m, m.picked.filter((id) => g.ships.find((x) => x.id === id)?.mission === null)); }
function fillTransport(m: Haul, ships: number[], edit?: TransportDraft['edit']) {
  const order = structuredClone(m.order);
  delete order.turn; for (const x of order.lanes ?? []) delete x.sent;
  haul.value = { from: m.colonyId, to: m.to, cargo: structuredClone(m.base), shuttles: m.shuttles, ships, round: m.round, order, edit };
  openDesign('transport');
}
/** 반복 수송의 규칙과 다음 회차 */
function OrderInfo({ m }: { m: Extract<Mission, { kind: 'transport' }> }) {
  state();
  const o = m.order, levels = entries(o.levels).map(([r, v]) => `${resource[r].name} ${num(v)}`).join(', ');
  if (o.mode === 'multi') return <><Row name="방식">한 {m.via === 'ship' ? '척' : '대'}에 한 자원씩 가득</Row>{o.lanes!.map((x) => <Row key={x.resource} name={`${resource[x.resource].icon} ${resource[x.resource].name}`}>출발지 {num(x.above)} 이상, 도착지 {num(x.below)} 이하 <small class="muted">{x.sent ?? 0}번 보냄</small></Row>)}<Row name="보낸 횟수">{m.rounds}회</Row>
    {o.until && <Row name="끝내는 조건">{condText(o.until)}</Row>}{m.ending ? <p class="muted">보낸 화물이 도착하면 끝납니다.</p> : m.missing.length > 0 && <><p class="warn">다음 출발이 기다림</p>{m.missing.map((x) => <p class="muted" key={x}>{x}</p>)}</>}</>;
  return <><Row name="방식">{o.mode === 'fixed' ? `한 번에 ${num(cargoSlots(m.base))}칸` : o.site !== undefined ? '건설 사이트의 자재 채우기' : o.mode === 'fill' ? `도착지를 ${levels} 이상으로` : `출발지를 ${levels} 이하로`}{o.keep ? ', 계속 유지' : ''}</Row>
    <Row name="보낸 횟수">{m.rounds}{o.mode === 'fixed' && o.times ? ` / ${o.times}` : ''}회{o.every === 'months' ? `, ${o.months}개월마다` : ''}</Row>
    {o.when.map((c, i) => <Row key={i} name={i ? '' : '출발 조건'}>{condText(c)}</Row>)}{o.until && <Row name="끝내는 조건">{condText(o.until)}</Row>}
    {m.ending ? <p class="muted">보낸 화물이 도착하면 끝납니다.</p> : m.missing.length > 0 && <p class="warn">다음 회차가 기다림: {m.missing.join(', ')}</p>}</>;
}
/** 모자란 자원 보내기 (4.2): 다른 거점에서 모자란 만큼만 싣는 수송을 채워서 연다 */
function ShortButton({ m }: { m: Mission }) {
  const g = state(), c = colonyOf(g, m.colonyId), other = nearest(c.bodyId, c.id);
  if (!other || c.abandoned || m.paidUp || (m.kind !== 'build' && m.kind !== 'move' && m.kind !== 'repair' && m.kind !== 'swarm' && m.kind !== 'frame' && m.kind !== 'shipbuild')) return null;
  const want = shortGoods(c, m);
  return entries(want).length ? <button onClick={() => openTransport(other.id, c.id, { goods: want })}>모자란 자원 보내기</button> : null;
}
function shortGoods(c: Colony, m: Mission): Amounts {
  const out: Amounts = {};
  for (const [r, v] of entries(missionCost(state(), m))) { const lack = Math.ceil(v + reserveOf(state(), c, r) - c.stock[r]); if (lack > 0 && r !== 'energy') out[r] = lack; }
  return out;
}
