import { signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { ATM, TYPES, isHabitable } from '../world/generator.js';
import { START, entries, facilityDef, resource } from '../sim/data';
import { alertGoods } from '../sim/forecast';
import { arrivalYear, distanceOf, recommendSite } from '../sim/state';
import { shipCells } from '../sim/site';
import { fleet, freeShuttles } from '../sim/transport';
import { getWorld, homeBody, surfaceOf } from '../sim/world';
import { act, buildMode, clearPick, closeDesign, design, dialog, goTo, heatmap, landColony, loadGame, moving, notice, openTransport, pickedFacility, pickedTile, place, playing, report, rev, screen, setGame, shipColony, speed, startGame, state, tab, type Tab } from '../app/store';
import type { GameState, WorldOptions } from '../sim/types';
import { Row, Tip, TipLayer, hideTip } from './bits';
import { DesignWindow } from './Design';
import { MapTab } from './MapTab';
import { Outline } from './Outline';
import { Legend, MapView } from './MapView';
import { Dialog, Menu, menuOpen, pickImport } from './Menu';
import { FacilitiesTab, MissionsTab, PeopleTab, ResourcesTab } from './Tabs';
import { LogPanel, Toasts } from './Toasts';
import { TopBar, logOpen, setPlaying } from './TopBar';
import { amounts, dateText, num, pct } from './format';

const saved = signal<GameState | null>(null), saveNote = signal('');
const lookSaved = () => loadGame().then((s) => { saved.value = s; }).catch((e: Error) => { saveNote.value = e.message; });
function Title() {
  useEffect(() => { void lookSaved(); }, []);
  return <main class="title"><h1>우주정착 시뮬레이션 <span>2.0</span></h1><p>v{__VERSION__} · 2단계 시험판: 개척선 도착과 첫 거점</p>
    <div class="stack">
      {saved.value && <button class="main" onClick={() => setGame(saved.value!)}>이어서 하기 <small>{colonyLine(saved.value)}</small></button>}
      <button class={saved.value ? '' : 'main'} onClick={() => { heatmap.value = 'terrain'; screen.value = 'setup'; }}>새로 하기</button>
      <button onClick={() => void pickImport()}>파일에서 가져오기</button>
    </div>{saveNote.value && <p class="warn">{saveNote.value}</p>}
    <p class="muted">개척선이 행성 궤도에 도착한 때부터 시작합니다. 항성계 화면과 탐사, 연구, 이벤트는 다음 단계에서 들어갑니다.</p></main>;
}
const colonyLine = (s: GameState) => `${s.startYear + Math.floor(s.day / 360)}년 · ${s.shipName}`;
const options = signal<WorldOptions>({ preset: 'keiron' }), departure = signal('2070'), shipName = signal('개척선');
function Setup() {
  const o = options.value, body = homeBody(o), s = surfaceOf(o, body.id), star = getWorld(o).system.star, y = START.years[departure.value];
  const heats: [string, string][] = [['terrain', '지형'], ['solar', '태양광'], ['farm', '농업'], ['water', '물'], ['ore', '일반 광석'], ['volatile', '휘발물질'], ['build', '건설비']];
  return <main class="site"><header><button onClick={() => { screen.value = 'title'; }}>← 뒤로</button><h2>새 게임</h2>
    <div class="heats">{heats.map(([k, n]) => <button key={k} class={heatmap.value === k ? 'on' : ''} onClick={() => { heatmap.value = k; }}>{n}</button>)}</div></header>
    <div class="maptab"><div class="mapwrap"><MapView key={JSON.stringify(o)} surface={s} works={[]} selected={null} heat={heatmap.value} facility={null} onPick={() => {}} focus={recommendSite(o)} version={0} /><Legend heat={heatmap.value} facility={null} /></div>
      <aside class="side wide"><section><h3>지구를 떠난 해</h3><div class="buttons">{Object.keys(START.years).map((k) => <button key={k} class={departure.value === k ? 'on' : ''} onClick={() => { departure.value = k; }}>{k}년</button>)}</div>
        <Row name="도착">{arrivalYear(o, departure.value)}년 ({distanceOf(o).toFixed(1)}광년)</Row><Row name="동면 인원">{num(shipCells(departure.value).filter((c) => c.first === 'sleep').length * facilityDef('sleep').podRoom!)}명</Row><Row name="드론 / 안드로이드">{y.drones} / {y.androids}</Row><Row name="동력로">핵{departure.value === '2090' ? '융합' : '분열'}로 {y.reactor}</Row><Row name="해동 사고">{pct2(y.accident)}</Row><p class="muted">{amounts(y.stock)}</p></section>
        <section><h3>도착한 행성</h3><div class="buttons"><button class={o.preset ? 'on' : ''} onClick={() => { options.value = { preset: 'keiron' }; }}>케이론의 새터</button><button class={o.preset ? '' : 'on'} onClick={() => { options.value = { seed: 1 + Math.floor(Math.random() * 999999) }; }}>무작위</button></div>
          {o.seed !== undefined && <label class="seed">seed <input type="number" value={o.seed} onChange={(e) => { options.value = { seed: Math.max(1, Math.floor(Number(e.currentTarget.value)) || 1) }; }} /></label>}
          <Row name="행성">{body.name}</Row><Row name="항성">{star.name} ({star.type})</Row><Row name="유형">{TYPES[body.type].name}</Row><Row name="중력">{body.gravity} G</Row><Row name="대기">{ATM[body.atm].name}</Row>
          {!isHabitable(body) && <p class="warn">거주지와 노지 농장을 지을 수 없는 행성입니다.</p>}</section>
        <section><h3>개척선 이름</h3><input class="name" maxLength={16} value={shipName.value} onInput={(e) => { shipName.value = e.currentTarget.value; }} aria-label="개척선 이름" />
          <button class="main" onClick={() => startGame(o, departure.value, shipName.value.trim() || '개척선')}>도착한 때부터 시작</button></section>
      </aside></div></main>;
}
const pct2 = (v: number) => `${(v * 100).toFixed(1).replace('.0', '')}%`;
const TABS: [Tab, string][] = [['map', '지도'], ['facilities', '시설 관리'], ['people', '인구·관리력'], ['resources', '자원'], ['missions', '미션 (M)']];
/** 부족 예보 (6.6): 고를 때까지 남는다 */
function AlertBar() {
  const g = state(), land = landColony();
  return <>{g.colonies.filter((c) => !c.abandoned).map((c) => {
    const list = Object.entries(c.alerts).filter(([, a]) => a!.state === 'new');
    if (!list.length) return null;
    const mark = (to: 'later' | 'ignored') => act(() => { for (const [, a] of list) a!.state = to; }), other = c.kind === 'ship' ? land : shipColony(), goods = alertGoods(c);
    const first = Math.min(...list.map(([, a]) => a!.leaveBy));
    return <div class="alert" key={c.id}><b>⚠ {c.name} 부족 예보</b><span>{list.map(([k, a]) => `${resource[k as keyof typeof resource].name} ${a!.day <= g.day + 30 ? '곧' : `${Math.round((a!.day - g.day) / 30)}개월 뒤`} (${num(a!.amount)} 모자람)`).join(', ')}</span>
      {other && first > g.day && <span class="muted">보충은 {dateText(g, first)}까지 출발해야 합니다.</span>}
      {other && entries(goods).length > 0 && <button class="main" onClick={() => openTransport(other.id, c.id, { goods })}>보충 보내기</button>}<button onClick={() => mark('later')}>나중에</button><button onClick={() => mark('ignored')}>무시</button></div>;
  })}</>;
}
function Game() {
  rev.value;
  const g = state(), s = surfaceOf(g.world, g.bodyId), r = report(), ship = shipColony(), land = landColony(), surface = place.value === 'surface', none = surface && !land;
  const lack = Object.entries(r.shortage).map(([id, v]) => `${resource[id as keyof typeof resource].name} ${pct(v!)}`);
  const waiting = g.missions.filter((m) => m.status === 'waiting').length;
  return <div class="game"><TopBar /><nav class="tabs"><span class="places"><button class={surface ? '' : 'on'} onClick={() => goTo('ship')}>🚀 {ship.name}</button><button class={surface ? 'on' : ''} onClick={() => goTo('surface')}>🪐 {land ? land.name : `${s.body.name} 지표`}</button></span>
    <Tip body={() => <div>대기 등급과 중력은 지표의 건설비, 유지비, 소비재와 편의 요구량에 영향을 줍니다.</div>}><span class="muted">{ATM[s.body.atm].name} · {s.body.gravity} G</span></Tip>
    {TABS.map(([k, n]) => <button key={k} class={tab.value === k ? 'on' : ''} disabled={none && k !== 'map' && k !== 'missions'} title={none && k !== 'map' && k !== 'missions' ? '아직 지표에 거점이 없음' : ''} onClick={() => { tab.value = k; }}>{n}{k === 'missions' && g.missions.length ? ` ${g.missions.length - waiting}/${waiting}` : ''}</button>)}
    <Tip body={() => <div>셔틀 한 대가 200칸을 싣고 편도 5일로 오갑니다.</div>}><span class="muted">셔틀 {freeShuttles(g)}/{fleet(g)}</span></Tip>
    {lack.length > 0 && <span class="lack">부족: {lack.join(', ')}</span>}{g.over && <span class="lack">살아 있는 사람이 없어 게임이 끝났습니다.</span>}</nav><AlertBar />
    <div class="main-row">{tab.value === 'missions' ? <MissionsTab /> : tab.value === 'map' || none ? <MapTab key={place.value} /> : tab.value === 'facilities' ? <FacilitiesTab /> : tab.value === 'people' ? <PeopleTab /> : <ResourcesTab />}<Outline /></div>
    <LogPanel /><DesignWindow /></div>;
}
function onKey(e: KeyboardEvent) {
  const el = e.target as HTMLElement;
  if (e.key === 'Escape') {
    if (dialog.value) dialog.value = null; else if (menuOpen.value) menuOpen.value = false; else if (design.value) closeDesign(); else if (logOpen.value) logOpen.value = false;
    else if (pickedFacility.value || buildMode.value || moving.value !== null) clearPick(); else if (tab.value !== 'map') tab.value = 'map'; else pickedTile.value = null;
    return;
  }
  if (el.matches('input:not([type=range]):not([type=checkbox])') || e.ctrlKey || e.metaKey || e.altKey || dialog.value || menuOpen.value || design.value) return;
  if (e.code === 'KeyF') { if (document.fullscreenElement) void document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => { notice.value = { id: Date.now(), text: '여기서는 전체 화면을 쓸 수 없음' }; }); return; }
  if (screen.value !== 'game') return;
  if (e.code === 'Space') { e.preventDefault(); if (el instanceof HTMLButtonElement) el.blur(); setPlaying(!playing.value); }
  else if (/^Digit[1-5]$/.test(e.code)) { speed.value = Number(e.code[5]) - 1; setPlaying(true); }
  else if (e.code === 'KeyM') tab.value = tab.value === 'missions' ? 'map' : 'missions';
  else if (e.code === 'KeyB') { tab.value = 'map'; if (buildMode.value) clearPick(); else buildMode.value = true; }
}
export function App() {
  useEffect(() => { window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey); }, []);
  const view = screen.value;
  useEffect(() => { hideTip(); if (view === 'title') void lookSaved(); }, [view, tab.value]);
  return <>{view === 'title' ? <Title /> : view === 'setup' ? <Setup /> : <Game />}<Menu /><Dialog /><Toasts /><TipLayer /></>;
}
