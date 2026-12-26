import { TYPES, type Body } from '../world';
import { START } from '../sim/data';
import { countOf, gradeOf, type Luck, type Rush } from '../sim/departure';
import { arrivalYear, distanceOf } from '../sim/state';
import { getWorld } from '../sim/world';
import { confirmBack, crew, departure, fatal, goal, load, luck, newSeed, pickYear, rush, secret, shipName, shuffled, world, type Secret } from '../app/trip';
import { screen } from '../app/store';
import { Row, Tip } from './bits';
import { num } from './format';

/** 새 게임 화면 (3.1, 13.3) */
const COLOR: Record<string, string> = { terra: '#4f8f8c', ocean: '#2f7aa6', arid: '#b08d52', cold: '#a9b9bf', barren: '#77726c', volcanic: '#a8482a', gas: '#c9a878' };
/** 지구에서 아는 것(5.15): 별, 행성의 수와 궤도, 대략의 크기, 행성 유형 */
const rough = (b: Body) => (b.type === 'gas' ? (b.giant ?? '가스 행성') : b.radius < 0.45 ? '작음' : b.radius < 0.85 ? '중간' : b.radius < 1.25 ? '큼' : '매우 큼');
const dot = (b: Body) => (b.type === 'gas' ? (b.giant === '얼음 거인' ? 60 : 76) : b.radius < 0.45 ? 16 : b.radius < 0.85 ? 24 : b.radius < 1.25 ? 32 : 40);
const pct = (v: number) => `${(v * 100).toFixed(1).replace('.0', '')}%`;
export const colorOf = (b: Body) => COLOR[b.type] ?? '#8f8576';
const ERA: Record<string, string> = { 2050: '기술이 부족해 많은 것을 연구하며 시작합니다. 배도 작습니다.', 2070: '기준이 되는 출발입니다. 모든 기본 시설을 지을 수 있습니다.', 2090: '크고 좋은 배로 떠납니다. 기본 시설이 2티어입니다.' };
export const RUSH: [Rush, string][] = [[0, '정상 출발'], [5, '긴급: 준비 5년'], [3, '긴급: 준비 3년'], [1, '긴급: 준비 1년']];
const LUCK: [Luck, string][] = [['dire', '참담'], ['bad', '불운'], ['normal', '보통'], ['good', '다행'], ['blessed', '축복'], ['random', '무작위']];
function Pick<T extends string | number>({ name, list, value, onPick }: { name: string; list: [T, string][]; value: T; onPick: (v: T) => void }) {
  return <><h4>{name}</h4><div class="buttons">{list.map(([v, n]) => <button key={v} class={v === value ? 'on' : ''} onClick={() => onPick(v)}>{n}</button>)}</div></>;
}
const Check = ({ on, set, name, tip }: { on: boolean; set: (v: boolean) => void; name: string; tip: string }) => <Tip body={() => <div>{tip}</div>}><label class="check help"><input type="checkbox" checked={on} onChange={(e) => set(e.currentTarget.checked)} /> {name}</label></Tip>;
export function GradeText() {
  if (secret.value !== 'open') return <span class="muted">출발 여건은 비공개</span>;
  const g = gradeOf(world.value, departure.value, rush.value, load.value);
  return <Tip class="calc" body={() => <div class="trace"><b>출발 여건 {g.score.toFixed(3)}</b>{g.parts.map((p) => <div key={p.name}><span>{p.name}</span><span>{p.value.toFixed(2)} × {p.weight}</span></div>)}<p>경계: {START.grade.cuts.join(' / ')}. 점수가 높을수록 순탄합니다.</p></div>}><span class="muted">출발 여건 </span><b class={g.index < 3 ? 'warn' : g.index > 3 ? 'pos' : ''}>{g.name}</b></Tip>;
}
export function Setup() {
  const o = world.value, { system } = getWorld(o), { star } = system, y = START.years[departure.value], random = !o.preset, seed = o.seed ?? 1, see = secret.value, r = rush.value ? (START.rush as unknown as Record<string, { survival: number; out: number }>)[rush.value] : null;
  const mains = system.bodies.filter((b) => b.kind === 'planet' || b.kind === 'belt').sort((a, b) => a.au - b.au), set = (x: typeof o) => { world.value = { ...o, ...x }; }, home = system.bodies.find((b) => b.inHz), g = gradeOf(o, departure.value, rush.value, load.value);
  const roll = (s: Secret) => { secret.value = s; world.value = { seed: newSeed(), star: 'any', hab: 'any', help: random && !!o.help }; };
  return <main class="site"><header><button onClick={() => { screen.value = 'title'; }}>← 뒤로</button><h2>새 게임</h2><span class="muted">지구에서 아는 것만 나옵니다. 중력과 대기, 위성은 항해가 끝날 무렵 알게 됩니다.</span></header>
    <div class="maptab"><div class="preview">{see === 'open' ? <div class="orbits"><div class="sun" style={{ '--c': star.color }}><i /><b>{star.name}</b><small>{star.type}</small></div>
      {mains.map((b) => b.kind === 'belt' ? <div key={b.id} class="orbit belt"><i>∴</i><b>소행성대</b><small>{b.au.toFixed(2)} AU</small></div>
        : <div key={b.id} class={`orbit ${b.inHz ? 'zone' : ''}`}><i style={{ width: `${dot(b)}px`, height: `${dot(b)}px`, background: colorOf(b) }} /><b>{b.name}</b><small>{b.au.toFixed(2)} AU</small><small>{TYPES[b.type].icon} {TYPES[b.type].name}</small><small>{rough(b)}</small>{b.inHz && <em>거주 영역</em>}</div>)}</div> : <div class="unknown"><b>?</b><p>{see === 'zone' ? `거주 영역에 행성이 ${home ? '있습니다' : '없습니다'}. 나머지는 항해가 끝날 무렵 알게 됩니다.` : '어떤 항성계인지 항해가 끝날 무렵 알게 됩니다.'}</p></div>}
      {see === 'open' && !home && <p class="warn">거주 영역에 행성이 없는 항성계입니다. 사람이 살 땅을 찾기 어려울 수 있습니다.</p>}
      <div class="grade">{see === 'open' ? <><h3><GradeText /></h3><p>{g.desc}</p><div class="bars">{g.parts.map((p) => <span key={p.name}><small>{p.name}</small><i class="bar"><i style={{ width: `${p.value * 100}%` }} /></i></span>)}</div></> : <p class="muted">비공개 항성계에서는 출발 여건 등급도 숨깁니다.</p>}
        <p class="line">{departure.value}년 출발 <i>{distanceOf(o).toFixed(1)}광년을 광속 {pct(y.speed)}로 {arrivalYear(o, departure.value) - Number(departure.value)}년</i> {arrivalYear(o, departure.value)}년 도착</p></div></div>
      <aside class="side wide"><section><h3>출발 연도</h3><div class="buttons">{Object.keys(START.years).map((k) => <button key={k} class={departure.value === k ? 'on' : ''} onClick={() => pickYear(k)}>{k}년</button>)}</div><p class="muted">{ERA[departure.value]}</p>
          <Row name="동면 인원">{num(countOf(load.value, 'sleep') * 1000)}명</Row><Row name="동면 생존율">{pct(y.survival)}{r ? ` × ${r.survival}` : ''}</Row><Row name="해동 사고">{pct(y.accident)}</Row></section>
        <section><h3>항성계</h3><div class="buttons"><button class={random ? '' : 'on'} onClick={() => { secret.value = 'open'; world.value = { preset: 'keiron' }; }}>케이론</button><button class={random && see === 'open' ? 'on' : ''} onClick={() => roll('open')}>무작위</button><button class={see === 'zone' ? 'on' : ''} title="거주 영역 행성이 있는지만 보여 줍니다" onClick={() => roll('zone')}>유무만 공개</button><button class={see === 'hidden' ? 'on' : ''} title="미리보기와 등급을 모두 숨깁니다" onClick={() => roll('hidden')}>비공개</button></div>
          {random && <><Check on={!!o.help} set={(v) => set({ help: v })} name="도움 천체 보장" tip="사람이 살 만한 행성과 그 위성, 소행성대, 휘발물질이 많은 위성이 반드시 있게 합니다. 처음 하거나 편하게 진행하고 싶을 때 켜세요." />
            {see === 'open' ? <><label class="seed">seed <input type="number" value={seed} onChange={(e) => set({ seed: Math.max(1, Math.floor(Number(e.currentTarget.value)) || 1) })} />{o.help && <small class="muted">도움 켬</small>}</label>
            <div class="buttons"><button disabled={seed <= 1} onClick={() => set({ seed: seed - 1 })}>이전</button><button onClick={() => set({ seed: seed + 1 })}>다음</button><button onClick={() => set({ seed: newSeed() })}>다시 만들기</button></div>
            <Pick name="별 종류" value={o.star ?? 'any'} list={[['any', '상관없음'], ['F', 'F'], ['G', 'G'], ['K', 'K'], ['M', 'M']]} onPick={(v) => set({ star: v })} />
            <Pick name="거주 영역 행성" value={o.hab ?? 'any'} list={[['any', '상관없음'], ['yes', '있음'], ['no', '없음']]} onPick={(v) => set({ hab: v })} />
            <Row name="별">{star.name} ({star.type})</Row><Row name="플레어">{star.flare}</Row></> : <div class="buttons"><button onClick={() => roll(see)}>다시 만들기</button></div>}</>}</section>
        <section><Pick name="출발 상황" value={rush.value} list={RUSH} onPick={(v) => { rush.value = v; }} />{r && <p class="warn">동면 생존 ×{r.survival}, 모든 시설 산출 ×{r.out} (영구). 실은 자원이 상하고 사회가 불안하게 시작합니다.</p>}
          <Pick name="항해의 운" value={luck.value} list={LUCK} onPick={(v) => { luck.value = v; }} />
          <Pick name="점수가 나오는 해" value={goal.value} list={[[200, '200년 뒤'], [300, '300년 뒤'], [400, '400년 뒤'], [0, '정하지 않음']]} onPick={(v) => { goal.value = v; }} /><p class="muted">점수가 나온 뒤에도 계속할 수 있습니다.</p>
          <Check on={crew.value} set={(v) => { crew.value = v; }} name="승무원을 깨워 도착" tip={`항해 99% 지점에서 승무원 ${START.crew}단위를 깨웁니다. 끄면 모두 동면한 채 도착하고 메인 AI가 꼭 필요한 시설만 돌립니다.`} />
          <Check on={fatal.value} set={(v) => { fatal.value = v; }} name="치명적 사건 허용" tip="끄면 화물선 소실처럼 되돌릴 수 없는 손상이 일어나지 않습니다. 게임 중에는 바꿀 수 없습니다." />
          <Check on={confirmBack.value} set={(v) => { confirmBack.value = v; }} name="복귀 확인" tip="건설 묶음이 끝나 인원과 자원이 돌아올 때 확인 창을 띄웁니다. 게임 중에도 메뉴에서 바꿀 수 있습니다." />
          <Check on={shuffled.value} set={(v) => { shuffled.value = v; }} name="기술 순서 섞기" tip="같은 단계 안에서 기술의 순서가 판마다 달라집니다." /></section>
        <section><h3>개척선 이름</h3><input class="name" maxLength={12} value={shipName.value} onInput={(e) => { shipName.value = e.currentTarget.value; }} aria-label="개척선 이름" /><button class="main" onClick={() => { pickYear(departure.value); screen.value = 'load'; }}>개척선에 짐 싣기</button></section>
      </aside></div></main>;
}
