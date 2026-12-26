import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { METRICS, calc, featureName, tileName, FEATURES, type Surface, type TraceRow } from '../world';
import { FACILITIES, RULES, entries, facilityDef, resource } from '../sim/data';
import { buildDays, buildMissing, demolishRefund, dismantleRefund, facilityBusy, orderBuild, orderDemolish, orderDismantle, orderMove, orderRepair, reserveCost, reserveOf, scrapPods, setIdle, spareLabor, tileProblem, tileTaken } from '../sim/missions';
import { recommendSite } from '../sim/state';
import { costAt, isShip, nameIn, shipCells, shipSteps, siteOf, surfaceSite, type Site } from '../sim/site';
import { surfaceOf } from '../sim/world';
import { anomaliesOf, howFor, isSurveyed, rangeOf, surveyedTiles } from '../sim/explore';
import { sumAmounts } from '../sim/transport';
import { RangeText, seenRange, stageText } from './Body';
import { SystemView } from './SystemView';
import { crewSize, laborRoom } from '../sim/labor';
import type { Amounts, Colony, Facility, FacilityDef } from '../sim/types';
import { act, atHome, clearPick, colony, dialog, draft, heatmap, invest, landColony, mapBody, moving, newDraft, openDesign, openSurvey, openTransport, pickedFacility, pickedTile, place as where, report, reportOf, rev, shipColony, showAll, showBody, state } from '../app/store';
import { Costs, Row, Tip, Trace, hideTip, showTip } from './bits';
import { CATEGORY, Legend, MapView } from './MapView';
import { InvestButtons, MissionInfo, buildTime, missionAt, worksOf } from './Mission';
import { CELL, ShipView } from './ShipView';
import { GRADE, amounts, costTone, crewText, gainTone, num, pct, signed, signedInt, times } from './format';

const HEATS = ['terrain', 'solar', 'wind', 'farm', 'water', 'ore', 'rare', 'volatile', 'fission', 'build', 'temp'];
const query = signal('');
const placed = signal<{ type: string; ids: number[] } | null>(null);
/** 지표 거점이 있어도 개척선의 자재로 지을 묶음에 담는다 */
const remote = signal(false);

export function facilityTip(d: FacilityDef, c: Colony | null = null) {
  const mark = (k: string) => (d.provisional.includes(k) ? <em> 가안</em> : null);
  const inputs = entries(d.inputs).map(([r, v]) => `${resource[r].name} ${v}${d.raw.includes(r) ? '' : ' (유지비)'}`).join(', ');
  return <div class="trace wide"><b>{d.icon} {nameIn(c, d.id)}</b>{d.desc && <p>{d.desc}</p>}
    <Row name={<>건설 비용{mark('cost')}</>}>{amounts(d.cost)}</Row>
    {inputs && <Row name={<>매달 입력{mark('inputs')}</>}>{inputs}</Row>}
    {d.heatInput && <Row name="매달 입력">폐열 {d.heatInput}</Row>}
    {entries(d.outputs).length > 0 && <Row name={<>매달 산출{mark('outputs')}</>}>{amounts(d.outputs)}</Row>}
    {(d.housing || d.comfort) && <Row name="거주 / 편의">{d.housing ?? 0} / {d.comfort ?? 0}</Row>}
    {d.storage && <Row name={<>저장 상한{mark('storage')}</>}>+{num(d.storage.amount)}</Row>}
    <Row name="관리력">{d.grade === 'auto' ? '필요 없음' : `1 (${GRADE[d.grade]})`}</Row>
    <Row name={<>기준 공사 기간{mark('days')}</>}>{d.days}일</Row></div>;
}
export function choose(type: string) {
  if (pickedFacility.value === type) { clearPick(); return; }
  pickedFacility.value = type;
  placed.value = null;
  moving.value = null;
}
const GROUPS = ['서비스', '에너지', '식량', '채취', '생산', '특수'];
const group = signal(GROUPS[0]);
/** 건설 패널: 위에 고른 시설의 건설 정보, 그 아래에 찾기와 분류별 시설 (13.17) */
function BuildPanel({ site, c, children }: { site: Site; c: Colony | null; children: ComponentChildren }) {
  const text = query.value.trim(), ship = !!c && isShip(c), usable = (d: FacilityDef) => (ship ? !!d.space : d.place !== 'ship' && landCheck(site.surface!, d));
  const list = FACILITIES.filter((d) => !d.unique && (text ? nameIn(c, d.id).includes(text) : d.category === group.value) && (usable(d) || showAll.value && (ship || d.place !== 'ship')));
  return <aside class="palette"><div class="plan-area">{children}</div>
    <div class="search"><input placeholder="시설 찾기" aria-label="시설 찾기" value={query.value} onInput={(e) => { query.value = e.currentTarget.value; }} />{query.value && <button aria-label="찾기 지우기" onClick={() => { query.value = ''; }}>✕</button>}</div>
    <div class="groups" role="tablist">{GROUPS.map((g) => <button key={g} role="tab" aria-selected={!text && group.value === g} class={!text && group.value === g ? 'on' : ''} style={{ '--c': CATEGORY[g] }} onClick={() => { group.value = g; query.value = ''; }}>{g}</button>)}</div>
    <div class="grid">{list.map((d) => <Tip key={d.id} body={() => facilityTip(d, c)}><button disabled={!usable(d)} class={pickedFacility.value === d.id ? 'on' : ''} style={{ '--c': CATEGORY[d.category] }} onClick={() => choose(d.id)}><i>{d.icon}</i><span>{nameIn(c, d.id)}</span></button></Tip>)}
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

function TileInfo({ s, tile }: { s: Surface; tile: number }) {
  const feature = s.feature[tile];
  const known = isSurveyed(state(), s.body.id, tile), land = !s.water[tile] && s.cover[tile] !== 'lavaSea';
  const list = ['solar', 'wind', 'geo', 'tide', 'farm', 'water', 'ore', 'rare', 'volatile', 'carbon', 'fission', 'fusion', 'build', 'temp'];
  return <section><h3>{tileName(s, tile)}</h3>
    <p class={known ? 'muted' : 'warn'}>{known ? '지상 조사를 마친 칸' : '지상 조사 안 됨: 예상과 다를 수 있음'}</p>
    {feature && <div class="feature"><b>◆ {featureName(s, tile)}</b><span>{FEATURES[feature].note}</span></div>}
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
  const d = facilityDef(f.type), name = nameIn(colony(), f.type);
  dialog.value = { title: `${name} 철거`, ok: '철거', lines: [`돌려받는 자원: ${amounts(demolishRefund(f))}`, `기간 ${Math.round(d.days * RULES.construction.demolishTime)}일. 시작하면 시설이 바로 멈춥니다.`, ...freed(d),
    ...(d.ai ? ['메인 AI의 관리력 5가 사라집니다. 전원이 동면 중이면 동력로를 돌릴 일손이 없을 수 있습니다.'] : []), ...(d.category === '에너지' && d.fixed ? ['동면 포드에 보낼 에너지가 끊기면 동면 인원을 잃습니다.'] : [])], action: () => act((g, c) => orderDemolish(g, c, f.id)) };
}
function Pods({ f }: { f: Facility }) {
  const c = colony(), other = isShip(c) ? landColony() : shipColony(), p = f.pods!;
  return <><Row name="찬 포드">{num(p.full)}</Row><Row name="빈 포드">{num(p.empty)}</Row><Row name="빈 자리">{num(facilityDef(f.type).podRoom! - p.full - p.empty)}</Row>
    <div class="buttons"><button disabled={!other || !(p.full + p.empty)} title={other ? '' : '옮길 거점이 아직 없음'} onClick={() => openTransport(c.id, other!.id, p.full ? { full: p.full } : { empty: p.empty })}>포드 옮기기</button>
      <button disabled={!p.empty} title={`돌려받음: ${amounts({ metal: RULES.pods.scrap.metal * p.empty / 100, parts: RULES.pods.scrap.parts * p.empty / 100 })}`} onClick={() => act((g, x) => scrapPods(g, x, f))}>빈 포드 해체</button></div></>;
}
function FacilityInfo({ s, f }: { s: Site; f: Facility }) {
  const c = colony(), d = facilityDef(f.type), r = report().results.get(f.id), crew = report().labor.fill.get(f.id), busy = facilityBusy(state(), f);
  return <section><h3>{d.icon} {nameIn(c, f.type)} <small>T1</small></h3>
    {c.abandoned ? <p class="muted">버려진 거점의 시설입니다.</p> : f.broken ? <p class="bad">파손됨. 복구 공사를 하기 전에는 쓸 수 없습니다.</p> : f.demolishing ? <p class="warn">공사 때문에 멈춤</p> : f.idle ? <p class="muted">쉬는 중. 관리력과 유지비를 쓰지 않습니다.</p> : r && <>
      {!f.pods && <Row name="가동률"><b class={r.rate < 0.995 && !r.capped ? 'warn' : ''}>{pct(r.rate)}</b></Row>}
      {r.limit && <p class={r.capped ? 'muted' : 'warn'}>{r.limit}</p>}
      {crew && <Row name="관리력">{num(crew.total)} / 1 ({crewText(crew)})</Row>}
      {entries(r.outputs).filter(([k]) => d.outputs[k] && (r.tiles[k] ?? 1) > 0).map(([k, v]) => <Row key={k} name={`${resource[k].icon} ${resource[k].name}`}><Tip body={() => <Trace title={`${resource[k].name} 산출`} rows={outputTrace(d, s, f.tile, k, r.factors)} total={num(v)} unit="" />}><b class="pos">+{num(v)}</b></Tip></Row>)}
      {entries(r.need).map(([k, v]) => <Row key={k} name={`${resource[k].icon} ${resource[k].name}`}>−{num(r.inputs[k] ?? 0)}{(r.inputs[k] ?? 0) < v - 0.05 ? <span class="muted"> / {num(v)}</span> : null}</Row>)}
      {d.housing ? <Row name="거주">{num(r.housing)}</Row> : null}{d.comfort ? <Row name="편의">{num(r.comfort)}</Row> : null}{d.shuttles ? <Row name="셔틀">+{d.shuttles}</Row> : null}{d.ai ? <Row name="내는 관리력">{d.ai}</Row> : null}
      {r.grows > 0 && <Row name="차오름">+{r.grows.toFixed(2)} / 월</Row>}
    </>}
    {f.pods && !c.abandoned && <Pods f={f} />}
    {!d.unique && !f.demolishing && !c.abandoned && <div class="buttons">
      {f.broken ? <button class="main" disabled={!!busy} onClick={() => act((g, x) => orderRepair(g, x, f.id))}>복구</button> : !f.pods && <button onClick={() => act((g, x) => setIdle(g, x, f.id, !f.idle))}>{f.idle ? '가동' : '쉬기'}</button>}
      {!f.broken && (s.surface || d.space) && <button disabled={!!busy} title={busy ?? '새 자리를 지도에서 고릅니다. 건설비의 25%가 듭니다.'} onClick={() => { clearPick(); moving.value = f.id; }}>옮겨 짓기</button>}
      <button class="danger" disabled={!!busy} title={busy ?? ''} onClick={() => askDemolish(f)}>철거</button></div>}
  </section>;
}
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
/** 자재를 내는 거점: 묶음에 담는 중이면 개척선 */
const source = (far: boolean) => (far ? shipColony() : colony());
function Plan({ s, tile, type, far }: { s: Site; tile: number | null; type: string; far: boolean }) {
  const g = state(), c = colony(), from = source(far), d = facilityDef(type), problem = tile === null ? null : problemAt(s, tile, type, far);
  const extra = tile === null || !s.surface ? {} : reserveCost(g, far ? null : c, tile, type), unknown = tile !== null && !problem && !!s.surface && !isSurveyed(g, s.body.id, tile);
  const cost = tile === null ? d.cost : sumAmounts(costAt(s, tile, d), extra), room = laborRoom(c, g.missions), build = Math.max(0, crewSize(spareLabor(g, c))), after = report().after, inputs = siteInputs(d, s, tile);
  return <section class="plan"><h3>{d.icon} {nameIn(far ? null : c, type)} {far ? '묶음에 담기' : '짓기'}</h3>
    {tile === null ? <p class="muted">지도에서 밝은 칸을 고른 뒤 아래 버튼을 누르세요.{d.tile && s.surface ? ' 큰 숫자는 그 칸의 효율, 작은 숫자는 건설비 배율입니다.' : ' 어느 칸이든 산출은 같습니다.'}</p> : problem ? <p class="warn">{problem}</p> : null}
    {tile !== null && !problem && entries(d.outputs).map(([r]) => <Row key={r} name="예상 산출">{resource[r].name} <Expected d={d} s={s} tile={tile} r={r} /> / 월</Row>)}
    {unknown && <p class="warn">지상 조사 안 됨: 예상과 다를 수 있음</p>}
    {!far && d.grade !== 'auto' && <Row name={`가동 관리력 (${GRADE[d.grade]})`}><b class={room[d.grade] < 1 ? 'bad' : ''}>{signedInt(room[d.grade])}</b>/1</Row>}
    {far && d.grade !== 'auto' && <Row name="가동 관리력">1 ({GRADE[d.grade]})</Row>}
    {inputs.length > 0 && <><h4>월 소비 {!far && <small>월 증감/소비량</small>}<InputRate list={inputs} /></h4>
      {inputs.map((x) => { const { r, need: v } = x; const net = after[r] - c.stock[r]; return <Row key={r} name={`${resource[r].icon} ${resource[r].name}`}>{far ? num(v) : <><b class={net < v - 0.05 ? 'warn' : ''}>{signed(net)}</b>/<Tip class="calc" body={() => <InputTrace list={[x]} />}>{num(v)}</Tip></>}</Row>; })}</>}
    <h4>건설 비용 <small>{far ? `${from.name} 비축` : '현재량'}/필요량</small>{tile !== null && <Tip class="right" body={() => { const rows: TraceRow[] = []; const v = s.factor(tile, rows, d); return <Trace title="건설비 배율" rows={rows} total={times(v)} />; }}>배율 <b class={costTone(s.factor(tile, undefined, d))}>{times(s.factor(tile, undefined, d))}</b></Tip>}</h4>
    <Costs cost={cost} stock={from.stock} keep={(r) => reserveOf(g, from, r)} />
    {entries(extra).length > 0 && <p class="muted">지반 여유분 {amounts(extra)} 포함 (지상 조사 안 됨, 남으면 돌려받음)</p>}
    {!far && <><Row name="👷 공사 관리력"><b class={build < d.crew * invest.value ? 'bad' : ''}>{build}</b>/{d.crew * invest.value}</Row>
      <InvestButtons days={buildTime(type)} value={invest.value} onPick={(n) => { invest.value = n; }} /></>}
    <button class="main" disabled={tile === null || !!problem} onClick={() => put(tile!, type, far)}>{tile === null ? '타일을 고르세요' : problem ? '이곳에는 지을 수 없음' : far ? '묶음에 담기' : '건설'}</button>
  </section>;
}
function problemAt(s: Site, tile: number, type: string, far: boolean): string | null {
  const g = state(), land = where.value === 'surface' ? landColony() : colony();
  if (draft.value?.items.some((x) => x.tile === tile) && where.value === 'surface') return '건설 묶음에 이미 담은 타일';
  if (!far) return tileProblem(g, colony(), tile, type);
  return tileTaken(g, land, tile) ? '이미 쓰는 타일' : s.problem(tile, facilityDef(type));
}
/** 건설할 시설을 고른 채 타일에 올렸을 때의 설명: 산출, 건설비, 바로 시작할 수 있는지 */
function BuildTip({ s, tile, type, far, move }: { s: Site; tile: number; type: string; far: boolean; move?: Facility }) {
  rev.value;
  const g = state(), c = colony(), from = source(far), d = facilityDef(type), problem = problemAt(s, tile, type, far), title = <b>{d.icon} {nameIn(far ? null : c, type)}{s.surface ? ` · ${tileName(s.surface, tile)}` : ''}</b>;
  if (problem) return <div class="trace wide">{title}<p class="bad">{problem}</p></div>;
  const extra = !s.surface ? {} : reserveCost(g, far ? null : c, tile, type), k = s.factor(tile, undefined, d) * (move ? RULES.construction.relocateCost : 1), cost = move ? Object.fromEntries(entries(costAt(s, tile, d)).map(([r, v]) => [r, Math.ceil(v * RULES.construction.relocateCost)])) as Amounts : sumAmounts(costAt(s, tile, d), extra);
  const missing = far || move ? [] : buildMissing(g, c, tile, type, invest.value);
  return <div class="trace wide">{title}
    {entries(d.outputs).map(([r, base]) => { const metric = d.outputTiles?.[r] ?? d.tile, v = metric ? s.value(tile, metric) : 1, range = s.surface && metric ? seenRange(s.surface, tile, metric) : null; if (range) return <Row key={r} name={`${resource[r].icon} ${resource[r].name} 산출`}><b class="pos">{num(base * range[0])}~{num(base * range[1])}</b> / 월<small class="muted"> ({num(base)} × {Math.round(range[0] * 100)}~{pct(range[1])})</small></Row>; return <Row key={r} name={`${resource[r].icon} ${resource[r].name} 산출`}>{move && metric ? <span class="muted">{num(base * s.value(move.tile, metric))} → </span> : null}<b class="pos">{num(base * v)}</b> / 월{metric && <small class="muted"> ({num(base)} × <span class={gainTone(v)}>{pct(v)}</span>)</small>}</Row>; })}
    {d.housing || d.comfort ? <Row name="거주 / 편의">{d.housing ?? 0} / {num((d.comfort ?? 0) * (d.housing ? s.comfort : 1))}</Row> : null}
    <div class="sum"><span>{move ? '옮기는 비용' : '건설비'} ({far ? `${from.name} 비축` : '현재량'}/필요량)</span><span>배율 <b class={costTone(k)}>{times(k)}</b></span></div>
    {entries(cost).map(([r, v]) => <Row key={r} name={`${resource[r].icon} ${resource[r].name}`}><b class={from.stock[r] - reserveOf(g, from, r) < v ? 'bad' : ''}>{num(from.stock[r])}</b>/{num(v)}<small class="muted"> ({num(d.cost[r]!)} × {pct(k)})</small></Row>)}
    {entries(extra).length > 0 && !move && <p class="muted">지반 여유분 {amounts(extra)} 포함</p>}
    {s.surface && !isSurveyed(g, s.body.id, tile) && <p class="warn">지상 조사 안 됨: 예상과 다를 수 있음</p>}
    {!far && <Row name="👷 공사 관리력">{crewSize(spareLabor(g, c))}/{d.crew * (move ? 1 : invest.value)}</Row>}
    {move ? <p class="pos">{Math.round(d.days * (1 + RULES.construction.demolishTime))}일 동안 멈춥니다. 옮기기 버튼을 누르면 시작합니다.</p> : far ? <p class="pos">누르면 이 타일을 고릅니다.</p> : missing.length ? <p class="warn">바로 시작할 수 없음. 모자람: {missing.join(', ')}. 건설 버튼을 누르면 대기로 등록합니다.</p> : <p class="pos">바로 건설 가능 · {Math.round(buildDays(type, invest.value))}일. 누르면 이 타일을 고릅니다.</p>}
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
    const d = draft.value ?? newDraft();
    draft.value = { ...d, items: [...d.items, { type, tile }] };
    rev.value++;
    return;
  }
  const before = state().nextId;
  if (!act((g, c) => orderBuild(g, c, tile, type, invest.value))) return;
  const old = placed.value?.type === type ? placed.value.ids : [];
  placed.value = { type, ids: [...old, before] };
}
function PlacedBar({ s }: { s: Site }) {
  const p = placed.value;
  if (!p || pickedFacility.value !== p.type) return null;
  const list = state().missions.filter((m) => p.ids.includes(m.id) && m.colonyId === colony().id);
  if (!list.length) return null;
  const waiting = list.filter((m) => m.status === 'waiting'), sum: Amounts = {};
  for (const m of list) if (m.kind === 'build') for (const [r, v] of entries(costAt(s, m.tile, facilityDef(m.type)))) sum[r] = (sum[r] ?? 0) + v;
  return <div class="placed"><b>{nameIn(colony(), p.type)} {list.length}개</b><span>{amounts(sum)}</span><span class="pos">{list.length - waiting.length}개 시작</span>
    {waiting.length > 0 && <span class="warn">{waiting.length}개 대기: {[...new Set(waiting.flatMap((m) => m.missing))].slice(0, 3).join(', ') || '차례를 기다림'}</span>}</div>;
}
/** 개척선에서 실어 보낼 건설 묶음 (13.17 새 거점 열기) */
function Bundle({ s }: { s: Site }) {
  const d = draft.value;
  if (!d?.items.length) return null;
  const sum: Amounts = {};
  for (const x of d.items) for (const [r, v] of entries(costAt(s, x.tile, facilityDef(x.type)))) sum[r] = (sum[r] ?? 0) + v * (x.repair ? RULES.construction.repairCost : 1);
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
function ShipTab() {
  rev.value;
  const g = state(), c = shipColony(), s = siteOf(g, c), tile = pickedTile.value, type = pickedFacility.value, cells = shipCells(g.departure);
  const cell = tile === null ? undefined : cells[tile], facility = c.facilities.find((f) => f.tile === tile), work = tile === null ? undefined : missionAt(g, c, tile), mover = c.facilities.find((f) => f.id === moving.value);
  const pick = (i: number, clientY: number) => {
    placeBox(clientY);
    pickedTile.value = i;
  };
  const hover = (i: number | null, x: number, y: number) => {
    const t = mover?.type ?? pickedFacility.value;
    if (i === null) hideTip();
    else if (t) showTip(x, y, () => <BuildTip s={siteOf(state(), shipColony())} tile={i} type={t} far={false} move={mover} />);
    else showTip(x, y, () => { const f = shipColony().facilities.find((q) => q.tile === i); return <div class="trace"><b>{f ? `${facilityDef(f.type).icon} ${nameIn(shipColony(), f.type)}` : CELL[cells[i].kind].name}</b>{f?.pods && <Row name="찬 포드 / 자리">{num(f.pods.full)} / {num(facilityDef(f.type).podRoom!)}</Row>}{f?.idle && <span class="muted">쉬는 중</span>}</div>; });
  };
  const whole = cell && !facility && !c.hull!.removed.includes(tile!);
  return <div class="maptab"><BuildPanel site={s} c={c}>
    {mover ? <MovePlan s={s} tile={tile} f={mover} /> : type ? <Plan s={s} type={type} tile={tile !== null && !facility && !work ? tile : null} far={false} />
      : <><section><h3>건설</h3><p class="muted">아래에서 모듈을 고르면 지을 수 있는 칸만 밝아집니다. 칸을 고르고 건설 버튼을 누르면 시작합니다.</p></section><Dismantle ship={c} /></>}
  </BuildPanel><div class="mapwrap">
    <ShipView departure={g.departure} ship={c} report={report()} works={worksOf(g, c)} selected={tile} buildable={type ? (i) => !tileProblem(g, c, i, type) : mover ? (i) => !tileProblem(g, c, i, mover.type) : null} onPick={pick} onHover={hover} />
    {tile !== null && (work || facility || whole) && <TileBox>
      {work && <MissionInfo m={work} />}
      {facility && <FacilityInfo s={s} f={facility} />}
      {whole && <section><h3>{CELL[cell.kind].name}</h3><p class="muted">{CELL[cell.kind].desc}</p>
        {cell.kind === 'shield' && !cell.step && !work && <button onClick={() => act((x, k) => orderDismantle(x, k, 0, tile))}>이 칸만 떼기 ({amounts(dismantleRefund(g, [tile]))})</button>}
        {cell.step > 0 && <Row name="해체 단계">{cell.step}단계</Row>}</section>}
    </TileBox>}
    <PlacedBar s={s} /><ModeBar />
  </div></div>;
}
function ModeBar() {
  const type = pickedFacility.value, move = moving.value !== null;
  if (!move && !type) return null;
  return <div class="mode">{move ? '옮겨 짓기: 새 자리를 고르세요' : `${nameIn(where.value === 'ship' ? shipColony() : null, type!)}: 지을 타일을 고르세요`} · Esc로 끝내기</div>;
}
const best = new Map<string, number>();
/** 추천 자리. 지도를 처음 열 때 보여 준다 */
function bestSite(id: string) { const g = state(), k = JSON.stringify([g.world, id]); if (!best.has(k)) best.set(k, recommendSite(g, id)); return best.get(k)!; }
const isFar = () => !landColony() || remote.value;
function SurfaceTab() {
  rev.value;
  const g = state(), land = landColony(), ruin = land ? null : g.colonies.find((c) => c.abandoned) ?? null, shown = land ?? ruin, s = surfaceOf(g, g.bodyId), site = surfaceSite(s);
  const tile = pickedTile.value, type = pickedFacility.value, far = isFar(), d = draft.value, opening = g.missions.find((m) => m.kind === 'expedition' && m.fresh);
  const facility = tile === null ? undefined : shown?.facilities.find((f) => f.tile === tile), work = tile === null ? undefined : missionAt(g, shown, tile), item = d?.items.find((x) => x.tile === tile), mover = land?.facilities.find((f) => f.id === moving.value);
  const ghosts = d?.items.filter((x) => !x.repair).map((x) => ({ tile: x.tile, type: x.type, label: '묶음', wait: true, ghost: true })) ?? [];
  const pick = (i: number, clientY: number) => {
    placeBox(clientY);
    pickedTile.value = i;
  };
  const hover = (i: number | null, x: number, y: number) => {
    const t = mover?.type ?? pickedFacility.value;
    if (i === null || !t) hideTip(); else showTip(x, y, () => <BuildTip s={site} tile={i} type={t} far={!mover && isFar()} move={mover} />);
  };
  const start = () => { draft.value = { ...newDraft(), items: [{ type: 'base', tile: tile! }] }; rev.value++; };
  const canBase = tile !== null && !land && !ruin && !site.problem(tile, facilityDef('base'));
  return <div class="maptab"><BuildPanel site={site} c={null}>
      {!land && !ruin && !opening && !d?.items.length && <section><h3>새 거점 열기</h3><p class="muted">히트맵으로 땅을 살펴보고 거점 기지를 세울 타일을 고르세요. 그다음 함께 지을 시설을 지도에서 더합니다.</p>
        <button class="main" disabled={!canBase} onClick={start}>{tile === null ? '타일을 고르세요' : canBase ? '여기에 새 거점 열기' : '이곳에는 세울 수 없음'}</button></section>}
      {ruin && !opening && <section><h3>{ruin.name} <small>버려짐</small></h3><p class="muted">재건 미션이 도착하면 버려 둔 기간만큼 손실을 계산합니다. 거점 기지를 복구하면 다시 쓸 수 있습니다.</p>
        <button class="main" onClick={() => { draft.value = newDraft(); openDesign('expedition'); }}>재건 미션 보내기</button></section>}
      {land && <label class="check"><input type="checkbox" checked={remote.value} onChange={(e) => { remote.value = e.currentTarget.checked; }} /> 개척선의 자재로 짓기 (건설 묶음)</label>}
      {mover ? <MovePlan s={site} tile={tile} f={mover} /> : type ? <Plan s={site} type={type} far={far} tile={tile !== null && !facility && !work && !item ? tile : null} />
        : <section><h3>건설</h3><p class="muted">아래에서 시설을 고르면 지을 수 있는 칸만 밝아집니다. 칸을 고르고 {far ? '묶음에 담기' : '건설'} 버튼을 누르세요.</p><p class="muted">시설을 고르지 않고 타일을 누르면 지형과 효율이 나옵니다.</p><p class="muted">휠: 확대·축소 · 끌기: 이동. 동서 끝은 이어져 있습니다.</p></section>}
    </BuildPanel>
    <div class="mapwrap">
      <div class="heats">{HEATS.map((k) => <button key={k} class={!type && heatmap.value === k ? 'on' : ''} onClick={() => { heatmap.value = k; clearPick(); }}>{k === 'terrain' ? '지형' : k === 'build' ? '건설비' : METRICS[k].name}</button>)}</div>
      <MapView surface={s} colony={shown} works={[...worksOf(g, shown), ...ghosts]} report={land ? reportOf(land) : undefined} selected={tile} heat={heatmap.value} facility={type ?? mover?.type ?? null} onPick={pick} onHover={hover} focus={shown?.facilities[0].tile ?? bestSite(g.bodyId)} version={rev.value} {...seenProps(s)} />
      <Legend heat={heatmap.value} facility={type ?? mover?.type ?? null} />
      {tile !== null && <TileBox>
        {item && <section><h3>{facilityDef(item.type).icon} {facilityDef(item.type).name} <small>건설 묶음</small></h3><button class="danger" onClick={() => { const rest = d!.items.filter((x) => x !== item); draft.value = rest.length && (land || rest[0].type === 'base') ? { ...d!, items: rest } : null; rev.value++; }}>묶음에서 빼기</button></section>}
        {work && <MissionInfo m={work} />}
        {facility && <FacilityInfo s={site} f={facility} />}
        <TileInfo s={s} tile={tile} />
      </TileBox>}
      {d?.items.length ? <Bundle s={site} /> : <PlacedBar s={site} />}<ModeBar />
    </div></div>;
}
const seenProps = (s: Surface) => ({ known: surveyedTiles(state(), s.body.id), signs: anomaliesOf(state(), s.body.id), range: (i: number, m: string, v: number) => rangeOf(state(), s, i, m, v) });
/** 개척선이 머물지 않는 천체의 지도: 지을 수는 없고, 살펴보고 탐사만 한다 */
function FarTab() {
  rev.value;
  const g = state(), id = mapBody.value, s = surfaceOf(g, id), tile = pickedTile.value;
  return <div class="maptab"><div class="mapwrap">
    <div class="heats">{HEATS.map((k) => <button key={k} class={heatmap.value === k ? 'on' : ''} onClick={() => { heatmap.value = k; }}>{k === 'terrain' ? '지형' : k === 'build' ? '건설비' : METRICS[k].name}</button>)}</div>
    <MapView key={id} surface={s} selected={tile} heat={heatmap.value} facility={null} onPick={(i, y) => { placeBox(y); pickedTile.value = i; }} focus={bestSite(id)} version={rev.value} {...seenProps(s)} />
    <Legend heat={heatmap.value} facility={null} />
    {tile !== null && <TileBox><TileInfo s={s} tile={tile} /></TileBox>}
    <div class="far-note"><b>{s.body.name}</b><span class="muted">{stageText(g, s.body)} · 개척선이 머무는 천체가 아니라서 아직 지을 수 없습니다.</span><button disabled={!howFor(g, id)} onClick={() => openSurvey(id, tile)}>지상 조사…</button><button onClick={() => showBody(id)}>천체 정보</button></div>
  </div></div>;
}
export const MapTab = () => (where.value === 'system' ? <SystemView /> : where.value === 'ship' ? <ShipTab /> : atHome() ? <SurfaceTab /> : <FarTab />);
