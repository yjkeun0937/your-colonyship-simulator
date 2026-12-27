import { glides } from './glide';
import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { RULES, TECHS, facilityDef, techById, type TechDef } from '../sim/data';
import { FIELDS, FIELD_NAME, SERIES, factorRows } from '../sim/effects';
import { allDone, choices, costOf, facilityShare, has, incomeOf, lineOf, nameOfResearch, needRows, needsOf, pickResearch, techState, type Income } from '../sim/research';

import type { Field, GameState } from '../sim/types';
import { act, reportOf, rev, state } from '../app/store';
import { EarthLink } from './Events';
import { Bar, Calc, Tip, Trace, hideTip, showTip } from './bits';
import { facilityTip } from './MapTab';
import { num, times } from './format';

/** 연구 화면 (13.18): 분야가 행, 기술이 줄 순서대로 가로 한 줄 */
export const MEGA: Record<string, string> = { elevator: '우주 엘리베이터', megayard: '우주 거대 조선소', probe: '고속 외우주 탐사선', ark: '새 개척선', habitat: '우주 거대 거주구', telescope: '거대 우주 망원경', compute: '우주 연산 센터', supercomputer: '중앙 슈퍼컴퓨터' };
const FIELD_ICON: Record<Field, string> = { life: '🌿', energy: '⚡', industry: '⚙️', space: '🛰' }, MARK = ['①', '②', '③'];
const STAGE_NAME = ['', '단계 1', '단계 2', '단계 3', '단계 4', '단계 5'];
const word = signal(''), mega = signal(''), scrollAt = signal(-1);
/** 시설 이름을 누르면 여기로 온다 */
export const labsNow = (g: GameState) => g.colonies.filter((c) => !c.abandoned).reduce((a, c) => a + reportOf(c).research, 0);
/** 단계마다 가장 많은 분야의 기술 수에 맞춘 구역의 폭 */
const zones = [1, 2, 3, 4, 5].map((s) => Math.max(...FIELDS.map((f) => TECHS.filter((t) => t.field === f && t.stage === s).length)));
const starts = zones.map((_, i) => zones.slice(0, i).reduce((a, b) => a + b, 0)), WIDE = 132, TOTAL = zones.reduce((a, b) => a + b, 0);
const iconOf = (t: TechDef) => { const u = t.unlock?.[0]; return u ? facilityDef(u[0]).icon : t.mega ? '⭐' : t.policy ? '📜' : t.ship ? '🚀' : t.rings ? '⭕' : FIELD_ICON[t.field]; };
const monthsText = (n: number) => (!isFinite(n) ? '쌓이지 않음' : n < 1 ? '한 달 안' : n < 24 ? `${Math.ceil(n)}개월` : `${(n / 12).toFixed(1)}년`);
/** 그 기술까지 먼저 해야 하는 것을 모두 모은다 */
function withNeeds(ids: string[]) { const out = new Set<string>(), walk = (id: string) => { if (out.has(id)) return; out.add(id); needsOf(techById.get(id)!).forEach(walk); }; ids.forEach(walk); return out; }
const matches = (t: TechDef, q: string) => t.name.includes(q) || (t.unlock ?? []).some(([id, tier]) => facilityDef(id, tier).name.includes(q) || facilityDef(id, tier).space?.includes(q));

function TechTip({ t, income, ratio }: { t: TechDef; income: Income; ratio?: number }) {
  const g = state(), done = has(g, t.id), need = costOf(g, t.id), got = g.research.progress[t.id] ?? 0, needs = needsOf(t), after = TECHS.filter((x) => needsOf(x).includes(t.id));
  return <div class="trace wide"><b>{iconOf(t)} {t.name}</b><p class="muted">{FIELD_NAME[t.field]} · {STAGE_NAME[t.stage]}{done ? ' · 개발함' : ''}</p><p>{textOf(t)}</p>
    {t.unlock?.map(([id, tier]) => <div key={id + tier}><span>여는 시설</span><span>{unlockName(id, tier)}</span></div>)}
    {t.mega?.map((m) => <div key={m}><span>거대 미션 ★</span><span>{MEGA[m]}</span></div>)}
    {!done && <><div><span>필요 연구량</span><span>{got ? `${num(got)} / ` : ''}{num(need)}</span></div>{needRows(g).map((r, i) => <div key={i}><span>{r[0]}</span><span>{times(r[2])}</span></div>)}</>}
    {ratio !== undefined && <><div><span>쌓임 비율</span><span class={ratio < 1 ? 'warn' : ''}>{Math.round(ratio * 100)}%</span></div><div><span>지금 고르면</span><span>{monthsText((need - got) / (income.total[t.field] * ratio))}</span></div></>}
    {needs.length > 0 && <div><span>먼저 필요한 기술</span><span>{needs.map((id) => `${has(g, id) ? '✓ ' : ''}${techById.get(id)!.name}`).join(', ')}</span></div>}
    {after.length > 0 && <div><span>다음 기술</span><span>{after.map((x) => x.name).join(', ')}</span></div>}
    {!done && <p>클릭: 이것만 연구 · Shift+클릭: 예약에 넣거나 빼기 · Ctrl+클릭: 맨 앞으로</p>}</div>;
}
/** 지표에 없는 시설은 우주 이름을 쓴다 */
const unlockName = (id: string, tier: number) => { const d = facilityDef(id, tier); return `${d.icon} ${d.name === '×' ? d.space : d.name}${tier > 1 || facilityDef(id).up ? ` T${tier}` : ''}`; };
/** 기획 문서의 절 번호와 "(효율)" 같은 표시는 화면에 적지 않는다 */
const textOf = (t: TechDef) => t.text.replace(/\s*\([^()]*(?:효율|가안|\d+\.\d+)[^()]*\)/g, '');
/** 칸 안의 한 줄: 올리면 그 시설이나 기술의 설명이 나온다 */
const Hint = ({ body, children, cls = '' }: { body: () => ComponentChildren; children: ComponentChildren; cls?: string }) => <span class={`hint ${cls}`} onMouseMove={(e) => { e.stopPropagation(); showTip(e.clientX, e.clientY, body); }} onMouseLeave={hideTip}>{children}</span>;
const order = (id: string) => (e: MouseEvent) => { act((g) => pickResearch(g, id, e.shiftKey ? 'add' : e.ctrlKey || e.metaKey ? 'first' : 'only')); };
function Cell({ t, col, income, ratio, lit, dim }: { t: TechDef; col: number; income: Income; ratio?: number; lit: boolean; dim: boolean }) {
  const g = state(), kind = has(g, t.id) ? 'done' : ratio !== undefined ? 'open' : techState(g, t), at = g.research.queue[t.field].indexOf(t.id), got = g.research.progress[t.id] ?? 0, need = costOf(g, t.id), needs = needsOf(t), after = TECHS.filter((x) => needsOf(x).includes(t.id));
  const tip = () => <TechTip t={t} income={income} ratio={ratio} />;
  return <button class={`tech ${kind} ${lit ? 'lit' : ''} ${dim ? 'dim' : ''}`} data-tech={t.id} style={{ gridColumn: col + 1 }} onClick={kind === 'done' ? undefined : order(t.id)} onMouseMove={(e) => showTip(e.clientX, e.clientY, tip)} onMouseLeave={hideTip}>
    <span class="head"><i>{kind === 'locked' ? '🔒' : iconOf(t)}</i>{t.mega && <em>★</em>}{at >= 0 && <b class="mark">{MARK[at]}</b>}</span><strong>{t.name}</strong>
    {kind === 'done' ? <small>개발함</small> : got ? <><Bar value={got / need} kind={at === 0 ? 'full' : 'halt'} /><small>{num(got)} / {num(need)}</small></> : null}
    {kind !== 'done' && (!got || ratio !== undefined && ratio < 1) && <small>{!got && num(need)}{ratio !== undefined && ratio < 1 && <span class="warn">{got ? '' : ' · '}쌓임 {Math.round(ratio * 100)}%</span>}</small>}
    <span class="gives">{t.unlock?.map(([id, tier]) => <Hint key={id + tier} body={() => facilityTip(facilityDef(id, tier), null, tier)}>{unlockName(id, tier)}</Hint>)}{t.mega?.map((m) => <span key={m} class="hint star">★ {MEGA[m]}</span>)}{!t.unlock && <span class="hint">{t.policy ? '📜 ' : ''}{textOf(t)}</span>}</span>
    {needs.length > 0 && <span class="ties"><em>필요 기술</em>{needs.map((id) => <Hint key={id} cls={has(g, id) ? 'ok' : 'no'} body={() => <TechTip t={techById.get(id)!} income={income} />}>{has(g, id) ? '✓' : '✕'} {techById.get(id)!.name}</Hint>)}</span>}
    {after.length > 0 && <span class="ties"><em>다음 기술</em>{after.map((x) => <Hint key={x.id} body={() => <TechTip t={x} income={income} />}>▸ {x.name}</Hint>)}</span>}</button>;
}
function Repeats({ f, income }: { f: Field; income: Income }) {
  const g = state(), open = allDone(g, f), list = choices(g, f);
  return <>{SERIES.filter((s) => s.field === f).map((s, i) => { const n = g.research.repeat[s.id] ?? 0, can = open && list.some((c) => c.id === s.id), need = costOf(g, s.id), got = g.research.progress[s.id] ?? 0, at = g.research.queue[f].indexOf(s.id);
    return <button key={s.id} class={`tech ${can ? 'open' : 'later'} ${open ? '' : 'faint'}`} style={{ gridColumn: TOTAL + i + 1 }} disabled={!can} onClick={order(s.id)} onMouseMove={(e) => showTip(e.clientX, e.clientY, () => <div class="trace wide"><b>🔁 {s.name}</b><p>{s.text}</p><div><span>끝낸 횟수</span><span>{n}회 (지금 {s.step > 0 ? '+' : '−'}{Math.round(Math.min(s.step < 0 ? RULES.research.repeat.cap : 9, Math.abs(s.step) * n) * 100)}%)</span></div><div><span>다음 필요 연구량</span><span>{num(need)}</span></div>{can && <div><span>지금 고르면</span><span>{monthsText((need - got) / income.total[f])}</span></div>}{!open && <p>이 분야의 기술을 모두 마치면 고를 수 있습니다.</p>}</div>)} onMouseLeave={hideTip}>
      <span class="head"><i>🔁</i>{at >= 0 && <b class="mark">{MARK[at]}</b>}</span><strong>{s.name}</strong>{got ? <Bar value={got / need} kind={at === 0 ? 'full' : 'halt'} /> : null}<small>{n}회 · {num(need)}</small></button>; })}</>;
}
const FIRST = () => <span class="warn">연구 대상 없음</span>;
/** 연구 대상과 남은 기간. 진행 요약에서도 쓴다 */
export function progressOf(g: GameState, f: Field, income: Income) {
  const id = g.research.queue[f][0];
  if (!id) return null;
  const need = costOf(g, id), got = g.research.progress[id] ?? 0, ratio = choices(g, f).find((c) => c.id === id)?.ratio ?? 1;
  return { id, name: nameOfResearch(g, id), share: got / need, months: (need - got) / (income.total[f] * ratio), got, need, ratio };
}
export function IncomeTrace({ g, f, income }: { g: GameState; f: Field; income: Income }) {
  const V = RULES.research.facility, rows = factorRows(g, `research.${f}`), site = g.colonies.filter((c) => !c.abandoned).map((c) => ({ c, s: facilityShare(g, c)[f] })).filter((x) => x.s.n);
  return <div class="trace wide"><b>{FIELD_ICON[f]} {FIELD_NAME[f]} 연구 (매달)</b><div><span>연구소 몫 ({num(income.labs)} 나눔)</span><span>{num(income.share[f])}</span></div>
    {site.map(({ c, s }) => <div key={c.id}><span>{c.name} 시설 {s.n}개, 평균 {(s.sum / s.n).toFixed(2)}</span><span>합 {num(s.sum)}</span></div>)}
    {income.count[f] > 0 && <div><span>시설 몫 (평균 × {income.count[f]}개^{V.power})</span><span>+{num(income.site[f])}</span></div>}{rows.map((r, i) => <div key={i}><span>{r[0]}</span><span>{times(r[2])}</span></div>)}<div class="sum"><span>결과</span><span>{num(income.total[f])}</span></div></div>;
}
function FieldCell({ f, income }: { f: Field; income: Income }) {
  const g = state(), p = progressOf(g, f, income), q = g.research.queue[f];
  return <div class="field"><b>{FIELD_ICON[f]} {FIELD_NAME[f]} <Tip class="calc" body={() => <IncomeTrace g={g} f={f} income={income} />}>+{num(income.total[f])}</Tip></b>
    {p ? <><span class="now">{p.name}</span><Bar value={p.share} kind="full" /><small>{num(p.got)} / {num(p.need)} · {monthsText(p.months)}</small></> : <FIRST />}
    
    {allDone(g, f) && <label class="check"><input type="checkbox" checked={g.research.again[f]} onChange={(e) => act((s) => { s.research.again[f] = e.currentTarget.checked; })} /> 같은 계열 이어서</label>}
    {q.length > 1 && <div class="queued">{q.slice(1).map((id, i) => <span key={i} class="now">{MARK[i + 1]} {nameOfResearch(g, id)}</span>)}</div>}</div>;
}
export function ResearchTab() {
  rev.value;
  const g = state(), labs = labsNow(g), income = incomeOf(g, labs), box = useRef<HTMLDivElement>(null), q = word.value.trim(), site = FIELDS.reduce((a, f) => a + income.site[f], 0);
  const wanted = mega.value ? withNeeds(TECHS.filter((t) => t.mega?.includes(mega.value)).map((t) => t.id)) : q ? new Set(TECHS.filter((t) => matches(t, q)).map((t) => t.id)) : null;
  const colOf = (t: TechDef) => { const same = lineOf(g, t.field).filter((x) => x.stage === t.stage); return starts[t.stage - 1] + same.indexOf(t); };
  useEffect(() => {
    const el = box.current!;
    if (scrollAt.value < 0) { const cols = FIELDS.map((f) => { const id = g.research.queue[f][0] ?? choices(g, f)[0]?.id, t = id ? techById.get(id) : undefined; return t ? colOf(t) : TOTAL; }); scrollAt.value = Math.max(0, (Math.min(...cols) - 1) * WIDE); }
    el.scrollLeft = scrollAt.value;
    const wheel = (e: WheelEvent) => { if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return; e.preventDefault(); el.scrollLeft += e.deltaY; };
    el.addEventListener('wheel', wheel, { passive: false });
    // 화면은 정수 픽셀로만 움직이므로 남은 소수는 다음으로 넘긴다
    let rx = 0, ry = 0;
    const letGo = glides((dx, dy) => { rx += dx; ry += dy; const x = Math.trunc(rx), y = Math.trunc(ry); rx -= x; ry -= y; el.scrollLeft += x; el.scrollTop += y; hideTip(); });
    return () => { letGo(); el.removeEventListener('wheel', wheel); };
  }, []);
  useEffect(() => { if (!wanted?.size) return; const cols = TECHS.filter((t) => wanted.has(t.id) && (q || !has(g, t.id))).map(colOf); if (cols.length) box.current!.scrollTo({ left: Math.max(0, (Math.min(...cols) - 1) * WIDE), behavior: 'smooth' }); }, [q, mega.value]);
  const wants = mega.value ? TECHS.filter((t) => t.mega?.includes(mega.value)) : [];
  return <div class="research"><header><b>한 달 연구 <Calc title="한 달 연구" rows={[['연구소', num(labs)], ['시설 운용', num(site)], ...FIELDS.map((f) => [FIELD_NAME[f], num(income.total[f])] as [string, string])]} total={num(FIELDS.reduce((a, f) => a + income.total[f], 0))}>{num(FIELDS.reduce((a, f) => a + income.total[f], 0))}</Calc> <small class="muted">연구소 {num(labs)} · 시설 {num(site)}</small></b>
      {needRows(g).length > 0 && <Tip class="warn" body={() => <Trace title="필요 연구량 배율" rows={needRows(g)} total={times(needRows(g).reduce((a, r) => a * r[2], 1))} />}>필요 연구량 {times(needRows(g).reduce((a, r) => a * r[2], 1))}</Tip>}
      <EarthLink />
      <input placeholder="기술·시설 찾기" aria-label="기술·시설 찾기" value={word.value} onInput={(e) => { word.value = e.currentTarget.value; mega.value = ''; }} />{q && <span class="muted">{wanted!.size}개</span>}
      <select aria-label="거대 미션" value={mega.value} onChange={(e) => { mega.value = e.currentTarget.value; word.value = ''; }}><option value="">거대 미션 고르기</option>{Object.entries(MEGA).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>{wants.length > 0 && <span class="muted">필요한 기술 {wants.filter((t) => has(g, t.id)).length} / {wants.length}</span>}
      <label class="check"><input type="checkbox" checked={g.research.auto} onChange={(e) => act((s) => { s.research.auto = e.currentTarget.checked; })} /> 대상이 없으면 저절로 고르기</label></header>
    <div class="techs" ref={box} onScroll={(e) => { scrollAt.value = e.currentTarget.scrollLeft; }}>
      <div class="zone-row"><div class="field" />{zones.map((n, i) => <span key={i} class={`zone z${i + 1}`} style={{ width: `${n * WIDE}px` }}><b>{STAGE_NAME[i + 1]}</b></span>)}<span class="zone z6" style={{ width: `${5 * WIDE}px` }}><b>반복 연구</b></span></div>
      {FIELDS.map((f) => { const open = new Map(choices(g, f).map((c) => [c.id, c.ratio])); return <div class="tech-row" key={f}><FieldCell f={f} income={income} /><div class="cells" style={{ gridTemplateColumns: `repeat(${TOTAL + 5}, ${WIDE}px)` }}>
        {zones.map((n, i) => <span key={i} class={`back z${i + 1}`} style={{ left: `${starts[i] * WIDE}px`, width: `${n * WIDE}px` }} />)}<span class="back z6" style={{ left: `${TOTAL * WIDE}px`, width: `${5 * WIDE}px` }} />
        {lineOf(g, f).map((t) => <Cell key={t.id} t={t} col={colOf(t)} income={income} ratio={open.get(t.id)} lit={!!wanted?.has(t.id)} dim={!!wanted && !wanted.has(t.id)} />)}<Repeats f={f} income={income} /></div></div>; })}
    </div></div>;
}
