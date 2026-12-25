import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect } from 'preact/hooks';
import { tileName } from '../world/generator.js';
import { RESOURCES, RULES, entries, facilityDef, resource } from '../sim/data';
import { colonyOf, reserveOf, sleepersOf, spareLabor } from '../sim/missions';
import { isShip, siteOf } from '../sim/site';
import { expeditionMissing, expeditionProblem, fleet, freeShuttles, orderExpedition, orderTransport, planExpedition, planTransport, ration, surfaceColony, transportMissing, transportProblem, type ExpeditionDraft, type TransportDraft } from '../sim/transport';
import { surfaceOf } from '../sim/world';
import type { Shortfall } from '../sim/forecast';
import type { Amounts, ResourceId } from '../sim/types';
import { act, buildMode, closeDesign, design, draft, foretell, haul, place, rev, state, tab } from '../app/store';
import { Row } from './bits';
import { dateText, num } from './format';

const days = (n: number) => (Number.isFinite(n) ? `${num(n)}일` : '-');
function Step({ value, max, onChange, by = 1, unit = '', label }: { value: number; max: number; onChange: (n: number) => void; by?: number; unit?: string; label: string }) {
  const set = (n: number) => onChange(Math.max(0, Math.min(max, Math.round(n))));
  return <span class="step"><button aria-label={`${label} 줄이기`} disabled={value <= 0} onClick={() => set(value - by)}>−</button><input type="number" min={0} aria-label={label} value={value} onChange={(e) => set(Number(e.currentTarget.value) || 0)} /><button aria-label={`${label} 늘리기`} disabled={value >= max} onClick={() => set(value + by)}>+</button>{unit}</span>;
}
function Choice<T>({ options, value, onPick }: { options: [T, string][]; value: T; onPick: (v: T) => void }) {
  return <span class="choices">{options.map(([v, n]) => <button key={n} class={v === value ? 'on' : ''} onClick={() => onPick(v)}>{n}</button>)}</span>;
}
function Frame({ title, sub, left, right, problem, missing, onOrder, ok }: { title: string; sub: string; left: ComponentChildren; right: ComponentChildren; problem: string | null; missing: string[]; onOrder: () => void; ok: string }) {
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
  const from = colonyOf(g, d.from), s = surfaceOf(g.world, g.bodyId), fresh = !land || !!land.abandoned, plan = planExpedition(g, d), problem = expeditionProblem(g, d), missing = problem ? [] : expeditionMissing(g, d, plan), spare = spareLabor(g, from);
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
  const more = () => { draft.value = d; closeDesign(); place.value = 'surface'; tab.value = 'map'; buildMode.value = true; };
  const order = () => { if (act((x) => orderExpedition(x, d))) { draft.value = null; closeDesign(); } };
  return <Frame title="건설 미션 설계" sub={fresh ? `${land ? '버려진 거점 재건' : '새 거점 열기'} · ${s.body.name}` : `${land!.name}에 짓기`} problem={problem} missing={missing} onOrder={order} ok="미션 만들기" left={<>
    <section class="line"><span>시작 거점</span><b>{from.name}</b><span>→ 건설 거점</span><b>{land?.name ?? `새 거점 (${s.body.name} 지표)`}</b><span>셔틀</span><Step label="셔틀" value={d.shuttles} max={Math.max(1, fleet(g))} onChange={(n) => set({ shuttles: Math.max(1, n) })} unit="대" /><span>왕복 {plan.trips}회</span></section>
    <section class="items"><h3>지을 것 <small>위에서부터 싣고, 도착한 것부터 짓습니다</small></h3>
      <div class="scroll"><table><thead><tr><th></th><th>시설</th><th>타일</th><th class="n">자재</th><th class="n">자재 도착</th><th class="n">완공</th><th></th></tr></thead><tbody>
        {d.items.map((x, i) => { const def = facilityDef(x.type), p = plan.items[i]; return <tr key={x.tile}><td>{i + 1}</td><td>{def.icon} {def.name}{x.repair ? ' 복구' : ''}</td><td class="muted">{tileName(s, x.tile)}</td><td class="n">{num(entries(p.cost).reduce((a, [, v]) => a + v, 0))}</td><td class="n">{days(p.arrive)}</td><td class="n">{days(p.done)}</td>
          <td class="actions">{i >= lock && <><button aria-label="위로" disabled={i <= lock} onClick={() => move(i, -1)}>↑</button><button aria-label="아래로" disabled={i === d.items.length - 1} onClick={() => move(i, 1)}>↓</button><button aria-label="빼기" onClick={() => set({ items: d.items.filter((_, k) => k !== i) })}>✕</button></>}</td></tr>; })}</tbody></table></div>
      <button onClick={more}>+ 시설 더하기 (지도에서 고르기)</button></section>
    <div class="two"><section><h3>공사 인원 <small>먼저 도착해 끝까지 짓습니다</small></h3>
      <Row name="드론"><Step label="드론" value={d.party.drones} max={from.drones.active + from.drones.stored} onChange={(n) => party({ drones: n })} /> <small class="muted">남는 {num(spare.drone)}</small></Row>
      <Row name="안드로이드"><Step label="안드로이드" value={d.party.androids} max={from.androids.active + from.androids.stored} onChange={(n) => party({ androids: n })} /> <small class="muted">남는 {num(spare.android)}</small></Row>
      <Row name="사람 (100명)"><Step label="사람" value={d.party.people} max={from.people} onChange={(n) => party({ people: n })} /> <small class="muted">남는 {num(spare.human)}</small></Row></section>
      <section><h3>끝난 뒤</h3><Row name="인원"><Choice options={[[false, '남김'], [true, '돌아옴']]} value={d.partyBack} onPick={(v) => set({ partyBack: v })} /></Row>
        {fresh && <Row name="남은 물자"><Choice options={[[false, '두고 옴'], [true, '가져옴']]} value={d.goodsBack} onPick={(v) => set({ goodsBack: v })} /></Row>}
        <Row name="추진제">{d.partyBack || d.goodsBack ? '왕복' : '편도'}</Row></section></div>
    <section><h3>실을 물자 {fresh && <><small>소비 배율</small><Choice options={[[1, '100%'], [1.5, '150%'], [2, '200%']]} value={d.ration} onPick={(v) => set({ ration: v })} /></>}</h3>
      <table><thead><tr><th>자원</th><th class="n">건설</th><th class="n">이동·공사 중 소비</th><th class="n">합계</th><th class="n">{from.name} 비축</th><th class="n">보호량</th></tr></thead><tbody>
        {RESOURCES.filter((r) => (plan.cost[r.id] ?? 0) > 0).map(({ id, icon, name }) => <tr key={id}><td>{icon} {name}</td><td class="n">{num(built[id] ?? 0)}</td><td class="n">{num(plan.supplies[id] ?? 0)}</td><td class="n"><b>{num(plan.cost[id]!)}</b></td><td class={`n ${from.stock[id] - reserveOf(g, from, id) < plan.cost[id]! ? 'bad' : ''}`}>{num(from.stock[id])}</td><td class="n">{num(reserveOf(g, from, id))}</td></tr>)}</tbody></table></section>
  </>} right={<><section><h3>요약</h3><Row name="화물">{num(plan.slots)}칸 (왕복 {plan.trips}회)</Row><Row name="마지막 화물 도착">{days(plan.lastArrival)}</Row>{fresh && plan.items[0] && <Row name="거점 기지 완공"><b>{days(plan.items[0].done)}</b></Row>}<Row name="모두 완공"><b>{days(plan.days)}</b></Row>
    <Row name="추진제"><span class={from.stock.propellant < plan.propellant ? 'bad' : ''}>{num(plan.propellant)}</span> / {num(from.stock.propellant)}</Row><Row name="놀고 있는 셔틀">{freeShuttles(g)} / {fleet(g)}</Row></section>
    <section class="check-list"><h3>확인할 것</h3>{fresh && !d.items.some((x) => facilityDef(x.type).category === '에너지') && <p class="warn">발전 시설이 없습니다. 거점 기지는 에너지를 조금만 냅니다.</p>}
      {!ready ? <p class="muted">바로 시작할 수 있을 때 완공 뒤 {RULES.forecast.designMonths}개월을 미리 계산합니다.</p> : !list ? <p class="muted">완공 뒤를 계산하는 중입니다.</p> : list.length ? <>{list.map((x) => <p key={x.resource} class="warn">{resource[x.resource].name}: {dateText(g, x.day)}에 바닥날 것으로 예상됩니다.</p>)}<p class="muted">시작하면 부족 예보에서 보충을 보낼지 고를 수 있습니다.</p></> : <p class="pos">완공 뒤 {RULES.forecast.designMonths}개월 안에 바닥날 자원이 없습니다.</p>}</section></>} />;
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
  const who = (name: string, k: 'people' | 'drones' | 'androids' | 'full' | 'empty', max: number, note: string, by = 1) => <Row name={name}><Step label={name} value={c[k]} max={Math.max(max, c[k])} by={by} onChange={(n) => cargo({ [k]: n })} /> <small class="muted">{note}</small></Row>;
  const machines = (m: { active: number; stored: number }) => m.active + m.stored;
  return <Frame title="수송 미션 설계" sub={`${from.name} → ${to.name}`} problem={problem} missing={missing} onOrder={order} ok="미션 만들기" left={<>
    <section class="line"><span>출발</span><b>{from.name}</b><span>→ 도착</span><b>{to.name}</b><button onClick={() => { haul.value = { ...d, from: d.to, to: d.from, cargo: { goods: {}, people: 0, drones: 0, androids: 0, full: 0, empty: 0 } }; }}>⇄ 방향 바꾸기</button><span>셔틀</span><Step label="셔틀" value={d.shuttles} max={Math.max(1, fleet(g))} onChange={(n) => set({ shuttles: Math.max(1, n) })} unit="대" /></section>
    <div class="two haul"><section><h3>자원 <small>1칸에 1</small></h3><div class="scroll"><table><thead><tr><th>자원</th><th class="n">실을 양</th><th></th><th class="n">{from.name}</th><th class="n">{to.name}</th></tr></thead><tbody>
      {RESOURCES.filter((r) => r.id !== 'energy' && (from.stock[r.id] > 0.5 || to.stock[r.id] > 0.5 || c.goods[r.id])).map(({ id, icon, name }) => <tr key={id}><td>{icon} {name}</td><td class="n"><input class="reserve" type="number" min={0} step={50} aria-label={`${name} 실을 양`} value={c.goods[id] ?? 0} onChange={(e) => goods(id, Math.max(0, Math.floor(Number(e.currentTarget.value) || 0)))} /></td>
        <td class="actions"><button onClick={() => goods(id, (c.goods[id] ?? 0) + 100)}>+100</button><button title="보호량과 이동 중 먹을 몫을 남기고 모두" onClick={() => goods(id, free(id))}>모두</button><button disabled={!c.goods[id]} onClick={() => goods(id, 0)}>0</button></td><td class={`n ${from.stock[id] < (c.goods[id] ?? 0) ? 'bad' : ''}`}>{num(from.stock[id])}</td><td class="n">{num(to.stock[id])}</td></tr>)}</tbody></table></div></section>
      <section><h3>사람과 기계</h3>{who('사람 (100명)', 'people', from.people, `${from.people}단위 있음`)}{who('드론', 'drones', machines(from.drones), `${machines(from.drones)} 있음`)}{who('안드로이드', 'androids', machines(from.androids), `${machines(from.androids)} 있음`)}
        <h3>동면 포드 <small>100개가 1칸</small></h3>{who('찬 포드', 'full', sleepersOf(from), `${num(sleepersOf(from))} 있음`, 100)}{who('빈 포드', 'empty', empties, `${num(empties)} 있음`, 100)}<p class="muted">찬 포드를 옮기려면 도착지에 동면 보관소가 있어야 합니다.</p></section></div>
  </>} right={<><section><h3>요약</h3><Row name="화물">{num(plan.slots)}칸 (왕복 {plan.trips}회)</Row><Row name="모두 도착"><b>{days(plan.days)}</b></Row><Row name="추진제"><span class={from.stock.propellant < plan.propellant ? 'bad' : ''}>{num(plan.propellant)}</span> / {num(from.stock.propellant)}</Row>
      <Row name={isShip(to) ? '발사 효율' : '착륙 효율'}>×{plan.efficiency.toFixed(2)}</Row><Row name="놀고 있는 셔틀">{freeShuttles(g)} / {fleet(g)}</Row>{entries(food).map(([r, v]) => <Row key={r} name={`이동 중 ${resource[r].name}`}>{num(v)}</Row>)}</section>
    <section class="check-list"><h3>확인할 것</h3>{entries(plan.over).map(([r, v]) => <p key={r} class="warn">{to.name}의 {resource[r].name} 저장 상한을 {num(v)} 넘습니다. 넘는 몫은 버려집니다.</p>)}{!entries(plan.over).length && <p class="pos">도착지 저장 상한을 넘지 않습니다.</p>}</section></>} />;
}
export const DesignWindow = () => (design.value === 'expedition' && draft.value ? <Expedition /> : design.value === 'transport' && haul.value ? <Transport /> : null);
