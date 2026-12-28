import { HeatTip, heatOf } from './Heat';
import { signal } from '@preact/signals';
import { FIELDS, FIELD_NAME } from '../sim/effects';
import { incomeOf } from '../sim/research';
import { SocialCell, statTab } from './Society';
import { labsNow, progressOf } from './Research';
import { RULES, TECHS, resource } from '../sim/data';
import { crewOf, laborRoom } from '../sim/labor';
import { monthsLeft } from '../sim/tick';
import { sleepersOf } from '../sim/missions';
import { has } from '../sim/research';
import { aboard } from '../sim/transport';
import { colony, playing, rev, report, reportOf, scope, scopeNow, speed, state, tab, watching } from '../app/store';
import type { Colony, GameState, ResourceId } from '../sim/types';
import { Calc, Row, Tip } from './bits';
import { comfortRatioRows, comfortRows, housingRatioRows, housingRows, ratioText, roomRows } from './traces';
import { dateText, num, sinceText, pct, signed, signedInt } from './format';
import { openMenu } from './Menu';

const GROUPS: ResourceId[][] = [
  ['food', 'water', 'ore', 'rareOre', 'volatiles', 'carbon'], ['metal', 'polymer', 'goods', 'parts', 'precision'],
  ['alloy', 'composite', 'frame', 'antimatter', 'swarm'], ['energy', 'fissionFuel', 'fusionFuel', 'propellant'],
];
/** 후반 자원은 기술을 얻거나 비축이 생긴 뒤에만 보인다 */
const LATE: Partial<Record<ResourceId, string>> = { antimatter: 'energy20', swarm: 'space23' };
export const logOpen = signal(false);
export function resourceTip(id: ResourceId) {
  const all = scopeNow() === 'all' ? living() : [];
  if (all.length > 1) return <div class="trace"><b>{resource[id].icon} {resource[id].name} · 모든 거점</b>
    {all.map((c) => { const r = reportOf(c); return <div key={c.id}><span>{c.name}</span><span class={resourceClass(id, c)}>{num(c.stock[id])} / {num(r.caps[id])} <Net id={id} list={[c]} /></span></div>; })}
    <div class="sum"><span>합계</span><span>{num(all.reduce((a, c) => a + c.stock[id], 0))} ({signed(all.reduce((a, c) => a + reportOf(c).after[id] - c.stock[id], 0))})</span></div></div>;
  return hereTip(id);
}
export function hereTip(id: ResourceId, c: Colony = colony()) {
  const r = reportOf(c), { net, room } = netOf(id, c);
  const lines = r.lines.filter((l) => l.resource === id).sort((a, b) => b.amount - a.amount);
  return <div class="trace"><b>{resource[id].icon} {resource[id].name} · {c.name}</b>
    <div><span>비축 / 상한</span><span>{num(c.stock[id])} / {num(r.caps[id])}</span></div>
    {lines.map((l) => <div key={l.label}><span>{l.label}{l.count > 1 ? ` ×${l.count}` : ''}</span><span>{signed(l.amount)}</span></div>)}
    {r.discarded[id] > 0.05 && <div><span>상한 초과로 버림</span><span>−{num(r.discarded[id])}</span></div>}
    <div class="sum"><span>다음 달 변동</span><span>{signed(net)}</span></div>{room !== null && <div><span>가득 차서 줄인 가동률이 100%라면</span><span>({signed(room)})</span></div>}</div>;
}
/** 셔틀에 타고 있거나 다른 곳에서 공사하는 사람과 기계 */
function inTransit(g: GameState) {
  const out = { people: 0, drones: 0, androids: 0, full: 0 };
  const add = (x: Partial<typeof out>) => { for (const k of ['people', 'drones', 'androids', 'full'] as const) out[k] += x[k] ?? 0; };
  for (const m of g.missions) if (m.status === 'active') { if (m.kind === 'expedition') add(m.party); if (m.kind === 'transport') add(aboard(m)); }
  return out;
}
/** 다음 달 증감. room = 가득 차서 시설이 덜 도는 동안, 모두 돌렸다면 늘었을 양. 아니면 null */
export function netOf(id: ResourceId, c: Colony) {
  const r = reportOf(c), net = r.after[id] - c.stock[id];
  return { net, room: r.after[id] >= r.caps[id] - 0.5 && r.free[id] > Math.max(0, net) + 0.05 ? r.free[id] : null };
}
/** 증감 글자: 늘면 녹색, 줄면 적색, 가득 찬 자원은 괄호 안에 여유량 */
export function Net({ id, list, cls = '' }: { id: ResourceId; list: Colony[]; cls?: string }) {
  const all = list.map((c) => netOf(id, c)), full = all.some((x) => x.room !== null), v = all.reduce((a, x) => a + (x.room ?? x.net), 0);
  return <small class={`${cls} ${v < -0.05 ? 'neg' : v > 0.05 ? 'pos' : 'muted'} ${full ? 'room' : ''}`}>{full ? `(${signed(v)})` : signed(v)}</small>;
}
const living = () => state().colonies.filter((c) => !c.abandoned);
function resourceClass(id: ResourceId, c: Colony) {
  const r = reportOf(c), net = r.after[id] - c.stock[id];
  if (id === 'food' || id === 'water') { if (r.life[id] > 0) return 'bad'; }
  if (id === 'energy' && (r.shortage.energy ?? 0) > 0) return 'bad';
  const left = monthsLeft(c.stock[id], net);
  if (left !== null && left < RULES.economy.warningMonths) return 'warn';
  return c.stock[id] >= r.caps[id] - 0.5 ? 'full' : '';
}
export function setPlaying(v: boolean) { if (!state().over) playing.value = v; }
export function TopBar() {
  rev.value;
  const s = state(), c = colony(), r = report(), crew = crewOf(s.missions, c.id), room = laborRoom(s, c).balance;
  const list = scopeNow() === 'all' ? living() : [c], away = scopeNow() === 'all' ? inTransit(s) : { people: 0, drones: 0, androids: 0, full: 0 }, total = (f: (x: Colony) => number) => list.reduce((a, x) => a + f(x), 0);
  const mark = (id: ResourceId) => { const k = list.map((x) => resourceClass(id, x)); return (['bad', 'warn'] as const).find((x) => k.includes(x)) ?? (k.every((x) => x === 'full') ? 'full' : ''); };
  const machines = (m: { active: number; stored: number }) => m.active + m.stored;
  const labor = (k: 'human' | 'drone' | 'android', total: number) => `${num(r.labor.used[k] + crew[k])}/${num(total)}`;
  const warnings = s.log.filter((l) => l.kind === 'bad' || l.kind === 'warn').length;
  const seen = (id: ResourceId) => !LATE[id] || has(s, LATE[id]!) || s.colonies.some((x) => x.stock[id] > 0);
  return <header class={`topbar ${seen('antimatter') || seen('swarm') ? 'late' : ''}`}>
    <div class="clock">
      <Tip body={() => <div class="trace"><b>{s.startYear}년에 도착</b><Row name="도착 이후">{sinceText(s)}</Row></div>}><b>{dateText(s)}</b></Tip>
      <div class="speeds">
        <button class={playing.value ? '' : 'on'} title="정지·재생 (스페이스)" aria-label={playing.value ? '정지' : '재생'} onClick={() => setPlaying(!playing.value)}>{playing.value ? '⏸' : '▶'}</button>
        {RULES.time.speeds.map((x, i) => <button key={x} class={speed.value === i ? 'on' : ''} title={`${x}배 (${i + 1})`} onClick={() => { speed.value = i; setPlaying(true); }}>{x}</button>)}
      </div>
    </div>
    <div class="scope"><button class={scopeNow() === 'all' ? 'on' : ''} title="인구와 자원을 모든 거점 합계로 봅니다" onClick={() => { scope.value = 'all'; }}>전체</button><button class={scopeNow() === 'here' ? 'on' : ''} disabled={watching()} title={watching() ? '항성계 화면에서는 모든 거점의 합계만 봅니다' : '보고 있는 거점만 봅니다'} onClick={() => { scope.value = 'here'; }}>이 거점</button></div>
    <div class="cell people" onClick={() => { tab.value = 'people'; }}>
      <span>깨어 있음 <Calc title="깨어 있는 사람" rows={[...list.map((x): [string, string] => [x.name, num(x.people * 100)]), ...(away.people ? [['이동 중', num(away.people * 100)] as [string, string]] : [])]} total={`${num((total((x) => x.people) + away.people) * 100)}명`} class="bare"><b>{num((total((x) => x.people) + away.people) * 100)}</b></Calc></span><span>동면 <b>{num(total(sleepersOf) + away.full)}</b></span><span>드론 <b>{total((x) => machines(x.drones)) + away.drones}</b> · 안드 <b>{total((x) => machines(x.androids)) + away.androids}</b></span>
    </div>
    {GROUPS.map((g, i) => <div key={i} class="cell resources" onClick={() => { tab.value = 'resources'; }}>
      {g.filter(seen).map((id) => { return <Tip key={id} class={mark(id)} body={() => resourceTip(id)}><i>{resource[id].icon}</i><b>{num(total((x) => x.stock[id]))}</b><Net id={id} list={list} /></Tip>; })}
    </div>)}
    <div class="cell balance" onClick={() => { tab.value = 'people'; }}>
      <div><span title={c.name}>남는 관리력</span><Calc title={`${c.name}의 남는 관리력`} {...roomRows(c)} class="bare"><b class={room < 0 ? 'bad' : room > 0 ? 'pos' : ''}>{signedInt(room)}</b></Calc></div>
      <div class="who"><span>사람 <em>{labor('human', c.people)}</em></span><span>드론 <em>{labor('drone', machines(c.drones))}</em></span><span>안드 <em>{labor('android', machines(c.androids))}</em></span></div>
    </div>
    <div class="cell people" onClick={() => { tab.value = 'research'; }}>
      {(() => { const income = incomeOf(s, labsNow(s)), none = FIELDS.filter((f) => !s.research.queue[f].length).length; return <Tip body={() => <div class="trace"><b>🔬 연구 (매달)</b>{FIELDS.map((f) => { const p = progressOf(s, f, income); return <Row key={f} name={`${FIELD_NAME[f]} +${num(income.total[f])}`}>{p ? `${p.name} ${pct(p.share)}` : <span class="warn">대상 없음</span>}</Row>; })}</div>}>🔬 연구 <b class={none ? 'warn' : ''}>{num(FIELDS.reduce((a, f) => a + income.total[f], 0))}</b><br /><small class="muted">기술 {s.research.done.length}/{TECHS.length}</small></Tip>; })()}
    </div>
    <SocialCell />
    <div class="cell people ratios">
      <Calc title={`${c.name}의 편의 비율`} rows={[...comfortRows(c), ...comfortRatioRows(c)]} total={ratioText(r.comfortRatio)} note="1.00 이상이면 충분합니다." class="bare">편의 <b class={(r.comfortRatio ?? 1) < 1 ? 'warn' : ''}>{ratioText(r.comfortRatio)}</b></Calc>
      <Calc title={`${c.name}의 거주 비율`} rows={[...housingRows(c), ...housingRatioRows(c)]} total={ratioText(r.housingRatio)} note="1.00 이상이면 충분합니다." class="bare">거주 <b class={(r.housingRatio ?? 1) < 1 ? 'warn' : ''}>{ratioText(r.housingRatio)}</b></Calc>
      <Tip body={() => { const h = heatOf(s, c); return h ? <HeatTip h={h} c={c} /> : null; }}><button class="plain" onClick={(e) => { e.stopPropagation(); tab.value = 'stats'; statTab.value = 'heat'; }}>과열 <b class={r.heatLoss ? 'bad' : ''}>{pct(r.overheat)}</b></button></Tip>
    </div>
    <div class="menu">
      <button title="지난 알림" onClick={() => { logOpen.value = !logOpen.value; }}>🔔 {warnings}</button>
      <button title="메뉴" onClick={openMenu}>☰<span> 메뉴</span></button>
    </div>
  </header>;
}
