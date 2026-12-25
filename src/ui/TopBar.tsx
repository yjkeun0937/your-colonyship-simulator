import { signal } from '@preact/signals';
import { RULES, resource } from '../sim/data';
import { crewOf, laborRoom } from '../sim/labor';
import { monthsLeft } from '../sim/tick';
import { colony, playing, rev, report, speed, state, tab } from '../app/store';
import type { ResourceId } from '../sim/types';
import { Row, Tip } from './bits';
import { dateText, num, sinceText, pct, signed, signedInt } from './format';
import { openMenu } from './Menu';

const GROUPS: ResourceId[][] = [
  ['food', 'water', 'ore', 'rareOre', 'volatiles', 'carbon'], ['metal', 'polymer', 'goods', 'parts', 'precision'],
  ['alloy', 'composite', 'frame'], ['energy', 'fissionFuel', 'fusionFuel', 'propellant'],
];
export const logOpen = signal(false);
export function resourceTip(id: ResourceId) {
  const r = report(), c = colony(), net = r.after[id] - c.stock[id];
  const lines = r.lines.filter((l) => l.resource === id).sort((a, b) => b.amount - a.amount);
  return <div class="trace"><b>{resource[id].icon} {resource[id].name}</b>
    <div><span>비축 / 상한</span><span>{num(c.stock[id])} / {num(r.caps[id])}</span></div>
    {lines.map((l) => <div key={l.label}><span>{l.label}{l.count > 1 ? ` ×${l.count}` : ''}</span><span>{signed(l.amount)}</span></div>)}
    {r.discarded[id] > 0.05 && <div><span>상한 초과로 버림</span><span>−{num(r.discarded[id])}</span></div>}
    <div class="sum"><span>다음 달 변동</span><span>{signed(net)}</span></div></div>;
}
function resourceClass(id: ResourceId) {
  const r = report(), c = colony(), net = r.after[id] - c.stock[id];
  if (id === 'food' || id === 'water') { if (r.life[id] > 0) return 'bad'; }
  if (id === 'energy' && (r.shortage.energy ?? 0) > 0) return 'bad';
  const left = monthsLeft(c.stock[id], net);
  if (left !== null && left < RULES.economy.warningMonths) return 'warn';
  return c.stock[id] >= r.caps[id] - 0.5 ? 'full' : '';
}
export function setPlaying(v: boolean) { if (!state().over) playing.value = v; }
export function TopBar() {
  rev.value;
  const s = state(), c = colony(), r = report(), crew = crewOf(s.missions, c.id), room = laborRoom(c, s.missions).balance;
  const machines = (m: { active: number; stored: number }) => m.active + m.stored;
  const labor = (k: 'human' | 'drone' | 'android', total: number) => `${num(r.labor.used[k] + crew[k])}/${num(total)}`;
  const warnings = s.log.filter((l) => l.kind === 'bad' || l.kind === 'warn').length;
  return <header class="topbar">
    <div class="clock">
      <Tip body={() => <div class="trace"><b>{s.startYear}년에 도착</b><Row name="도착 이후">{sinceText(s)}</Row></div>}><b>{dateText(s)}</b></Tip>
      <div class="speeds">
        <button class={playing.value ? '' : 'on'} title="정지·재생 (스페이스)" aria-label={playing.value ? '정지' : '재생'} onClick={() => setPlaying(!playing.value)}>{playing.value ? '⏸' : '▶'}</button>
        {RULES.time.speeds.map((x, i) => <button key={x} class={speed.value === i ? 'on' : ''} title={`${x}배 (${i + 1})`} onClick={() => { speed.value = i; setPlaying(true); }}>{x}</button>)}
      </div>
    </div>
    <div class="cell people" onClick={() => { tab.value = 'people'; }}>
      <span>깨어 있음 <b>{num(c.people * 100)}</b></span><span>동면 <b>{num(s.sleepers)}</b></span><span>드론 <b>{machines(c.drones)}</b> · 안드 <b>{machines(c.androids)}</b></span>
    </div>
    {GROUPS.map((g, i) => <div key={i} class="cell resources" onClick={() => { tab.value = 'resources'; }}>
      {g.map((id) => { const net = r.after[id] - c.stock[id]; return <Tip key={id} class={resourceClass(id)} body={() => resourceTip(id)}><i>{resource[id].icon}</i><b>{num(c.stock[id])}</b><small class={net < -0.05 ? 'neg' : ''}>{signed(net)}</small></Tip>; })}
    </div>)}
    <div class="cell balance" onClick={() => { tab.value = 'people'; }}>
      <span>남는 관리력</span><b class={room < 0 ? 'bad' : room > 0 ? 'pos' : ''}>{signedInt(room)}</b>
      <span>사람 <em>{labor('human', c.people)}</em> 드론 <em>{labor('drone', machines(c.drones))}</em> 안드 <em>{labor('android', machines(c.androids))}</em></span>
    </div>
    <div class="cell people">
      <Tip body={() => <div class="trace"><b>편의 비율</b><Row name="총 편의">{num(r.comfort)}</Row><Row name="주민">{c.people}단위</Row><Row name="1.00 이상이면 충분">{r.comfortRatio?.toFixed(2) ?? '-'}</Row></div>}>편의 <b class={(r.comfortRatio ?? 1) < 1 ? 'warn' : ''}>{r.comfortRatio?.toFixed(2) ?? '-'}</b></Tip>
      <Tip body={() => <div class="trace"><b>거주 비율</b><Row name="총 거주">{num(r.housing)}</Row><Row name="주민">{c.people}단위</Row></div>}>거주 <b class={(r.housingRatio ?? 1) < 1 ? 'warn' : ''}>{r.housingRatio?.toFixed(2) ?? '-'}</b></Tip>
      <Tip body={() => <div class="trace"><b>천체 과열</b><Row name="들어오는 열">{num(r.heatIn)}</Row><Row name="방열소">{num(r.radiated)}</Row><Row name="쌓인 열">{num(s.heat[c.bodyId] ?? 0)}</Row></div>}>과열 <b class={r.heatLoss ? 'bad' : ''}>{pct(r.overheat)}</b></Tip>
    </div>
    <div class="menu">
      <button title="지난 알림" onClick={() => { logOpen.value = !logOpen.value; }}>🔔 {warnings}</button>
      <button title="메뉴" onClick={openMenu}>☰ 메뉴</button>
    </div>
  </header>;
}
