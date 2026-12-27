import type { ComponentChildren } from 'preact';
import { ATM, FIELD, FLARE, METRICS, ODD_AIR, SWARM_RESOURCE, TYPES, calc, giantOrbit, type Body, type TraceRow } from '../world';
import { RULES } from '../sim/data';
import { ANOMALY, FOUND, anomaliesOf, averageOf, bodyOf, foundText, howFor, probeOrder, rangeOf, rangeWidth, stageOf, surveyedShare } from '../sim/explore';
import { missionDays } from '../sim/missions';
import { liftSpeed } from '../sim/site';
import { chooseOrbit, orbitProblem } from '../sim/state';
import { hubOf, shipDays } from '../sim/travel';
import { getWorld } from '../sim/world';
import type { GameState } from '../sim/types';
import type { Surface } from '../world';
import { act, autosave, canMap, colonyIcon, craftNow, dialog, goTo, openSurvey, pickedBody, planOrbit, state, tab, visitColony } from '../app/store';
import { Bar, Calc, Row, Tip, Trace } from './bits';
import { gainTone, num, pct, times } from './format';

export const stageText = (g: GameState, b: Body) => { const s = stageOf(g, b.id), share = surveyedShare(g, b); return s === 0 ? '미관측' : s === 1 ? '원거리' : share > 0 ? `지상 ${share >= 1 ? 100 : Math.max(1, Math.floor(share * 100))}%` : '궤도'; };
const roughSize = (b: Body) => (b.type === 'gas' ? (b.giant ?? '가스 행성') : b.radius < 0.45 ? '작음' : b.radius < 0.85 ? '중간' : b.radius < 1.25 ? '큼' : '매우 큼');
export const kindName = (b: Body) => ({ planet: '행성', moon: '위성', asteroid: '소행성', belt: '소행성대' })[b.kind];
export const icons = (b: Body) => `${b.kind === 'moon' ? '🌕' : ''}${TYPES[b.type].icon}`;
/** 천체 간략 정보 (13.7) */
export const brief = (g: GameState, b: Body) => (stageOf(g, b.id) ? `${icons(b)} ${b.gravity < 0.1 ? b.gravity.toFixed(3) : b.gravity.toFixed(2)} G${b.cols ? ` · ${num(b.area)}⊞` : ''}${b.type === 'gas' ? '' : ` · ${ATM[b.atm].icon} ${ATM[b.atm].name}`}` : `${icons(b)} ? G · ?⊞ · ?`);

/** 정확히 모르는 효율. 마우스를 올리면 범위가 나온 까닭을 보여 준다 */
export function RangeText({ b, range, times: k = 1, text = (v: number) => pct(v) }: { b: Body; range: [number, number]; times?: number; text?: (v: number) => string }) {
  const w = rangeWidth(state(), b);
  return <Calc title="지상 조사 전의 예상 범위" rows={[['탐사선의 기본 폭', pct(w.base)], [`대기 (${ATM[b.atm].name})`, times(w.air)], [`중력 (${b.gravity} G)`, times(w.gravity)]]} total={`위 끝이 아래 끝보다 ${pct(w.width)} 큼`} note="실제 값은 이 안에 있습니다. 지상 조사를 하면 정확한 값을 압니다."><b class={gainTone(Math.sqrt(range[0] * range[1]))}>{text(range[0] * k) === text(range[1] * k) ? '' : `${text(range[0] * k).replace('%', '')}~`}{text(range[1] * k)}</b></Calc>;
}
export const seenRange = (s: Surface, tile: number, metric: string) => { const v = calc(s, tile, metric); return v === null ? null : rangeOf(state(), s, tile, metric, v); };

const LEVELS: [number, string][] = [[0.001, '없음'], [0.05, '흔적'], [0.55, '낮음'], [0.85, '조금 낮음'], [1.2, '보통'], [2, '높음'], [Infinity, '매우 높음']];
const level = (v: number) => LEVELS.find((x) => v < x[0])![1];
function Resources({ b }: { b: Body }) {
  const g = state(), T = TYPES[b.type], known = stageOf(g, b.id) === 2, orbit = b.type === 'gas' ? giantOrbit(b) : null;
  if (orbit) return <div class="metrics">{Object.entries(orbit).filter(([k]) => METRICS[k]).map(([k, v]) => <span class="tip" key={k}><span>{METRICS[k].name}</span><b>{typeof v === 'number' ? pct(v) : level(1)}</b></span>)}</div>;
  const base: [string, number | undefined][] = [['ore', T.ore], ['rare', T.rare], ['water', T.water], ['volatile', T.vol], ['carbon', T.carbon], ['fission', T.fission], ['fusion', b.atm === 'none' ? T.fusion : 0]];
  return <div class="metrics">{base.filter(([, v]) => v).map(([k, v]) => { const mean = known && b.cols && k !== 'fission' ? averageOf(g, b.id, k) : null; return <Tip key={k} body={() => <div class="trace"><b>{METRICS[k].name}</b><div><span>유형의 기초 수준</span><span>{level(v!)} ({pct(v!)})</span></div>{mean !== null && <div><span>육지 평균 (어림)</span><span>{pct(Math.round(mean * 10) / 10)}</span></div>}</div>}><span>{METRICS[k].name}</span><b>{level(v!)}</b></Tip>; })}</div>;
}
function OrbitInfo({ b }: { b: Body }) {
  const g = state(), sys = getWorld(g.world).system, S = RULES.shuttle, speed = b.cols ? liftSpeed(b) : 0, solar: TraceRow[] = [['항성 거리', '', b.flux], ['우주용 보정', '×', RULES.ship.solar]];
  const lift = S.capacity * (1 + S.hull) * speed / S.exhaust * S.scale, near = sys.bodies.filter((x) => x.kind !== 'belt' && x.id !== b.id).map((x) => ({ x, days: shipDays(sys, b, x) })).sort((p, q) => p.days - q.days), home = sys.bodies.find((x) => x.inHz);
  const show = [...near.filter((n) => hubOf(n.x) === hubOf(b)), ...near.filter((n) => n.x === home && hubOf(n.x) !== hubOf(b)), ...near.filter((n) => hubOf(n.x) !== hubOf(b) && n.x !== home && n.x.kind === 'planet')].slice(0, 5);
  return <section><h3>이 궤도에 머물면</h3>
    <Row name="셔틀로 바로 가는 곳">{b.cols ? `${b.name} 지표` : <span class="warn">없음 (표면이 없음)</span>}</Row>
    {b.cols > 0 && <Row name="지표에서 궤도로 올리기"><Calc title="셔틀 한 번을 올리는 추진제" rows={[['올라가는 속도', `${speed.toFixed(1)} km/s`], ['무게 (선체 + 화물)', num(S.capacity * (1 + S.hull))]]} total={num(lift)} note="평지 기준입니다. 이착륙 타일의 발사 효율에 따라 달라집니다."><b class={speed > 7 ? 'warn' : speed < 3.5 ? 'pos' : ''}>화물 {S.capacity}칸에 {num(lift)}</b></Calc></Row>}
    <Row name="우주 태양광 효율"><Tip class="calc" body={() => <Trace title="우주 태양광 효율" rows={solar} total={pct(b.flux * RULES.ship.solar)} />}><b class={gainTone(b.flux * RULES.ship.solar)}>{pct(b.flux * RULES.ship.solar)}</b></Tip></Row>
    <Row name="플레어 위험"><b class={FLARE[sys.star.flare] > 1 ? 'warn' : ''}>{sys.star.flare}</b></Row>
    <Row name="저절로 조사되는 천체">{stageOf(g, b.id) === 2 ? '이미 궤도 탐사를 마침' : b.name}</Row>
    {show.map(({ x, days }) => <Row key={x.id} name={`${x.name}까지 (소형 화물선)`}>{num(days)}일</Row>)}</section>;
}
function askOrbit(b: Body) {
  dialog.value = { title: `${b.name} 궤도에 머물기`, ok: '이 궤도에 머물기', lines: ['한 번 정하면 바꿀 수 없습니다. 정하는 날부터 날짜가 흐릅니다.', ...(b.cols ? [`셔틀로 ${b.name} 지표에 거점을 세울 수 있습니다.`] : ['이 천체에는 표면이 없어 셔틀로 갈 곳이 없습니다. 궤도에 우주 거점을 세우고, 개척선이나 우주 거점의 조선소에서 화물선을 지어 다른 천체로 가야 합니다.']), ...(b.gravity > 1.5 && b.cols ? ['중력이 1.5 G를 넘어 사람이 살 수 없습니다.'] : []), ...(b.atm === 'hostile' && b.cols ? ['대기가 공격적이라 건설비와 유지비가 크게 오릅니다.'] : [])],
    action: () => { if (act((g) => chooseOrbit(g, b.id))) { pickedBody.value = b.id; void autosave(); } } };
}
const Btn = ({ why, main, onClick, children }: { why: string | null; main?: boolean; onClick: () => void; children: ComponentChildren }) => <button class={main ? 'main' : ''} disabled={!!why} title={why ?? ''} onClick={onClick}>{children}</button>;
/** 천체 창 (13.17) */
export function BodyPanel({ id, onFocus }: { id: string; onFocus?: () => void }) {
  const g = state(), b = bodyOf(g, id), stage = stageOf(g, id), sys = getWorld(g.world).system, seen = stage > 0, e = g.explored[id], parent = b.parent && sys.bodies.find((x) => x.id === b.parent);
  const here = g.colonies.filter((c) => c.bodyId === id && !g.arriving), works = g.missions.filter((m) => m.kind === 'survey' && m.target === id), openings = g.missions.filter((m) => m.kind === 'expedition' && m.fresh && m.body === id), onLand = openings.find((m) => m.kind === 'expedition' && m.where === 'surface'), onOrbit = openings.find((m) => m.kind === 'expedition' && m.where === 'orbit'), signs = anomaliesOf(g, id), moons = sys.bodies.filter((x) => x.parent === id && x.kind === 'moon');
  const craft = craftNow(), how = howFor(g, id), q = (v: ComponentChildren) => (seen ? v : '?'), no = !how ? '더 조사할 것이 없음' : null, land = here.find((c) => c.kind === 'surface'), station = here.find((c) => c.kind === 'orbit'), next = g.arriving ? probeOrder(g.world).findIndex((x) => x.id === id) : -1;
  const openHere = !b.cols ? '표면이 없는 천체' : stage < 2 ? '궤도 탐사를 마쳐야 지을 수 있음' : land ? '이미 거점이 있음' : onLand ? '이미 거점을 열고 있음' : null;
  const needDock = b.cols > 0 && b.gravity > RULES.space.lowGravity && !here.some((c) => c.kind !== 'surface' && !c.abandoned), openOrbit = b.kind === 'asteroid' ? '소행성에는 지표에 거점을 세움' : station ? '이미 우주 거점이 있음' : onOrbit ? '이미 우주 거점을 세우고 있음' : null;
  return <aside class="bodybox" aria-label={`${b.name} 정보`}><header><h2>{b.name}</h2><span class="muted">{kindName(b)} · {TYPES[b.type].icon} {TYPES[b.type].name}</span>{onFocus && <button title="시점 옮기기 (F)" aria-label="포커스" onClick={onFocus}>⌖</button>}<button aria-label="닫기" onClick={() => { pickedBody.value = null; }}>✕</button></header>
    {craft && !g.arriving && <section class="craft"><b>{colonyIcon(craft)} {craft.name}{craft.abandoned ? ' (버려짐)' : ''}</b><span class="muted">{b.name} 궤도</span><button class="main" onClick={() => { visitColony(craft); tab.value = 'map'; }}>지도 열기 (M)</button></section>}
    <section>
      <Row name="공개 단계"><Tip body={() => <div class="trace wide"><b>공개 단계</b><p>원거리: 중력, 대기, 물, 자원 수준</p><p>궤도: 타일 지도, 특이 지형, 채취 효율의 범위, 이상 징후</p><p>지상: 조사한 칸의 정확한 효율과 지하 지형, 발견</p></div>}><b>{stageText(g, b)}</b></Tip></Row>
      {stage === 2 && b.cols > 0 && surveyedShare(g, b) < 1 && <Bar value={surveyedShare(g, b)} kind="good" />}
      <Row name="궤도">{parent && b.kind === 'moon' ? `${parent.name}의 위성` : parent ? `${parent.name}, ${b.au.toFixed(2)} AU` : `${b.au.toFixed(2)} AU${b.inHz ? ' · 거주 영역' : ''}`}</Row>
      <Row name="중력">{q(`${b.gravity} G`)}</Row>
      <Row name="크기">{seen ? (b.cols ? `${num(b.area)}⊞ (${b.cols}×${b.rows}칸)` : `지구 반지름의 ${b.radius.toFixed(1)}배`) : roughSize(b)}</Row>
      {b.type !== 'gas' && <Row name="대기">{q(<b class={b.atm === 'hostile' ? 'bad' : b.atm === 'breathable' || b.atm === 'mask' ? 'pos' : ''}>{ATM[b.atm].icon} {ATM[b.atm].name}</b>)}</Row>}
      {b.type !== 'gas' && <Row name="평균 기온">{q(`${Math.round(b.temp)}℃`)}</Row>}
      {b.type !== 'gas' && b.kind !== 'asteroid' && <Row name="물">{q(`${Math.round(b.water)}%`)}</Row>}
      {b.kind !== 'asteroid' && FIELD[b.field] !== undefined && <Row name="자기장">{q(b.field)}</Row>}
      {moons.length > 0 && <Row name="위성">{moons.map((m) => m.name).join(', ')}</Row>}
      {b.swarm && <Row name="둘레의 미행성">{q(`${b.swarm.density}, ${b.swarm.trait} (${SWARM_RESOURCE[b.swarm.trait]})`)}</Row>}
      {seen && b.odd && <div class="feature"><b>{ODD_AIR[b.odd].name}</b><span>{ODD_AIR[b.odd].note}</span></div>}
      {seen && b.hydro && <p class="muted">대기에 탄화수소가 많아 휘발물질을 얻기 좋습니다.</p>}
      {next > 0 && stage < 2 && <p class="muted">항해 중에 보낸 탐사선은 이 천체에 들르지 못했습니다.</p>}
    </section>
    {seen ? <section><h3>자원 수준 <small>{b.type === 'gas' ? '궤도에서 채취' : '유형의 기초 값'}</small></h3><Resources b={b} /></section> : <section><p class="warn">스쳐 지나간 탐사선이 이 천체를 놓쳤습니다. 궤도 탐사를 하면 모두 알 수 있습니다.</p></section>}
    {e.found.length > 0 && <section><h3>발견</h3>{e.found.map((f, i) => <div class="feature" key={i}><b>{FOUND[f.kind].icon} {FOUND[f.kind].name}</b><span>{foundText(b, f)}</span></div>)}</section>}
    {signs.length > 0 && <section><h3>이상 징후 {signs.length}곳 <small>지상 조사로 확인</small></h3>{Object.entries(ANOMALY).map(([k, a]) => { const n = signs.filter((x) => x.kind === k).length; return n > 0 && <Row key={k} name={`${a.icon} ${a.name}`}><Tip body={() => <div>{a.note} 네 곳에 한 곳쯤은 헛징후입니다.</div>}>{n}곳</Tip></Row>; })}</section>}
    {(here.length > 0 || openings.length > 0) && <section><h3>거점</h3>{here.map((c) => <button class="link" key={c.id} onClick={() => { visitColony(c); tab.value = 'map'; }}>{colonyIcon(c)} {c.name}{c.abandoned ? ' (버려짐)' : ''}</button>)}{openings.map((m) => <Row key={m.id} name={m === onOrbit ? '새 우주 거점' : '새 거점'}>{m.status === 'waiting' ? '대기' : m.progress ? `짓는 중 ${pct(m.progress)}` : '가는 중'}</Row>)}{here.length > 0 && (() => { const n = g.ships.filter((x) => here.some((c) => c.id === x.at)).length; return n > 0 && <Row name="정박한 화물선">{n}척</Row>; })()}</section>}
    {works.map((m) => m.kind === 'survey' && <section key={m.id}><h3>탐사 중</h3><Row name={m.status === 'waiting' ? '대기' : m.legs[m.at]?.[0]}>{Math.ceil(missionDays(state(), m) * (1 - m.progress))}일 남음</Row><Bar value={m.progress} kind="good" /></section>)}
    {g.arriving ? <><OrbitInfo b={b} /><Btn main why={orbitProblem(g, id)} onClick={() => askOrbit(b)}>이 궤도에 머물기</Btn>{orbitProblem(g, id) && <p class="warn">{orbitProblem(g, id)}</p>}{canMap(id) && <p class="muted">머무를 궤도를 정한 뒤 타일 지도를 볼 수 있습니다.</p>}</>
      : <div class="stack"><Btn why={canMap(id) ? null : b.cols ? '궤도 탐사를 마치면 지도가 나옴' : '표면이 없는 천체'} onClick={() => goTo('surface', id)}>타일 지도 보기{craft ? '' : ' (M)'}</Btn>
        <Btn why={no} onClick={() => openSurvey(id)}>{how === 'orbiter' || !how ? '탐사' : how === 'field' ? '지상 조사 (현지 조사)' : '지상 조사 (착륙 탐사선)'}</Btn>
        <Btn why={openHere ?? (needDock ? '중력이 높아 궤도에 우주 거점을 먼저 세워야 함' : null)} onClick={() => { goTo('surface', id); tab.value = 'map'; }}>새 거점 열기</Btn>{openHere && id === g.bodyId && stage < 2 && <p class="muted">{openHere}</p>}{!openHere && needDock && <p class="warn">중력이 {b.gravity} G라 화물선이 지표에 내릴 수 없습니다. 궤도에 우주 거점을 먼저 세우면 셔틀이 이어 줍니다.</p>}
        <Btn why={openOrbit} onClick={() => { planOrbit(id); tab.value = 'map'; }}>궤도에 우주 거점 세우기</Btn></div>}
  </aside>;
}
