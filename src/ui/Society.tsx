import { HeatStat } from './Heat';
import { scoreOf } from '../sim/score';
import { ScoreCard } from './Ending';
import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { SCORE, RESOURCES, RULES } from '../sim/data';
import { FIELDS, FIELD_NAME, amountOf, effectText, factor } from '../sim/effects';
import type { MonthReport } from '../sim/economy';
import { crewOf, fullSupply, laborRoom } from '../sim/labor';
import { sleepersOf } from '../sim/missions';
import { POLICIES, changeCost, delayOf, lockOf, optionId, policyDef, policyProblem, type PolicyDef, type PolicyOption } from '../sim/policy';
import { AXES, AXIS, GAUGE, axesOf, axisRows, awake, bufferOf, cohesionRows, jobGroups, legitRows, meanMorale, moraleRows, nativeShare, polarRows, setPolicy, sum, type Gauge, type Row as Term } from '../sim/society';
import type { Colony, GameState, Modifier } from '../sim/types';
import { act, colonyIcon, reportOf, rev, state, tab } from '../app/store';
import { comfortRatioRows, comfortRows, housingRows, needRows, ratioText, roomRows, usedRows } from './traces';
import { Bar, Calc, Row, Tip } from './bits';
import { dateText, num, pct, signed, signedInt } from './format';

/** 정책 화면 (13.12) */
const scope = signal<number | null>(null);
const live = (g: GameState) => g.colonies.filter((c) => !c.abandoned);
export const reportsOf = (g: GameState) => new Map<number, MonthReport>(live(g).map((c) => [c.id, reportOf(c)]));
const S = RULES.society;
function OptionTip({ p, o, at }: { p: PolicyDef; o: PolicyOption; at: number | null }) {
  const g = state(), why = policyProblem(g, p.id, o.id), now = optionId(g, p.id, at ?? undefined) === o.id, cost = changeCost(g, p.id, at), k = cost.share * (1.5 - g.society.legit / 100) * factor(g, 'policy.penalty'), wait = delayOf(g);
  return <div class="trace wide"><b>{p.name}: {o.name}</b>{o.text && <p>{o.text}</p>}{why && <p class="warn">🔒 {why}</p>}
    {o.morale ? <div><span>사기 목표</span><span>{signed(o.morale * (o.buffer ? bufferOf(g) : 1))}{o.buffer ? ` (${signed(o.morale)} × 완충 ${bufferOf(g).toFixed(2)})` : ''}</span></div> : null}{o.unless && <p>그 자원이 모자라는 달에는 사기가 오르지 않습니다.</p>}
    {o.legit ? <div><span>정당성 목표</span><span>{signed(o.legit)}</span></div> : null}{o.polar ? <div><span>양극화 목표</span><span>{signed(o.polar)}</span></div> : null}
    {Object.entries(o.marks ?? {}).map(([a, v]) => <div key={a}><span>{AXIS[a as 'ai'].name} 성향의 흔적</span><span>매달 {v! > 0 ? '+' : '−'}{Math.abs(v!)}</span></div>)}
    {!now && !why && <>{cost.share > 0 ? <><div class="sum"><span>지금 바꿀 때의 불이익</span><span>{cost.months.toFixed(1)}개월에 걸쳐 사라짐</span></div><div><span>사기 / 정당성 / 양극화</span><span class="warn">{signed(S.policy.morale * k)} / {signed(S.policy.legit * k)} / {signed(S.policy.polar * k)}</span></div></> : <p class="pos">지금 바꿔도 불이익이 없습니다.</p>}<p>{wait ? `${wait}개월 뒤에 시행됩니다.` : '바로 시행됩니다.'}</p></>}</div>;
}
function PolicyRow({ p, at }: { p: PolicyDef; at: number | null }) {
  const g = state(), now = optionId(g, p.id, at ?? undefined), own = at !== null && g.policy.here[at]?.[p.id] !== undefined, wait = g.policy.next.find((x) => x.id === p.id && x.colony === at), waitName = wait && (wait.option ? p.options.find((o) => o.id === wait.option)!.name : '전역 정책 따름'), cost = changeCost(g, p.id, at);
  return <tr><td><b>{p.name}</b></td><td><div class="choices radio" role="radiogroup" aria-label={p.name}>
    {at !== null && <button role="radio" aria-checked={!own} class={own ? '' : 'on'} title="전역 정책을 그대로 따릅니다" onClick={() => act((s) => setPolicy(s, p.id, null, at))}>전역 정책 <small>{policyDef(p.id).options.find((o) => o.id === g.policy.all[p.id])!.name}</small></button>}
    {p.options.map((o) => { const lock = !!lockOf(p.id, o) && !!policyProblem(g, p.id, o.id), on = now === o.id && (at === null || own); return <Tip key={o.id} body={() => <OptionTip p={p} o={o} at={at} />}><button role="radio" aria-checked={on} disabled={lock} class={on ? 'on' : wait?.option === o.id ? 'wait' : ''} onClick={() => act((s) => setPolicy(s, p.id, o.id, at))}>{lock ? '🔒 ' : ''}{o.name}</button></Tip>; })}</div></td>
    <td class="muted">{p.options.find((o) => o.id === now)?.text || '-'}</td>
    <td>{wait ? <span class="warn">{waitName} · {Math.ceil((wait.day - g.day) / 30)}개월 뒤 시행 <button onClick={() => act((s) => { s.policy.next = s.policy.next.filter((x) => x.id !== p.id || x.colony !== at); })}>거두기</button></span> : cost.share ? <span class="muted">바꾸면 불이익 {pct(cost.share)}</span> : <span class="muted">바꿔도 불이익 없음</span>}</td></tr>;
}
export function PolicyTab() {
  rev.value;
  const g = state(), at = live(g).some((c) => c.id === scope.value) ? scope.value : null, list = POLICIES.filter((p) => at === null || !p.wide), groups = [...new Set(list.map((p) => p.group))];
  return <div class="page policy"><div class="choices"><button class={at === null ? 'on' : ''} onClick={() => { scope.value = null; }}>정착지 전체</button>{live(g).map((c) => { const n = Object.keys(g.policy.here[c.id] ?? {}).length; return <button key={c.id} class={at === c.id ? 'on' : ''} onClick={() => { scope.value = c.id; }}>{colonyIcon(c)} {c.name}{n ? ` (따로 ${n})` : ''}</button>; })}
      <span class="muted">{g.day / 30 < S.policy.freeMonths ? '첫 12개월에는 바로 시행되고 불이익이 없습니다.' : g.policy.all.decision === 'delegate' ? '위임: 정책이 바로 시행됩니다.' : `협의: 정책이 ${S.policy.delay}개월 뒤에 시행됩니다.`}</span></div>
    <table><thead><tr><th>정책</th><th>선택지</th><th>지금 효과</th><th>변경</th></tr></thead>{groups.map((x) => <tbody key={x}><tr class="head"><td colSpan={4}>{x}</td></tr>{list.filter((p) => p.group === x).map((p) => <PolicyRow key={p.id} p={p} at={at} />)}</tbody>)}</table></div>;
}

// ───────────────────────── 사회 지표
/** 지표를 이루는 항의 표 (13.14 왜?) */
export const Terms = ({ title, rows, now }: { title: string; rows: Term[]; now?: number }) => { const v = sum(rows); return <div class="trace wide"><b>{title}</b>{rows.map(([n, x], i) => <div key={i}><span>{n}</span><span class={x < -0.05 ? 'neg' : x > 0.05 ? 'pos' : ''}>{signed(x)}</span></div>)}<div class="sum"><span>목표</span><span>{Math.max(0, Math.min(100, v)).toFixed(1)}</span></div>{now !== undefined && <div><span>지금</span><span>{now.toFixed(1)} {Math.abs(v - now) < 0.5 ? '(머무름)' : v > now ? '(오르는 중)' : '(내리는 중)'}</span></div>}</div>; };
export function gaugeRows(g: GameState, k: Gauge, c: Colony | null, reports: Map<number, MonthReport>): Term[] {
  if (k === 'cohesion') return cohesionRows(g, reports);
  if (k === 'legit') return legitRows(g);
  if (k === 'polar') return polarRows(g, reports);
  if (c) return moraleRows(g, c, reports.get(c.id)!);
  return live(g).filter((x) => x.people).map((x) => [`${x.name} ${x.morale.toFixed(1)} (인구 ${Math.round(x.people / awake(g) * 100)}%)`, x.morale * x.people / awake(g)]);
}
export const gaugeNow = (g: GameState, k: Gauge) => (k === 'morale' ? meanMorale(g) : g.society[k]);
const goodOf = (k: Gauge, v: number) => { const x = k === 'polar' ? 100 - v : v; return x >= 60 ? 'pos' : x >= 40 ? '' : x >= 25 ? 'warn' : 'bad'; };
/** 상단 바의 사회 지표 칸 */
export function SocialCell() {
  const g = state(), axes = axesOf(g);
  return <div class="cell social" onClick={() => { tab.value = 'stats'; statTab.value = 'social'; }}>
    {(['morale', 'cohesion', 'legit', 'polar'] as Gauge[]).map((k) => <Tip key={k} body={() => <Terms title={GAUGE[k]} rows={gaugeRows(g, k, null, reportsOf(g))} now={k === 'morale' ? undefined : gaugeNow(g, k)} />}>{GAUGE[k]} <b class={goodOf(k, gaugeNow(g, k))}>{Math.round(gaugeNow(g, k))}</b></Tip>)}
    {AXES.map((a) => <Tip key={a} class="axis" body={() => <div class="trace wide"><b>{AXIS[a].name} 성향 ({AXIS[a].low} ↔ {AXIS[a].high})</b>{axisRows(g, a).map(([n, v], i) => <div key={i}><span>{n}</span><span>{signed(v)}</span></div>)}</div>}>{AXIS[a].name} <b>{signedInt(Math.round(axes[a]))}</b></Tip>)}</div>;
}

// ───────────────────────── 통계 (13.9)
type Stat = 'score' | 'social' | 'people' | 'research' | 'resources' | 'labor' | 'heat' | 'haul' | 'modifiers';
export const statTab = signal<Stat>('social');
const STATS: [Stat, string][] = [['score', '점수'], ['social', '사회'], ['people', '인구'], ['research', '연구'], ['resources', '자원'], ['labor', '관리력'], ['heat', '방열'], ['haul', '수송'], ['modifiers', '모디파이어']];
export interface Line { name: string; color: string; values: number[] }
const hoverAt = signal<{ id: string; i: number } | null>(null);
/** 시간에 따른 꺾은선. 마우스를 올리면 그때의 값이 나온다 */
export function Chart({ id, days, lines, max, unit = '', height = 170 }: { id: string; days: number[]; lines: Line[]; max?: number; unit?: string; height?: number }) {
  const g = state();
  if (days.length < 2) return <p class="muted">기록이 쌓이면 그래프가 나옵니다 (반년에 한 번).</p>;
  const W = 640, H = height, top = max ?? Math.max(1, ...lines.flatMap((l) => l.values)) * 1.08, x = (i: number) => 44 + (i / (days.length - 1)) * (W - 54), y = (v: number) => H - 22 - Math.min(1, v / top) * (H - 34), at = hoverAt.value?.id === id ? Math.min(hoverAt.value.i, days.length - 1) : null, marks = [0, 0.5, 1].map((k) => top * k);
  return <div class="chart"><div class="legend-line">{lines.map((l) => <span key={l.name}><i style={{ background: l.color }} />{l.name} <b>{num(l.values[at ?? l.values.length - 1])}{unit}</b></span>)}<small class="muted">{dateText(g, days[at ?? days.length - 1])}</small></div>
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={lines.map((l) => l.name).join(', ')} onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(), k = ((e.clientX - r.left) / r.width * W - 44) / (W - 54); hoverAt.value = { id, i: Math.max(0, Math.min(days.length - 1, Math.round(k * (days.length - 1)))) }; }} onMouseLeave={() => { hoverAt.value = null; }}>
      {marks.map((v, i) => <g key={i}><line x1={44} x2={W - 10} y1={y(v)} y2={y(v)} stroke="#263241" /><text x={38} y={y(v) + 4} text-anchor="end" fill="#8d9aa9" font-size="11">{num(v)}</text></g>)}
      <text x={44} y={H - 5} fill="#8d9aa9" font-size="11">{dateText(g, days[0]).split(' ')[0]}</text><text x={W - 10} y={H - 5} text-anchor="end" fill="#8d9aa9" font-size="11">{dateText(g, days.at(-1)!).split(' ')[0]}</text>
      {lines.map((l) => <polyline key={l.name} points={l.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} fill="none" stroke={l.color} stroke-width="2" stroke-linejoin="round" />)}
      {at !== null && <g><line x1={x(at)} x2={x(at)} y1={10} y2={H - 22} stroke="#8d9aa9" stroke-dasharray="3 3" />{lines.map((l) => <circle key={l.name} cx={x(at)} cy={y(l.values[at])} r="4" fill={l.color} stroke="#0b1119" stroke-width="2" />)}</g>}
    </svg></div>;
}
const COLORS = ['#6fb8f2', '#7ee0a8', '#e8b04a', '#e58a9b'];
/** 지표 하나: 지금 값, 목표값, 항마다 0에서 좌우로 뻗는 막대 */
function GaugeCard({ k, c, title }: { k: Gauge; c: Colony | null; title?: string }) {
  const g = state(), rows = gaugeRows(g, k, c, reportsOf(g)), now = c ? c.morale : gaugeNow(g, k), goal = Math.max(0, Math.min(100, sum(rows))), wide = Math.max(10, ...rows.slice(1).map((r) => Math.abs(r[1])));
  return <section class="card gauge"><h3>{title ?? GAUGE[k]} <b class={goodOf(k, now)}>{now.toFixed(0)}</b> <small>목표 {goal.toFixed(0)}</small></h3><div class="track"><i style={{ width: `${now}%` }} /><em style={{ left: `${goal}%` }} /></div>
    {rows.map(([n, v], i) => <div class="term" key={i}><span>{n}</span><span class="half">{i > 0 && <i class={(k === 'polar' ? -v : v) < 0 ? 'low' : 'high'} style={{ width: `${Math.abs(v) / wide * 50}%`, ...(v < 0 ? { right: '50%' } : { left: '50%' }) }} />}</span><span class="n">{i ? signed(v) : num(v)}</span></div>)}</section>;
}
function SocialStat() {
  const g = state(), h = g.society.history, homes = live(g).filter((c) => c.people), jobs = jobGroups(g, reportsOf(g)), all = jobs.reduce((a, x) => a + x[1], 0) || 1, axes = axesOf(g);
  return <><Chart id="social" max={100} days={h.map((x) => x.day)} lines={(['morale', 'cohesion', 'legit', 'polar'] as const).map((k, i) => ({ name: GAUGE[k], color: COLORS[i], values: h.map((x) => x[k]) }))} />
    <div class="cards">{homes.map((c) => <GaugeCard key={c.id} k="morale" c={c} title={`사기 · ${c.name}`} />)}{(['cohesion', 'legit', 'polar'] as Gauge[]).map((k) => <GaugeCard key={k} k={k} c={null} />)}
      <section class="card"><h3>성향</h3>{AXES.map((a) => <div class="term axis" key={a}><Calc title={`${AXIS[a].name} 성향`} rows={axisRows(g, a).map(([n, v]) => [n, signed(v)])} total={signed(axes[a])}>{AXIS[a].low}</Calc><span class="half"><i class="high" style={{ width: `${Math.abs(axes[a]) / 2}%`, ...(axes[a] < 0 ? { right: '50%' } : { left: '50%' }) }} /></span><span class="n">{AXIS[a].high} {signedInt(Math.round(axes[a]))}</span></div>)}</section>
      <section class="card"><h3>하는 일</h3>{jobs.map(([n, v]) => <Row key={n} name={n}><Bar value={v / all} /> {num(v)}단위 ({pct(v / all)})</Row>)}<p class="muted">하는 일이 넷으로 고르게 갈릴수록 통합이 내려가고 양극화가 오릅니다.</p></section></div></>;
}
function PeopleStat() {
  const g = state(), h = g.society.history;
  return <><Chart id="people" days={h.map((x) => x.day)} lines={[{ name: '깨어 있는 사람', color: COLORS[0], values: h.map((x) => x.people * 100) }, { name: '동면', color: COLORS[2], values: h.map((x) => x.asleep * 100) }]} unit="명" />
    <table><thead><tr><th>거점</th><th>깨어 있음</th><th>동면</th><th>거주 (비율)</th><th>편의 비율</th><th>매달 차오름</th><th>사기</th></tr></thead><tbody>{live(g).map((c) => { const r = reportOf(c); return <tr key={c.id}><td>{colonyIcon(c)} {c.name}</td><td>{num(c.people * 100)}</td><td>{num(sleepersOf(c))}</td><td><Calc title={`${c.name}의 거주`} rows={housingRows(c)} total={num(r.housing)} note={`비율 = 거주 ÷ 주민 ${c.people}단위`}>{num(r.housing)} ({ratioText(r.housingRatio)})</Calc></td><td><Calc title={`${c.name}의 편의 비율`} rows={[...comfortRows(c), ...comfortRatioRows(c)]} total={ratioText(r.comfortRatio)}>{ratioText(r.comfortRatio)}</Calc></td><td><Calc title="매달 차오름" rows={r.growthRows.map((x) => [x[0], x[1] === '×' ? `×${x[2].toFixed(2)}` : `${x[2] < 0 ? '−' : x[1]}${Math.abs(x[2]).toFixed(3)}`])} total={r.growth.people.toFixed(3)}>{signed(r.growth.people)}</Calc></td><td>{c.people ? Math.round(c.morale) : '-'}</td></tr>; })}</tbody></table>
    <p class="muted">현지에서 태어난 사람 {pct(nativeShare(g))} · 지금까지 떠난 사람 {num(Math.round(g.deaths))}명</p></>;
}
function ResearchStat() {
  const g = state(), h = g.society.history;
  return <><Chart id="research" days={h.map((x) => x.day)} lines={[{ name: '누적 연구', color: COLORS[0], values: h.map((x) => x.research) }]} />
    <table><thead><tr><th>분야</th><th>개발한 기술</th><th>지난달 연구</th><th>반복 연구</th></tr></thead><tbody>{FIELDS.map((f) => <tr key={f}><td>{FIELD_NAME[f]}</td><td>{g.research.done.filter((id) => id.startsWith(f)).length}</td><td>{num(g.research.last[f])}</td><td>{Object.entries(g.research.repeat).filter(([id]) => id.startsWith(f)).reduce((a, [, n]) => a + n, 0) || '-'}</td></tr>)}</tbody></table></>;
}
/** 첫 열은 자원, 첫 줄은 거점 (13.5 자원 상세 창) */
function ResourceStat() {
  const g = state(), list = live(g);
  const Cell = ({ c, id }: { c: Colony; id: typeof RESOURCES[number]['id'] }) => { const h = c.history.slice(-12).map((x) => x.stock[id]), top = Math.max(1, ...h), r = reportOf(c), net = r.after[id] - c.stock[id]; return <td class="n">{h.length > 1 && <svg class="spark" viewBox="0 0 120 26" preserveAspectRatio="none" aria-hidden="true"><polyline points={h.map((v, i) => `${i / (h.length - 1) * 120},${25 - v / top * 24}`).join(' ')} /></svg>} <Calc title={`${c.name}`} rows={[['생산', num(r.produced[id])], ['소비', num(r.consumed[id])]]} total={signed(net)}>{num(c.stock[id])}</Calc></td>; };
  return <div class="scroll"><table class="matrix"><thead><tr><th>자원</th>{list.map((c) => <th class="n" key={c.id}>{colonyIcon(c)} {c.name}</th>)}<th class="n">합계</th></tr></thead><tbody>{RESOURCES.map((x) => <tr key={x.id}><td>{x.icon} {x.name}</td>{list.map((c) => <Cell key={c.id} c={c} id={x.id} />)}<td class="n"><Calc title={`${x.name} 합계`} rows={list.map((c) => [c.name, num(c.stock[x.id])])} total={num(list.reduce((a, c) => a + c.stock[x.id], 0))}><b>{num(list.reduce((a, c) => a + c.stock[x.id], 0))}</b></Calc></td></tr>)}</tbody></table></div>;
}
function LaborStat() {
  const g = state();
  return <table><thead><tr><th>거점</th><th>사람</th><th>드론</th><th>안드로이드</th><th>메인 AI</th><th>공사에 묶임</th><th>시설이 필요한 양</th><th>남는 관리력</th></tr></thead><tbody>{live(g).map((c) => { const r = reportOf(c), all = fullSupply(g, c), crew = crewOf(g.missions, c.id), room = laborRoom(g, c).balance, cell = (k: 'human' | 'drone' | 'android' | 'ai') => <td><Calc title={`${c.name}의 관리력`} rows={usedRows(c, k, all[k])}>{num(r.labor.used[k] + crew[k])} / {num(all[k])}</Calc></td>; return <tr key={c.id}><td>{colonyIcon(c)} {c.name}</td>{cell('human')}{cell('drone')}{cell('android')}{cell('ai')}<td><Calc title="공사에 묶임" rows={[['메인 AI', num(crew.ai)], ['사람', num(crew.human)], ['드론', num(crew.drone)], ['안드로이드', num(crew.android)]]}>{num(crew.human + crew.drone + crew.android + crew.ai)}</Calc></td><td><Calc title="시설이 필요한 관리력" rows={needRows(c)} total={num(r.labor.need)}>{num(r.labor.need)}</Calc></td><td class={room < 0 ? 'bad' : room > 0 ? 'pos' : ''}><Calc title="남는 관리력" {...roomRows(c)}>{signedInt(room)}</Calc></td></tr>; })}</tbody></table>;
}
function HaulStat() {
  const g = state(), list = g.missions.filter((m) => m.kind === 'transport'), name = (id: number) => g.colonies.find((c) => c.id === id)?.name ?? '-';
  return <><Row name="화물선">{g.ships.length}척 (놀고 있음 {g.ships.filter((s) => s.mission === null).length})</Row><table><thead><tr><th>출발</th><th>도착</th><th>수단</th><th>마친 회차</th><th>상태</th></tr></thead><tbody>{list.map((m) => m.kind === 'transport' && <tr key={m.id}><td>{name(m.colonyId)}</td><td>{name(m.to)}</td><td>{m.via === 'ship' ? `화물선 ${m.ships.length}척` : `셔틀 ${m.shuttles}대`}</td><td>{m.rounds}</td><td>{m.status === 'waiting' ? `대기: ${m.missing.join(', ')}` : m.hold ? '보류' : '진행 중'}</td></tr>)}</tbody></table>{!list.length && <p class="muted">진행 중인 수송이 없습니다.</p>}</>;
}
const opened = signal<ReadonlySet<string>>(new Set()), hidePairs = signal(true);
/** 정확히 상쇄하는 쌍은 둘 다 뺀다 (12.3) */
function withoutPairs(list: Modifier[]) { const out: Modifier[] = []; for (const m of list) { const i = out.findIndex((x) => x.target === m.target && x.colonyId === m.colonyId && x.op === m.op && x.days === null && m.days === null && (m.op === 'add' ? Math.abs(x.value + m.value) < 1e-9 : Math.abs(x.value * m.value - 1) < 1e-9)); if (i >= 0) out.splice(i, 1); else out.push(m); } return out; }
export const leftText = (g: GameState, m: Modifier) => { if (m.days === null) return '영구'; const n = (m.from + m.days - g.day) / 30; return n < 24 ? `${Math.max(1, Math.ceil(n))}개월` : `${(n / 12).toFixed(1)}년`; };
const DECAY = { flat: '그대로 이어지다 끝남', linear: '조금씩 줄어듦', exp: '빠르게 줄어듦' };
function ModifierStat() {
  const g = state(), list = (hidePairs.value ? withoutPairs(g.modifiers) : g.modifiers).filter((m) => m.target !== 'none'), groups = [...new Set(list.map((m) => m.target))];
  return <><label class="check"><input type="checkbox" checked={hidePairs.value} onChange={(e) => { hidePairs.value = e.currentTarget.checked; }} /> 정확히 상쇄하는 짝은 숨기기</label>
    {groups.length ? <table><thead><tr><th></th><th>대상과 합계</th><th>이름</th><th>출처</th><th>거점</th><th>크기</th><th>남은 기간</th></tr></thead>{groups.map((t) => { const mine = list.filter((m) => m.target === t), wide = mine.filter((m) => m.colonyId === undefined), op = mine[0].op, v = wide.reduce((a, m) => (op === 'mul' ? a * amountOf(m, g.day) : a + amountOf(m, g.day)), op === 'mul' ? 1 : 0), open = opened.value.has(t), flip = () => { const s = new Set(opened.value); if (open) s.delete(t); else s.add(t); opened.value = s; };
      return <tbody key={t}><tr class="pick" onClick={flip}><td>{open ? '▾' : '▸'}</td><td><b>{effectText(mine[0], v)}</b></td><td class="muted">{mine.length}개</td><td colSpan={4} class="muted">{mine.length > wide.length ? `거점에만 걸린 것 ${mine.length - wide.length}개 따로` : ''}</td></tr>
        {open && mine.map((m) => <tr key={m.id}><td /><td /><td>{m.name}</td><td>{m.source}</td><td>{g.colonies.find((c) => c.id === m.colonyId)?.name ?? '전체'}</td><td><Tip body={() => <div>처음 크기 {effectText(m, m.value)}. {m.days === null ? '사라지지 않음' : DECAY[m.decay]}</div>}>{effectText(m, amountOf(m, g.day))}</Tip></td><td>{leftText(g, m)}</td></tr>)}</tbody>; })}</table> : <p class="muted">걸려 있는 모디파이어가 없습니다.</p>}</>;
}
function ScoreStat() {
  const g = state(), r = scoreOf(g), goal = g.options.goal ?? SCORE.years;
  return <><p class="muted">지금 끝내면 나오는 점수입니다. {goal && !g.end ? `점수 연도는 ${g.startYear + goal}년입니다.` : ''}</p><div class="cards"><ScoreCard r={r} /><section class="card"><h3>{r.verdict}</h3><div class="tags">{r.tags.map((t) => <span key={t}>{t}</span>)}</div></section></div></>;
}
export function StatsTab() {
  rev.value;
  const views: Record<Stat, () => ComponentChildren> = { score: ScoreStat, social: SocialStat, people: PeopleStat, research: ResearchStat, resources: ResourceStat, labor: LaborStat, heat: HeatStat, haul: HaulStat, modifiers: ModifierStat }, View = views[statTab.value];
  return <div class="page stats"><div class="choices">{STATS.map(([k, n]) => <button key={k} class={statTab.value === k ? 'on' : ''} onClick={() => { statTab.value = k; }}>{n}</button>)}</div>{<View />}</div>;
}
