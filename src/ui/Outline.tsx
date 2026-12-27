import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { RESOURCES, RULES, facilityDef, resource } from '../sim/data';
import { nameIn, siteOf } from '../sim/site';
import { laborRoom } from '../sim/labor';
import { abandonProblem, colonyOf, isLocal, missionDays } from '../sim/missions';
import { abandonColony } from '../sim/state';
import { fleet, freeShuttles, isHaul } from '../sim/transport';
import { bodyOf } from '../sim/explore';
import { FIELDS, FIELD_NAME, amountOf, effectText } from '../sim/effects';
import { POLICIES, policyDef } from '../sim/policy';
import { ComingLines } from './Events';
import { MegaLines, megaCount, openLate } from './Mega';
import { leftText, statTab } from './Society';
import { incomeOf } from '../sim/research';
import { IncomeTrace, labsNow, progressOf } from './Research';
import { Picture, openShips, shipStatus } from './Ships';
import type { Colony, Mission, ResourceId } from '../sim/types';
import { act, colonyIcon, dialog, hereColony, openSurvey, reportOf, rev, state, tab, visitColony } from '../app/store';
import { Bar, Calc, Tip } from './bits';
import { cargoText, missionName, placeName, showMission } from './Mission';
import { amounts, num, toward } from './format';

/** 화면 오른쪽 끝의 진행 요약 (13.9). 항목은 단계가 진행될 때마다 여기에 더한다 */
export const outlineOpen = signal(true);
const folded = signal<ReadonlySet<string>>(new Set());
const fold = (keys: string[], close: boolean) => { const next = new Set(folded.value); for (const k of keys) if (close) next.add(k); else next.delete(k); folded.value = next; };
const Arrow = ({ id, label }: { id: string; label: string }) => { const shut = folded.value.has(id); return <button class="arrow" aria-expanded={!shut} aria-label={`${label} ${shut ? '펴기' : '접기'}`} onClick={() => fold([id], !shut)}>{shut ? '▸' : '▾'}</button>; };
/** 접고 펼 수 있는 항목. 제목 어디를 눌러도 접힌다 */
function Group({ id, title, count, tool, children }: { id: string; title: string; count?: ComponentChildren; tool?: ComponentChildren; children: ComponentChildren }) {
  const shut = folded.value.has(id);
  return <section><header><button class="fold" aria-expanded={!shut} onClick={() => fold([id], !shut)}><i>{shut ? '▸' : '▾'}</i>{title}<small>{count}</small></button>{!shut && tool}</header>{!shut && children}</section>;
}
const LIFE: ResourceId[] = ['food', 'water', 'goods'];
/** 부족한 것만. 식량·물·소비재는 매달 모자라는 양, 거주·편의·관리력은 모자라는 크기, 자원은 줄고 있는 가짓수 */
function lacks(c: Colony) {
  const r = reportOf(c), out: { icon: string; name: string; value: number; note: string }[] = [];
  const short = (id: ResourceId) => Math.max(0, c.stock[id] - r.after[id]) + (r.missing[id] ?? 0);
  for (const id of LIFE) if (short(id) > 0.05) out.push({ icon: resource[id].icon, name: resource[id].name, value: short(id), note: '매달 모자라는 양' });
  const housing = c.people - r.housing, comfort = c.people * siteOf(state(), c).env - r.comfort;
  if (housing > 0.05) out.push({ icon: '🏠', name: '거주', value: housing, note: '모자라는 자리 (단위)' });
  if (comfort > 0.05) out.push({ icon: '🎭', name: '편의', value: comfort, note: '비율 1.00까지 모자라는 양' });
  const falling = RESOURCES.filter((x) => !LIFE.includes(x.id) && short(x.id) > 0.05);
  if (falling.length) out.push({ icon: '📦', name: '자원', value: falling.length, note: `줄고 있는 자원: ${falling.map((x) => `${x.name} −${num(short(x.id))}`).join(', ')}` });
  const room = laborRoom(state(), c).balance;
  if (room < -0.05) out.push({ icon: '👷', name: '관리력', value: -room, note: '모자라는 관리력' });
  return out;
}
/** 파손된 시설과 복구하는지 */
function wrecks(c: Colony) {
  const works = state().missions, out = c.facilities.filter((f) => f.broken).map((f) => { const m = works.find((x) => x.kind === 'repair' && x.facilityId === f.id); return { id: f.id, name: `${facilityDef(f.type).icon} ${nameIn(c, f)}`, note: m ? m.status === 'waiting' ? '복구 대기' : `복구 ${Math.floor(m.progress * 100)}%` : '복구하지 않음', fixing: !!m }; });
  return out;
}
/** 그 거점에서 벌어지는 공사와 해동. 다른 곳에서 보낸 건설 묶음은 짓는 거점에 적는다 */
const worksAt = (c: Colony) => state().missions.filter((m) => (m.kind === 'expedition' ? (m.to ?? m.colonyId) === c.id : (isLocal(m) || m.kind === 'thaw') && m.colonyId === c.id));
function WorkLine({ m }: { m: Mission }) {
  const own = isLocal(m) || m.kind === 'thaw';
  const late = (m.kind === 'build' || m.kind === 'move') && m.late, left = Math.ceil(late ? late.left : missionDays(state(), m) * (1 - m.progress));
  return <button class="work" onClick={() => { if (m.kind === 'thaw') { visitColony(colonyOf(state(), m.colonyId)); tab.value = 'people'; } else showMission(m); }}><span>{m.kind === 'thaw' ? `해동 ${num(m.people)}명${m.to === undefined ? '' : ` → ${colonyOf(state(), m.to).name}`}` : missionName(state(), m)}</span><small>{m.status === 'paused' ? '중지' : late ? <span class="warn">지반 +{left}일</span> : own ? `${num(left)}일` : `${Math.floor(m.progress * 100)}%`}</small><Bar value={m.progress} kind={m.status === 'paused' ? '' : 'good'} /></button>;
}
function askAbandon(c: Colony) {
  const why = abandonProblem(state(), c), machines = (m: { active: number; stored: number }) => m.active + m.stored;
  dialog.value = why ? { title: '거점을 버릴 수 없음', ok: '확인', lines: [why], action: () => {} } : { title: `${c.name} 버리기`, ok: '버리기', lines: ['모든 시설이 멈춥니다. 다시 쓰려면 다른 거점에서 재건 미션을 보내야 합니다.', ...(c.kind === 'orbit' ? ['버린 우주 거점은 2년에서 10년 사이에 궤도에서 떨어집니다. 대기가 엷은 천체에서는 잔해가 지표의 타일 하나를 막습니다.'] : []), `남는 것: 시설 ${c.facilities.length}개, 드론 ${machines(c.drones)}, 안드로이드 ${machines(c.androids)}, ${amounts(c.stock)}`, '버려 둔 기간이 길수록 시설이 파손되고 비축이 줄어듭니다.'], action: () => { act((x) => abandonColony(x, c)); } };
}
function Colonies() {
  const g = state(), live = g.colonies.filter((c) => !c.abandoned), busy = live.filter((c) => worksAt(c).length).map((c) => `c${c.id}`), shut = busy.length > 0 && busy.every((k) => folded.value.has(k));
  const seen = hereColony();
  return <Group id="colonies" title="거점" count={g.colonies.length} tool={busy.length > 0 && <button class="all" onClick={() => fold(busy, !shut)}>{shut ? '진행 모두 펴기' : '진행 모두 접기'}</button>}>
    {g.colonies.map((c) => {
      const works = c.abandoned ? [] : worksAt(c), going = works.filter((m) => m.status !== 'waiting'), list = c.abandoned ? [] : lacks(c), down = c.abandoned ? [] : wrecks(c);
      return <div class="colony" key={c.id}><div class="line">{works.length ? <Arrow id={`c${c.id}`} label={`${c.name} 진행`} /> : <span class="arrow" />}
        <button class={`name ${seen === c ? 'here' : ''}`} onClick={() => { visitColony(c); tab.value = 'map'; }}>{colonyIcon(c)} {c.name}{c.abandoned ? <small> 버려짐</small> : null}</button>{c.kind !== 'ship' && !c.abandoned && <button class="drop" title="거점 버리기" onClick={() => askAbandon(c)}>버리기</button>}</div>
        {list.length + down.length > 0 && <div class="needs">{list.length > 0 && <Tip class="lacks" body={() => <div class="trace"><b>{c.name}에서 부족한 것</b>{list.map((x) => <div key={x.name}><span>{x.icon} {x.name} {num(x.value)}</span><span class="note">{x.note}</span></div>)}</div>}>{list.map((x) => <span key={x.name}>{x.icon}{num(x.value)}</span>)}</Tip>}
          {down.length > 0 && <Tip class="wrecks" body={() => <div class="trace"><b>{c.name}의 파손된 시설 {down.length}개</b>{down.slice(0, 12).map((x) => <div key={x.id}><span>{x.name}</span><span class={x.fixing ? 'pos' : 'bad'}>{x.note}</span></div>)}{down.length > 12 && <p>그 밖에 {down.length - 12}개</p>}<p>누르면 시설 표에서 한꺼번에 복구할 수 있습니다.</p></div>}><button onClick={() => { visitColony(c); tab.value = 'facilities'; }}>💥{down.length}</button></Tip>}</div>}
        {works.length > 0 && !folded.value.has(`c${c.id}`) && <div class="works">{going.map((m) => <WorkLine key={m.id} m={m} />)}{works.length > going.length && <button class="wait" onClick={() => { tab.value = 'missions'; }}>대기 {works.length - going.length}개</button>}</div>}</div>;
    })}</Group>;
}
function Ships() {
  const g = state(), list = g.ships.map((x) => ({ x, s: shipStatus(g, x) })).sort((a, b) => Number(a.s.kind === 'idle') - Number(b.s.kind === 'idle') || a.s.left - b.s.left || a.x.no - b.x.no), idle = list.filter((r) => r.s.kind === 'idle').length;
  return <Group id="ships" title="화물선" count={`${list.length}${idle ? ` (${idle} 놀고 있음)` : ''}`} tool={<button class="all" onClick={() => openShips()}>목록</button>}>
    {list.map(({ x, s }) => <button class="work" key={x.id} onClick={() => openShips([x.id])}><Tip body={() => <div class="trace"><b>{x.name}</b><Picture s={s} tier={x.tier} /><div><span>상태</span><span>{s.text}</span></div>{s.cargo && <p>{s.cargo}</p>}</div>}>{x.name} <small class={s.kind === 'wait' ? 'warn' : ''}>{s.kind === 'idle' ? s.from.name : s.to ? `→ ${s.to.name}` : s.text}</small></Tip><small>{s.left > 0 ? `${num(s.left)}일` : s.kind === 'idle' ? '정박' : '대기'}</small>{s.days > 0 && <Bar value={1 - s.left / s.days} kind="good" />}</button>)}
    {!list.length && <div class="flight"><small>아직 화물선이 없음</small></div>}</Group>;
}
function Shuttles() {
  const g = state(), D = RULES.shuttle.days, list = g.missions.flatMap((m) => (isHaul(m) ? m.flights.map((f) => ({ m, f })) : [])).sort((a, b) => a.f.left - b.f.left), bodies = [...new Set(g.colonies.filter((c) => !c.abandoned).map((c) => c.bodyId))].filter((id) => fleet(g, id));
  return <Group id="shuttles" title="셔틀" count={bodies.reduce((a, id) => a + fleet(g, id), 0)}>
    {bodies.map((id) => <div class="flight" key={id}><span>{bodies.length > 1 ? `${bodyOf(g, id).name} 대기 중` : '대기 중'}</span><small>{freeShuttles(g, id)}대</small></div>)}
    {list.map(({ m, f }, i) => { const out = f.left > D, from = placeName(g, m.colonyId), to = m.colonyId === m.to && m.kind === 'transport' ? '귀환 화물' : placeName(g, m.to), days = out ? f.left - D : f.left;
      return <button class="work" key={i} onClick={() => { tab.value = 'missions'; }}><Calc title={missionName(g, m)} rows={[['상태', out ? `${toward(to)} 가는 중` : `${toward(from)} 돌아오는 중`], ['남은 날', `${days}일`], ['실은 양', out ? `${num(f.slots)} / ${RULES.shuttle.capacity}칸` : '빈 셔틀']]} note={out && f.cargo ? cargoText(f.cargo) : undefined}>{out ? `→ ${to}` : `← ${from}`}</Calc><small>{days}일</small><Bar value={1 - days / D} kind={out ? 'good' : ''} /></button>; })}</Group>;
}
function Studies() {
  const g = state(), income = incomeOf(g, labsNow(g)), none = FIELDS.filter((f) => !g.research.queue[f].length).length, open = () => { tab.value = 'research'; };
  return <Group id="research" title="연구" count={none ? <span class="warn">대상 없음 {none}</span> : `+${num(FIELDS.reduce((a, f) => a + income.total[f], 0))}/월`} tool={<button class="all" onClick={open}>연구 (R)</button>}>
    {FIELDS.map((f) => { const p = progressOf(g, f, income); return <button class="work" key={f} onClick={open}><Tip class="calc" body={() => <IncomeTrace g={g} f={f} income={income} />}>{FIELD_NAME[f]} {p ? <small>{p.name}</small> : <small class="warn">연구 대상 없음</small>}</Tip><small>{p ? isFinite(p.months) ? p.months < 24 ? `${Math.max(1, Math.ceil(p.months))}개월` : `${(p.months / 12).toFixed(1)}년` : '멈춤' : ''}</small>{p && <Bar value={p.share} kind="good" />}</button>; })}</Group>;
}
/** 기본이 아닌 정책과 시행을 기다리는 정책 */
function Policies() {
  const g = state(), wide = POLICIES.filter((p) => g.policy.all[p.id] !== p.base), open = () => { tab.value = 'policy'; }, own = g.colonies.filter((c) => !c.abandoned).flatMap((c) => Object.entries(g.policy.here[c.id] ?? {}).map(([id, o]) => ({ c, p: policyDef(id), o }))), text = (id: string, o: string | null) => (o ? policyDef(id).options.find((x) => x.id === o)!.name : '전역 정책');
  return <Group id="policy" title="정책" count={wide.length + own.length || '기본'} tool={<button class="all" onClick={open}>정책 (P)</button>}>
    {wide.map((p) => <button class="work" key={p.id} onClick={open}><Calc title={`${p.name}: ${text(p.id, g.policy.all[p.id])}`} rows={[]} note={p.options.find((o) => o.id === g.policy.all[p.id])!.text}>{p.name}</Calc><small>{text(p.id, g.policy.all[p.id])}</small></button>)}
    {own.map(({ c, p, o }) => <button class="work" key={`${c.id}${p.id}`} onClick={open}><span>{p.name} <small>{c.name}</small></span><small>{text(p.id, o)}</small></button>)}
    {g.policy.next.map((x) => <button class="work" key={`n${x.id}${x.colony}`} onClick={open}><span class="warn">{policyDef(x.id).name} → {text(x.id, x.option)}</span><small>{Math.ceil((x.day - g.day) / 30)}개월 뒤</small></button>)}</Group>;
}
/** 걸려 있는 모디파이어. 이름이 같은 것은 한 줄로 묶는다 */
function Modifiers() {
  const g = state(), list = g.modifiers.filter((m) => m.target !== 'none'), names = [...new Set(list.map((m) => m.name))];
  if (!names.length) return null;
  return <Group id="modifiers" title="모디파이어" count={names.length} tool={<button class="all" onClick={() => { tab.value = 'stats'; statTab.value = 'modifiers'; }}>목록</button>}>
    {names.map((n) => { const mine = list.filter((m) => m.name === n), long = mine.reduce((a, m) => ((m.days === null ? Infinity : m.from + m.days) > (a.days === null ? Infinity : a.from + a.days) ? m : a)); return <button class="work" key={n} onClick={() => { tab.value = 'stats'; statTab.value = 'modifiers'; }}><Calc title={n} rows={mine.map((m) => [effectText(m, amountOf(m, g.day)), `${g.colonies.find((c) => c.id === m.colonyId)?.name ?? '전체'} · ${leftText(g, m)}`])}>{n}</Calc><small>{leftText(g, long)}</small>{long.days !== null && <Bar value={1 - (g.day - long.from) / long.days} />}</button>; })}</Group>;
}
function Surveys() {
  const g = state(), list = g.missions.filter((m) => m.kind === 'survey');
  return <Group id="surveys" title="탐사" count={list.length} tool={<button class="all" onClick={() => openSurvey()}>새 탐사</button>}>
    {list.map((m) => { const left = Math.ceil(missionDays(state(), m) * (1 - m.progress)); return <button class="work" key={m.id} onClick={() => showMission(m)}><Calc title={missionName(g, m)} rows={m.status === 'waiting' ? [['상태', '대기'], ['모자람', m.missing.join(', ') || '차례를 기다림']] : m.legs.map(([n, d], i) => [n, i < m.at ? '마침' : i === m.at ? `${d - m.days}일 남음` : `${d}일`])}>{missionName(g, m)}</Calc><small>{m.status === 'waiting' ? '대기' : `${num(left)}일`}</small><Bar value={m.progress} kind={m.status === 'waiting' ? '' : 'good'} /></button>; })}
    {!list.length && <div class="flight"><small>진행 중인 탐사 없음</small></div>}</Group>;
}
const Megas = () => <Group id="megas" title="거대 미션" count={megaCount(state())} tool={<button class="all" onClick={() => openLate('megas')}>거대 (G)</button>}><MegaLines /></Group>;
const Coming = () => <Group id="coming" title="다가오는 사건" count={state().coming.length}><ComingLines /></Group>;
export function Outline() {
  rev.value;
  if (!outlineOpen.value) return <button class="outline-open" title="진행 요약 펴기" aria-label="진행 요약 펴기" onClick={() => { outlineOpen.value = true; }}>«</button>;
  return <aside class="outline" aria-label="진행 요약"><header class="top"><b>진행 요약</b><button title="진행 요약 접기" aria-label="진행 요약 접기" onClick={() => { outlineOpen.value = false; }}>»</button></header><Colonies />{!state().arriving && <Studies />}<Ships /><Shuttles />{!state().arriving && <><Surveys /><Coming /><Policies /><Modifiers /><Megas /></>}</aside>;
}
