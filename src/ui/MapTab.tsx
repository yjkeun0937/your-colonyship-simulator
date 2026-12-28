import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { METRICS, calc, distances, featureName, tileName, FEATURES, type Surface, type TraceRow } from '../world';
import { FACILITIES, RULES, defOf, entries, facilityDef, resource, techFor, topTier } from '../sim/data';
import { mendPlan, orderMend, frameProblem, orderFrame, buildDays, buildMissing, demolishRefund, dismantleRefund, facilityBusy, orderBuild, orderDemolish, orderDismantle, orderMove, orderRepair, orderUpgrade, keepsRunning, upgradeCost, upgradeDays, reserveCost, reserveOf, scrapPods, setIdle, spareLabor, tileProblem, tileTaken } from '../sim/missions';
import { QUAKES, guardAt } from '../sim/events';
import { FIELD_NAME, factorRows, fieldOf } from '../sim/effects';
import { has, openTier, tierProblem } from '../sim/research';
import { recommendSite } from '../sim/state';
import { defAt, costAt, costFactor, framePlan, inSpace, isShip, nameIn, edgeAt, spinAt, shipCells, shipSteps, siteOf, surfaceSite, type Site } from '../sim/site';
import { surfaceOf } from '../sim/world';
import { ANOMALY, anomaliesOf, bodyOf, howFor, isSurveyed, rangeOf, surveyedTiles } from '../sim/explore';
import { placeSite, sumAmounts, surfaceColony } from '../sim/transport';
import { driverOf } from '../sim/ships';
import { ColonyPick } from './Design';
import { NewShipButton } from './Ships';
import { RangeText, seenRange } from './Body';
import { SystemView } from './SystemView';
import { crewSize, laborRoom } from '../sim/labor';
import type { Amounts, Colony, Facility, FacilityDef } from '../sim/types';
import { act, clearPick, colony, colonyById, dialog, draft, heatmap, hereColony, invest, liveHere, mapBody, moving, nearest, newDraft, openDesign, openSurvey, openTransport, pickedFacility, pickedTile, place as where, report, reportOf, rev, shipColony, showAll, showBody, spaceId, state } from '../app/store';
import { Calc, Costs, Row, Tip, Trace, hideTip, showTip } from './bits';
import { CATEGORY, GROUPS, groupOf } from './marks';
import { FEATURE_DOT, Legend, MapView, SIGN_COLOR } from './MapView';
import { SwarmPad, openLate } from './Mega';
import { linkRoom, linkUsed } from '../sim/beam';
import { InvestButtons, MissionInfo, missionAt, worksOf } from './Mission';
import { CELL, ShipView, spaceCells } from './ShipView';
import { effectsOf } from './effects';
import { linkRows, liveRows, roomRows, spareRows, useRows } from './traces';
import { ONCE, twinsOf, type Planned } from '../sim/once';
import { GRADE, amounts, costTone, crewText, exact, gainTone, num, pct, signed, signedInt, times } from './format';

const HEATS = ['terrain', 'solar', 'wind', 'farm', 'water', 'ore', 'rare', 'volatile', 'fission', 'build', 'temp'];
const query = signal('');
const placed = signal<{ type: string; ids: number[] } | null>(null);
/** 이 자리에 거점이 있어도 다른 거점의 자재로 지을 묶음에 담는다 */
const remote = signal(false);
/** 묶음을 시작할 때 자재를 낼 거점. 비우면 가장 가까운 거점 */
const supplier = signal<number | null>(null);

/** 자원 말고 그 시설이 그 티어에서 하는 일 */
const Effects = ({ d, tier, space }: { d: FacilityDef; tier: number; space?: boolean }) => <>{effectsOf(d, tier, space).map(([n, v]) => <Row key={n} name={n}><b class="pos">{v}</b></Row>)}</>;
const RANGE = { hub: '이 천체계', system: '이 항성계', colony: '이 거점' };
/** 겹쳐도 소용없는 시설이 이미 있을 때의 경고 (13.17) */
export function TwinNote({ type, tier, body, c, items }: { type: string; tier: number; body: string; c: Colony | null; items?: Planned[] }) {
  const list = twinsOf(state(), type, body, c, items), top = list[0];
  if (!top) return null;
  const name = nameIn(top.colony, { type, tier: top.tier }), T = topTier(type) > 1;
  return <p class="warn twin">⚠ {RANGE[ONCE[type]]}에 이미 {name}{T ? ` T${top.tier}` : ''}가 있습니다 ({top.colony ? `${top.colony.name}, ` : ''}{top.now}{list.length > 1 ? `, 모두 ${list.length}개` : ''}). 여러 개 지어도 겹치지 않고 가장 높은 티어의 효과만 납니다. {tier > top.tier ? '새로 짓지 않고 있는 시설의 티어를 올려도 효과가 같습니다.' : '새로 지어도 효과가 늘지 않습니다.'}</p>;
}
export function facilityTip(def: FacilityDef, c: Colony | null = null, tier = 1, space = c ? inSpace(c) : undefined) {
  const d = c ? defAt(def, bodyOf(state(), c.bodyId)) : def;
  const locked = techFor(d.id, tier), lack = locked && !has(state(), locked.id) ? locked : null;
  const mark = (k: string) => (d.provisional.includes(k) ? <em> 가안</em> : null);
  const inputs = entries(d.inputs).map(([r, v]) => `${resource[r].name} ${exact(v)}${d.raw.includes(r) ? '' : ' (유지비)'}`).join(', ');
  return <div class="trace wide"><b>{d.icon} {nameIn(c, { type: d.id, tier })}{topTier(d.id) > 1 ? ` · T${tier}` : ''}</b>{d.desc && <p>{d.desc}</p>}{lack && <p class="warn">🔒 필요한 연구: {FIELD_NAME[lack.field]} 단계 {lack.stage} · {lack.name}</p>}
    <Row name={<>건설 비용{mark('cost')}</>}>{amounts(d.cost)}</Row>
    {inputs && <Row name={<>매달 입력{mark('inputs')}</>}>{inputs}</Row>}
    {d.heatInput && <Row name="매달 입력">폐열 {exact(d.heatInput)}</Row>}
    {entries(d.outputs).length > 0 && <Row name={<>매달 산출{mark('outputs')}</>}>{entries(d.outputs).map(([r, v]) => `${resource[r].name} ${exact(v)}`).join(', ')}</Row>}
    {(d.housing || d.comfort) && <Row name="거주 / 편의">{exact(d.housing ?? 0)} / {exact(d.comfort ?? 0)}</Row>}
    {d.capture && !entries(d.outputs).length && <Row name={<>매달 산출{mark('capture')}</>}>소행성의 자원 {num(d.capture)}</Row>}
    <Effects d={d} tier={tier} space={space} />
    <Row name="관리력">{d.grade === 'auto' ? '필요 없음' : `1 (${GRADE[d.grade]})`}</Row>
    <Row name={<>기준 공사 기간{mark('days')}</>}>{num(d.days)}일</Row></div>;
}
export function choose(type: string) {
  if (pickedFacility.value === type) { clearPick(); return; }
  pickedFacility.value = type; tierPick.value = null;
  placed.value = null;
  moving.value = null;
}
const group = signal(GROUPS[0].name);
/** 지을 티어. 고르지 않았으면 지금 열린 가장 높은 티어다. 시설을 고를 때마다 되돌린다 */
const tierPick = signal<number | null>(null);
const tierOf = (type: string) => { const open = openTier(state(), type, where.value === 'space'); return Math.min(tierPick.value ?? open, open) || 1; };
/** 건설 패널: 위에 고른 시설의 건설 정보, 그 아래에 찾기와 분류별 시설 (13.17) */
function BuildPanel({ site, c, children }: { site: Site; c: Colony | null; children: ComponentChildren }) {
  const text = query.value.trim(), ship = !site.surface, open = (id: string) => openTier(state(), id, ship), name = (id: string) => nameIn(ship ? { kind: 'orbit' } : null, { type: id, tier: open(id) || 1 }), usable = (d: FacilityDef) => (ship ? !!d.space && !(c && isShip(c) ? d.place === 'gas' : d.place === 'gas' && site.body.type !== 'gas') : d.place !== 'ship' && landCheck(site.surface!, d));
  const list = FACILITIES.filter((d) => !d.unique && !d.mega && (text ? name(d.id).includes(text) : groupOf(d.category) === group.value) && (usable(d) || showAll.value && (ship || d.place !== 'ship' && d.place !== 'space')));
  return <aside class="palette"><div class="plan-area">{children}</div>
    <div class="search"><input placeholder="시설 찾기" aria-label="시설 찾기" value={query.value} onInput={(e) => { query.value = e.currentTarget.value; }} />{query.value && <button aria-label="찾기 지우기" onClick={() => { query.value = ''; }}>✕</button>}</div>
    <div class="groups" role="tablist">{GROUPS.map(({ name: g, of }) => <button key={g} role="tab" aria-selected={!text && group.value === g} class={!text && group.value === g ? 'on' : ''} style={{ '--c': CATEGORY[of[of.length - 1]] }} onClick={() => { group.value = g; query.value = ''; }}>{g}</button>)}</div>
    <div class="grid">{list.map((d) => <Tip key={d.id} body={() => facilityTip(facilityDef(d.id, open(d.id) || 1), c, open(d.id) || 1, ship)}><button disabled={!usable(d) || !open(d.id)} class={`${pickedFacility.value === d.id ? 'on' : ''} ${open(d.id) ? '' : 'locked'}`} style={{ '--c': CATEGORY[d.category] }} onClick={() => choose(d.id)}><i>{d.icon}</i><span>{name(d.id)}</span>{open(d.id) === 0 ? <em>🔒</em> : open(d.id) > 1 && <em>T{open(d.id)}</em>}</button></Tip>)}
      {!list.length && <p class="muted">{text ? '찾는 시설이 없습니다.' : '여기에 지을 수 있는 시설이 없습니다.'}</p>}</div>
    <label class="check"><input type="checkbox" checked={showAll.value} onChange={(e) => { showAll.value = e.currentTarget.checked; }} /> 지을 수 없는 시설도 보기</label>
  </aside>;
}
/** 타일 정보 상자를 지도 아래쪽에 띄울지. 누른 자리를 가리지 않게 반대쪽에 띄운다 */
const boxLow = signal(false);
function placeBox(clientY: number) { const b = document.querySelector('.mapwrap')!.getBoundingClientRect(); boxLow.value = clientY < b.top + b.height / 2; }
const TileBox = ({ children }: { children: ComponentChildren }) => <aside class={`tilebox ${boxLow.value ? 'low' : ''}`} aria-label="고른 타일"><button class="close" aria-label="타일 정보 닫기" onClick={() => { pickedTile.value = null; }}>✕</button>{children}</aside>;
const landMemo = new WeakMap<Surface, Map<string, boolean>>();
/** 이 천체에 그 시설을 지을 수 있는 타일이 하나라도 있는지 */
function landCheck(s: Surface, d: FacilityDef) {
  let m = landMemo.get(s);
  if (!m) landMemo.set(s, m = new Map());
  if (!m.has(d.id)) { let ok = false; for (let i = 0; i < s.N && !ok; i++) ok = !surfaceSite(s).problem(i, d); m.set(d.id, ok); }
  return m.get(d.id)!;
}

/** 특이 지형의 재해 확률 (11.2) */
function Hazard({ s, tile }: { s: Surface; tile: number }) {
  const kind = s.feature[tile] as keyof typeof QUAKES, c = hereColony();
  if (!(kind in QUAKES)) return null;
  const cut = c?.kind === 'surface' ? guardAt(state(), c, tile) : 0, base = RULES.events.crust[kind];
  return <span class="warn">{QUAKES[kind]} 위험: {['volcano', 'fault'].includes(kind) ? '이 칸이나 둘레에' : '이 칸에'} 시설이 있으면 해마다 {(base * (1 - cut) * 100).toFixed(1)}%{cut ? ` (방재소 −${Math.round(cut * 100)}%)` : ''}</span>;
}
/** 고른 타일에 있는 지도 표시의 뜻 (13.6) */
function Marks({ s, tile }: { s: Surface; tile: number }) {
  const g = state(), feature = s.feature[tile], dot = <i class="dot" style={{ background: FEATURE_DOT }} />;
  const near = anomaliesOf(g, s.body.id).map((a) => ({ a, far: distances(s, [a.tile], RULES.explore.anomalies.radius).get(tile) })).filter((x) => x.far !== undefined);
  const list: [ComponentChildren, string, string, string?][] = [
    ...near.map(({ a, far }) => [ANOMALY[a.kind].icon, far ? `${ANOMALY[a.kind].name} 구역 (중심에서 ${far}칸)` : ANOMALY[a.kind].name, `${ANOMALY[a.kind].note} 점선 안을 지상 조사하면 확인할 수 있습니다. 헛징후일 수도 있습니다.`, SIGN_COLOR[a.kind]] as [ComponentChildren, string, string, string]),
    ...(g.debris[s.body.id]?.includes(tile) ? [['💥', '우주 거점의 잔해', '추락한 우주 거점이 막은 칸이라 지을 수 없습니다.'] as [string, string, string]] : [])];
  if (feature) list.push([dot, `특이 지형: ${featureName(s, tile)}`, FEATURES[feature].note]);
  return list.length > 0 && <div class="marks">{list.map(([icon, name, note, color], i) => <div key={i}><span class="sign" style={{ color }}>{icon}</span><p><b style={{ color }}>{name}</b><span>{note}</span>{icon === dot && <Hazard s={s} tile={tile} />}</p></div>)}</div>;
}
/** 지형 지도의 표시 설명 */
const MARKS = () => <div class="trace wide marks"><b>지도의 표시</b>
  <div><span class="sign"><i class="dot" style={{ background: FEATURE_DOT }} /></span><p><b>특이 지형</b><span>타일을 누르면 이름과 효과가 나옵니다.</span></p></div>
  {Object.entries(ANOMALY).map(([k, a]) => <div key={k}><span class="sign" style={{ color: SIGN_COLOR[k] }}>{a.icon}</span><p><b style={{ color: SIGN_COLOR[k] }}>{a.name}</b><span>{a.note} 점선은 둘레 {RULES.explore.anomalies.radius}칸입니다.</span></p></div>)}
  <div><span class="sign">💥</span><p><b>우주 거점의 잔해</b><span>지을 수 없는 칸입니다.</span></p></div>
  <div><span class="sign"><i class="line" style={{ borderColor: '#fff', borderWidth: '1.5px' }} /></span><p><b>흰색 테두리</b><span>지상 조사를 마친 곳</span></p></div>
  <div><span class="sign"><i class="hatch" /></span><p><b>탁한 색과 빗금</b><span>아직 지상 조사를 하지 않은 곳</span></p></div>
  <div><span class="sign"><i class="line" style={{ borderColor: '#cfd6dd', borderWidth: '3px' }} /></span><p><b>굵은 회색 테두리</b><span>시설이 있는 곳</span></p></div>
  <div><span class="sign"><i class="hatch" style={{ background: '#c8322f' }} /></span><p><b>붉은 칸</b><span>파손된 시설. 복구 공사를 해야 다시 쓸 수 있습니다.</span></p></div>
  <div><span class="sign"><i class="line" style={{ borderColor: '#7ee0a8' }} /></span><p><b>녹색 / 주황 점선 테두리</b><span>공사 중 / 대기 중</span></p></div>
</div>;
function TileInfo({ s, tile }: { s: Surface; tile: number }) {
  const known = isSurveyed(state(), s.body.id, tile), land = !s.water[tile] && s.cover[tile] !== 'lavaSea';
  const list = ['solar', 'wind', 'geo', 'tide', 'farm', 'water', 'ore', 'rare', 'volatile', 'carbon', 'fission', 'fusion', 'build', 'temp'];
  return <section><h3>{tileName(s, tile)}</h3>
    <p class={known ? 'muted' : 'warn'}>{known ? '지상 조사를 마친 칸' : '지상 조사 안 됨: 예상과 다를 수 있음'}</p>
    <Marks s={s} tile={tile} />
    <div class="metrics">{list.map((k) => {
      const v = calc(s, tile, k);
      if (v === null || (v === 0 && k !== 'temp')) return null;
      const m = METRICS[k], text = k === 'temp' ? `${Math.round(v)}℃` : k === 'build' ? times(v) : pct(v);
      const range = rangeOf(state(), s, tile, k, v);
      if (range) return <span class="tip" key={k}><span>{m.name}</span><RangeText b={s.body} range={range} /></span>;
      return <Tip key={k} body={() => { const rows: TraceRow[] = []; calc(s, tile, k, rows); return <Trace title={m.name} rows={rows} total={text} />; }}><span>{m.name}</span><b class={k === 'temp' ? '' : k === 'build' ? costTone(v) : gainTone(v)}>{text}</b></Tip>;
    })}</div>
    {!known && land && <button onClick={() => openSurvey(s.body.id, tile)}>이 둘레를 지상 조사…</button>}</section>;
}
export const outputTrace = (d: FacilityDef, s: Site, tile: number, r: keyof Amounts, extra: TraceRow[]) => {
  const metric = d.outputTiles?.[r] ?? d.tile, rows: TraceRow[] = [['기준값', '', d.outputs[r]!]];
  if (metric) rows.push([`타일 효율 (${metric === 'hydro' ? '기복' : METRICS[metric].name})`, '×', s.value(tile, metric)]);
  return [...rows, ...extra];
};
const freed = (d: FacilityDef) => (d.storage || d.pool || d.baseCap ? ['저장 상한이 내려가 넘치는 자원은 버려집니다.'] : []);
/** 예상 산출. 지상 조사를 하지 않아 효율을 범위로만 알면 산출도 범위로 적는다 */
function Expected({ d, s, tile, r }: { d: FacilityDef; s: Site; tile: number; r: keyof Amounts }) {
  const metric = d.outputTiles?.[r] ?? d.tile, range = s.surface && metric ? seenRange(s.surface, tile, metric) : null, base = d.outputs[r]!;
  if (range) return <RangeText b={s.body} range={range} times={base} text={num} />;
  const v = base * (metric ? s.value(tile, metric) : 1);
  return <Tip body={() => <Trace title="예상 산출" rows={outputTrace(d, s, tile, r, [])} total={num(v)} unit="" />}><b class="pos">{num(v)}</b></Tip>;
}
function askDemolish(f: Facility) {
  const d = defOf(f), name = nameIn(colony(), f);
  dialog.value = { title: `${name} 철거`, ok: '철거', lines: [`돌려받는 자원: ${amounts(demolishRefund(f))}`, `기간 ${Math.round(d.days * RULES.construction.demolishTime)}일. 시작하면 시설이 바로 멈춥니다.`, ...freed(d),
    ...(d.ai ? ['메인 AI의 관리력 5가 사라집니다. 전원이 동면 중이면 동력로를 돌릴 일손이 없을 수 있습니다.'] : []), ...(d.category === '에너지' && d.fixed ? ['동면 포드에 보낼 에너지가 끊기면 동면 인원을 잃습니다.'] : [])], action: () => act((g, c) => orderDemolish(g, c, f.id)) };
}
function Pods({ f }: { f: Facility }) {
  const c = colony(), other = nearest(c.bodyId, c.id), p = f.pods!;
  return <><Row name="찬 포드">{num(p.full)}</Row><Row name="빈 포드">{num(p.empty)}</Row><Row name="빈 자리">{num(facilityDef(f.type).podRoom! - p.full - p.empty)}</Row>
    <div class="buttons"><button disabled={!other || !(p.full + p.empty)} title={other ? '' : '옮길 거점이 아직 없음'} onClick={() => openTransport(c.id, other!.id, p.full ? { full: p.full } : { empty: p.empty })}>포드 옮기기</button>
      <button disabled={!p.empty} title={`돌려받음: ${amounts({ metal: RULES.pods.scrap.metal * p.empty / 100, parts: RULES.pods.scrap.parts * p.empty / 100 })}`} onClick={() => act((g, x) => scrapPods(g, x, f))}>빈 포드 해체</button></div></>;
}
function Launches({ c }: { c: Colony }) { const d = driverOf(state(), c); return d && <Row name="이번 달 남은 발사">{num(d.room)} / {num(d.all)}칸 (칸마다 에너지 {d.per.toFixed(2)})</Row>; }
/** 상위 티어로 올리기 (10.2): 차액의 비용과 기간. 여러 단계를 한 번에 올릴 수 있다 */
function Upgrade({ f, busy }: { f: Facility; busy: string | null }) {
  const g = state(), c = colony(), from = f.tier ?? 1, top = topTier(f.type, inSpace(c));
  return <div class="upgrade">{[2, 3].filter((t) => t > from && t <= top).map((t) => { const why = busy ?? tierProblem(g, f.type, t, c), now = facilityDef(f.type, from), next = facilityDef(f.type, t);
    return <Tip key={t} body={() => <div class="trace wide"><b>{nameIn(c, { type: f.type, tier: t })} · T{t}</b>{why && <p class="warn">{why}</p>}
      {entries(next.outputs).map(([r, v]) => <Row key={r} name={`${resource[r].name} 산출`}>{num(now.outputs[r] ?? 0)} → <b class="pos">{num(v)}</b></Row>)}{next.housing && <Row name="거주">{num(now.housing!)} → <b class="pos">{num(next.housing)}</b></Row>}{next.comfort && <Row name="편의">{num(now.comfort ?? 0)} → <b class="pos">{num(next.comfort)}</b></Row>}{effectsOf(next, t, inSpace(c)).map(([n, v]) => <Row key={n} name={n}>{effectsOf(now, from, inSpace(c)).find((x) => x[0] === n)?.[1] ?? '-'} → <b class="pos">{v}</b></Row>)}
      {entries(next.inputs).map(([r, v]) => <Row key={r} name={`${resource[r].name} 소비`}>{num(now.inputs[r] ?? 0)} → {num(v)}</Row>)}
      <div class="sum"><span>비용 (현재량/필요량)</span><span>{Math.round(upgradeDays(f.type, from, t))}일</span></div><Costs cost={upgradeCost(g, c, f.tile, f.type, from, t)} stock={c.stock} keep={(r) => reserveOf(g, c, r)} />
      <p>{keepsRunning(f.type) ? '공사하는 동안에도 하던 일을 계속합니다.' : '공사하는 동안 시설이 멈춥니다.'}</p></div>}><button class="main" disabled={!!why} onClick={() => act((x, k) => orderUpgrade(x, k, f.id, t, invest.value))}>T{t}로 올리기</button></Tip>; })}</div>;
}
function FacilityInfo({ s, f }: { s: Site; f: Facility }) {
  const c = colony(), d = defAt(defOf(f), s.body), tier = f.tier ?? 1, top = topTier(f.type, inSpace(c)), r = report().results.get(f.id), crew = report().labor.fill.get(f.id), busy = facilityBusy(state(), f), liveShare = (d.unique ? 1 : r?.rate ?? 1) * (f.share ?? 1);
  return <section><h3>{d.icon} {nameIn(c, f)} {top > 1 && <small>T{tier}</small>}</h3>
    {c.abandoned ? <p class="muted">버려진 거점의 시설입니다.</p> : f.broken ? <p class="bad">파손됨. 복구 공사를 하기 전에는 쓸 수 없습니다.</p> : f.demolishing ? <p class="warn">공사 때문에 멈춤</p> : f.idle ? <p class="muted">쉬는 중. 관리력과 유지비를 쓰지 않습니다.</p> : r && <>
      {!f.pods && <Row name="가동률"><Calc title="가동률" rows={[...(crew ? [['관리력', pct(crew.total)] as [string, string]] : []), ...entries(r.need).map(([k, v]): [string, string] => [`${resource[k].name} 필요량 대비`, pct(v ? (r.inputs[k] ?? 0) / v : 1)]), ...(r.limit ? [['제한 이유', r.limit] as [string, string]] : [])]} total={pct(r.rate)} note="관리력과 자원 가운데 가장 모자란 것에 맞춰 돕니다."><b class={r.rate < 0.995 && !r.capped ? 'warn' : ''}>{pct(r.rate)}</b></Calc></Row>}
      {r.limit && <p class={r.capped ? 'muted' : 'warn'}>{r.limit}</p>}
      {crew && <Row name="관리력">{num(crew.total * crew.need)} / {num(crew.need)} ({crewText(crew)})</Row>}{r.research > 0 && <Row name="🔬 연구"><Tip class="calc" body={() => <Trace title="연구" rows={[['기준값', '', d.research ?? 0], ...r.factors]} total={num(r.research)} unit="" />}><b class="pos">+{num(r.research)}</b></Tip> / 월</Row>}
      {entries(r.outputs).filter(([k]) => d.outputs[k] && (r.tiles[k] ?? 1) > 0).map(([k, v]) => <Row key={k} name={`${resource[k].icon} ${resource[k].name}`}><Tip body={() => <Trace title={`${resource[k].name} 산출`} rows={outputTrace(d, s, f.tile, k, r.factors)} total={num(v)} unit="" />}><b class="pos">+{num(v)}</b></Tip></Row>)}
      {entries(r.need).map(([k, v]) => <Row key={k} name={`${resource[k].icon} ${resource[k].name}`}><Calc title={`${resource[k].name} 소비`} rows={useRows(d, k, v, r.inputs[k] ?? 0)} total={num(r.inputs[k] ?? 0)}>−{num(r.inputs[k] ?? 0)}</Calc>{(r.inputs[k] ?? 0) < v - 0.05 ? <span class="muted"> / {num(v)}</span> : null}</Row>)}
      {d.housing ? <Row name="거주"><Calc title="거주" rows={liveRows(d.housing, r.housing, liveShare)} total={num(r.housing)}>{num(r.housing)}</Calc></Row> : null}{d.comfort ? <Row name="편의"><Calc title="편의" rows={liveRows(d.comfort, r.comfort, liveShare)} total={num(r.comfort)}>{num(r.comfort)}</Calc></Row> : null}{!d.storage && !d.research && !d.grows && <Effects d={d} tier={tier} space={!s.surface} />}{d.ai ? <Row name="내는 관리력">{d.ai}</Row> : null}{d.launches ? <Launches c={c} /> : null}
      {r.grows > 0 && <Row name="차오름"><Calc title="차오름" rows={[['기준값', exact(RULES.factoryGrowth * (d.growsBy ?? 1))], ...r.factors.map((x): [string, string] => [x[0], times(x[2])])]} total={`+${r.grows.toFixed(3)}`}>+{r.grows.toFixed(2)}</Calc> / 월</Row>}
    </>}
    {f.type === 'swarmLauncher' && !c.abandoned && !f.broken && !f.idle && !f.demolishing && <SwarmPad c={c} f={f} />}{d.beam && !c.abandoned ? <><Row name="📡 전송 용량"><Calc title="전송 용량" rows={linkRows(c)} total={`남음 ${num(linkRoom(c) - linkUsed(state(), c))}`}>{num(linkUsed(state(), c))} / {num(linkRoom(c))}</Calc></Row><button class="wide" onClick={() => openLate('beams')}>에너지 전송 보기</button></> : null}{d.mega ? <button class="wide" onClick={() => openLate('megas')}>거대 미션 보기</button> : null}
    {f.type === 'shipyard' && !c.abandoned && <NewShipButton yard={c} />}
    {f.pods && !c.abandoned && <Pods f={f} />}
    {tier < top && !c.abandoned && !f.broken && !f.demolishing && <Upgrade f={f} busy={busy} />}
    {!d.unique && !d.mega && !f.demolishing && !c.abandoned && <div class="buttons">
      {f.broken ? <button class="main" disabled={!!busy} onClick={() => act((g, x) => orderRepair(g, x, f.id))}>복구</button> : !f.pods && <button onClick={() => act((g, x) => setIdle(g, x, f.id, !f.idle))}>{f.idle ? '가동' : '쉬기'}</button>}
      {!f.broken && (s.surface || d.space) && <button disabled={!!busy} title={busy ?? '새 자리를 지도에서 고릅니다. 건설비의 25%가 듭니다.'} onClick={() => { clearPick(); moving.value = f.id; }}>옮겨 짓기</button>}
      <button class="danger" disabled={!!busy} title={busy ?? ''} onClick={() => askDemolish(f)}>철거</button></div>}
  </section>;
}
/** 건설비 배율: 타일과 환경, 그리고 연구와 모디파이어 */
const costRate = (s: Site, tile: number, d: FacilityDef, rows?: TraceRow[]) => { const k = s.factor(tile, rows, d) * costFactor(state(), d.id); rows?.push(...factorRows(state(), `cost.${fieldOf(d.id)}`), ...factorRows(state(), 'cost.all')); return k; };
/** 이 자리에서 매달 쓰는 양과 배율, 그 근거. 유지비에는 환경, 에너지에는 채취·냉난방 보정이 붙는다 */
const siteInputs = (d: FacilityDef, s: Site, tile: number | null) => entries(d.inputs).map(([r, base]) => {
  const rows: TraceRow[] = d.raw.includes(r) ? [] : [...s.envRows];
  if (r === 'energy' && d.category === '채취') rows.push(['중력에 따른 채취 에너지', '×', s.extraction]);
  if (r === 'energy' && d.id === 'hydroponics' && tile !== null) rows.push(['기온에 따른 냉난방', '×', s.hydro(tile)]);
  const k = rows.reduce((a, x) => a * x[2], 1);
  return { r, k, need: base * k, rows: [[d.raw.includes(r) ? '기준 소비 (원료, 보정 없음)' : '기준 소비', '', base], ...rows] as TraceRow[] };
});
type Input = ReturnType<typeof siteInputs>[number];
const InputTrace = ({ list }: { list: Input[] }) => <>{list.map((x) => <Trace key={x.r} title={`${resource[x.r].icon} ${resource[x.r].name} 월 소비`} rows={x.rows} total={`${num(x.need)} (배율 ${times(x.k)})`} unit="" />)}</>;
/** 배율이 자원마다 다르면 가장 낮은 값과 높은 값을 적는다 */
function InputRate({ list }: { list: Input[] }) {
  const all = list.map((x) => x.k), low = Math.min(...all), high = Math.max(...all);
  return <Tip class="right" body={() => <InputTrace list={list} />}>배율 <b class={costTone(low)}>{times(low)}</b>{times(low) !== times(high) && <>~<b class={costTone(high)}>{times(high)}</b></>}</Tip>;
}
/** 자재를 내는 거점: 묶음에 담는 중이면 그 묶음의 시작 거점 */
const source = (far: boolean): Colony => (far ? colonyById(draft.value?.from ?? supplier.value) ?? nearest(here().body.id, hereColony()?.id) ?? shipColony() : colony());
/** 보고 있는 자리의 천체, 거점과 지형. 거점이 없으면 새로 세울 자리다 */
function here() { const g = state(), c = hereColony(), body = bodyOf(g, c?.bodyId ?? mapBody.value), orbit = where.value === 'space'; return { c, body, orbit, site: placeSite(g, body.id, orbit ? 'orbit' : 'surface', c) }; }
/** 이름은 자리에 따라 다르다: 우주에서는 모듈 이름 */
const labelOf = (type: string, tier = tierOf(type)) => nameIn(where.value === 'space' ? { kind: 'orbit' } : null, { type, tier });
function Plan({ s, tile, type, far }: { s: Site; tile: number | null; type: string; far: boolean }) {
  const g = state(), c = colony(), from = source(far), tier = tierOf(type), top = openTier(g, type, !s.surface), d = defAt(facilityDef(type, tier), s.body), problem = tile === null ? null : problemAt(s, tile, type, far);
  const extra = tile === null || !s.surface ? {} : reserveCost(g, far ? null : c, tile, type, s.body.id, tier), unknown = tile !== null && !problem && !!s.surface && !isSurveyed(g, s.body.id, tile);
  const cost = tile === null ? d.cost : sumAmounts(costAt(g, s, tile, d), extra), room = laborRoom(g, c), build = Math.max(0, crewSize(spareLabor(g, c))), after = report().after, inputs = siteInputs(d, s, tile);
  return <section class="plan"><h3>{d.icon} {labelOf(type)} {far ? '묶음에 담기' : '짓기'}</h3>
    {top > 1 && <div class="choices">{[1, 2, 3].filter((t) => t <= topTier(type, !s.surface)).map((t) => <button key={t} class={t === tier ? 'on' : ''} disabled={t > top} title={t > top ? `필요한 연구: ${techFor(type, t)?.name}` : nameIn(null, { type, tier: t })} onClick={() => { tierPick.value = t; }}>T{t}</button>)}</div>}
    {tile === null ? <p class="muted">지도에서 밝은 칸을 고른 뒤 아래 버튼을 누르세요.{d.tile && s.surface ? ' 큰 숫자는 그 칸의 효율, 작은 숫자는 건설비 배율입니다.' : s.surface ? ' 어느 칸이든 산출은 같습니다.' : ''}</p> : problem ? <p class="warn">{problem}</p> : null}
    {tile !== null && !problem && entries(d.outputs).map(([r]) => <Row key={r} name="예상 산출">{resource[r].name} <Expected d={d} s={s} tile={tile} r={r} /> / 월</Row>)}
    {unknown && <p class="warn">지상 조사 안 됨: 예상과 다를 수 있음</p>}
    <TwinNote type={type} tier={tier} body={s.body.id} c={hereColony()} items={draft.value?.items} />
    {(tile === null || problem) && entries(d.outputs).map(([r, v]) => <Row key={r} name="기준 산출">{resource[r].name} <b class="pos">{exact(v)}</b> / 월</Row>)}
    {d.housing || d.comfort ? <Row name="거주 / 편의"><b class="pos">{exact(d.housing ?? 0)} / {exact(d.comfort ?? 0)}</b></Row> : null}
    <Effects d={d} tier={tier} space={!s.surface} />
    {!far && d.grade !== 'auto' && <Row name={`가동 관리력 (${GRADE[d.grade]})`}><Calc title="남는 관리력" {...roomRows(c)}><b class={room[d.grade] < 1 ? 'bad' : ''}>{signedInt(room[d.grade])}</b></Calc>/1</Row>}
    {far && d.grade !== 'auto' && <Row name="가동 관리력">1 ({GRADE[d.grade]})</Row>}
    {inputs.length > 0 && <><h4>월 소비 {!far && <small>월 증감/소비량</small>}<InputRate list={inputs} /></h4>
      {inputs.map((x) => { const { r, need: v } = x; const net = after[r] - c.stock[r]; return <Row key={r} name={`${resource[r].icon} ${resource[r].name}`}>{far ? num(v) : <><b class={net < v - 0.05 ? 'warn' : ''}>{signed(net)}</b>/<Tip class="calc" body={() => <InputTrace list={[x]} />}>{num(v)}</Tip></>}</Row>; })}</>}
    <h4>건설 비용 <small>{far ? `${from.name} 비축` : '현재량'}/필요량</small>{tile !== null && <Tip class="right" body={() => { const rows: TraceRow[] = []; const v = costRate(s, tile, d, rows); return <Trace title="건설비 배율" rows={rows} total={times(v)} />; }}>배율 <b class={costTone(costRate(s, tile, d))}>{times(costRate(s, tile, d))}</b></Tip>}</h4>
    <Costs cost={cost} stock={from.stock} keep={(r) => reserveOf(g, from, r)} />
    {entries(extra).length > 0 && <p class="muted">지반 여유분 {amounts(extra)} 포함 (지상 조사 안 됨, 남으면 돌려받음)</p>}
    {!far && <><Row name="👷 공사 관리력"><Calc title="공사에 넣을 수 있는 관리력" rows={spareRows(c)} total={build}><b class={build < d.crew * invest.value ? 'bad' : ''}>{build}</b></Calc>/{d.crew * invest.value}</Row>
      <InvestButtons days={(n) => buildDays(type, n, tier)} value={invest.value} onPick={(n) => { invest.value = n; }} /></>}
    <button class="main" disabled={tile === null || !!problem} onClick={() => put(tile!, type, far)}>{tile === null ? '타일을 고르세요' : problem ? '이곳에는 지을 수 없음' : far ? '묶음에 담기' : '건설'}</button>
  </section>;
}
function problemAt(s: Site, tile: number, type: string, far: boolean): string | null {
  const g = state(), h = hereColony();
  if (draft.value?.items.some((x) => x.tile === tile)) return '건설 묶음에 이미 담은 타일';
  if (!far) return tileProblem(g, colony(), tile, type);
  return tileTaken(g, h, tile, s.body.id, where.value === 'space' ? 'orbit' : 'surface') ? '이미 쓰는 타일' : s.problem(tile, facilityDef(type));
}
/** 건설할 시설을 고른 채 타일에 올렸을 때의 설명: 산출, 건설비, 바로 시작할 수 있는지 */
function BuildTip({ s, tile, type, far, move }: { s: Site; tile: number; type: string; far: boolean; move?: Facility }) {
  rev.value;
  const g = state(), c = colony(), from = source(far), tier = move ? move.tier ?? 1 : tierOf(type), d = defAt(facilityDef(type, tier), s.body), problem = problemAt(s, tile, type, far), title = <b>{d.icon} {labelOf(type)}{s.surface ? ` · ${tileName(s.surface, tile)}` : ''}</b>;
  if (problem) return <div class="trace wide">{title}<p class="bad">{problem}</p></div>;
  const extra = !s.surface ? {} : reserveCost(g, far ? null : c, tile, type, s.body.id, tier), k = costRate(s, tile, d) * (move ? RULES.construction.relocateCost : 1), cost = move ? Object.fromEntries(entries(costAt(g, s, tile, d)).map(([r, v]) => [r, Math.ceil(v * RULES.construction.relocateCost)])) as Amounts : sumAmounts(costAt(g, s, tile, d), extra);
  const missing = far || move ? [] : buildMissing(g, c, tile, type, invest.value, tier);
  return <div class="trace wide">{title}
    {entries(d.outputs).map(([r, base]) => { const metric = d.outputTiles?.[r] ?? d.tile, v = metric ? s.value(tile, metric) : 1, range = s.surface && metric ? seenRange(s.surface, tile, metric) : null; if (range) return <Row key={r} name={`${resource[r].icon} ${resource[r].name} 산출`}><b class="pos">{num(base * range[0])}~{num(base * range[1])}</b> / 월<small class="muted"> ({num(base)} × {Math.round(range[0] * 100)}~{pct(range[1])})</small></Row>; return <Row key={r} name={`${resource[r].icon} ${resource[r].name} 산출`}>{move && metric ? <span class="muted">{num(base * s.value(move.tile, metric))} → </span> : null}<b class="pos">{num(base * v)}</b> / 월{metric && <small class="muted"> ({num(base)} × <span class={gainTone(v)}>{pct(v)}</span>)</small>}</Row>; })}
    {d.housing || d.comfort ? <Row name="거주 / 편의">{d.housing ?? 0} / {num((d.comfort ?? 0) * (d.housing ? s.comfort(tile) : 1))}</Row> : null}
    {!move && <Effects d={d} tier={tier} space={!s.surface} />}{!move && <TwinNote type={type} tier={tier} body={s.body.id} c={hereColony()} items={draft.value?.items} />}
    <div class="sum"><span>{move ? '옮기는 비용' : '건설비'} ({far ? `${from.name} 비축` : '현재량'}/필요량)</span><span>배율 <b class={costTone(k)}>{times(k)}</b></span></div>
    {entries(cost).map(([r, v]) => <Row key={r} name={`${resource[r].icon} ${resource[r].name}`}><b class={from.stock[r] - reserveOf(g, from, r) < v ? 'bad' : ''}>{num(from.stock[r])}</b>/{num(v)}<small class="muted"> ({num(d.cost[r]!)} × {pct(k)})</small></Row>)}
    {entries(extra).length > 0 && !move && <p class="muted">지반 여유분 {amounts(extra)} 포함</p>}
    {s.surface && !isSurveyed(g, s.body.id, tile) && <p class="warn">지상 조사 안 됨: 예상과 다를 수 있음</p>}
    {!far && <Row name="👷 공사 관리력">{crewSize(spareLabor(g, c))}/{d.crew * (move ? 1 : invest.value)}</Row>}
    {move ? <p class="pos">{Math.round(d.days * (1 + RULES.construction.demolishTime))}일 동안 멈춥니다. 옮기기 버튼을 누르면 시작합니다.</p> : far ? <p class="pos">누르면 이 타일을 고릅니다.</p> : missing.length ? <p class="warn">바로 시작할 수 없음. 모자람: {missing.join(', ')}. 건설 버튼을 누르면 대기로 등록합니다.</p> : <p class="pos">바로 건설 가능 · {Math.round(buildDays(type, invest.value, tier))}일. 누르면 이 타일을 고릅니다.</p>}
  </div>;
}
/** 옮겨 짓기: 새 자리를 고르고 버튼을 눌러야 시작한다 */
function MovePlan({ s, tile, f }: { s: Site; tile: number | null; f: Facility }) {
  const to = tile === null || tile === f.tile ? null : tile, problem = to === null ? null : problemAt(s, to, f.type, false);
  return <section class="plan"><h3>{facilityDef(f.type).icon} {nameIn(colony(), f.type)} 옮겨 짓기</h3>
    {to === null ? <p class="muted">지도에서 새 자리를 고른 뒤 아래 버튼을 누르세요.</p> : <BuildTip s={s} tile={to} type={f.type} far={false} move={f} />}
    <button class="main" disabled={to === null || !!problem} onClick={() => { if (act((x, k) => orderMove(x, k, f.id, to!))) moving.value = null; }}>{to === null ? '새 자리를 고르세요' : problem ? '이곳에는 지을 수 없음' : '옮기기'}</button>
    <button class="cancel" onClick={clearPick}>그만두기</button></section>;
}
function put(tile: number, type: string, far: boolean) {
  if (far) {
    const d = draft.value ?? { ...newDraft(), from: source(true).id };
    draft.value = { ...d, items: [...d.items, { type, tier: tierOf(type), tile }] };
    rev.value++;
    return;
  }
  const before = state().nextId;
  if (!act((g, c) => orderBuild(g, c, tile, type, invest.value, tierOf(type)))) return;
  const old = placed.value?.type === type ? placed.value.ids : [];
  placed.value = { type, ids: [...old, before] };
}
function PlacedBar({ s }: { s: Site }) {
  const p = placed.value;
  if (!p || pickedFacility.value !== p.type) return null;
  const list = state().missions.filter((m) => p.ids.includes(m.id) && m.colonyId === colony().id);
  if (!list.length) return null;
  const waiting = list.filter((m) => m.status === 'waiting'), sum: Amounts = {};
  for (const m of list) if (m.kind === 'build') for (const [r, v] of entries(costAt(state(), s, m.tile, defOf(m)))) sum[r] = (sum[r] ?? 0) + v;
  return <div class="placed"><b>{nameIn(colony(), p.type)} {list.length}개</b><span>{amounts(sum)}</span><span class="pos">{list.length - waiting.length}개 시작</span>
    {waiting.length > 0 && <span class="warn">{waiting.length}개 대기: {[...new Set(waiting.flatMap((m) => m.missing))].slice(0, 3).join(', ') || '차례를 기다림'}</span>}</div>;
}
/** 다른 거점에서 실어 보낼 건설 묶음 (13.17 새 거점 열기) */
function Bundle({ s }: { s: Site }) {
  const d = draft.value;
  if (!d?.items.length) return null;
  const sum: Amounts = {};
  for (const x of d.items) for (const [r, v] of entries(costAt(state(), s, x.tile, defOf(x)))) sum[r] = (sum[r] ?? 0) + v * (x.repair ? RULES.construction.repairCost : 1);
  return <div class="placed"><b>건설 묶음 {d.items.length}개</b><span>{d.items.map((x) => facilityDef(x.type).icon).join(' ')}</span><span>{amounts(sum)}</span>
    <button onClick={() => { draft.value = null; rev.value++; }}>비우기</button><button class="main" onClick={() => openDesign('expedition')}>설계 창 열기</button></div>;
}
function Dismantle({ ship }: { ship: Colony }) {
  const g = state(), last = shipSteps(g.departure), works = g.missions.filter((m) => m.kind === 'dismantle' && m.step > 0).length, step = ship.hull!.steps + works + 1;
  const cells = shipCells(g.departure), tiles = cells.flatMap((c, i) => (c.step === step ? [i] : [])), count = (k: string) => tiles.filter((i) => cells[i].kind === k).length;
  const r = report(), left = r.radiated - r.heatIn + siteOf(g, ship).cooling, less = count('radiator') * RULES.ship.radiator + tiles.length * RULES.ship.heatPerCell;
  const ask = () => { dialog.value = { title: `개척선 ${step}단계 해체`, ok: '해체', lines: [`${tiles.length}칸이 사라집니다. 그 자리에는 다시 지을 수 없습니다.`, `돌려받는 자원: ${amounts(dismantleRefund(g, tiles))}`, `기간 ${tiles.length * RULES.ship.dismantleDays}일, 관리력 ${RULES.ship.dismantleCrew}`,
    ...(count('radiator') ? [`방열이 매달 ${num(less)} 줄어듭니다. 지금 여유는 ${num(left)}입니다.${left < less ? ' 열이 쌓여 시설 효율이 떨어질 수 있습니다.' : ''}`] : []), ...(count('tank') ? [`추진제 저장 상한이 ${num(count('tank') * RULES.ship.tank)} 줄어듭니다.`] : [])], action: () => act((x, c) => orderDismantle(x, c, step)) }; };
  return <section><h3>개척선 해체</h3><p class="muted">항해기능부는 정해진 순서로 해체해 자재를 돌려받습니다. {ship.hull!.steps} / {last}단계를 마쳤습니다.</p>
    {step <= last ? <><Row name={`${step}단계`}>{tiles.length}칸, {tiles.length * RULES.ship.dismantleDays}일</Row><p class="muted">{amounts(dismantleRefund(g, tiles))}</p><button onClick={ask}>{step}단계 해체 등록</button></> : null}</section>;
}
/** 골조 넓히기 (4.5): 우주 거점은 고리 하나, 개척선은 두 칸 */
function Frames({ c }: { c: Colony }) {
  const g = state(), p = framePlan(c), why = frameProblem(g, c), days = (n: number) => p.days / n ** RULES.construction.investPower, edge = isShip(c) ? [] : c.facilities.filter((f) => edgeAt(c, f.tile) && (facilityDef(f.type).tile === 'solar' || facilityDef(f.type).radiates));
  return <section><h3>골조 넓히기</h3><p class="muted">{isShip(c) ? `화물탑재부 가장자리에 ${p.cells}칸을 붙입니다. 지금까지 ${c.hull!.added.length} / ${RULES.space.hullFrame.max}칸.` : `바깥에 고리 하나(${p.cells}칸)를 더합니다. 고리가 둘 이상이면 가장 바깥 칸에 회전 중력이 생깁니다.`}</p>
    {why ? <p class="warn">{why}</p> : <><Costs cost={p.cost} stock={c.stock} keep={(r) => reserveOf(g, c, r)} />{edge.length > 0 && <p class="warn">지금 가장 바깥에 있는 {[...new Set(edge.map((f) => nameIn(c, f.type)))].join(', ')} {edge.length}개는 안쪽이 되어 효율이 0이 됩니다.</p>}
      <Row name="공사 관리력">{p.crew * invest.value}</Row><InvestButtons days={days} value={invest.value} onPick={(n) => { invest.value = n; }} /><button class="wide" onClick={() => act((x) => orderFrame(x, c, invest.value))}>{isShip(c) ? '두 칸 붙이기' : '고리 넓히기'}</button></>}</section>;
}
/** 항해 중에 상한 칸과 방어벽 고치기 (3.3) */
function Mend({ ship }: { ship: Colony }) {
  const g = state(), p = mendPlan(g, ship), busy = g.missions.some((m) => m.kind === 'frame' && m.mend), hull = ship.hull?.broken ?? [];
  if (!p.cells) return null;
  return <section><h3>선체 수리</h3><p class="warn">{[...(hull.length ? [`상한 칸 ${hull.length}개 (${[...new Set(hull.map((i) => CELL[shipCells(g.departure)[i].kind].name))].join(', ')})`] : []), ...(g.weakShield ? ['방어벽이 깎여 충돌 피해를 절반만 막음'] : [])].join(', ')}</p>
    {busy ? <p class="muted">고치는 중</p> : <><Costs cost={p.cost} stock={ship.stock} keep={(r) => reserveOf(g, ship, r)} /><Row name="기간">{p.days}일</Row><button class="wide" onClick={() => act((x) => orderMend(x, ship))}>모두 고치기</button></>}</section>;
}
/** 자재를 어디서 낼지 고르는 줄 */
function Supplier({ c }: { c: Colony | null }) {
  const d = draft.value, from = source(true);
  return <>{c && !c.abandoned && state().colonies.some((x) => x !== c && !x.abandoned) && <label class="check"><input type="checkbox" checked={remote.value} onChange={(e) => { remote.value = e.currentTarget.checked; }} /> 다른 거점의 자재로 짓기 (건설 묶음)</label>}
    {isFar() && <div class="supplier"><span class="muted">자재를 낼 거점</span><ColonyPick label="자재를 낼 거점" value={from.id} not={c?.id} onPick={(id) => { supplier.value = id; if (d) draft.value = { ...d, from: id, ships: [], party: newDraft().party }; rev.value++; }} /></div>}</>;
}
function SpaceTab() {
  rev.value;
  const g = state(), c = hereColony(), live = liveHere(), { site: s, body } = here(), far = isFar(), d = draft.value, tile = pickedTile.value, type = pickedFacility.value, cells = spaceCells(g, c), ship = !!c && isShip(c);
  const cell = tile === null ? undefined : cells[tile], facility = c?.facilities.find((f) => f.tile === tile), work = tile === null ? undefined : missionAt(g, c, tile, body.id, 'orbit'), mover = live?.facilities.find((f) => f.id === moving.value), item = d?.items.find((x) => x.tile === tile);
  const ghosts = d?.items.filter((x) => !x.repair).map((x) => ({ tile: x.tile, type: x.type, tier: x.tier, label: '묶음', wait: true, ghost: true })) ?? [], opening = g.missions.find((m) => m.kind === 'expedition' && m.fresh && m.body === body.id && m.where === 'orbit');
  const pick = (i: number, clientY: number) => {
    placeBox(clientY);
    pickedTile.value = i;
  };
  const hover = (i: number | null, x: number, y: number) => {
    const t = mover?.type ?? pickedFacility.value;
    if (i === null) hideTip();
    else if (t) showTip(x, y, () => <BuildTip s={here().site} tile={i} type={t} far={!mover && isFar()} move={mover} />);
    else showTip(x, y, () => { const k = hereColony(), f = k?.facilities.find((q) => q.tile === i); return <div class="trace"><b>{f ? `${facilityDef(f.type).icon} ${nameIn(k, f.type)}` : CELL[cells[i].kind].name}</b>{!ship && <Row name="자리">{cellNote(k, i)}</Row>}{f?.pods && <Row name="찬 포드 / 자리">{num(f.pods.full)} / {num(facilityDef(f.type).podRoom!)}</Row>}{f?.idle && <span class="muted">쉬는 중</span>}</div>; });
  };
  const whole = cell && !facility && !c?.hull?.removed.includes(tile!), blocked = (t: string) => (i: number) => !problemAt(s, i, t, far && !mover);
  return <div class="maptab"><BuildPanel site={s} c={c}>
    {mover ? <MovePlan s={s} tile={tile} f={mover} /> : type ? <><Supplier c={live} /><Plan s={s} type={type} tile={tile !== null && !facility && !work && !item ? tile : null} far={far} /></>
      : <><Supplier c={live} />{c?.abandoned && !opening ? <Ruin c={c} /> : <section><h3>{c ? '건설' : `${body.name} 우주 거점 세우기`}</h3><p class="muted">아래에서 모듈을 고르면 지을 수 있는 칸만 밝아집니다. 칸을 고르고 {far ? '묶음에 담기' : '건설'} 버튼을 누르세요.</p>{!ship && <p class="muted">태양광과 방열 모듈은 가장 바깥 칸에만 지을 수 있습니다.</p>}</section>}{live && ship && <Mend ship={live} />}{live && !live.habitat && <Frames c={live} />}{live && ship && <Dismantle ship={live} />}</>}
  </BuildPanel><div class="mapwrap">
    <ShipView cells={cells} colony={c} report={live ? reportOf(live) : undefined} works={[...worksOf(g, c, body.id, 'orbit'), ...ghosts]} selected={tile} buildable={type ? blocked(type) : mover ? blocked(mover.type) : null} onPick={pick} onHover={hover} />
    {tile !== null && (work || facility || whole) && <TileBox>
      {item && <Bundled item={item} />}
      {work && <MissionInfo m={work} />}
      {facility && <FacilityInfo s={s} f={facility} />}
      {whole && <section><h3>{CELL[cell.kind].name}</h3><p class="muted">{ship ? CELL[cell.kind].desc : '우주 모듈을 지을 수 있는 칸입니다.'}</p>{!ship && <Row name="자리">{cellNote(c, tile)}</Row>}
        {cell.kind === 'shield' && !cell.step && !work && <button onClick={() => act((x, k) => orderDismantle(x, k, 0, tile))}>이 칸만 떼기 ({amounts(dismantleRefund(g, [tile]))})</button>}
        {cell.step > 0 && <Row name="해체 단계">{cell.step}단계</Row>}</section>}
    </TileBox>}
    {d?.items.length ? <Bundle s={s} /> : <PlacedBar s={s} />}<ModeBar />
  </div></div>;
}
function ModeBar() {
  const type = pickedFacility.value, move = moving.value !== null;
  if (!move && !type) return null;
  return <div class="mode">{move ? '옮겨 짓기: 새 자리를 고르세요' : `${labelOf(type!)}: 지을 타일을 고르세요`} · Esc로 끝내기</div>;
}
const best = new Map<string, number>();
/** 추천 자리. 지도를 처음 열 때 보여 준다 */
function bestSite(id: string) { const g = state(), k = JSON.stringify([g.world, id]); if (!best.has(k)) best.set(k, recommendSite(g, id)); return best.get(k)!; }
const isFar = () => !liveHere() || remote.value && state().colonies.some((x) => x !== liveHere() && !x.abandoned);
const cellNote = (c: Colony | null, tile: number) => `${edgeAt(c, tile) ? '가장 바깥' : '안쪽'} (${spinAt(c, tile) ? '회전 중력 있음' : '중력 없음'})`;
const Ruin = ({ c }: { c: Colony }) => <section><h3>{c.name} <small>버려짐</small></h3><p class="muted">재건 미션이 도착하면 버려 둔 기간만큼 손실을 계산합니다. {inSpace(c) ? '거점 통제 모듈' : '거점 기지'}{inSpace(c) ? '을' : '를'} 복구하면 다시 쓸 수 있습니다.{inSpace(c) ? ' 오래 두면 궤도에서 떨어집니다.' : ''}</p><button class="main" onClick={() => { draft.value = newDraft(); openDesign('expedition'); }}>재건 미션 보내기</button></section>;
const Bundled = ({ item }: { item: { type: string; tile: number } }) => { const d = draft.value!; return <section><h3>{facilityDef(item.type).icon} {labelOf(item.type)} <small>건설 묶음</small></h3><button class="danger" onClick={() => { const rest = d.items.filter((x) => x !== item); draft.value = rest.length && (d.to !== null || facilityDef(rest[0].type).unique) ? { ...d, items: rest } : null; rev.value++; }}>묶음에서 빼기</button></section>; };
function SurfaceTab() {
  rev.value;
  const g = state(), id = mapBody.value, land = liveHere(), shown = surfaceColony(g, id) ?? null, ruin = shown?.abandoned ? shown : null, s = surfaceOf(g, id), site = surfaceSite(s), body = bodyOf(g, id);
  const tile = pickedTile.value, type = pickedFacility.value, far = isFar(), d = draft.value, opening = g.missions.find((m) => m.kind === 'expedition' && m.fresh && m.body === id && m.where === 'surface');
  const facility = tile === null ? undefined : shown?.facilities.find((f) => f.tile === tile), work = tile === null ? undefined : missionAt(g, shown, tile, id, 'surface'), item = d?.items.find((x) => x.tile === tile), mover = land?.facilities.find((f) => f.id === moving.value);
  const ghosts = d?.items.filter((x) => !x.repair).map((x) => ({ tile: x.tile, type: x.type, tier: x.tier, label: '묶음', wait: true, ghost: true })) ?? [];
  const pick = (i: number, clientY: number) => {
    placeBox(clientY);
    pickedTile.value = i;
  };
  const hover = (i: number | null, x: number, y: number) => {
    const t = mover?.type ?? pickedFacility.value;
    if (i === null || !t) hideTip(); else showTip(x, y, () => <BuildTip s={site} tile={i} type={t} far={!mover && isFar()} move={mover} />);
  };
  const start = () => { draft.value = { ...newDraft(), from: source(true).id, items: [{ type: 'base', tile: tile! }] }; rev.value++; };
  const canBase = tile !== null && !land && !ruin && !site.problem(tile, facilityDef('base')) && !g.debris[id]?.includes(tile), dock = body.gravity > RULES.space.lowGravity && !g.colonies.some((c) => inSpace(c) && !c.abandoned && c.bodyId === id);
  return <div class="maptab"><BuildPanel site={site} c={null}>
      {!land && !ruin && !opening && !d?.items.length && <section><h3>새 거점 열기</h3><p class="muted">히트맵으로 땅을 살펴보고 거점 기지를 세울 타일을 고르세요. 그다음 함께 지을 시설을 지도에서 더합니다.</p>
        {dock && <p class="warn">중력이 높아 화물선이 지표에 내릴 수 없습니다. 궤도에 우주 거점을 먼저 세워야 합니다.</p>}
        <button class="main" disabled={!canBase || dock} onClick={start}>{tile === null ? '타일을 고르세요' : canBase ? '여기에 새 거점 열기' : '이곳에는 세울 수 없음'}</button></section>}
      {ruin && !opening && <Ruin c={ruin} />}
      {!dock && <Supplier c={land} />}
      {mover ? <MovePlan s={site} tile={tile} f={mover} /> : type ? <Plan s={site} type={type} far={far} tile={tile !== null && !facility && !work && !item ? tile : null} />
        : <section><h3>건설</h3><p class="muted">아래에서 시설을 고르면 지을 수 있는 칸만 밝아집니다. 칸을 고르고 {far ? '묶음에 담기' : '건설'} 버튼을 누르세요.</p><p class="muted">시설을 고르지 않고 타일을 누르면 지형과 효율이 나옵니다.</p><p class="muted">휠: 확대·축소 · 끌기: 이동. 동서 끝은 이어져 있습니다.</p></section>}
    </BuildPanel>
    <div class="mapwrap">
      <div class="heats"><button title="이 천체의 정보 창" onClick={() => showBody(id)}>ⓘ {body.name}</button><button disabled={!howFor(g, id)} onClick={() => openSurvey(id, tile)}>지상 조사…</button>{HEATS.map((k) => <button key={k} class={!type && heatmap.value === k ? 'on' : ''} onClick={() => { heatmap.value = k; clearPick(); }}>{k === 'terrain' ? '지형' : k === 'build' ? '건설비' : METRICS[k].name}</button>)}<Tip body={MARKS}><button>표시 설명 ?</button></Tip></div>
      <MapView surface={s} colony={shown} works={[...worksOf(g, shown, id, 'surface'), ...ghosts]} report={land ? reportOf(land) : undefined} selected={tile} heat={heatmap.value} facility={type ?? mover?.type ?? null} onPick={pick} onHover={hover} focus={shown?.facilities[0].tile ?? bestSite(id)} version={rev.value} debris={g.debris[id]} {...seenProps(s)} />
      <Legend heat={heatmap.value} facility={type ?? mover?.type ?? null} />
      {tile !== null && <TileBox>
        {item && <Bundled item={item} />}
        {work && <MissionInfo m={work} />}
        {facility && <FacilityInfo s={site} f={facility} />}
        <TileInfo s={s} tile={tile} />
      </TileBox>}
      {d?.items.length ? <Bundle s={site} /> : <PlacedBar s={site} />}<ModeBar />
    </div></div>;
}
const seenProps = (s: Surface) => ({ known: surveyedTiles(state(), s.body.id), signs: anomaliesOf(state(), s.body.id), range: (i: number, m: string, v: number) => rangeOf(state(), s, i, m, v) });
export const MapTab = () => (where.value === 'system' ? <SystemView /> : where.value === 'space' ? <SpaceTab key={spaceId.value ?? mapBody.value} /> : <SurfaceTab key={mapBody.value} />);
