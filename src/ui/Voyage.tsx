import { signal } from '@preact/signals';
import { news } from '../app/sound';
import { useEffect } from 'preact/hooks';
import { ATM, TYPES } from '../world';
import { entries, resource } from '../sim/data';
import { asleep, sendProbes, suggest } from '../sim/departure';
import { bodiesOf, stageOf } from '../sim/explore';
import { nameIn, shipCells } from '../sim/site';
import { getWorld } from '../sim/world';
import type { VoyageLine } from '../sim/types';
import { act, enterSystem, refuse, rev, screen, state } from '../app/store';
import { Tip } from './bits';
import { num } from './format';
import { colorOf } from './Setup';
import { CELL } from './ShipView';

/** 항해 화면 (3.3, 13.21). 결과는 출발할 때 정해져 있고, 여기서는 차례로 보여 준다 */
type VTab = 'lines' | 'probes' | 'sum';
const TABS: [VTab, string][] = [['lines', '일어난 일'], ['probes', '탐사선 보내기'], ['sum', '요약']];
export const voyageTab = signal<VTab>('lines'), voyageGoing = signal(true), voyageSpeed = signal(1);
const vtab = voyageTab, going = voyageGoing, fast = voyageSpeed, picks = signal<string[]>([]), lit = signal(-1);
let shown: object | null = null;
const PER_SECOND = 2;
/** 지금 멈춰야 하는 지점: 탐사선을 고르기 전에는 95% */
const limit = () => (state().voyage!.sent ? 100 : 95);
function reach(at: number) {
  const v = state().voyage!, was = v.at;
  v.at = Math.min(limit(), at);
  news(v.lines.filter((l) => l.at > was && l.at <= v.at && l.tone !== 'none').map((l) => (l.tone === 'bad' ? 'warn' : 'good')), 1);
  if (was < 95 && v.at >= 95 && !v.sent) { vtab.value = 'probes'; picks.value = suggest(state()); }
  if (was < 100 && v.at >= 100) vtab.value = 'sum';
  rev.value++;
}
export function voyageKey(e: KeyboardEvent) {
  if (e.code === 'Space') { e.preventDefault(); going.value = !going.value; }
  else if (e.code === 'Tab') { e.preventDefault(); const i = TABS.findIndex(([k]) => k === vtab.value); vtab.value = TABS[(i + (e.shiftKey ? 2 : 1)) % 3][0]; }
  else if (e.code === 'Digit1' || e.code === 'Digit2') { fast.value = e.code === 'Digit1' ? 1 : 3; going.value = true; }
}
function Sky() {
  rev.value;
  const g = state(), v = g.voyage!, sys = getWorld(g.world).system, X0 = 340, X1 = 1660, x = X0 + (X1 - X0) * v.at / 100, y = 120, turned = v.at >= 90, burn = v.at < 10 || v.at >= 90 && v.at < 100, dep = Number(g.departure), years = g.startYear - dep, past = v.lines.map((l, i) => ({ l, i })).filter(({ l }) => l.at <= v.at && l.at < 100);
  const known = v.at >= 95, veil = v.veil && !known, disc = (cx: number, color: string, list: { au: number; color: string; phase: number }[]) => <>{list.slice(0, 7).map((b, i) => { const rx = 46 + i * (110 / Math.max(3, list.length)), ry = rx * 0.36, a = b.phase + v.at * 0.6 / (1 + i); return <g key={i}><ellipse cx={cx} cy={y} rx={rx} ry={ry} fill="none" stroke="#3a4a5c" stroke-width="1" /><circle cx={cx + rx * Math.cos(a)} cy={y + ry * Math.sin(a)} r={i > 3 ? 7 : 5} fill={b.color} /></g>; })}<circle cx={cx} cy={y} r="26" fill={color} /><circle cx={cx} cy={y} r="40" fill={color} opacity="0.25" /></>;
  const SUN = [['#9b8f84', 1], ['#d8b58a', 2.4], ['#5fa8dd', 0.7], ['#d4703f', 4], ['#d9b38c', 5.3], ['#d8c79a', 0.2]].map(([color, phase], i) => ({ au: i, color: color as string, phase: phase as number }));
  return <svg class="sky" viewBox="0 0 2000 250" role="img" aria-label="항해 지도">{Array.from({ length: 90 }, (_, i) => <circle key={i} cx={(i * 733) % 2000} cy={(i * 397) % 250} r={i % 5 ? 0.9 : 1.7} fill="#cfe0f2" opacity={0.25 + (i % 4) * 0.15} />)}
    {disc(170, '#ffd46a', SUN)}<text x="170" y="222" class="big">태양계</text>
    {disc(1830, veil ? '#8b97a5' : sys.star.color, veil ? [] : sys.bodies.filter((b) => b.kind === 'planet').sort((a, b) => a.au - b.au).map((b) => ({ au: b.au, color: known ? colorOf(b) : '#8b97a5', phase: b.phase })))}<text x="1830" y="222" class="big">{veil ? '아직 모르는 항성계' : `${sys.star.name} 항성계`}</text>
    <line x1={X0} y1={y} x2={X1} y2={y} stroke="#53667a" stroke-width="4" stroke-dasharray="4 9" /><line x1={X0} y1={y} x2={x} y2={y} stroke="#7cc4f5" stroke-width="4" />
    {Array.from({ length: 11 }, (_, i) => <g key={i} transform={`translate(${X0 + (X1 - X0) * i / 10} ${y})`}><line y1="-10" y2="10" stroke={v.at >= i * 10 ? '#7cc4f5' : '#53667a'} stroke-width="2" /><text y="34">{i * 10}%</text><text y="54" class="dim">{dep + Math.round(years * i / 10)}</text></g>)}
    {past.map(({ l, i }) => <text key={i} class="icon" x={X0 + (X1 - X0) * l.at / 100} y={y - 34} opacity={lit.value < 0 || lit.value === i ? 1 : 0.35} onMouseEnter={() => { lit.value = i; }} onMouseLeave={() => { lit.value = -1; }}>{l.icon}</text>)}
    {v.at >= 90 && v.at < 97 && <path d={`M ${x + 40 + (v.at - 90) * 14} ${y} l -9 -4 v 8 z`} fill="#eaf4ff" />}
    <g transform={`translate(${x} ${y}) scale(${turned ? -1 : 1} 1)`}><rect x="-32" y="-14" width="16" height="28" rx="3" fill="#a08c68" /><rect x="-16" y="-5" width="28" height="10" fill="#d6dee6" /><rect x="12" y="-13" width="15" height="26" rx="3" fill="#90aec8" />{burn && <path d={`M -33 -8 L -${62 + (rev.value % 3) * 5} 0 L -33 8 z`} fill="#8fd0ff" />}</g></svg>;
}
const TONE = { good: 'pos', bad: 'bad', none: 'muted', unknown: 'warn' } as const;
/** 파손된 칸을 배 그림에서 보여 준다 */
const Damage = ({ l }: { l: VoyageLine }) => { const g = state(), cells = shipCells(g.departure), W = 10, H = W * 0.866, at = cells.map((c) => ({ x: (c.x + (Math.abs(c.y) % 2 ? 0.5 : 0)) * W, y: c.y * H })), xs = at.map((a) => a.x), ys = at.map((a) => a.y); return <div class="trace"><b>파손된 칸</b><svg width="300" viewBox={`${Math.min(...xs) - W} ${Math.min(...ys) - W} ${Math.max(...xs) - Math.min(...xs) + 2 * W} ${Math.max(...ys) - Math.min(...ys) + 2 * W}`}>{cells.map((c, i) => <circle key={i} cx={at[i].x} cy={at[i].y} r="4.6" fill={l.cells!.includes(i) ? '#ff6a5e' : c.first ? '#3f6d92' : CELL[c.kind].color} />)}</svg></div>; };
function Lines() {
  rev.value;
  const v = state().voyage!, list = v.lines.map((l, i) => ({ l, i })).filter(({ l }) => l.at <= v.at);
  return <table class="lines"><thead><tr><th>지점</th><th>연도</th><th>사건</th><th>일어난 일</th><th>게임에 미치는 영향</th></tr></thead><tbody>{list.map(({ l, i }) => <tr key={i} class={lit.value === i ? 'lit' : ''} onMouseEnter={() => { lit.value = i; }} onMouseLeave={() => { lit.value = -1; }}><td>{l.at}%</td><td>{l.year}</td><td><b>{l.icon} {l.name}</b></td><td>{l.text}</td><td class={TONE[l.tone]}>{l.cells?.length ? <Tip class="calc" body={() => <Damage l={l} />}>{l.effect}</Tip> : l.effect}</td></tr>)}</tbody></table>;
}
function Probes() {
  rev.value;
  const g = state(), v = g.voyage!, open = v.at >= 95 && !v.sent, known = v.at >= 95, best = known ? (v.sent ? [] : suggest(g)) : [], all = bodiesOf(g).filter((b) => b.kind !== 'belt' && (known || b.kind === 'planet' && !v.veil)), order = all.filter((b) => !b.parent || b.kind === 'asteroid').sort((a, b) => a.au - b.au).flatMap((b) => [b, ...all.filter((x) => x.kind === 'moon' && x.parent === b.id)]);
  const flip = (id: string) => { const on = picks.value.includes(id); if (on) picks.value = picks.value.filter((x) => x !== id); else if (v.probes === 1) picks.value = [id]; else if (picks.value.length >= v.probes) refuse(`탐사선은 ${v.probes}대입니다. 다른 천체를 먼저 빼세요.`); else picks.value = [...picks.value, id]; };
  return <><div class="ask"><b>{open ? '추가 탐사선을 보낼 천체를 고르세요' : v.sent ? '탐사선을 보냈습니다' : `추가 탐사선 ${v.probes}대`}</b>{open && <span>고른 천체 <b>{picks.value.length} / {v.probes}</b></span>}<span class="muted">{known ? '도착 전에 타일 지도와 자원 효율 범위를 알게 됩니다. 개척선이 머무는 천체는 도착 뒤 저절로 조사됩니다.' : '95% 지점에서 스쳐 가는 탐사선의 정보가 들어온 뒤에 고릅니다.'}</span></div>
    <table class="lines probes"><thead><tr><th /><th>이름</th><th>종류</th><th>유형</th><th>궤도 (AU)</th><th>중력</th><th>크기</th><th>대기</th><th>물</th><th>참고</th></tr></thead><tbody>{order.map((b) => {
      const stage = stageOf(g, b.id), seen = known && stage > 0, on = v.sent ? v.sent.includes(b.id) || v.extra === b.id : picks.value.includes(b.id), q = (x: string | number) => (seen ? x : <span class="warn">?</span>);
      return <tr key={b.id} class={`${on ? 'lit' : ''} ${open ? 'pick' : ''}`} onClick={() => open && flip(b.id)}><td>{on ? '●' : '○'}</td><td><b>{b.parent ? '└ ' : ''}{b.name}</b></td><td>{{ planet: '행성', moon: '위성', asteroid: '소행성', belt: '' }[b.kind]}</td><td>{b.kind === 'planet' || seen ? `${TYPES[b.type].icon} ${b.kind === 'asteroid' ? '소행성' : TYPES[b.type].name}` : <span class="warn">?</span>}</td><td>{b.au.toFixed(2)}</td><td>{q(`${b.gravity} G`)}</td><td>{q(b.cols ? `${num(b.area)}⊞` : '표면 없음')}</td><td>{q(b.type === 'gas' ? '-' : ATM[b.atm].name)}</td><td>{q(b.type === 'gas' ? '-' : b.water ? `${Math.round(b.water)}%` : '없음')}</td>
        <td>{known && !stage ? <span class="warn">스쳐 가던 탐사선을 잃어 정보가 없음</span> : v.sent && on ? <span class="pos">{v.extra === b.id ? '선행 탐사 자료로 지도를 얻음' : '지도를 얻음'}</span> : best.includes(b.id) ? <span class="pos">추천{b.inHz ? ' · 거주 영역 행성' : ''}</span> : b.inHz ? '거주 영역 행성' : ''}</td></tr>; })}</tbody></table></>;
}
function Sum() {
  rev.value;
  const g = state(), v = g.voyage!, ship = g.colonies[0], over = v.at >= 100, past = v.lines.filter((l) => l.at <= v.at && l.tone !== 'none');
  if (!over) return <div class="sums"><section><h3>지금까지 달라진 것</h3>{past.length ? past.map((l, i) => <p key={i} class={TONE[l.tone]}>{l.icon} {l.name}: {l.effect}</p>) : <p class="muted">아직 없음</p>}</section></div>;
  const rows = entries(v.before.stock).filter(([r, n]) => n || ship.stock[r]), broken = ship.facilities.filter((f) => f.broken), hull = ship.hull?.broken ?? [], left = asleep(ship);
  return <div class="sums"><section><h3>동면 인원과 기계</h3><table class="stocks"><tbody><tr><td>🧊 동면 인원</td><td>{num(v.before.asleep)}</td><td class={left < v.before.asleep ? 'bad' : ''}><b>{num(left)}</b>명</td></tr>{ship.people > 0 && <tr><td>👤 깨어 있는 승무원</td><td>0</td><td><b>{ship.people}</b>단위</td></tr>}<tr><td>🤖 드론</td><td>{v.before.drones}</td><td class={ship.drones.stored + ship.drones.active < v.before.drones ? 'bad' : ''}><b>{ship.drones.stored + ship.drones.active}</b></td></tr><tr><td>🦾 안드로이드</td><td>{v.before.androids}</td><td><b>{ship.androids.stored + ship.androids.active}</b></td></tr></tbody></table>
      <h3>파손된 칸</h3>{broken.length + hull.length ? <p class="bad">{[...broken.map((f) => nameIn(ship, f)), ...hull.map((i) => CELL[shipCells(g.departure)[i].kind].name)].join(', ')}</p> : <p class="muted">없음</p>}{(broken.length > 0 || hull.length > 0 || g.weakShield) && <p class="muted">도착한 뒤 수리 공사로 되살릴 수 있습니다.</p>}</section>
    <section><h3>실은 것과 도착한 것</h3><table class="stocks"><thead><tr><th>자원</th><th>실은 양</th><th>도착한 양</th></tr></thead><tbody>{rows.map(([r, n]) => <tr key={r}><td>{resource[r].icon} {resource[r].name}</td><td>{num(n)}</td><td class={ship.stock[r] < n - 0.5 ? 'bad' : ship.stock[r] > n + 0.5 ? 'pos' : ''}><b>{num(ship.stock[r])}</b></td></tr>)}</tbody></table></section>
    <section><h3>항해에서 달라진 것</h3>{past.map((l, i) => <p key={i} class={TONE[l.tone]}>{l.icon} {l.name}: {l.effect}</p>)}</section></div>;
}
export function VoyageScreen() {
  rev.value;
  const g = state(), v = g.voyage!, years = g.startYear - Number(g.departure);
  useEffect(() => {
    if (shown !== v) { shown = v; vtab.value = v.at >= 100 ? 'sum' : v.at >= 95 && !v.sent ? 'probes' : 'lines'; going.value = true; fast.value = 1; picks.value = v.at >= 95 && !v.sent ? suggest(g) : []; }
    let last = performance.now(), id = 0;
    const step = (t: number) => { const dt = Math.min(0.25, (t - last) / 1000); last = t; if (screen.value !== 'voyage') return; if (going.value && state().voyage!.at < limit()) reach(state().voyage!.at + dt * PER_SECOND * fast.value); id = requestAnimationFrame(step); };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [v]);
  const wait = v.at >= 95 && !v.sent, done = v.at >= 100, lost = v.lines.filter((l) => l.at <= v.at).reduce((a, l) => a + l.asleep, 0);
  return <main class="site voyage"><header><h2>{Number(g.departure) + Math.round(years * v.at / 100)}년</h2><b>{g.shipName}</b><span class="muted">항해 {Math.floor(v.at)}% · {v.at < 10 ? '가속 중' : v.at < 90 ? '순항 중' : done ? '도착' : '감속 중'}{!going.value || wait ? ' · 멈춤' : ''}</span><span class="end muted">동면 인원 <b>{num(v.before.asleep - lost)}</b>명</span></header>
    <Sky /><div class="vtabs">{TABS.map(([k, n]) => <button key={k} class={vtab.value === k ? 'on' : ''} onClick={() => { vtab.value = k; }}>{n}{k === 'probes' && wait && <em> 고르세요</em>}</button>)}<small class="muted">Tab 다음 · Shift+Tab 이전</small></div>
    <div class="vbody">{vtab.value === 'lines' ? <Lines /> : vtab.value === 'probes' ? <Probes /> : <Sum />}</div>
    <footer class="launch">{done ? <button class="main go" onClick={enterSystem}>머무를 궤도 고르기</button> : wait ? <><button onClick={() => { picks.value = suggest(g); vtab.value = 'probes'; }}>추천대로 고르기</button><button class="main go" disabled={!picks.value.length} onClick={() => { if (act((s) => sendProbes(s, picks.value))) { vtab.value = 'lines'; going.value = true; } }}>이대로 보내고 항해 계속</button></>
      : <><button onClick={() => { going.value = !going.value; }}>{going.value ? '❚❚ 멈춤 (스페이스)' : '▶ 계속 (스페이스)'}</button><button class={fast.value === 1 ? 'on' : ''} onClick={() => { fast.value = 1; }}>1배</button><button class={fast.value === 3 ? 'on' : ''} onClick={() => { fast.value = 3; }}>3배</button><button class="go" onClick={() => reach(limit())}>{v.sent ? '도착까지 건너뛰기' : '다음에 고를 때까지 건너뛰기'} ▶▶</button></>}</footer></main>;
}
