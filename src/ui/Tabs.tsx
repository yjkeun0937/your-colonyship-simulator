import { signal } from '@preact/signals';
import { FACILITIES, RESOURCES, RULES, resource, topTier } from '../sim/data';
import { crewOf, laborRoom } from '../sim/labor';
import { isYard, missionDays, orderRepair, orderThaw, orderUpgrade, reserveOf, setIdle, sleepersOf, thawCost, thawDays } from '../sim/missions';
import { factor, factorRows } from '../sim/effects';
import { monthsLeft } from '../sim/tick';
import { openTier } from '../sim/research';
import { inSpace, nameIn } from '../sim/site';
import { surfaceColony } from '../sim/transport';
import type { Mission, ResourceId } from '../sim/types';
import { reportOf, act, canMap, colony, colonyIcon, draft, goTo, nearest, openDesign, openSurvey, openTransport, pickedTile, report, rev, state, tab } from '../app/store';
import { capRows, comfortRatioRows, comfortRows, gradeRoomRows, growRows, housingRows, lines, needRows, roomRows } from './traces';
import { Bar, Calc, Costs, Row, Step, Tip, Trace } from './bits';
import { CATEGORY } from './marks';
import { facilityTip } from './MapTab';
import { missionTone, MissionInfo, showMission } from './Mission';
import { amounts, crewText, num, pct, signed, signedInt, toward } from './format';
import { Net, hereTip } from './TopBar';
import { ColonyPick } from './Design';
import { emptyCargo, fleet, planTransport, sumAmounts, transportProblem } from '../sim/transport';

/** 가동률이 같은 시설끼리 묶어 센다 */
function rateRows(list: ({ rate: number; limit: string | null } | undefined)[]): [string, string][] {
  const sums = new Map<string, number>();
  for (const x of list) { const key = `${pct(x?.rate ?? 0)}${x?.limit ? ` (${x.limit})` : ''}`; sums.set(key, (sums.get(key) ?? 0) + 1); }
  return [...sums].map(([k, n]) => [k, `${n}개`]);
}
export function FacilitiesTab() {
  rev.value;
  const c = colony(), r = report(), g = state();
  const types = FACILITIES.filter((d) => c.facilities.some((f) => f.type === d.id) || g.missions.some((m) => m.kind === 'build' && m.colonyId === c.id && m.type === d.id));
  return <div class="page"><table><thead><tr><th>시설</th><th>수</th><th>티어</th><th>평균 가동률</th><th>쉬는 중</th><th>공사 중 / 대기</th><th>제한 이유</th><th></th></tr></thead><tbody>
    {types.map((d) => {
      const list = c.facilities.filter((f) => f.type === d.id), on = list.filter((f) => !f.idle && !f.demolishing && !f.broken), works = g.missions.filter((m) => m.kind === 'build' && m.colonyId === c.id && m.type === d.id);
      const down = list.filter((f) => f.broken && !g.missions.some((m) => 'facilityId' in m && m.facilityId === f.id)), hurt = list.filter((f) => f.broken).length;
      const rate = on.reduce((a, f) => a + (r.results.get(f.id)?.rate ?? 0), 0) / (on.length || 1), best = openTier(g, d.id, inSpace(c)), ups = list.filter((f) => (f.tier ?? 1) < best && !f.broken && !f.demolishing && !g.missions.some((m) => 'facilityId' in m && m.facilityId === f.id)), first = g.research.first.includes(d.id), limits = [...new Set(on.map((f) => r.results.get(f.id)?.limit).filter(Boolean))];
      return <tr key={d.id}><td><Tip body={() => facilityTip(d, c)}><i class="dot" style={{ background: CATEGORY[d.category] }} />{d.icon} {nameIn(c, d.id)}</Tip></td><td>{list.length}</td><td>{topTier(d.id, inSpace(c)) > 1 ? [1, 2, 3].map((t) => [t, list.filter((f) => (f.tier ?? 1) === t).length]).filter(([, n]) => n).map(([t, n]) => `T${t} ${n}`).join(' · ') : '-'}</td>
        <td>{on.length ? <><Bar value={rate} /> <Calc title="평균 가동률" rows={rateRows(on.map((f) => r.results.get(f.id)))} total={pct(rate)}>{pct(rate)}</Calc></> : '-'}</td><td>{list.filter((f) => f.idle).length || '-'}</td>
        <td>{works.length ? `${works.filter((m) => m.status === 'active').length} / ${works.filter((m) => m.status !== 'active').length}` : '-'}</td><td class="muted">{hurt > 0 && <span class="bad">파손 {hurt}{limits.length ? ', ' : ''}</span>}{limits.join(', ')}</td>
        <td class="actions">{down.length > 0 && <button class="main" onClick={() => act((s, x) => { for (const f of down) orderRepair(s, x, f.id); })}>파손 {down.length}개 복구</button>}<button onClick={() => { pickedTile.value = list[0]?.tile ?? (works[0] as { tile: number }).tile; tab.value = 'map'; }}>지도에서 보기</button>
          {ups.length > 0 && <button title={`${ups.length}개를 T${best}로 올리는 공사를 등록합니다`} onClick={() => act((s, x) => { for (const f of ups) orderUpgrade(s, x, f.id, best); })}>모두 T{best}로</button>}
          <button class={first ? 'on' : ''} title="관리력과 에너지, 원료가 모자랄 때 먼저 돌립니다" onClick={() => act((s) => { s.research.first = first ? s.research.first.filter((k) => k !== d.id) : [...s.research.first, d.id]; })}>먼저</button>
          {!d.unique && !d.podRoom && <><button disabled={!on.length} onClick={() => act((s, x) => list.forEach((f) => setIdle(s, x, f.id, true)))}>모두 쉬기</button><button disabled={!list.some((f) => f.idle)} onClick={() => act((s, x) => list.forEach((f) => setIdle(s, x, f.id, false)))}>모두 가동</button></>}</td></tr>;
    })}</tbody></table></div>;
}
const wake = signal(5);
/** 깨운 뒤 보낼 거점. 0이면 그대로 머문다 */
const sendTo = signal(0);
export const balanceText = (v: number) => (v < 0 ? '모자람' : v > 0 ? '여유' : '딱 맞음');
export function PeopleTab() {
  rev.value;
  const g = state(), c = colony(), r = report(), crew = crewOf(g.missions, c.id), room = laborRoom(g, c);
  const asleep = sleepersOf(c), units = Math.max(1, Math.min(wake.value, Math.ceil(asleep / 100))), people = Math.min(units * 100, asleep), other = nearest(c.bodyId, c.id), cost = thawCost(g, people);
  const goal = g.colonies.find((x) => x.id === sendTo.value && !x.abandoned && x.id !== c.id), trip = goal && { from: c.id, to: goal.id, cargo: { ...emptyCargo(), people: units }, shuttles: Math.max(1, fleet(g, c.bodyId)) }, way = trip && planTransport(g, trip), stop = trip ? transportProblem(g, trip) : null, home = goal ?? c, homes = reportOf(home).housing;
  const L = RULES.labor;
  const machine = (kind: 'drones' | 'androids', name: string, use: string) => { const m = c[kind], busy = crew[kind === 'drones' ? 'drone' : 'android']; return <section class="card"><h3>{name}</h3>
    <Row name="가동 / 보관">{m.active} / {m.stored}</Row><Row name="일하는 중">{num(r.labor.used[kind === 'drones' ? 'drone' : 'android'])}, 공사 {busy}</Row><Row name="차오름"><Bar value={m.growth} /> <Calc title={`${name} 차오름`} rows={growRows(c, kind)} total={`+${r.growth[kind].toFixed(3)}/월`} note="차오름이 1이 되면 1단위가 늘어납니다.">{m.growth.toFixed(2)} ({signed(r.growth[kind])}/월)</Calc></Row>
    <p class="muted">1단위 유지비: {use}. 할 일이 없으면 자동으로 보관해 유지비를 쓰지 않고, 필요하면 바로 켭니다.</p></section>; };
  return <div class="page cards">
    <section class="card"><h3>주민</h3>
      <Row name="깨어 있음">{c.people}단위 ({num(c.people * 100)}명)</Row>
      <Row name="거주"><Calc title="거주" rows={housingRows(c)} total={num(r.housing)} note={`비율 = 거주 ÷ 주민 ${c.people}단위`}>{num(r.housing)} (비율 {r.housingRatio?.toFixed(2) ?? '-'})</Calc></Row>
      <Row name="편의"><Calc title="편의" rows={comfortRows(c)} total={num(r.comfort)} note={`비율 = 편의 ÷ ${comfortRatioRows(c)[1][0]}`}>{num(r.comfort)} (비율 {r.comfortRatio?.toFixed(2) ?? '-'})</Calc></Row>
      <Row name="차오름"><Bar value={Math.abs(c.peopleGrowth)} kind={c.peopleGrowth < 0 ? 'bad' : ''} /> <Tip body={() => <Trace title="다음 달 차오름" rows={r.growthRows.map((x) => x)} total={signed2(r.growth.people)} unit=" " />}>{c.peopleGrowth.toFixed(2)} ({signed2(r.growth.people)}/월)</Tip></Row>
      <Row name="일하는 중">{num(r.labor.used.human)}, 공사 {crew.human}, 쉬는 사람 {num(r.idlePeople)}</Row>
      <Row name="지형 외 요인"><Calc title="지형 외 요인" rows={[[`사기 ${Math.round(c.morale)}`, `×${(1 + L.moraleFactor * (c.morale - 50)).toFixed(2)}`], ['편의 부족', `−${(L.lifeComfort * (1 - Math.min(1, r.comfortRatio ?? 1))).toFixed(2)}`], ['소비재 부족', `−${(L.lifeGoods * r.life.goods).toFixed(2)}`]]} total={`×${r.lifeFactor.toFixed(2)}`} note="사람이 일하는 시설의 산출에 곱합니다.">×{r.lifeFactor.toFixed(2)}</Calc></Row>
      <p class="muted">차오름이 1이 되면 1단위(100명)가 늘고 −1이 되면 줄어듭니다.</p>
      <button disabled={!other || !c.people} title={other ? '' : '다른 거점이 아직 없음'} onClick={() => openTransport(c.id, other!.id, { people: Math.min(c.people, 5) })}>{other ? `${toward(other.name)} 사람 보내기` : '사람 보내기'}</button></section>
    <section class="card"><h3>동면 인원 깨우기</h3>
      <Row name={`${c.name}의 동면 인원`}>{num(asleep)}명</Row>
      <div class="stepper"><Step label="깨울 단위" value={units} min={1} max={Math.max(1, Math.ceil(asleep / 100))} onChange={(n) => { wake.value = n; }} /><b>{num(people)}명</b></div>
      <Row name="기간">{num(thawDays(g) / 30)}개월</Row><h4>먼저 드는 자원 <small>현재량/필요량</small></h4><Costs cost={cost} stock={c.stock} keep={(x) => reserveOf(g, c, x)} /><Row name="해동 사고"><Calc title="해동 사고" rows={[['출발할 때 정해진 확률', pct(g.accident)], ...lines(factorRows(g, 'thaw.accident'))]} total={pct(g.accident * factor(g, 'thaw.accident'))} note={`의료 시설이 있으면 ${RULES.society.medical.thaw}배로 줄어듭니다.`}>약 {pct(g.accident * factor(g, 'thaw.accident'))}</Calc></Row>
      <Row name="깨어난 뒤"><span class="choices"><button class={goal ? '' : 'on'} onClick={() => { sendTo.value = 0; }}>여기에 머묾</button><button class={goal ? 'on' : ''} disabled={!other} title={other ? '' : '다른 거점이 아직 없음'} onClick={() => { sendTo.value = goal?.id ?? other!.id; }}>바로 다른 거점으로</button></span></Row>
      {goal && way && <><Row name="보낼 거점"><ColonyPick label="깨어난 사람을 보낼 거점" value={goal.id} not={c.id} onPick={(id) => { sendTo.value = id; }} /></Row>
        {stop ? <p class="bad">보낼 수 없습니다: {stop}</p> : <><Row name="떠난 뒤 도착까지">{Number.isFinite(way.days) ? `${num(way.days)}일` : '-'}</Row><Row name="떠날 때 드는 자원">{amounts(sumAmounts(way.food, { propellant: way.propellant }))}</Row><p class="muted">깨어나는 날 수송 미션이 저절로 만들어집니다. 그때 자원이나 셔틀, 화물선이 모자라면 갖춰질 때까지 기다렸다가 떠납니다.</p></>}</>}
      {home.people + people / 100 > homes && <p class="warn">{goal ? `도착하면 ${goal.name}의` : '깨우면'} 거주가 {num(home.people + people / 100 - homes)}단위 모자랍니다.</p>}
      <button class="main" disabled={!people || !!stop} onClick={() => act((s, x) => orderThaw(s, x, people, goal?.id))}>{goal ? '깨워서 보내기' : '깨우기'}</button>
      <h4>자동으로 깨우기</h4><div class="stepper"><Step label="매달 깨울 단위" value={c.autoThaw} max={Math.max(c.autoThaw, Math.ceil(asleep / 100))} onChange={(n) => act((_, x) => { x.autoThaw = n; })} /><b>{c.autoThaw ? `매달 ${num(c.autoThaw * 100)}명까지` : '끔'}</b></div>
      <p class="muted">매달 1일, 거주에 빈자리가 있고 식량과 물이 넉넉할 때만 깨웁니다.</p></section>
    {machine('drones', '드론', '에너지 1, 금속 1, 부품 1')}{machine('androids', '안드로이드', '에너지 1, 중합체 1, 정밀부품 1')}
    <section class="card"><h3>관리력</h3><Row name="시설이 필요한 양"><Calc title="시설이 필요한 관리력" rows={needRows(c)} total={num(r.labor.need)}>{num(r.labor.need)}</Calc></Row><Row name="시설에 배치됨">{num(r.labor.used.ai + r.labor.used.drone + r.labor.used.android + r.labor.used.human)} ({crewText(r.labor.used)})</Row><Row name="공사에 묶임">{crewText(crew)}</Row><Row name="남는 관리력"><Calc title="남는 관리력" {...roomRows(c)}><b class={room.balance < 0 ? 'bad' : room.balance > 0 ? 'pos' : ''}>{signedInt(room.balance)}</b></Calc> ({balanceText(room.balance)})</Row>
      <Row name="그중 안드+ 일을 할 수 있는 몫"><Calc title="안드+ 일을 할 수 있는 몫" rows={gradeRoomRows(c, 'android')} total={signedInt(room.android)}><span class={room.android < 0 ? 'bad' : ''}>{signedInt(room.android)}</span></Calc></Row><Row name="그중 사람 일을 할 수 있는 몫"><Calc title="사람 일을 할 수 있는 몫" rows={gradeRoomRows(c, 'human')} total={signedInt(room.human)}><span class={room.human < 0 ? 'bad' : ''}>{signedInt(room.human)}</span></Calc></Row>
      <p class="muted">사람을 먼저 배치하고, 모자라는 자리를 드론과 안드로이드가 채웁니다. 보관 중인 기계도 바로 켤 수 있으므로 남는 관리력에 들어갑니다.</p></section>
  </div>;
}
const signed2 = (v: number) => `${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(3)}`;
function Spark({ id }: { id: ResourceId }) {
  const h = colony().history.slice(-60).map((x) => x.stock[id]), max = Math.max(1, ...h);
  return h.length < 2 ? <span class="muted">-</span> : <svg class="spark" viewBox="0 0 120 26" preserveAspectRatio="none" aria-hidden="true"><polyline points={h.map((v, i) => `${i / (h.length - 1) * 120},${25 - v / max * 24}`).join(' ')} /></svg>;
}
export function ResourcesTab() {
  rev.value;
  const c = colony(), r = report();
  const flow = (id: ResourceId, sign: 1 | -1) => { const v = num((sign > 0 ? r.produced : r.consumed)[id]); return <Calc title={`${resource[id].name} ${sign > 0 ? '생산' : '소비'}`} rows={r.lines.filter((l) => l.resource === id && l.amount * sign > 0).map((l) => [`${l.label}${l.count > 1 ? ` ×${l.count}` : ''}`, num(Math.abs(l.amount))])} total={v}>{v}</Calc>; };
  return <div class="page"><table><thead><tr><th>자원</th><th>비축 / 상한</th><th></th><th>생산</th><th>소비</th><th>다음 달 변동</th><th>바닥날 때까지</th><th>최근 5년</th><th>보호량</th></tr></thead><tbody>
    {RESOURCES.map((x) => { const net = r.after[x.id] - c.stock[x.id], left = monthsLeft(c.stock[x.id], net); return <tr key={x.id}>
      <td><Tip body={() => hereTip(x.id)}>{x.icon} {x.name}</Tip></td><td class={c.stock[x.id] >= r.caps[x.id] - 0.5 ? 'full' : ''}>{num(c.stock[x.id])} / <Calc title={`${x.name} 저장 상한`} rows={capRows(c, x.id)} total={num(r.caps[x.id])}>{num(r.caps[x.id])}</Calc></td><td><Bar value={c.stock[x.id] / (r.caps[x.id] || 1)} /></td>
      <td>{flow(x.id, 1)}</td><td>{flow(x.id, -1)}</td><td><Tip class="calc" body={() => hereTip(x.id)}><Net id={x.id} list={[c]} cls="same" /></Tip></td>
      <td class={left !== null && left < 12 ? 'warn' : ''}>{left === null ? '-' : <Calc title="바닥날 때까지" rows={[['비축', num(c.stock[x.id])], ['매달 줄어드는 양', num(-net)]]} total={`${num(Math.floor(left))}개월`}>{left > 1200 ? '100년 넘게' : `${Math.floor(left)}개월`}</Calc>}</td><td><Spark id={x.id} /></td>
      <td><Step label={`${x.name} 보호량`} value={Math.round(reserveOf(state(), c, x.id))} onChange={(n) => act((_, k) => { k.reserve[x.id] = n; })} /></td></tr>; })}
  </tbody></table><p class="muted">보호량은 공사와 깨우기가 가져가지 못하는 양입니다. 시설의 매달 소비에는 걸리지 않습니다.</p></div>;
}
/** 미션 목록 (13.15): 시작 거점마다 묶고, 진행 중과 대기를 나눈다 */
export function MissionsTab() {
  rev.value;
  const g = state(), here = colony(), other = nearest(here.bodyId, here.id), land = surfaceColony(g);
  const group = (title: string, list: Mission[]) => <><h3>{title} {list.length}</h3>{list.length ? <div class="cards">{list.map((m) => <div class={`card ${missionTone(m)}`} key={m.id}><MissionInfo m={m} />{m.kind !== 'thaw' && m.kind !== 'transport' && !isYard(m) && <button onClick={() => showMission(m)}>지도에서 보기</button>}</div>)}</div> : <p class="muted">없습니다.</p>}</>;
  const build = () => { if (draft.value?.items.length) { openDesign('expedition'); return; } if (g.bodyId && canMap(g.bodyId)) goTo('surface'); else goTo('system'); tab.value = 'map'; pickedTile.value = null; };
  return <div class="page missions"><div class="buttons"><button class="main haul" disabled={!other} title={other ? '' : '두 번째 거점이 생긴 뒤에 보낼 수 있음'} onClick={() => openTransport(here.id, other!.id)}>새 수송 미션</button><button class="main build" onClick={build}>{land ? '새 건설 미션' : '새 거점 열기'}</button><button class="main probe" onClick={() => openSurvey()}>새 탐사 미션</button></div>
    <nav class="jump" aria-label="거점으로 바로 가기"><span class="muted">거점으로 바로 가기</span>{g.colonies.map((c) => { const mine = g.missions.filter((m) => m.colonyId === c.id), wait = mine.filter((m) => m.status === 'waiting').length; return (!c.abandoned || mine.length > 0) && <button key={c.id} title={`진행 중 ${mine.length - wait}개, 대기 ${wait}개`} onClick={() => document.getElementById(`missions-${c.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>{colonyIcon(c)} {c.name} <small>{mine.length - wait}{wait ? ` + 대기 ${wait}` : ''}</small></button>; })}</nav>
    {g.colonies.map((c) => { const mine = g.missions.filter((m) => m.colonyId === c.id), active = mine.filter((m) => m.status !== 'waiting'), left = (m: Mission) => (1 - m.progress) * missionDays(state(), m); return (!c.abandoned || mine.length > 0) && <section key={c.id} id={`missions-${c.id}`}><h2>{colonyIcon(c)} {c.name}</h2>
      {group('진행 중', active.sort((a, b) => left(a) - left(b)))}{group('대기 (위에서부터 먼저 시작)', mine.filter((m) => m.status === 'waiting'))}</section>; })}</div>;
}
