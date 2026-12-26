import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect } from 'preact/hooks';
import { tileName, type TraceRow } from '../world';
import { RESOURCES, RULES, entries, facilityDef, resource } from '../sim/data';
import { colonyOf, reserveCost, reserveOf, sleepersOf, spareLabor } from '../sim/missions';
import { isShip, launchEfficiency, nameIn, siteOf, surfaceSite, tripParts } from '../sim/site';
import { arrivalDay, expeditionMissing, expeditionProblem, fleet, freeShuttles, goodsSlots, orderExpedition, orderTransport, partyLabor, planExpedition, planTransport, ration, sumAmounts, surfaceColony, transportMissing, transportProblem, type ExpeditionDraft, type Fuel, type TransportDraft } from '../sim/transport';
import { surfaceOf } from '../sim/world';
import { isSurveyed } from '../sim/explore';
import type { Shortfall } from '../sim/forecast';
import type { Amounts, Colony, ResourceId } from '../sim/types';
import { act, closeDesign, design, draft, foretell, goTo, haul, reportOf, rev, state, survey, tab } from '../app/store';
import { Calc, Row, Step, StepRow, Tip, Trace } from './bits';
import { hereTip } from './TopBar';
import { SurveyDesign } from './Survey';
import { amounts, dateText, num, signed, times } from './format';

const days = (n: number) => (Number.isFinite(n) ? `${num(n)}일` : '-');
type Rows = [ComponentChildren, ComponentChildren][];
/** 화물 칸 내역 */
const slotRows = (goods: Amounts, food: Amounts, who: { people: number; drones: number; androids: number; full?: number; empty?: number }, foodName: string): Rows => {
  const W = RULES.cargo, pods = (who.full ?? 0) + (who.empty ?? 0), g = goodsSlots(goods), f = goodsSlots(food);
  return ([[g, '자원 (1칸에 1)', num(g)], [who.people, `사람 ${who.people} × ${W.people}칸`, num(who.people * W.people)], [who.drones, `드론 ${who.drones} × ${W.drones}칸`, num(who.drones * W.drones)], [who.androids, `안드로이드 ${who.androids} × ${W.androids}칸`, num(who.androids * W.androids)],
    [pods, `포드 ${num(pods)} ÷ ${W.podsPerSlot}`, num(pods / W.podsPerSlot)], [f, foodName, num(f)]] as [number, string, string][]).filter(([n]) => n > 0).map(([, a, b]) => [a, b]);
};
function Cargo({ slots, rows }: { slots: number; rows: Rows }) {
  const n = Math.ceil(slots / RULES.shuttle.capacity - 1e-9);
  return <Calc title="화물" rows={[...rows, [`왕복 = ${num(slots)}칸 ÷ 셔틀 ${RULES.shuttle.capacity}칸`, `${n}회`]]} total={`${num(slots)}칸`}>{num(slots)}칸 (왕복 {n}회)</Calc>;
}
function Arrive({ slots, shuttles, bold }: { slots: number; shuttles: number; bold?: boolean }) {
  const S = RULES.shuttle, all = Math.max(1, Math.ceil(slots / S.capacity - 1e-9)), rounds = Math.ceil(all / shuttles), v = slots > 0 ? arrivalDay(slots, shuttles) : 0;
  return <Calc title="마지막 화물이 도착하는 날" rows={[[`왕복 ${all}회 ÷ 셔틀 ${shuttles}대`, `${rounds}번씩`], [`마지막 편도까지: (${rounds} × 2 − 1) × ${S.days}일`, days(v)]]} total={days(v)}>{bold ? <b>{days(v)}</b> : days(v)}</Calc>;
}
/** 추진제 내역: 셔틀 한 번의 올라가기와 내려가기 */
function FuelTip({ fuel, pad, total, have }: { fuel: Fuel[]; pad: Colony | null; total: number; have: number }) {
  const g = state(), S = RULES.shuttle, rows: Rows = [];
  for (const f of fuel) {
    const n = f.slots / S.capacity, full = Math.floor(n + 1e-9), rest = f.slots - full * S.capacity, one = tripParts(g, f.up, full ? S.capacity : rest, pad), load = Math.round(full ? S.capacity : rest);
    rows.push([<b>{f.label} {num(f.slots)}칸</b>, <b>{num(f.amount)}</b>],
      [`올라가기 (선체 ${one.hull}${f.up ? ` + 화물 ${load}` : ''}) × ${one.lift.toFixed(1)} km/s ÷ 효율 ${one.efficiency.toFixed(2)}`, one.ups.toFixed(1)],
      [`내려가기 (선체 ${one.hull}${f.up ? '' : ` + 화물 ${load}`}) × ${one.land.toFixed(1)} km/s`, one.downs.toFixed(1)]);
    if (full) rows.push([`가득 찬 왕복 ${one.total.toFixed(1)} × ${full}회`, num(one.total * full)]);
    if (full && rest > 1e-6) rows.push([`나머지 ${num(rest)}칸 왕복`, num(tripParts(g, f.up, rest, pad).total)]);
  }
  return <><Calc title="추진제" rows={rows} total={num(total)} note={`한 줄의 값 = 무게 × 속도 ÷ 분사 속도 ${S.exhaust} × 규모 계수 ${S.scale}`} class={have < total ? 'bad' : ''}>{num(total)}</Calc> / {num(have)}</>;
}
const rationRows = (who: { people: number; drones: number; androids: number }, id: ResourceId, span: number, ratio: number, env: number): Rows => {
  const list: [string, number, Amounts][] = [['사람', who.people, RULES.people.consume], ['드론', who.drones, RULES.drones.consume], ['안드로이드', who.androids, RULES.androids.consume]];
  const rows: Rows = list.filter(([, n, use]) => n && use[id]).map(([name, n, use]) => { const k = name === '사람' && id === 'goods' ? env : 1; return [`${name} ${n} × 월 ${num(use[id]! * k)}`, `${num(n * use[id]! * k)} / 월`]; });
  rows.push([`${num(span)}일 ÷ ${RULES.time.daysPerMonth}일`, `× ${(span / RULES.time.daysPerMonth).toFixed(2)}`]);
  if (ratio !== 1) rows.push(['소비 배율', `× ${ratio}`]);
  return rows;
};
const FreeShuttles = () => { const g = state(); return <Calc title="셔틀" rows={g.colonies.filter((c) => !c.abandoned).flatMap((c) => c.facilities.filter((f) => facilityDef(f.type).shuttles && (facilityDef(f.type).unique || !f.idle && !f.demolishing && !f.broken)).map((f) => [`${c.name} ${nameIn(c, f.type)}`, `+${facilityDef(f.type).shuttles}`] as [string, string]))} total={`${fleet(g)}대, 운항 중 ${fleet(g) - freeShuttles(g)}대`}>{freeShuttles(g)} / {fleet(g)}</Calc>; };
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
  const g = state(), land = surfaceColony(g), raw = draft.value!, d: ExpeditionDraft = raw.to === null && land ? { ...raw, to: land.id } : raw;
  const from = colonyOf(g, d.from), s = surfaceOf(g, g.bodyId), fresh = !land || !!land.abandoned, plan = planExpedition(g, d), problem = expeditionProblem(g, d), missing = problem ? [] : expeditionMissing(g, d, plan), spare = spareLabor(g, from);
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
  const more = () => { draft.value = d; closeDesign(); goTo('surface'); tab.value = 'map'; };
  const site = surfaceSite(s), ahead = (i: number) => goodsSlots(plan.supplies) + d.party.people * RULES.cargo.people + d.party.drones * RULES.cargo.drones + d.party.androids * RULES.cargo.androids + plan.items.slice(0, i + 1).reduce((a, x) => a + goodsSlots(x.cost), 0);
  const extra = (i: number) => (d.items[i].repair ? {} : reserveCost(g, null, d.items[i].tile, d.items[i].type)), unknown = d.items.filter((x) => !isSurveyed(g, g.bodyId, x.tile)).length, spareGround = d.items.reduce<Amounts>((a, _, i) => sumAmounts(a, extra(i)), {});
  const costOf = (i: number) => { const x = d.items[i], def = facilityDef(x.type), k = site.factor(x.tile, undefined, def), v = num(goodsSlots(plan.items[i].cost)); return <Calc title={`${def.name} 자재`} rows={entries(plan.items[i].cost).map(([r, n]) => [`${resource[r].name} ${num(def.cost[r]!)} × ${times(k).slice(1)}${x.repair ? ` × 복구 ${RULES.construction.repairCost}` : ''}`, num(n)])} total={v} note={entries(extra(i)).length ? `지반 여유분 포함 (${amounts(extra(i))}). 지상 조사를 하지 않은 칸이라 먼저 싣고, 남으면 돌려받습니다.` : undefined}>{v}</Calc>; };
  const doneOf = (i: number) => { const x = d.items[i], def = facilityDef(x.type), p = plan.items[i], base = def.days * (x.repair ? RULES.construction.repairTime : 1); return <Calc title={`${def.name} 완공`} rows={[['자재 도착', days(p.arrive)], ...(fresh && i ? [['거점 기지 완공 뒤 시작', days(plan.items[0].done)] as [string, string]] : []), [`관리력 ${def.crew}일 때 공사 기간`, days(base)], ['공사 인원', `${partyLabor(d.party)}단위`]]} total={days(p.done)} note="먼저 온 시설부터 인원을 나누고, 남는 인원은 위에서부터 3배까지 더 넣어 기간을 줄입니다.">{days(p.done)}</Calc>; };
  const order = () => { if (act((x) => orderExpedition(x, d))) { draft.value = null; closeDesign(); } };
  return <Frame title="건설 미션 설계" sub={fresh ? `${land ? '버려진 거점 재건' : '새 거점 열기'} · ${s.body.name}` : `${land!.name}에 짓기`} problem={problem} missing={missing} onOrder={order} ok="미션 만들기" left={<>
    <section class="line"><span>시작 거점</span><b>{from.name}</b><span>→ 건설 거점</span><b>{land?.name ?? `새 거점 (${s.body.name} 지표)`}</b><span>셔틀</span><Step label="셔틀" value={d.shuttles} min={1} max={Math.max(1, fleet(g))} onChange={(n) => set({ shuttles: n })} /><span>대</span><span>왕복 {plan.trips}회</span></section>
    <section class="items"><h3>지을 것 <small>위에서부터 싣고, 도착한 것부터 짓습니다</small></h3>
      <div class="scroll"><table><thead><tr><th></th><th>시설</th><th>타일</th><th class="n">자재</th><th class="n">자재 도착</th><th class="n">완공</th><th></th></tr></thead><tbody>
        {d.items.map((x, i) => { const def = facilityDef(x.type); return <tr key={x.tile}><td>{i + 1}</td><td>{def.icon} {def.name}{x.repair ? ' 복구' : ''}</td><td class="muted">{tileName(s, x.tile)}</td><td class="n">{costOf(i)}</td><td class="n"><Arrive slots={ahead(i)} shuttles={d.shuttles} /></td><td class="n">{doneOf(i)}</td>
          <td class="actions">{i >= lock && <><button aria-label="위로" disabled={i <= lock} onClick={() => move(i, -1)}>↑</button><button aria-label="아래로" disabled={i === d.items.length - 1} onClick={() => move(i, 1)}>↓</button><button aria-label="빼기" onClick={() => set({ items: d.items.filter((_, k) => k !== i) })}>✕</button></>}</td></tr>; })}</tbody></table></div>
      <button onClick={more}>+ 시설 더하기 (지도에서 고르기)</button></section>
    <div class="two"><section><h3>공사 인원 <small>먼저 도착해 끝까지 짓습니다</small></h3>
      <StepRow name="드론" value={d.party.drones} max={from.drones.active + from.drones.stored} onChange={(n) => party({ drones: n })} note={`남는 ${num(spare.drone)}`} />
      <StepRow name="안드로이드" value={d.party.androids} max={from.androids.active + from.androids.stored} onChange={(n) => party({ androids: n })} note={`남는 ${num(spare.android)}`} />
      <StepRow name="사람 (100명)" value={d.party.people} max={from.people} onChange={(n) => party({ people: n })} note={`남는 ${num(spare.human)}`} /></section>
      <section><h3>끝난 뒤</h3><Row name="인원"><Choice options={[[false, '남김'], [true, '돌아옴']]} value={d.partyBack} onPick={(v) => set({ partyBack: v })} /></Row>
        {fresh && <Row name="남은 물자"><Choice options={[[false, '두고 옴'], [true, '가져옴']]} value={d.goodsBack} onPick={(v) => set({ goodsBack: v })} /></Row>}
        <Row name="추진제">{d.partyBack || d.goodsBack ? '왕복' : '편도'}</Row></section></div>
    <section><h3>실을 물자 {fresh && <><small>소비 배율</small><Choice options={[[1, '100%'], [1.5, '150%'], [2, '200%']]} value={d.ration} onPick={(v) => set({ ration: v })} /></>}</h3>
      <table><thead><tr><th>자원</th><th class="n">건설</th><th class="n">이동·공사 중 소비</th><th class="n">합계</th><th class="n">{from.name} 비축</th><th class="n">보호량</th></tr></thead><tbody>
        {RESOURCES.filter((r) => (plan.cost[r.id] ?? 0) > 0).map(({ id, icon, name }) => <tr key={id}><td>{icon} {name}</td><td class="n">{num(built[id] ?? 0)}</td><td class="n">{plan.supplies[id] ? <Calc title={`${name} 소비`} rows={rationRows(d.party, id, fresh ? plan.days : RULES.shuttle.days, d.ration, site.env)} total={num(plan.supplies[id]!)}>{num(plan.supplies[id]!)}</Calc> : 0}</td><td class="n"><Calc title={`${name} 합계`} rows={[['건설', num(built[id] ?? 0)], ['이동·공사 중 소비', num(plan.supplies[id] ?? 0)]]} total={num(plan.cost[id]!)}><b>{num(plan.cost[id]!)}</b></Calc></td><td class={`n ${from.stock[id] - reserveOf(g, from, id) < plan.cost[id]! ? 'bad' : ''}`}>{num(from.stock[id])}</td><td class="n">{num(reserveOf(g, from, id))}</td></tr>)}</tbody></table></section>
  </>} right={<><section><h3>요약</h3><Row name="화물"><Cargo slots={plan.slots} rows={slotRows(built, plan.supplies, d.party, '이동·공사 중 소비')} /></Row><Row name="마지막 화물 도착"><Arrive slots={plan.slots} shuttles={d.shuttles} /></Row>{fresh && plan.items[0] && <Row name="거점 기지 완공"><b>{doneOf(0)}</b></Row>}<Row name="모두 완공"><Calc title="모두 완공" rows={d.items.map((x, i) => [facilityDef(x.type).name, days(plan.items[i].done)])} total={days(plan.days)} note="가장 늦게 끝나는 시설의 완공일입니다."><b>{days(plan.days)}</b></Calc></Row>
    <Row name="추진제"><FuelTip fuel={plan.fuel} pad={land ?? null} total={plan.propellant} have={from.stock.propellant} /></Row><Row name="놀고 있는 셔틀"><FreeShuttles /></Row></section>
    <section class="check-list"><h3>확인할 것</h3>{unknown > 0 && <p class="warn">{unknown}칸은 지상 조사를 하지 않아 산출과 공사 기간이 예상과 다를 수 있습니다.{entries(spareGround).length ? ` 지반 여유분: ${amounts(spareGround)} (남으면 돌려받음)` : ''}</p>}{fresh && !d.items.some((x) => facilityDef(x.type).category === '에너지') && <p class="warn">발전 시설이 없습니다. 거점 기지는 에너지를 조금만 냅니다.</p>}
      {!ready ? <p class="muted">바로 시작할 수 있을 때 완공 뒤 {RULES.forecast.designMonths}개월을 미리 계산합니다.</p> : !list ? <p class="muted">완공 뒤를 계산하는 중입니다.</p> : list.length ? <>{list.map((x) => <p key={x.resource} class="warn">{resource[x.resource].name}: {dateText(g, x.day)}에 바닥날 것으로 예상됩니다.</p>)}<p class="muted">시작하면 부족 예보에서 보충을 보낼지 고를 수 있습니다.</p></> : <p class="pos">완공 뒤 {RULES.forecast.designMonths}개월 안에 바닥날 자원이 없습니다.</p>}</section></>} />;
}
/** 거점에 있는 양과 다음 달 증감. 상한에 닿으면 파랑 */
function Holding({ c, id }: { c: Colony; id: ResourceId }) {
  const r = reportOf(c), net = r.after[id] - c.stock[id];
  return <Tip body={() => hereTip(id, c)}><b class={c.stock[id] >= r.caps[id] - 0.5 ? 'full' : ''}>{num(c.stock[id])}</b> <small class={`net ${net < -0.05 ? 'neg' : net > 0.05 ? 'pos' : 'muted'}`}>{signed(net)}</small></Tip>;
}
function Transport() {
  rev.value;
  const g = state(), d = haul.value!, from = colonyOf(g, d.from), to = colonyOf(g, d.to), plan = planTransport(g, d), problem = transportProblem(g, d), missing = problem ? [] : transportMissing(g, d), c = d.cargo;
  const set = (x: Partial<TransportDraft>) => { haul.value = { ...d, ...x }; }, cargo = (x: Partial<TransportDraft['cargo']>) => set({ cargo: { ...c, ...x } });
  const food = ration(c, RULES.shuttle.days, 1, siteOf(g, from).env), empties = from.facilities.reduce((a, f) => a + (f.pods?.empty ?? 0), 0);
  const free = (id: ResourceId) => Math.max(0, Math.floor(from.stock[id] - reserveOf(g, from, id) - (food[id] ?? 0) - (id === 'propellant' ? plan.propellant : 0)));
  const goods = (id: ResourceId, v: number) => { const next = { ...c.goods }; if (v > 0) next[id] = v; else delete next[id]; cargo({ goods: next }); };
  const order = () => {
    if (!act((x) => orderTransport(x, d))) return;
    // 예보에 뜬 만큼 실어 보냈으면 그 예보는 접어 둔다. 그래도 모자라면 다시 알린다
    for (const [r, a] of Object.entries(to.alerts)) if (a!.state === 'new' && (c.goods[r as ResourceId] ?? 0) >= a!.amount) a!.state = 'later';
    haul.value = null; closeDesign(); rev.value++;
  };
  const who = (name: string, k: 'people' | 'drones' | 'androids' | 'full' | 'empty', max: number, note: string) => <StepRow name={name} value={c[k]} max={max} onChange={(n) => cargo({ [k]: n })} note={note} />;
  const machines = (m: { active: number; stored: number }) => m.active + m.stored;
  return <Frame title="수송 미션 설계" sub={`${from.name} → ${to.name}`} problem={problem} missing={missing} onOrder={order} ok="미션 만들기" left={<>
    <section class="line"><span>출발</span><b>{from.name}</b><span>→ 도착</span><b>{to.name}</b><button onClick={() => { haul.value = { ...d, from: d.to, to: d.from, cargo: { goods: {}, people: 0, drones: 0, androids: 0, full: 0, empty: 0 } }; }}>⇄ 방향 바꾸기</button><span>셔틀</span><Step label="셔틀" value={d.shuttles} min={1} max={Math.max(1, fleet(g))} onChange={(n) => set({ shuttles: n })} /><span>대</span></section>
    <div class="two haul"><section><h3>자원 <small>1칸에 1</small></h3><div class="scroll"><table><thead><tr><th>자원</th><th>실을 양</th><th class="n">{from.name}</th><th class="n">{to.name}</th></tr></thead><tbody>
      {RESOURCES.filter((r) => r.id !== 'energy' && (from.stock[r.id] > 0.5 || to.stock[r.id] > 0.5 || c.goods[r.id])).map(({ id, icon, name }) => <tr key={id}><td>{icon} {name}</td><td class="actions"><button disabled={!c.goods[id]} onClick={() => goods(id, 0)}>0</button><Step label={`${name} 실을 양`} value={c.goods[id] ?? 0} max={Math.floor(from.stock[id])} onChange={(n) => goods(id, n)} /> <button title="보호량과 이동 중 먹을 몫을 남기고 모두" onClick={() => goods(id, free(id))}>모두</button></td><td class="n"><Holding c={from} id={id} /></td><td class="n"><Holding c={to} id={id} /></td></tr>)}</tbody></table></div></section>
      <section><h3>사람과 기계</h3>{who('사람 (100명)', 'people', from.people, `${from.people}단위 있음`)}{who('드론', 'drones', machines(from.drones), `${machines(from.drones)} 있음`)}{who('안드로이드', 'androids', machines(from.androids), `${machines(from.androids)} 있음`)}
        <h3>동면 포드 <small>100개가 1칸</small></h3>{who('찬 포드', 'full', sleepersOf(from), `${num(sleepersOf(from))} 있음`)}{who('빈 포드', 'empty', empties, `${num(empties)} 있음`)}<p class="muted">찬 포드를 옮기려면 도착지에 동면 보관소가 있어야 합니다.</p></section></div>
  </>} right={<><section><h3>요약</h3><Row name="화물"><Cargo slots={plan.slots} rows={slotRows(c.goods, food, c, '이동 중 먹을 몫')} /></Row><Row name="모두 도착"><Arrive slots={plan.slots} shuttles={d.shuttles} bold /></Row><Row name="추진제"><FuelTip fuel={[{ label: `${from.name}에서 보내는 화물`, up: isShip(to), slots: plan.slots, amount: plan.propellant }]} pad={isShip(to) ? from : to} total={plan.propellant} have={from.stock.propellant} /></Row>
      <Row name="발사 효율"><Tip class="calc" body={() => { const rows: TraceRow[] = []; launchEfficiency(g, isShip(to) ? from : to, rows); return <Trace title="가장 좋은 이착륙 타일의 발사 효율" rows={rows} total={times(plan.efficiency)} />; }}>{times(plan.efficiency)}</Tip></Row><Row name="놀고 있는 셔틀"><FreeShuttles /></Row>{entries(food).map(([r, v]) => <Row key={r} name={`이동 중 ${resource[r].name}`}><Calc title={`이동 중 ${resource[r].name}`} rows={rationRows(c, r, RULES.shuttle.days, 1, siteOf(g, from).env)} total={num(v)}>{num(v)}</Calc></Row>)}</section>
    <section class="check-list"><h3>확인할 것</h3>{entries(plan.over).map(([r, v]) => <p key={r} class="warn">{to.name}의 {resource[r].name} 저장 상한을 {num(v)} 넘습니다. 넘는 몫은 버려집니다. (지금 {num(to.stock[r])} + 화물 {num(c.goods[r] ?? 0)} − 상한 {num(reportOf(to).caps[r])})</p>)}{!entries(plan.over).length && <p class="pos">도착지 저장 상한을 넘지 않습니다.</p>}</section></>} />;
}
export const DesignWindow = () => (design.value === 'expedition' && draft.value ? <Expedition /> : design.value === 'transport' && haul.value ? <Transport /> : design.value === 'survey' && survey.value ? <SurveyDesign /> : null);
