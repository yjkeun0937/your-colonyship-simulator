import { signal } from '@preact/signals';
import { TYPES, type Body } from '../world';
import { START, facilityDef } from '../sim/data';
import { shipCells } from '../sim/site';
import { arrivalYear, distanceOf } from '../sim/state';
import { getWorld } from '../sim/world';
import type { WorldOptions } from '../sim/types';
import { screen, startGame } from '../app/store';
import { Row, Tip } from './bits';
import { amounts, num } from './format';

const newSeed = () => 1 + Math.floor(Math.random() * 999999);
const options = signal<WorldOptions>({ preset: 'keiron' }), departure = signal('2070'), shipName = signal('개척선');
const COLOR: Record<string, string> = { terra: '#4f8f8c', ocean: '#2f7aa6', arid: '#b08d52', cold: '#a9b9bf', barren: '#77726c', volcanic: '#a8482a', gas: '#c9a878' };
/** 지구에서 아는 것(5.15): 별, 행성의 수와 궤도, 대략의 크기, 행성 유형 */
const rough = (b: Body) => (b.type === 'gas' ? (b.giant ?? '가스 행성') : b.radius < 0.45 ? '작음' : b.radius < 0.85 ? '중간' : b.radius < 1.25 ? '큼' : '매우 큼');
const dot = (b: Body) => (b.type === 'gas' ? (b.giant === '얼음 거인' ? 60 : 76) : b.radius < 0.45 ? 16 : b.radius < 0.85 ? 24 : b.radius < 1.25 ? 32 : 40);
const pct = (v: number) => `${(v * 100).toFixed(1).replace('.0', '')}%`;
function Pick<T extends string>({ name, list, value, onPick }: { name: string; list: [T, string][]; value: T; onPick: (v: T) => void }) {
  return <><h4>{name}</h4><div class="buttons">{list.map(([v, n]) => <button key={v} class={v === value ? 'on' : ''} onClick={() => onPick(v)}>{n}</button>)}</div></>;
}
export function Setup() {
  const o = options.value, { system } = getWorld(o), { star } = system, y = START.years[departure.value], random = !o.preset, seed = o.seed ?? 1;
  const mains = system.bodies.filter((b) => b.kind === 'planet' || b.kind === 'belt').sort((a, b) => a.au - b.au), set = (x: Partial<WorldOptions>) => { options.value = { ...o, ...x }; }, home = system.bodies.find((b) => b.inHz);
  return <main class="site"><header><button onClick={() => { screen.value = 'title'; }}>← 뒤로</button><h2>새 게임</h2><span class="muted">지구에서 아는 것만 나옵니다. 중력과 대기, 위성은 도착해서 알게 됩니다.</span></header>
    <div class="maptab"><div class="preview"><div class="orbits"><div class="sun" style={{ '--c': star.color }}><i /><b>{star.name}</b><small>{star.type}</small></div>
      {mains.map((b) => b.kind === 'belt' ? <div key={b.id} class="orbit belt"><i>∴</i><b>소행성대</b><small>{b.au.toFixed(2)} AU</small></div>
        : <div key={b.id} class={`orbit ${b.inHz ? 'zone' : ''}`}><i style={{ width: `${dot(b)}px`, height: `${dot(b)}px`, background: COLOR[b.type] }} /><b>{b.name}</b><small>{b.au.toFixed(2)} AU</small><small>{TYPES[b.type].icon} {TYPES[b.type].name}</small><small>{rough(b)}</small>{b.inHz && <em>거주 영역</em>}</div>)}</div>
      {!home && <p class="warn">거주 영역에 행성이 없는 항성계입니다. 사람이 살 땅을 찾기 어려울 수 있습니다.</p>}</div>
      <aside class="side wide"><section><h3>항성계</h3><div class="buttons"><button class={random ? '' : 'on'} onClick={() => { options.value = { preset: 'keiron' }; }}>케이론</button><button class={random ? 'on' : ''} onClick={() => { options.value = { seed: newSeed(), star: 'any', hab: 'any', help: false }; }}>무작위</button></div>
          {random && <><label class="seed">seed <input type="number" value={seed} onChange={(e) => set({ seed: Math.max(1, Math.floor(Number(e.currentTarget.value)) || 1) })} /></label>
            <div class="buttons"><button disabled={seed <= 1} onClick={() => set({ seed: seed - 1 })}>이전</button><button onClick={() => set({ seed: seed + 1 })}>다음</button><button onClick={() => set({ seed: newSeed() })}>다시 만들기</button></div>
            <Pick name="별 종류" value={o.star ?? 'any'} list={[['any', '상관없음'], ['F', 'F'], ['G', 'G'], ['K', 'K'], ['M', 'M']]} onPick={(v) => set({ star: v })} />
            <Pick name="거주 영역 행성" value={o.hab ?? 'any'} list={[['any', '상관없음'], ['yes', '있음'], ['no', '없음']]} onPick={(v) => set({ hab: v })} />
            <Tip body={() => <div>사람이 살 만한 행성과 그 위성, 소행성대, 휘발물질이 많은 위성이 반드시 있게 합니다. 처음 하거나 편하게 진행하고 싶을 때 켜세요.</div>}><label class="check help"><input type="checkbox" checked={!!o.help} onChange={(e) => set({ help: e.currentTarget.checked })} /> 도움 천체 보장</label></Tip></>}
          <Row name="별">{star.name} ({star.type})</Row><Row name="플레어">{star.flare}</Row><Row name="행성">{mains.filter((b) => b.kind === 'planet').length}개</Row></section>
        <section><h3>지구를 떠난 해</h3><div class="buttons">{Object.keys(START.years).map((k) => <button key={k} class={departure.value === k ? 'on' : ''} onClick={() => { departure.value = k; }}>{k}년</button>)}</div>
          <Row name="도착">{arrivalYear(o, departure.value)}년 ({distanceOf(o).toFixed(1)}광년)</Row><Row name="동면 인원">{num(shipCells(departure.value).filter((c) => c.first === 'sleep').length * facilityDef('sleep').podRoom!)}명</Row><Row name="드론 / 안드로이드">{y.drones} / {y.androids}</Row><Row name="동력로">핵{departure.value === '2090' ? '융합' : '분열'}로 {y.reactor}</Row><Row name="해동 사고">{pct(y.accident)}</Row><p class="muted">{amounts(y.stock)}</p></section>
        <section><h3>개척선 이름</h3><input class="name" maxLength={16} value={shipName.value} onInput={(e) => { shipName.value = e.currentTarget.value; }} aria-label="개척선 이름" />
          <button class="main" onClick={() => startGame(o, departure.value, shipName.value.trim() || '개척선')}>항성계에 도착하기</button></section>
      </aside></div></main>;
}
