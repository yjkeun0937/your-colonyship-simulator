import { TwinNote } from './MapTab';
import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect } from 'preact/hooks';
import { tileName, type TraceRow } from '../world';
import { RESOURCES, RULES, entries, defOf, facilityDef, resource } from '../sim/data';
import { colonyOf, reserveCost, reserveOf, sleepersOf, spareLabor } from '../sim/missions';
import { inSpace, launchEfficiency, nameIn, siteOf, tierOf, tripParts } from '../sim/site';
import { arrivalDay, draftRoute, expeditionMissing, expeditionProblem, fleet, freeShuttles, goodsSlots, incoming, isSimple, oneOrder, orderExpedition, orderTransport, partyLabor, placeSite, planExpedition, planTransport, quote, sumAmounts, transportMissing, transportProblem, wanted, emptyCargo, keepOf, laneMissing, replaceTransport, type ExpeditionDraft, type Quote, type Route, type TransportDraft } from '../sim/transport';
import { driverOf, idleShips, slotsOf, joinFuel, runPlan, voyageDays, voyageFuel } from '../sim/ships';
import { lackOfSite } from '../sim/mega';
import { surfaceOf } from '../sim/world';
import { bodyOf, isSurveyed } from '../sim/explore';
import type { Shortfall } from '../sim/forecast';
import type { Amounts, Colony, Cond, Lane, Order, ResourceId, Ship } from '../sim/types';
import { act, closeDesign, colonyIcon, design, draft, foretell, goTo, haul, planOrbit, reportOf, rev, state, survey, tab, visitColony } from '../app/store';
import { Calc, Row, Step, StepRow, Tip, Trace } from './bits';
import { Net, hereTip } from './TopBar';
import { SurveyDesign } from './Survey';
import { placeName, tileText } from './Mission';
import { amounts, dateText, num, times } from './format';

const days = (n: number) => (Number.isFinite(n) ? `${num(n)}일` : '-');
type Rows = [ComponentChildren, ComponentChildren][];
/** 화물 칸 내역 */
const slotRows = (goods: Amounts, food: Amounts, who: { people: number; drones: number; androids: number; full?: number; empty?: number }, foodName: string): Rows => {
  const W = RULES.cargo, pods = (who.full ?? 0) + (who.empty ?? 0), g = goodsSlots(goods), f = goodsSlots(food);
  return ([[g, '자원 (1칸에 1)', num(g)], [who.people, `사람 ${who.people} × ${W.people}칸`, num(who.people * W.people)], [who.drones, `드론 ${who.drones} × ${W.drones}칸`, num(who.drones * W.drones)], [who.androids, `안드로이드 ${who.androids} × ${W.androids}칸`, num(who.androids * W.androids)],
    [pods, `포드 ${num(pods)} ÷ ${W.podsPerSlot}`, num(pods / W.podsPerSlot)], [f, foodName, num(f)]] as [number, string, string][]).filter(([n]) => n > 0).map(([, a, b]) => [a, b]);
};
function Cargo({ slots, rows, trips, ship }: { slots: number; rows: Rows; trips: number; ship: boolean }) {
  return <Calc title="화물" rows={[...rows, ...(ship ? [] : [[`왕복 = ${num(slots)}칸 ÷ 셔틀 ${RULES.shuttle.capacity}칸`, `${trips}회`] as [string, string]])]} total={`${num(slots)}칸`}>{num(slots)}칸 ({ship ? '운항' : '왕복'} {trips}회)</Calc>;
}
function Arrive({ slots, shuttles, bold }: { slots: number; shuttles: number; bold?: boolean }) {
  const S = RULES.shuttle, all = Math.max(1, Math.ceil(slots / S.capacity - 1e-9)), rounds = Math.ceil(all / shuttles), v = slots > 0 ? arrivalDay(slots, shuttles) : 0;
  return <Calc title="마지막 화물이 도착하는 날" rows={[[`왕복 ${all}회 ÷ 셔틀 ${shuttles}대`, `${rounds}번씩`], [`마지막 편도까지: (${rounds} × 2 − 1) × ${S.days}일`, days(v)]]} total={days(v)}>{bold ? <b>{days(v)}</b> : days(v)}</Calc>;
}
/** 추진제 내역 (4.4): 셔틀은 한 번의 올라가기와 내려가기, 화물선은 구간별 Δv */
function FuelTip({ r, q, slots, back, have }: { r: Route; q: Quote; slots: number; back: number; have: number }) {
  const g = state(), S = RULES.shuttle, rows: Rows = [], v = q.voyage;
  if (q.driven) rows.push([`질량 발사대가 ${num(q.driven)}칸을 올림`, `에너지 ${num(q.energy)}`]);
  if (!v) {
    for (const [label, n, way] of [['보내는 화물', slots - q.driven, r.way], ['돌아올 화물', back, r.way === 'up' ? 'down' : r.way === 'down' ? 'up' : 'level']] as const) {
      if (n <= 1e-6) continue;
      const pad = inSpace(r.from) ? r.to : r.from, full = Math.floor(n / S.capacity + 1e-9), rest = n - full * S.capacity, one = tripParts(g, r.body, way, full ? S.capacity : rest, pad), load = Math.round(full ? S.capacity : rest), up = way !== 'down';
      rows.push([<b>{label} {num(n)}칸</b>, <b>{num(label === '보내는 화물' ? q.out : q.back)}</b>],
        [`${way === 'level' ? '가기' : '올라가기'} (선체 ${one.hull}${up ? ` + 화물 ${load}` : ''}) × ${one.lift.toFixed(1)} km/s${one.efficiency === 1 ? '' : ` ÷ 효율 ${one.efficiency.toFixed(2)}`}`, one.ups.toFixed(1)],
        [`${way === 'level' ? '돌아오기' : '내려가기'} (선체 ${one.hull}${up ? '' : ` + 화물 ${load}`}) × ${one.land.toFixed(1)} km/s`, one.downs.toFixed(1)]);
      if (full) rows.push([`가득 찬 왕복 ${one.total.toFixed(1)} × ${full}회`, num(one.total * full)]);
      if (full && rest > 1e-6) rows.push([`나머지 ${num(rest)}칸 왕복`, num(tripParts(g, r.body, way, rest, pad).total)]);
    }
  } else if (r.a && r.b) {
    const ship = q.ships[0], first = v.sails[0], n = { a: fleet(g, r.from.bodyId), b: fleet(g, r.body) };
    if (first) {
      const p = runPlan(g, ship.tier, r.a, r.b, r.from, r.to, first.slots, q.driven, n), T = tierOf(ship);
      rows.push([<b>첫 운항 {num(first.slots)}칸</b>, <b>{num(p.fuel)}</b>]);
      if (p.up) rows.push(['셔틀로 궤도에 올리기', num(p.up)]);
      for (const [name, dv] of voyageFuel(g, ship.tier, r.a, r.b, first.slots).legs) rows.push([name, `${dv.toFixed(1)} km/s`]);
      rows.push([`(선체 ${num(T.slots * RULES.cargoShip.hull)} + 화물 ${num(first.slots)}) × 속도 ÷ 분사 ${T.exhaust} × ${S.scale}`, num(p.ship)]);
      if (p.down) rows.push(['셔틀로 지표에 내리기', num(p.down)]);
    }
    if (v.sails.length > 1) rows.push([`나머지 운항 ${v.sails.length - 1}번`, num(v.out - first.fuel)]);
    if (v.home) rows.push(['빈 배로 돌아오기와 돌아올 화물', num(v.home)]);
  }
  return <><Calc title="추진제" rows={rows} total={num(q.propellant)} note={`한 줄의 값 = 무게 × 속도 ÷ 분사 속도${v ? '' : ` ${S.exhaust}`} × 규모 계수 ${S.scale}. 우주 관제소가 있으면 줄어듭니다.`} class={have < q.propellant ? 'bad' : ''}>{num(q.propellant)}</Calc> / {num(have)}</>;
}
const rationRows = (who: { people: number; drones: number; androids: number }, id: ResourceId, span: number, ratio: number, env: number): Rows => {
  const list: [string, number, Amounts][] = [['사람', who.people, RULES.people.consume], ['드론', who.drones, RULES.drones.consume], ['안드로이드', who.androids, RULES.androids.consume]];
  const rows: Rows = list.filter(([, n, use]) => n && use[id]).map(([name, n, use]) => { const k = name === '사람' && id === 'goods' ? env : 1; return [`${name} ${n} × 월 ${num(use[id]! * k)}`, `${num(n * use[id]! * k)} / 월`]; });
  rows.push([`${num(span)}일 ÷ ${RULES.time.daysPerMonth}일`, `× ${(span / RULES.time.daysPerMonth).toFixed(2)}`]);
  if (ratio !== 1) rows.push(['소비 배율', `× ${ratio}`]);
  return rows;
};
const FreeShuttles = ({ body }: { body: string }) => { const g = state(); return <Calc title={`${bodyOf(g, body).name}의 셔틀`} rows={g.colonies.filter((c) => !c.abandoned && c.bodyId === body).flatMap((c) => c.facilities.filter((f) => facilityDef(f.type).shuttles && (facilityDef(f.type).unique || !f.idle && !f.demolishing && !f.broken)).map((f) => [`${c.name} ${nameIn(c, f.type)}`, `+${facilityDef(f.type).shuttles}`] as [string, string]))} total={`${fleet(g, body)}대, 운항 중 ${fleet(g, body) - freeShuttles(g, body)}대`}>{freeShuttles(g, body)} / {fleet(g, body)}</Calc>; };
/** 거점 고르기 */
export function ColonyPick({ value, not, onPick, label }: { value: number; not?: number | null; onPick: (id: number) => void; label: string }) {
  return <select aria-label={label} value={value} onChange={(e) => onPick(Number(e.currentTarget.value))}>{state().colonies.filter((c) => !c.abandoned && c.id !== not).map((c) => <option key={c.id} value={c.id}>{colonyIcon(c)} {c.name}</option>)}</select>;
}
/** 쓸 배를 고르는 표 (13.16). 비워 두면 출발 거점의 배부터 저절로 고른다 */
function ShipPick({ r, q, picked, onPick }: { r: Route; q: Quote; picked: number[]; onPick: (ids: number[]) => void }) {
  const g = state(), auto = !picked.length, used = q.ghost ? [] : q.ships.map((x) => x.id), list = [...g.ships].sort((x, y) => Number(y.mission === null) - Number(x.mission === null)), idle = idleShips(g, r.a).length;
  const where = (x: Ship) => (x.at === null ? '운항 중' : placeName(g, x.at)), flip = (id: number) => { const now = auto ? used : picked; onPick(now.includes(id) ? now.filter((x) => x !== id) : [...now, id]); };
  const loads = (id: number) => q.voyage?.sails.filter((x) => x.ship === id) ?? [];
  return <section><h3>화물선 <small>놀고 있는 배 {idle}척{auto && list.length ? ' · 저절로 고름' : ''}</small>{!auto && <button class="small" onClick={() => onPick([])}>저절로 고르기</button>}</h3>
    {list.length ? <div class="scroll ships"><table><thead><tr><th></th><th>이름</th><th>화물 칸</th><th>있는 곳</th><th class="n">합류까지</th><th class="n">합류 추진제</th><th class="n">운항</th><th class="n">마지막 도착</th></tr></thead><tbody>
      {list.map((x) => { const on = used.includes(x.id), far = r.a && x.at !== r.a.dock, mine = loads(x.id); return <tr key={x.id} class={`pick ${on ? 'on' : ''}`} onClick={() => flip(x.id)}><td><input type="checkbox" aria-label={x.name} checked={on} onClick={(e) => { e.stopPropagation(); flip(x.id); }} /></td><td>{x.name}</td><td>{num(tierOf(x).slots)}</td><td>{where(x)}{x.mission !== null && <span class="warn"> 미션 중</span>}</td>
        <td class="n">{far ? days(voyageDays(g, x.tier, x.body, r.a!.body.id)) : '-'}</td><td class="n">{far ? num(joinFuel(g, x, r.a!)) : '-'}</td><td class="n">{on ? mine.length ? `${mine.length}회` : <span class="warn">늦어서 안 쓰임</span> : '-'}</td><td class="n">{mine.length ? days(mine.at(-1)!.arrive) : '-'}</td></tr>; })}</tbody></table></div>
      : <p class="warn">화물선이 없습니다. 우주 거점이나 저중력 지표에 조선소를 짓고 화물선을 건조해야 합니다. 지금 숫자는 소형 화물선 한 척으로 어림한 값입니다.</p>}</section>;
}
export function Choice<T>({ options, value, onPick }: { options: [T, string][]; value: T; onPick: (v: T) => void }) {
  return <span class="choices">{options.map(([v, n]) => <button key={n} class={v === value ? 'on' : ''} onClick={() => onPick(v)}>{n}</button>)}</span>;
}
export function Frame({ title, sub, left, right, problem, missing, onOrder, ok }: { title: string; sub: string; left: ComponentChildren; right: ComponentChildren; problem: string | null; missing: string[]; onOrder: () => void; ok: string }) {
  return <div class="shade design"><div class="window" role="dialog" aria-label={title}><header><h2>{title}</h2><span class="muted">{sub}</span><span class="paused">설계하는 동안 시간이 멈춥니다</span><button aria-label="닫기" onClick={closeDesign}>✕</button></header>
    <div class="body"><div class="left">{left}</div><aside>{right}
      <section class={`status ${problem ? 'bad' : missing.length ? 'warn' : 'good'}`}><b>{problem ? '만들 수 없습니다' : missing.length ? '대기로 등록합니다' : '지금 시작할 수 있습니다'}</b>
        <p>{problem ?? (missing.length ? `모자람: ${missing.join(', ')}. 갖춰지면 저절로 시작합니다.` : '누르면 자원과 인원을 싣고 바로 출발합니다.')}</p></section>
      <div class="buttons end"><button onClick={closeDesign}>닫기</button><button class="main" disabled={!!problem} onClick={onOrder}>{ok}</button></div></aside></div></div></div>;
}
const forecastResult = signal<{ key: string; list: Shortfall[] } | null>(null);
function Expedition() {
  rev.value;
  const g = state(), d = draft.value!, r = draftRoute(g, d), land = r.to, ship = r.via === 'ship', orbit = r.where === 'orbit';
  const from = r.from, body = bodyOf(g, r.body), site = placeSite(g, r.body, r.where, land), fresh = !land || !!land.abandoned, plan = planExpedition(g, d), problem = expeditionProblem(g, d), missing = problem ? [] : expeditionMissing(g, d, plan), spare = spareLabor(g, from);
  const set = (x: Partial<ExpeditionDraft>) => { draft.value = { ...d, ...x }; }, party = (x: Partial<ExpeditionDraft['party']>) => set({ party: { ...d.party, ...x } });
  const key = `${g.day}|${JSON.stringify(d)}`, ready = !problem && !missing.length;
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => { forecastResult.value = { key, list: foretell(d) }; }, 250);
    return () => clearTimeout(t);
  }, [key, ready]);
  const list = forecastResult.value?.key === key ? forecastResult.value.list : null, built: Amounts = {};
  for (const x of plan.items) for (const [r, v] of entries(x.cost)) built[r] = (built[r] ?? 0) + v;
  const move = (i: number, by: number) => { const items = [...d.items], [x] = items.splice(i, 1); items.splice(i + by, 0, x); set({ items }); }, lock = fresh ? 1 : 0;
  const more = () => { closeDesign(); if (land) visitColony(land); else if (orbit) planOrbit(r.body); else goTo('surface', r.body); tab.value = 'map'; };
  const ahead = (i: number) => goodsSlots(plan.supplies) + d.party.people * RULES.cargo.people + d.party.drones * RULES.cargo.drones + d.party.androids * RULES.cargo.androids + plan.items.slice(0, i + 1).reduce((a, x) => a + goodsSlots(x.cost), 0);
  const fitParty = (id: number) => { const s = spareLabor(g, colonyOf(g, id)); return { people: Math.min(d.party.people, s.human), drones: Math.min(Math.max(d.party.drones, 4), s.drone), androids: Math.min(d.party.androids, s.android) }; };
  const extra = (i: number) => (d.items[i].repair || orbit ? {} : reserveCost(g, null, d.items[i].tile, d.items[i].type, r.body, d.items[i].tier)), unknown = orbit ? 0 : d.items.filter((x) => !isSurveyed(g, r.body, x.tile)).length, spareGround = d.items.reduce<Amounts>((a, _, i) => sumAmounts(a, extra(i)), {});
  const costOf = (i: number) => { const x = d.items[i], def = defOf(x), k = site.factor(x.tile, undefined, def), v = num(goodsSlots(plan.items[i].cost)); return <Calc title={`${def.name} 자재`} rows={entries(plan.items[i].cost).map(([r, n]) => [`${resource[r].name} ${num(def.cost[r]!)} × ${times(k).slice(1)}${x.repair ? ` × 복구 ${RULES.construction.repairCost}` : ''}`, num(n)])} total={v} note={entries(extra(i)).length ? `지반 여유분 포함 (${amounts(extra(i))}). 지상 조사를 하지 않은 칸이라 먼저 싣고, 남으면 돌려받습니다.` : undefined}>{v}</Calc>; };
  const nameOf = (type: string) => { const f = facilityDef(type); return orbit ? f.space ?? f.name : f.name; };
  const doneOf = (i: number) => { const x = d.items[i], def = defOf(x), p = plan.items[i], base = def.days * (x.repair ? RULES.construction.repairTime : 1); return <Calc title={`${def.name} 완공`} rows={[['자재 도착', days(p.arrive)], ...(fresh && i ? [[`${nameOf(d.items[0].type)} 완공 뒤 시작`, days(plan.items[0].done)] as [string, string]] : []), [`관리력 ${def.crew}일 때 공사 기간`, days(base)], ['공사 인원', `${partyLabor(g, d.party)}단위`]]} total={days(p.done)} note="먼저 온 시설부터 인원을 나누고, 남는 인원은 위에서부터 3배까지 더 넣어 기간을 줄입니다.">{days(p.done)}</Calc>; };
  const order = () => { if (act((x) => orderExpedition(x, d))) { draft.value = null; closeDesign(); } };
  return <Frame title="건설 미션 설계" sub={fresh ? `${land ? '버려진 거점 재건' : orbit ? '우주 거점 세우기' : '새 거점 열기'} · ${body.name}` : `${land!.name}에 짓기`} problem={problem} missing={missing} onOrder={order} ok="미션 만들기" left={<>
    <section class="line"><span>시작 거점</span><ColonyPick label="시작 거점" value={d.from} not={d.to} onPick={(id) => set({ from: id, ships: [], shuttles: Math.max(1, fleet(g, r.body)), party: fitParty(id) })} /><span>→ 건설 거점</span><b>{land?.name ?? `새 거점 (${body.name} ${orbit ? '궤도' : '지표'})`}</b>{ship ? <span>화물선 운항 {plan.trips}회</span> : <><span>셔틀</span><Step label="셔틀" value={d.shuttles} min={1} max={Math.max(1, fleet(g, r.body))} onChange={(n) => set({ shuttles: n })} /><span>대</span><span>왕복 {plan.trips}회</span></>}</section>
    <section class="items"><h3>지을 것 <small>위에서부터 싣고, 도착한 것부터 짓습니다</small></h3>
      <div class="scroll"><table><thead><tr><th></th><th>시설</th><th>타일</th><th class="n">자재</th><th class="n">자재 도착</th><th class="n">완공</th><th></th></tr></thead><tbody>
        {d.items.map((x, i) => { const def = facilityDef(x.type); return <tr key={x.tile}><td>{i + 1}</td><td>{def.icon} {nameOf(x.type)}{(x.tier ?? 1) > 1 ? ` T${x.tier}` : ''}{x.repair ? ' 복구' : <TwinNote type={x.type} tier={x.tier ?? 1} body={r.body} c={land ?? null} items={d.items.filter((_, k) => k < i)} />}</td><td class="muted">{orbit ? tileText(g, land, x.tile) : tileName(surfaceOf(g, r.body), x.tile)}</td><td class="n">{costOf(i)}</td><td class="n">{ship ? days(plan.items[i].arrive) : <Arrive slots={ahead(i)} shuttles={d.shuttles} />}</td><td class="n">{doneOf(i)}</td>
          <td class="actions">{i >= lock && <><button aria-label="위로" disabled={i <= lock} onClick={() => move(i, -1)}>↑</button><button aria-label="아래로" disabled={i === d.items.length - 1} onClick={() => move(i, 1)}>↓</button><button aria-label="빼기" onClick={() => set({ items: d.items.filter((_, k) => k !== i) })}>✕</button></>}</td></tr>; })}</tbody></table></div>
      <button onClick={more}>+ 시설 더하기 (지도에서 고르기)</button></section>
    {ship && !!r.a && !!r.b && <ShipPick r={r} q={plan.quote} picked={d.ships ?? []} onPick={(ids) => set({ ships: ids })} />}
    <div class="two"><section><h3>공사 인원 <small>먼저 도착해 끝까지 짓습니다</small></h3>
      <StepRow name="드론" value={d.party.drones} max={from.drones.active + from.drones.stored} onChange={(n) => party({ drones: n })} note={`남는 ${num(spare.drone)}`} />
      <StepRow name="안드로이드" value={d.party.androids} max={from.androids.active + from.androids.stored} onChange={(n) => party({ androids: n })} note={`남는 ${num(spare.android)}`} />
      <StepRow name="사람 (100명)" value={d.party.people} max={from.people} onChange={(n) => party({ people: n })} note={`남는 ${num(spare.human)}`} /></section>
      <section><h3>끝난 뒤</h3><Row name="인원"><Choice options={[[false, '남김'], [true, '돌아옴']]} value={d.partyBack} onPick={(v) => set({ partyBack: v })} /></Row>
        {fresh && <Row name="남은 물자"><Choice options={[[false, '두고 옴'], [true, '가져옴']]} value={d.goodsBack} onPick={(v) => set({ goodsBack: v })} /></Row>}
        <Row name="추진제">{d.partyBack || d.goodsBack ? '왕복' : '편도'}</Row>{ship && (d.partyBack || d.goodsBack) && <p class="muted">돌아올 화물을 실을 배는 공사가 끝날 때까지 기다립니다.</p>}</section></div>
    <section><h3>실을 물자 {fresh && <><small>소비 배율</small><Choice options={[[1, '100%'], [1.5, '150%'], [2, '200%']]} value={d.ration} onPick={(v) => set({ ration: v })} /></>}</h3>
      <table><thead><tr><th>자원</th><th class="n">건설</th><th class="n">이동·공사 중 소비</th><th class="n">합계</th><th class="n">{from.name} 비축</th><th class="n">보호량</th></tr></thead><tbody>
        {RESOURCES.filter((r) => (plan.cost[r.id] ?? 0) > 0).map(({ id, icon, name }) => <tr key={id}><td>{icon} {name}</td><td class="n">{num(built[id] ?? 0)}</td><td class="n">{plan.supplies[id] ? <Calc title={`${name} 소비`} rows={rationRows(d.party, id, fresh ? plan.days : plan.first, d.ration, site.env)} total={num(plan.supplies[id]!)}>{num(plan.supplies[id]!)}</Calc> : 0}</td><td class="n"><Calc title={`${name} 합계`} rows={[['건설', num(built[id] ?? 0)], ['이동·공사 중 소비', num(plan.supplies[id] ?? 0)]]} total={num(plan.cost[id]!)}><b>{num(plan.cost[id]!)}</b></Calc></td><td class={`n ${from.stock[id] - reserveOf(g, from, id) < plan.cost[id]! ? 'bad' : ''}`}>{num(from.stock[id])}</td><td class="n">{num(reserveOf(g, from, id))}</td></tr>)}</tbody></table></section>
  </>} right={<><section><h3>요약</h3><Row name="화물"><Cargo slots={plan.slots} trips={plan.trips} ship={ship} rows={slotRows(built, plan.supplies, d.party, '이동·공사 중 소비')} /></Row>{ship && <Row name="첫 배 도착"><b>{days(plan.first)}</b></Row>}<Row name="마지막 화물 도착">{ship ? days(plan.lastArrival) : <Arrive slots={plan.slots} shuttles={d.shuttles} />}</Row>{fresh && plan.items[0] && <Row name={`${nameOf(d.items[0].type)} 완공`}><b>{doneOf(0)}</b></Row>}<Row name="모두 완공"><Calc title="모두 완공" rows={d.items.map((x, i) => [nameOf(x.type), days(plan.items[i].done)])} total={days(plan.days)} note="가장 늦게 끝나는 시설의 완공일입니다."><b>{days(plan.days)}</b></Calc></Row>
    <Row name="추진제"><FuelTip r={r} q={plan.quote} slots={plan.slots} back={plan.back} have={from.stock.propellant} /></Row><ViaRows r={r} /></section>
    <section class="check-list"><h3>확인할 것</h3>{unknown > 0 && <p class="warn">{unknown}칸은 지상 조사를 하지 않아 산출과 공사 기간이 예상과 다를 수 있습니다.{entries(spareGround).length ? ` 지반 여유분: ${amounts(spareGround)} (남으면 돌려받음)` : ''}</p>}{ship && !d.partyBack && <p class="muted">배는 화물을 내린 뒤 그곳에 머뭅니다. 다시 떠나려면 그 거점에 추진제가 있어야 합니다.</p>}{fresh && !d.items.some((x) => facilityDef(x.type).category === '에너지') && <p class="warn">발전 시설이 없습니다. {nameOf(d.items[0]?.type ?? 'base')}은 에너지를 조금만 냅니다.</p>}
      {!ready ? <p class="muted">바로 시작할 수 있을 때 완공 뒤 {RULES.forecast.designMonths}개월을 미리 계산합니다.</p> : !list ? <p class="muted">완공 뒤를 계산하는 중입니다.</p> : list.length ? <>{list.map((x) => <p key={x.resource} class="warn">{resource[x.resource].name}: {dateText(g, x.day)}에 바닥날 것으로 예상됩니다.</p>)}<p class="muted">시작하면 부족 예보에서 보충을 보낼지 고를 수 있습니다.</p></> : <p class="pos">완공 뒤 {RULES.forecast.designMonths}개월 안에 바닥날 자원이 없습니다.</p>}</section></>} />;
}
/** 셔틀과 발사대의 형편 */
function ViaRows({ r }: { r: Route }) {
  const g = state(), driver = driverOf(g, r.from);
  return <>{(r.via === 'shuttle' || r.a?.shuttle) && <Row name="놀고 있는 셔틀"><FreeShuttles body={r.from.bodyId} /></Row>}{r.via === 'ship' && r.b?.shuttle && <Row name="도착지의 셔틀"><FreeShuttles body={r.body} /></Row>}
    {driver && <Row name={driver.lift ? '이번 달 우주 엘리베이터' : '이번 달 질량 발사대'}><Calc title={driver.lift ? '우주 엘리베이터와 질량 발사대' : '질량 발사대'} rows={[['이번 달 용량', `${num(driver.all)}칸`], ['이미 쏜 화물', `−${num(driver.all - driver.room)}칸`], ['한 칸의 에너지', driver.per.toFixed(2)]]} total={`${num(driver.room)}칸 남음`}>{num(driver.room)} / {num(driver.all)}칸</Calc></Row>}</>;
}
/** 거점에 있는 양과 다음 달 증감. 상한에 닿으면 파랑 */
function Holding({ c, id }: { c: Colony; id: ResourceId }) {
  const r = reportOf(c);
  return <Tip body={() => hereTip(id, c)}><b class={c.stock[id] >= r.caps[id] - 0.5 ? 'full' : ''}>{num(c.stock[id])}</b> <Net id={id} list={[c]} cls="net" /></Tip>;
}
const blankCargo = emptyCargo;
export function condText(c: Cond): string {
  if (c.kind === 'date') return `${dateText(state(), c.day)} 이후`;
  return `${placeName(state(), c.colony)}의 ${resource[c.resource].name} ${c.pct ? `상한의 ${c.value}%` : num(c.value)} ${c.op === 'ge' ? '이상' : '이하'}`;
}
/** 조건식 한 줄 (4.2) */
function CondRow({ c, onChange, onDrop }: { c: Cond; onChange: (c: Cond) => void; onDrop: () => void }) {
  const g = state(), months = c.kind === 'date' ? Math.round(c.day / 30) : 0, setMonths = (n: number) => onChange({ kind: 'date', day: Math.max(0, n) * 30 });
  return <div class="cond">{c.kind === 'date' ? <><Step label="연도" value={g.startYear + Math.floor(months / 12)} min={g.startYear} onChange={(y) => setMonths((y - g.startYear) * 12 + months % 12)} /><span>년</span><Step label="월" value={months % 12 + 1} min={1} max={12} onChange={(m) => setMonths(Math.floor(months / 12) * 12 + m - 1)} /><span>월 1일 이후</span></>
    : <><ColonyPick label="조건을 볼 거점" value={c.colony} onPick={(id) => onChange({ ...c, colony: id })} /><select aria-label="조건의 자원" value={c.resource} onChange={(e) => onChange({ ...c, resource: e.currentTarget.value as ResourceId })}>{RESOURCES.map((x) => <option key={x.id} value={x.id}>{x.icon} {x.name}</option>)}</select>
      <Step label="조건의 양" value={c.value} max={c.pct ? 100 : 99999} onChange={(n) => onChange({ ...c, value: n })} /><Choice options={[[false, '양'], [true, '상한의 %']]} value={c.pct} onPick={(v) => onChange({ ...c, pct: v, value: v ? 50 : 500 })} /><Choice options={[['ge', '이상'], ['le', '이하']] as ['ge' | 'le', string][]} value={c.op} onPick={(v) => onChange({ ...c, op: v })} /></>}
    <button aria-label="조건 빼기" onClick={onDrop}>✕</button></div>;
}
/** 반복과 출발 조건 (4.2) */
function Repeat({ o, d, set }: { o: Order; d: TransportDraft; set: (o: Partial<Order>, x?: Partial<TransportDraft>) => void }) {
  const fixed = o.mode === 'fixed', once = isSimple(o), repeat = !fixed || o.times !== 1;
  const add = (kind: 'stock' | 'date') => newCond(kind, d.to);
  return <section><h3>반복과 조건</h3>
    {fixed ? <Row name="보낼 횟수"><span class="choices"><button class={o.times === 1 ? 'on' : ''} onClick={() => set({ times: 1 }, { round: false })}>한 번</button><button class={o.times > 1 ? 'on' : ''} onClick={() => set({ times: Math.max(2, o.times) }, { round: true })}>정한 횟수</button>{o.times > 1 && <Step label="보낼 횟수" value={o.times} min={2} onChange={(n) => set({ times: n })} />}<button class={!o.times ? 'on' : ''} onClick={() => set({ times: 0 }, { round: true })}>계속</button></span></Row>
      : <Row name="기준을 이룬 뒤"><Choice options={[[false, '끝냄'], [true, '계속 유지']]} value={o.keep} onPick={(v) => set({ keep: v })} /></Row>}
    {repeat && <Row name="다음 출발"><span class="choices"><button class={o.every === 'back' ? 'on' : ''} onClick={() => set({ every: 'back' })}>{'돌아오는 대로'}</button><button class={o.every === 'months' ? 'on' : ''} onClick={() => set({ every: 'months' })}>정한 간격마다</button>{o.every === 'months' && <><Step label="간격 (개월)" value={o.months} min={1} max={1200} onChange={(n) => set({ months: n })} /><span>개월</span></>}</span></Row>}
    <h4>출발 조건 <small>모두 맞아야 떠납니다</small></h4>
    {o.when.map((c, i) => <CondRow key={i} c={c} onChange={(x) => set({ when: o.when.map((y, k) => (k === i ? x : y)) })} onDrop={() => set({ when: o.when.filter((_, k) => k !== i) })} />)}
    <div class="buttons"><button disabled={o.when.length >= 3} onClick={() => set({ when: [...o.when, add('stock')] })}>+ 자원 조건</button><button disabled={o.when.length >= 3} onClick={() => set({ when: [...o.when, add('date')] })}>+ 날짜 조건</button></div>
    {repeat && <><h4>끝내는 조건</h4><Until o={o} to={d.to} set={set} /></>}
    {once && <p class="muted">한 번만 보내는 수송은 화물과 추진제를 시작할 때 모두 냅니다.</p>}</section>;
}
/** 수송 미션을 만드는 방법. 새 방법은 여기에 더한다 (13.16) */
type Way = 'plain' | 'multi';
const WAYS: [Way, string, string][] = [['plain', '일반 수송', '화물을 정해 한 번 또는 여러 번 보냅니다'], ['multi', '복수 자원 반복 보급', '자원마다 조건을 걸어 두고, 조건이 맞는 자원을 한 대에 하나씩 가득 채워 계속 보냅니다']];
const wayOf = (d: TransportDraft): Way => (d.order?.mode === 'multi' ? 'multi' : 'plain');
/** 탭을 오갈 때 앞 탭에서 적던 것 */
const kept = new Map<string, Pick<TransportDraft, 'cargo' | 'order' | 'round'>>();
function Ways({ d }: { d: TransportDraft }) {
  const now = wayOf(d), key = (w: Way) => `${w}|${d.from}|${d.to}`;
  const pick = (w: Way) => {
    if (w === now) return;
    kept.set(key(now), { cargo: d.cargo, order: d.order, round: d.round });
    haul.value = { ...d, ...(kept.get(key(w)) ?? { cargo: emptyCargo(), order: w === 'multi' ? { ...oneOrder(), mode: 'multi', times: 0, lanes: [] } : oneOrder(), round: w === 'multi' }) };
  };
  return <nav class="ways" role="tablist">{WAYS.map(([w, name, text]) => <button key={w} role="tab" aria-selected={w === now} class={w === now ? 'on' : ''} title={text} onClick={() => pick(w)}>{name}</button>)}<span class="muted">{WAYS.find((x) => x[0] === now)![2]}</span></nav>;
}
const both = signal({ above: 1000, below: 500 });
/** 복수 자원 반복 보급 (4.2): 고른 자원마다 출발지와 도착지의 기준 */
function Lanes({ d, set, room }: { d: TransportDraft; set: (o: Partial<Order>) => void; room: number }) {
  const g = state(), from = colonyOf(g, d.from), to = colonyOf(g, d.to), lanes = d.order!.lanes ?? [], coming = incoming(g, to.id), caps = reportOf(to).caps, own = reportOf(from).caps;
  const put = (id: ResourceId, x: Partial<Lane>) => set({ lanes: lanes.map((l) => (l.resource === id ? { ...l, ...x } : l)) });
  const flip = (id: ResourceId) => set({ turn: 0, lanes: lanes.some((l) => l.resource === id) ? lanes.filter((l) => l.resource !== id) : [...lanes, { resource: id, above: Math.round(Math.min(own[id], Math.ceil((reserveOf(g, from, id) + room * 2) / 100) * 100)), below: Math.round(Math.max(0, Math.min(500, caps[id] - room * keepOf(id)))) }] });
  const list = RESOURCES.filter((x) => from.stock[x.id] > 0.5 || to.stock[x.id] > 0.5 || lanes.some((l) => l.resource === x.id));
  return <section><h3>자원마다의 조건 <small>한 대에 한 자원만 {num(room)}칸 가득 · 위에서부터 고른 차례대로 번갈아 살핍니다</small></h3>
    <div class="line"><span>고른 자원 모두에</span><span>출발지</span><Step label="모두의 출발지 기준" value={both.value.above} max={99999} onChange={(above) => { both.value = { ...both.value, above }; }} /><span>이상, 도착지</span><Step label="모두의 도착지 기준" value={both.value.below} max={99999} onChange={(below) => { both.value = { ...both.value, below }; }} /><span>이하</span><button disabled={!lanes.length} onClick={() => set({ lanes: lanes.map((l) => ({ ...l, ...both.value })) })}>적용</button></div>
    <div class="scroll"><table class="lanes"><thead><tr><th></th><th>자원</th><th>{from.name}에 이상</th><th>{to.name}에 이하</th><th class="n">{from.name}</th><th class="n">{to.name}</th><th>지금</th></tr></thead><tbody>
      {list.map(({ id, icon, name }) => { const l = lanes.find((x) => x.resource === id), stop = l && laneMissing(g, from, to, l, room, coming[id] ?? 0), over = l ? l.below + room * keepOf(id) - caps[id] : 0; return <tr key={id} class={l ? 'on' : ''}><td><input type="checkbox" aria-label={`${name} 보내기`} checked={!!l} onChange={() => flip(id)} /></td><td><button class="plain" onClick={() => flip(id)}>{icon} {name}</button>{id === 'energy' && <small class="muted"> 절반만 도착</small>}</td>
        <td class="actions">{l ? <Step label={`${name} 출발지 기준`} value={l.above} max={99999} onChange={(above) => put(id, { above })} /> : '-'}</td><td class="actions">{l ? <Step label={`${name} 도착지 기준`} value={l.below} max={99999} onChange={(below) => put(id, { below })} /> : '-'}</td>
        <td class="n"><Holding c={from} id={id} /></td><td class="n"><Holding c={to} id={id} />{(coming[id] ?? 0) > 0.5 && <small class="muted"> 가는 중 {num(coming[id]!)}</small>}</td>
        <td class="why">{!l ? '' : stop ? <span class="muted">{stop.replace(`${name}: `, '')}</span> : <span class="pos">조건이 맞음</span>}{over > 0.5 && <div class="warn">도착지 상한 {num(caps[id])}을 최대 {num(over)} 넘어 버려질 수 있음</div>}</td></tr>; })}</tbody></table></div>
    <p class="muted">도착지의 양에는 이미 가고 있는 화물도 더해서 셉니다. 놀고 있는 배나 셔틀이 여럿이면 조건이 맞는 자원들을 함께 보내고, 하나뿐이면 돌아오는 대로 다음 자원을 보냅니다.</p>
    <h4>끝내는 조건</h4><Until o={d.order!} to={d.to} set={set} /></section>;
}
/** 반복을 끝내는 조건 */
function Until({ o, to, set }: { o: Order; to: number; set: (o: Partial<Order>) => void }) {
  return o.until ? <CondRow c={o.until} onChange={(x) => set({ until: x })} onDrop={() => set({ until: null })} /> : <div class="buttons"><button onClick={() => set({ until: { ...newCond('stock', to), op: 'ge' } as Cond })}>+ 자원이 차면 끝</button><button onClick={() => set({ until: newCond('date', to) })}>+ 날짜가 되면 끝</button></div>;
}
const newCond = (kind: 'stock' | 'date', to: number): Cond => (kind === 'date' ? { kind, day: (Math.floor(state().day / 30) + 1) * 30 } : { kind, colony: to, resource: 'metal', op: 'le', value: 500, pct: false });
function Transport() {
  rev.value;
  const g = state(), d = haul.value!, from = colonyOf(g, d.from), to = colonyOf(g, d.to), o = d.order ?? oneOrder(), fixed = o.mode === 'fixed', plan = planTransport(g, d), r = plan.route, ship = r.via === 'ship', q = plan.quote, problem = transportProblem(g, d), missing = problem ? [] : transportMissing(g, d), c = d.cargo;
  const set = (x: Partial<TransportDraft>) => { haul.value = { ...d, ...x }; }, cargo = (x: Partial<TransportDraft['cargo']>) => set({ cargo: { ...c, ...x } }), setOrder = (x: Partial<Order>, more: Partial<TransportDraft> = {}) => set({ order: { ...o, ...x }, ...more });
  const food = plan.food, empties = from.facilities.reduce((a, f) => a + (f.pods?.empty ?? 0), 0), coming = incoming(g, to.id), multi = o.mode === 'multi', room = ship ? q.ships[0] ? slotsOf(q.ships[0]) : RULES.cargoShip.tiers[0].slots : RULES.shuttle.capacity, next = fixed || multi ? null : wanted(g, from, to, o, Infinity);
  const free = (id: ResourceId) => Math.max(0, Math.floor(from.stock[id] - reserveOf(g, from, id) - (food[id] ?? 0) - (id === 'propellant' ? plan.propellant : id === 'energy' ? q.energy : 0)));
  const goods = (id: ResourceId, v: number) => { const list = { ...c.goods }; if (v > 0) list[id] = v; else delete list[id]; cargo({ goods: list }); }, level = (id: ResourceId, v: number | null) => { const list = { ...o.levels }; if (v === null) delete list[id]; else list[id] = v; setOrder({ levels: list }); };
  const order = () => {
    if (!act((x) => (d.edit ? replaceTransport(x, d) : orderTransport(x, d)))) return;
    // 예보에 뜬 만큼 실어 보냈으면 그 예보는 접어 둔다. 그래도 모자라면 다시 알린다
    for (const [k, a] of Object.entries(to.alerts)) if (a!.state === 'new' && (c.goods[k as ResourceId] ?? 0) >= a!.amount) a!.state = 'later';
    haul.value = null; closeDesign(); rev.value++;
  };
  const who = (name: string, k: 'people' | 'drones' | 'androids' | 'full' | 'empty', have: number, note: string) => <StepRow name={name} value={c[k]} onChange={(n) => cargo({ [k]: n })} note={c[k] > have ? <span class="warn">{note}</span> : note} />;
  const machines = (m: { active: number; stored: number }) => m.active + m.stored, caps = reportOf(to).caps, reset = (x: Partial<TransportDraft>) => { const a = x.from ?? d.from; set({ cargo: blankCargo(), ships: [], shuttles: Math.max(1, fleet(g, colonyOf(g, a).bodyId)), ...x }); };
  // 편도로 간 배가 도착지에서 다시 떠나는 데 드는 추진제 (4.2 돌아올 추진제 경고)
  const need = ship && !d.round && r.a && r.b && plan.slots ? quote(g, r, { slots: plan.slots, goods: plan.slots, people: 0, back: 0, round: true }, q.ghost ? [] : q.ships, 1).back - q.back : 0, stay = need > 0 && to.stock.propellant + (c.goods.propellant ?? 0) < need;
  const site = o.site === undefined ? null : lackOfSite(g, o.site);
  const show = (id: ResourceId) => site ? !!site[id] || !!next?.goods[id] : from.stock[id] > 0.5 || to.stock[id] > 0.5 || !!c.goods[id] || o.levels[id] !== undefined || !fixed;
  return <Frame title={d.edit ? '수송 미션 수정' : '수송 미션 설계'} sub={`${from.name} → ${to.name}`} problem={problem} missing={missing} onOrder={order} ok={d.edit ? '고친 내용으로 바꾸기' : '미션 만들기'} left={<><Ways d={d} />
    <section class="line"><span>출발</span><ColonyPick label="출발 거점" value={d.from} not={d.to} onPick={(id) => reset({ from: id })} /><span>→ 도착</span><ColonyPick label="도착 거점" value={d.to} not={d.from} onPick={(id) => reset({ to: id, cargo: c, order: { ...o, site: undefined } })} /><button onClick={() => reset({ from: d.to, to: d.from })}>⇄ 방향 바꾸기</button>{!ship && <><span>셔틀</span><Step label="셔틀" value={d.shuttles} min={1} max={Math.max(1, fleet(g, r.body))} onChange={(n) => set({ shuttles: n })} /><span>대{multi ? '까지 함께' : ''}</span></>}</section>
    {multi ? <Lanes d={d} set={setOrder} room={room} /> : <>{site && <section class="line"><b>🏗 거대 미션의 건설 사이트로 보내는 수송</b><span>사이트에 모자란 자재만 싣고, 미션이 끝날 때까지 단계마다 이어서 보냅니다.</span></section>}<section class="line"><span>화물의 양</span><Choice options={[['fixed', '정한 만큼'], ['fill', '도착지 채우기'], ['drain', '출발지 덜어 내기']] as [Order['mode'], string][]} value={o.mode} onPick={(mode) => setOrder({ mode, times: mode === 'fixed' ? 1 : 0, keep: false, levels: {}, site: undefined }, { round: mode !== 'fixed', cargo: mode === 'fixed' ? c : blankCargo() })} /><span>{fixed ? '' : o.mode === 'fill' ? '도착지의 자원이 기준 이상이 될 때까지 보냅니다' : '출발지의 자원이 기준 이하가 될 때까지 보냅니다'}</span></section>
    <div class="two haul"><section><h3>자원 <small>1칸에 1{fixed ? ' · 지금 가진 양보다 많이 적으면 모일 때까지 기다렸다가 떠납니다' : ''}</small></h3><div class="scroll"><table><thead><tr><th>자원</th><th>{fixed ? '실을 양' : site ? '건설 사이트' : '기준'}</th><th class="n">{from.name}</th><th class="n">{to.name}</th>{!fixed && <th class="n">다음에 보낼 양</th>}</tr></thead><tbody>
      {RESOURCES.filter((x) => show(x.id)).map(({ id, icon, name }) => <tr key={id}><td>{icon} {name}{id === 'energy' && <small class="muted"> 절반만 도착</small>}</td>
        {fixed ? <td class="actions"><button disabled={!c.goods[id]} onClick={() => goods(id, 0)}>0</button><Step label={`${name} 실을 양`} value={c.goods[id] ?? 0} onChange={(n) => goods(id, n)} /> <button title="보호량과 이동 중 먹을 몫을 남기고 모두" onClick={() => goods(id, free(id))}>모두</button></td>
          : site ? <td><b>{num(site[id] ?? 0)}</b> <small class="muted">모자람</small></td> : <td class="actions">{o.levels[id] === undefined ? <button onClick={() => level(id, Math.round(o.mode === 'fill' ? Math.min(caps[id], Math.max(500, to.stock[id])) : reserveOf(g, from, id)))}>기준 정하기</button> : <><Step label={`${name} 기준`} value={o.levels[id]!} max={Math.floor(o.mode === 'fill' ? caps[id] : reportOf(from).caps[id])} onChange={(n) => level(id, n)} /> <button onClick={() => level(id, null)}>끄기</button></>}</td>}
        <td class="n"><Holding c={from} id={id} /></td><td class="n"><Holding c={to} id={id} />{(coming[id] ?? 0) > 0.5 && <small class="muted"> 가는 중 {num(coming[id]!)}</small>}</td>{!fixed && <td class="n">{!site && o.levels[id] === undefined ? '-' : num(next!.goods[id] ?? 0)}</td>}</tr>)}</tbody></table></div></section>
      <div class="stack">{fixed && <section><h3>사람과 기계</h3>{who('사람 (100명)', 'people', from.people, `${from.people}단위 있음`)}{who('드론', 'drones', machines(from.drones), `${machines(from.drones)} 있음`)}{who('안드로이드', 'androids', machines(from.androids), `${machines(from.androids)} 있음`)}
        <h3>동면 포드 <small>100개가 1칸</small></h3>{who('찬 포드', 'full', sleepersOf(from), `${num(sleepersOf(from))} 있음`)}{who('빈 포드', 'empty', empties, `${num(empties)} 있음`)}<p class="muted">찬 포드를 옮기려면 도착지에 동면 보관소가 있어야 합니다.</p></section>}
        <Repeat o={o} d={d} set={setOrder} /></div></div></>}
    {multi && ship && <p class="muted">배를 여러 척 고르면 조건이 맞는 자원들을 함께 나릅니다.</p>}{ship && !!r.a && !!r.b && <ShipPick r={r} q={q} picked={d.ships ?? []} onPick={(ids) => set({ ships: ids })} />}
  </>} right={<><section><h3>요약</h3>{multi && <p class="muted">{ship ? `고른 배 ${q.ships.length}척` : `셔틀 ${d.shuttles}대`}가 한 번씩 모두 떠날 때의 값입니다. 추진제는 떠날 때마다 냅니다.</p>}<Row name={fixed || multi ? '화물' : '지금 보낼 화물'}><Cargo slots={plan.slots} trips={plan.trips} ship={ship} rows={slotRows(plan.load.goods, {}, { ...c, ...(fixed ? {} : blankCargo()) }, '')} /></Row><Row name="모두 도착">{ship ? <b>{days(plan.days)}</b> : <Arrive slots={plan.slots} shuttles={d.shuttles} bold />}</Row><Row name="추진제"><FuelTip r={r} q={q} slots={plan.slots} back={0} have={from.stock.propellant} /></Row>
      {ship && !multi && <Row name="돌아오는 추진제"><Choice options={[[false, '편도'], [true, '왕복']]} value={!!d.round} onPick={(v) => set({ round: v })} /></Row>}
      {r.way !== 'level' && !ship && <Row name="발사 효율"><Tip class="calc" body={() => { const rows: TraceRow[] = []; launchEfficiency(g, inSpace(from) ? to : from, rows); return <Trace title="가장 좋은 이착륙 타일의 발사 효율" rows={rows} total={times(plan.efficiency)} />; }}>{times(plan.efficiency)}</Tip></Row>}<ViaRows r={r} />{entries(food).map(([k, v]) => <Row key={k} name={`이동 중 ${resource[k].name}`}><Calc title={`이동 중 ${resource[k].name}`} rows={rationRows(c, k, ship && r.a && r.b ? voyageDays(g, 1, from.bodyId, r.body) + (r.a.shuttle ? RULES.shuttle.days : 0) + (r.b.shuttle ? RULES.shuttle.days : 0) : RULES.shuttle.days, 1, siteOf(g, from).env)} total={num(v)}>{num(v)}</Calc></Row>)}</section>
    <section class="check-list"><h3>확인할 것</h3>{stay && <><p class="warn">도착지에 추진제가 없어 이 배는 스스로 돌아올 수 없습니다. 빈 배로 돌아오는 데 드는 추진제: {num(need)}.</p>{fixed && <button onClick={() => goods('propellant', (c.goods.propellant ?? 0) + need)}>돌아올 추진제도 싣기</button>}</>}
      {entries(plan.over).map(([k, v]) => <p key={k} class="warn">{to.name}의 {resource[k].name} 저장 상한을 {num(v)} 넘습니다. 넘는 몫은 버려집니다. (지금 {num(to.stock[k])} + 화물 {num((c.goods[k] ?? 0) * keepOf(k))} − 상한 {num(caps[k])})</p>)}{!entries(plan.over).length && <p class="pos">{fixed ? '도착지 저장 상한을 넘지 않습니다.' : multi ? '조건이 맞는 자원이 없으면 배와 셔틀은 떠나지 않고 기다립니다. 기다리는 셔틀은 다른 미션이 쓸 수 있고, 배는 이 미션에 묶여 있습니다.' : site ? '사이트로 가는 화물은 저장 상한에 걸리지 않습니다.' : '도착지 저장 상한에 맞춰 보냅니다.'}</p>}{!!plan.load.goods.energy && <p>에너지는 충전하고 방전하는 동안 절반을 잃습니다. {num(plan.load.goods.energy)}을 실으면 {num(plan.load.goods.energy * keepOf('energy'))}만 도착합니다.</p>}{!fixed && !multi && o.keep && <p class="muted">기준에서 벗어날 때마다 다시 보냅니다. 미션을 취소하거나 끝내는 조건이 맞을 때까지 이어집니다.</p>}</section></>} />;
}
export const DesignWindow = () => (design.value === 'expedition' && draft.value ? <Expedition /> : design.value === 'transport' && haul.value ? <Transport /> : design.value === 'survey' && survey.value ? <SurveyDesign /> : null);
