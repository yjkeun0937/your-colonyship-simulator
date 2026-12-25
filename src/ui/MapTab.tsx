import { signal } from '@preact/signals';
import { METRICS, calc, featureName, tileName, FEATURES, type Surface, type TraceRow } from '../world/generator.js';
import { FACILITIES, RULES, entries, facilityDef, resource } from '../sim/data';
import { buildDays, buildMissing, cancelRefund, canCancel, cancelMission, demolishRefund, missionCrew, missionDays, moveToTop, orderBuild, orderDemolish, pauseMission, setIdle, setInvest, spareLabor, tileProblem, reserveOf } from '../sim/missions';
import { buildCost, buildFactor, colonySurface, environment, extractionEnergy, hydroEnergy, placeProblem, tileValue } from '../sim/world';
import { laborRoom } from '../sim/labor';
import type { Amounts, Crew, Facility, FacilityDef, Mission } from '../sim/types';
import { act, buildMode, clearPick, colony, dialog, heatmap, invest, pickedFacility, pickedTile, report, rev, showAll, state } from '../app/store';
import { Bar, Costs, Row, Tip, Trace, hideTip, showTip } from './bits';
import { CATEGORY, Legend, MapView } from './MapView';
import { GRADE, amounts, crewText, num, pct, signed, signedInt, times } from './format';

const spareTotal = (c: Crew) => c.drone + c.android + c.human;
const HEATS = ['terrain', 'solar', 'wind', 'farm', 'water', 'ore', 'rare', 'volatile', 'fission', 'build', 'temp'];
const query = signal('');
const placed = signal<{ type: string; ids: number[] } | null>(null);

export function facilityTip(d: FacilityDef) {
  const mark = (k: string) => (d.provisional.includes(k) ? <em> 가안</em> : null);
  const inputs = entries(d.inputs).map(([r, v]) => `${resource[r].name} ${v}${d.raw.includes(r) ? '' : ' (유지비)'}`).join(', ');
  return <div class="trace wide"><b>{d.icon} {d.name}</b>{d.desc && <p>{d.desc}</p>}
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
  buildMode.value = true;
}
function Palette({ surface }: { surface: Surface }) {
  const text = query.value.trim();
  const groups = ['서비스', '에너지', '식량', '채취', '생산', '특수'];
  const usable = (d: FacilityDef) => !d.unique && (landCheck(surface, d));
  return <aside class="palette">
    <div class="search"><input placeholder="시설 찾기" aria-label="시설 찾기" value={text} onInput={(e) => { query.value = e.currentTarget.value; }} />
      <button class={buildMode.value ? 'on' : ''} title="누르는 칸마다 바로 등록 (B)" onClick={() => { if (buildMode.value) clearPick(); else buildMode.value = true; }}>건설 모드 (B)</button></div>
    {groups.map((g) => {
      const list = FACILITIES.filter((d) => d.category === g && !d.unique && (!text || d.name.includes(text)) && (showAll.value || usable(d)));
      return list.length > 0 && <section key={g}><h4 style={{ color: CATEGORY[g] }}>{g}</h4><div class="grid">
        {list.map((d) => <Tip key={d.id} body={() => facilityTip(d)}><button disabled={!usable(d)} class={pickedFacility.value === d.id ? 'on' : ''} onClick={() => choose(d.id)}><i>{d.icon}</i><span>{d.name}</span></button></Tip>)}
      </div></section>;
    })}
    <label class="check"><input type="checkbox" checked={showAll.value} onChange={(e) => { showAll.value = e.currentTarget.checked; }} /> 지을 수 없는 시설도 보기</label>
  </aside>;
}
const landMemo = new WeakMap<Surface, Map<string, boolean>>();
/** 이 천체에 그 시설을 지을 수 있는 타일이 하나라도 있는지 */
function landCheck(s: Surface, d: FacilityDef) {
  let m = landMemo.get(s);
  if (!m) landMemo.set(s, m = new Map());
  if (!m.has(d.id)) { let ok = false; for (let i = 0; i < s.N && !ok; i++) ok = !placeProblem(s, i, d); m.set(d.id, ok); }
  return m.get(d.id)!;
}

function TileInfo({ s, tile }: { s: Surface; tile: number }) {
  const feature = s.feature[tile];
  const list = ['solar', 'wind', 'geo', 'tide', 'farm', 'water', 'ore', 'rare', 'volatile', 'carbon', 'fission', 'fusion', 'build', 'temp'];
  return <section><h3>{tileName(s, tile)}</h3>
    {feature && <p class="feature">◆ {featureName(s, tile)} <span class="muted">{FEATURES[feature].note}</span></p>}
    <div class="metrics">{list.map((k) => {
      const v = calc(s, tile, k);
      if (v === null || (v === 0 && k !== 'temp')) return null;
      const m = METRICS[k], text = k === 'temp' ? `${Math.round(v)}℃` : k === 'build' ? times(v) : pct(v);
      return <Tip key={k} body={() => { const rows: TraceRow[] = []; calc(s, tile, k, rows); return <Trace title={m.name} rows={rows} total={text} />; }}><span>{m.name}</span><b>{text}</b></Tip>;
    })}</div></section>;
}
export const outputTrace = (d: FacilityDef, s: Surface, tile: number, r: keyof Amounts, extra: TraceRow[]) => {
  const metric = d.outputTiles?.[r] ?? d.tile, rows: TraceRow[] = [['기준값', '', d.outputs[r]!]];
  if (metric) rows.push([`타일 효율 (${metric === 'hydro' ? '기복' : METRICS[metric].name})`, '×', tileValue(s, tile, metric)]);
  return [...rows, ...extra];
};
function askDemolish(f: Facility) {
  const d = facilityDef(f.type);
  dialog.value = { title: `${d.name} 철거`, ok: '철거', lines: [`돌려받는 자원: ${amounts(demolishRefund(f.paid))}`, `기간 ${Math.round(d.days * RULES.construction.demolishTime)}일. 시작하면 시설이 바로 멈춥니다.`, ...(d.storage ? ['저장 상한이 내려가 넘치는 자원은 버려집니다.'] : [])], action: () => act((g, c) => orderDemolish(g, c, f.id)) };
}
function FacilityInfo({ s, f }: { s: Surface; f: Facility }) {
  const d = facilityDef(f.type), r = report().results.get(f.id), crew = report().labor.fill.get(f.id);
  return <section><h3>{d.icon} {d.name} <small>T1</small></h3>
    {f.demolishing ? <p class="warn">철거 중</p> : f.idle ? <p class="muted">쉬는 중. 관리력과 유지비를 쓰지 않습니다.</p> : r && <>
      <Row name="가동률"><b class={r.rate < 0.995 && !r.capped ? 'warn' : ''}>{pct(r.rate)}</b></Row>
      {r.limit && <p class={r.capped ? 'muted' : 'warn'}>{r.limit}</p>}
      {crew && <Row name="관리력">{num(crew.total)} / 1 ({crewText(crew)})</Row>}
      {entries(r.outputs).filter(([k]) => d.outputs[k] && (r.tiles[k] ?? 1) > 0).map(([k, v]) => <Row key={k} name={`${resource[k].icon} ${resource[k].name}`}><Tip body={() => <Trace title={`${resource[k].name} 산출`} rows={outputTrace(d, s, f.tile, k, r.factors)} total={num(v)} unit="" />}><b class="pos">+{num(v)}</b></Tip></Row>)}
      {entries(r.need).map(([k, v]) => <Row key={k} name={`${resource[k].icon} ${resource[k].name}`}>−{num(r.inputs[k] ?? 0)}{(r.inputs[k] ?? 0) < v - 0.05 ? <span class="muted"> / {num(v)}</span> : null}</Row>)}
      {d.housing ? <Row name="거주">{num(r.housing)}</Row> : null}{d.comfort ? <Row name="편의">{num(r.comfort)}</Row> : null}
      {r.grows > 0 && <Row name="차오름">+{r.grows.toFixed(2)} / 월</Row>}
    </>}
    {!d.unique && !f.demolishing && <div class="buttons"><button onClick={() => act((g, c) => setIdle(g, c, f.id, !f.idle))}>{f.idle ? '다시 가동' : '쉬기'}</button><button class="danger" onClick={() => askDemolish(f)}>철거</button></div>}
  </section>;
}
export function askCancel(m: Mission) {
  const back = m.kind === 'build' ? amounts(cancelRefund(m)) : '없음';
  if (m.status === 'waiting' && !m.paidUp) { act((g) => cancelMission(g, m.id)); return; }
  dialog.value = { title: '공사 취소', ok: '공사 취소', lines: [m.kind === 'demolish' ? '철거를 멈추고 시설을 다시 가동합니다.' : `돌려받는 자원: ${back}`, '묶인 관리력은 바로 풀려납니다.'], action: () => act((g) => cancelMission(g, m.id)) };
}
export function MissionInfo({ m }: { m: Mission }) {
  const days = missionDays(m), name = m.kind === 'thaw' ? `동면 인원 ${num(m.people)}명 깨우기` : `${facilityDef(m.type).name} ${m.kind === 'build' ? '건설' : '철거'}`;
  return <section><h3>{name}</h3>
    <Row name="상태">{m.status === 'active' ? `진행 중, ${Math.ceil(days * (1 - m.progress))}일 남음` : m.status === 'paused' ? '일시 중지' : '대기'}</Row>
    {m.status !== 'waiting' || m.progress > 0 ? <Bar value={m.progress} kind="good" /> : null}
    {m.status === 'waiting' && m.missing.length > 0 && <p class="warn">모자람: {m.missing.join(', ')}</p>}
    {m.kind !== 'thaw' && <><Row name="투입 관리력">{missionCrew(m)}{m.status === 'active' ? ` (${crewText(m.crew)})` : ''}</Row>
      <InvestButtons type={m.type} value={m.invest} time={m.kind === 'demolish' ? RULES.construction.demolishTime : 1} onPick={(n) => act((g) => setInvest(g, m.id, n))} /></>}
    <div class="buttons">
      {m.status === 'waiting' && <button onClick={() => act((g) => moveToTop(g, m.id))}>맨 위로</button>}
      {m.kind !== 'thaw' && m.status !== 'waiting' && <button onClick={() => act((g) => pauseMission(g, m.id))}>{m.status === 'paused' ? '다시 시작' : '일시 중지'}</button>}
      {canCancel(m) && <button class="danger" onClick={() => askCancel(m)}>취소</button>}
    </div></section>;
}
function InvestButtons({ type, value, onPick, time = 1 }: { type: string; value: number; onPick: (n: number) => void; time?: number }) {
  return <div class="choices">{[1, 2, 3].map((n) => <button key={n} class={value === n ? 'on' : ''} onClick={() => onPick(n)}>{n}배 {Math.round(buildDays(type, n) * time)}일</button>)}</div>;
}
function Plan({ s, tile, type }: { s: Surface; tile: number | null; type: string }) {
  const g = state(), c = colony(), d = facilityDef(type), problem = tile === null ? null : tileProblem(g, c, tile, type);
  const cost = tile === null ? d.cost : buildCost(s, tile, d), env = environment(s.body);
  const room = laborRoom(c, g.missions), build = Math.max(0, spareTotal(spareLabor(g, c))), after = report().after;
  const inputs = Object.fromEntries(entries(d.inputs).map(([r, v]) => [r, v * (d.raw.includes(r) ? 1 : env) * (r === 'energy' && d.category === '채취' ? extractionEnergy(s.body) : r === 'energy' && type === 'hydroponics' && tile !== null ? hydroEnergy(s, tile) : 1)]));
  return <section class="plan"><h3>{d.icon} {d.name} 짓기</h3>
    {tile === null ? <p class="muted">지도에서 밝은 칸을 누르면 바로 건설합니다.{d.tile ? ' 큰 숫자는 그 칸의 효율, 작은 숫자는 건설비 배율입니다.' : ' 어느 칸이든 산출은 같고 건설비 배율만 다릅니다.'}</p> : problem ? <p class="warn">{problem}</p> : null}
    {tile !== null && !problem && entries(d.outputs).map(([r]) => { const v = outputTrace(d, s, tile, r, []).reduce((a, x) => (x[1] === '×' ? a * x[2] : x[2]), 0); return <Row key={r} name="예상 산출"><Tip body={() => <Trace title="예상 산출" rows={outputTrace(d, s, tile, r, [])} total={num(v)} unit="" />}><b class="pos">{resource[r].name} {num(v)} / 월</b></Tip></Row>; })}
    {d.grade !== 'auto' && <Row name={`가동 관리력 (${GRADE[d.grade]})`}><b class={room[d.grade] < 1 ? 'bad' : ''}>{signedInt(room[d.grade])}</b>/1</Row>}
    {entries(inputs).length > 0 && <><h4>월 소비 <small>현재 월 증가량/이 시설의 소비량</small></h4>
      {entries(inputs).map(([r, v]) => { const net = after[r] - c.stock[r]; return <Row key={r} name={`${resource[r].icon} ${resource[r].name}`}><b class={net < v - 0.05 ? 'warn' : ''}>{signed(net)}</b>/{num(v)}</Row>; })}</>}
    <h4>건설 비용 <small>현재량/필요량</small>{tile !== null && <Tip class="right" body={() => { const rows: TraceRow[] = []; const v = buildFactor(s, tile, rows); return <Trace title="건설비 배율" rows={rows} total={times(v)} />; }}>배율 {times(buildFactor(s, tile))}</Tip>}</h4>
    <Costs cost={cost} stock={c.stock} keep={(r) => reserveOf(c, r)} />
    <Row name="👷 공사 관리력"><b class={build < d.crew * invest.value ? 'bad' : ''}>{build}</b>/{d.crew * invest.value}</Row>
    <InvestButtons type={type} value={invest.value} onPick={(n) => { invest.value = n; }} />
    {tile !== null && !problem && <button class="main" onClick={() => place(tile, type)}>건설</button>}
  </section>;
}
/** 건설할 시설을 고른 채 타일에 올렸을 때의 설명: 산출, 건설비, 바로 시작할 수 있는지 */
function BuildTip({ s, tile, type }: { s: Surface; tile: number; type: string }) {
  rev.value;
  const g = state(), c = colony(), d = facilityDef(type), problem = tileProblem(g, c, tile, type), title = <b>{d.icon} {d.name} · {tileName(s, tile)}</b>;
  if (problem) return <div class="trace wide">{title}<p class="bad">{problem}</p></div>;
  const k = buildFactor(s, tile), cost = buildCost(s, tile, d), missing = buildMissing(g, c, tile, type, invest.value);
  return <div class="trace wide">{title}
    {entries(d.outputs).map(([r, base]) => { const metric = d.outputTiles?.[r] ?? d.tile, v = metric ? tileValue(s, tile, metric) : 1; return <Row key={r} name={`${resource[r].icon} ${resource[r].name} 산출`}><b class="pos">{num(base * v)}</b> / 월{metric && <small class="muted"> ({num(base)} × {pct(v)})</small>}</Row>; })}
    {d.housing || d.comfort ? <Row name="거주 / 편의">{d.housing ?? 0} / {d.comfort ?? 0}</Row> : null}
    <div class="sum"><span>건설비 (현재량/필요량)</span><span>배율 {pct(k)}</span></div>
    {entries(cost).map(([r, v]) => <Row key={r} name={`${resource[r].icon} ${resource[r].name}`}><b class={c.stock[r] - reserveOf(c, r) < v ? 'bad' : ''}>{num(c.stock[r])}</b>/{num(v)}<small class="muted"> ({num(d.cost[r]!)} × {pct(k)})</small></Row>)}
    <Row name="👷 공사 관리력">{spareTotal(spareLabor(g, c))}/{d.crew * invest.value}</Row>
    {missing.length ? <p class="warn">바로 시작할 수 없음. 모자람: {missing.join(', ')}. 누르면 대기로 등록합니다.</p> : <p class="pos">바로 건설 가능 · {Math.round(buildDays(type, invest.value))}일. 왼쪽 클릭으로 시작합니다.</p>}
  </div>;
}
function place(tile: number, type: string) {
  const before = state().nextId;
  if (!act((g, c) => orderBuild(g, c, tile, type, invest.value))) return;
  const old = placed.value?.type === type ? placed.value.ids : [];
  placed.value = { type, ids: [...old, before] };
}
function PlacedBar() {
  const p = placed.value;
  if (!p || !buildMode.value) return null;
  const s = colonySurface(state(), colony()), list = state().missions.filter((m) => p.ids.includes(m.id));
  if (!list.length) return null;
  const waiting = list.filter((m) => m.status === 'waiting'), sum: Amounts = {};
  for (const m of list) if (m.kind === 'build') for (const [r, v] of entries(buildCost(s, m.tile, facilityDef(m.type)))) sum[r] = (sum[r] ?? 0) + v;
  return <div class="placed"><b>{facilityDef(p.type).name} {list.length}개</b><span>{amounts(sum)}</span><span class="pos">{list.length - waiting.length}개 시작</span>
    {waiting.length > 0 && <span class="warn">{waiting.length}개 대기: {[...new Set(waiting.flatMap((m) => m.missing))].slice(0, 3).join(', ') || '차례를 기다림'}</span>}</div>;
}
export function MapTab() {
  rev.value;
  const g = state(), c = colony(), s = colonySurface(g, c), tile = pickedTile.value, type = pickedFacility.value;
  const facility = tile === null ? undefined : c.facilities.find((f) => f.tile === tile), work = tile === null ? undefined : g.missions.find((m) => m.kind !== 'thaw' && m.tile === tile);
  const pick = (i: number) => {
    const busy = c.facilities.some((f) => f.tile === i) || g.missions.some((m) => m.kind === 'build' && m.tile === i);
    if (buildMode.value && type && !busy) place(i, type);
    else if (busy && !buildMode.value) clearPick();
    pickedTile.value = i;
  };
  const hover = (i: number | null, x: number, y: number) => {
    if (i === null || !pickedFacility.value) hideTip();
    else showTip(x, y, () => pickedFacility.value && <BuildTip s={s} tile={i} type={pickedFacility.value} />);
  };
  return <div class="maptab"><Palette surface={s} />
    <div class="mapwrap">
      <div class="heats">{HEATS.map((k) => <button key={k} class={!type && heatmap.value === k ? 'on' : ''} onClick={() => { heatmap.value = k; clearPick(); }}>{k === 'terrain' ? '지형' : k === 'build' ? '건설비' : METRICS[k].name}</button>)}</div>
      <MapView surface={s} colony={c} missions={g.missions} report={report()} selected={tile} heat={heatmap.value} facility={type} onPick={pick} onHover={hover} focus={c.facilities[0].tile} version={rev.value} />
      <Legend heat={heatmap.value} facility={type} />
      <PlacedBar />
      {buildMode.value && <div class="mode">{type ? `${facilityDef(type).name}: 누르는 칸마다 등록` : '왼쪽에서 시설을 고르세요'} · Esc로 끝내기</div>}
    </div>
    <aside class="side">
      {type && <Plan s={s} type={type} tile={tile !== null && !(buildMode.value && (facility || work)) ? tile : null} />}
      {work && <MissionInfo m={work} />}
      {facility && <FacilityInfo s={s} f={facility} />}
      {tile !== null && <TileInfo s={s} tile={tile} />}
      {tile === null && !type && <section><h3>타일을 고르세요</h3><p class="muted">타일을 누르면 지형과 효율이 나옵니다. 왼쪽에서 시설을 먼저 고르면 지을 수 있는 칸만 밝아집니다.</p><p class="muted">휠: 확대·축소 · 끌기: 이동. 동서 끝은 이어져 있습니다.</p></section>}
    </aside></div>;
}
