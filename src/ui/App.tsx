import { signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { ATM, TYPES, isHabitable, tileName } from '../world/generator.js';
import { facilityDef } from '../sim/data';
import { recommendSite } from '../sim/state';
import { getWorld, homeBody, placeProblem, surfaceOf } from '../sim/world';
import { buildMode, clearPick, colony, dialog, heatmap, loadGame, notice, pickedFacility, pickedTile, playing, report, rev, screen, setGame, siteOptions, speed, startGame, state, tab, type Tab } from '../app/store';
import type { GameState } from '../sim/types';
import { Tip, TipLayer, hideTip } from './bits';
import { MapTab } from './MapTab';
import { Legend, MapView } from './MapView';
import { Dialog, Menu, menuOpen, pickImport } from './Menu';
import { FacilitiesTab, MissionsTab, PeopleTab, ResourcesTab } from './Tabs';
import { LogPanel, Toasts } from './Toasts';
import { TopBar, logOpen, setPlaying } from './TopBar';
import { num, pct } from './format';
import { resource } from '../sim/data';

const saved = signal<GameState | null>(null), saveNote = signal('');
const lookSaved = () => loadGame().then((s) => { saved.value = s; }).catch((e: Error) => { saveNote.value = e.message; });
function Title() {
  useEffect(() => { void lookSaved(); }, []);
  return <main class="title"><h1>우주정착 시뮬레이션 <span>2.0</span></h1><p>v{__VERSION__} · 1단계 시험판: 거점 하나의 경제</p>
    <div class="stack">
      {saved.value && <button class="main" onClick={() => setGame(saved.value!)}>이어서 하기 <small>{colonyLine(saved.value)}</small></button>}
      <button class={saved.value ? '' : 'main'} onClick={() => { openSite({ preset: 'keiron' }); }}>새로 하기</button>
      <button onClick={() => void pickImport()}>파일에서 가져오기</button>
    </div>{saveNote.value && <p class="warn">{saveNote.value}</p>}
    <p class="muted">개척선, 탐사, 연구, 이벤트는 다음 단계에서 들어갑니다. 지금은 거점 기지가 세워진 때부터 시작합니다.</p></main>;
}
const colonyLine = (s: GameState) => `${s.startYear + Math.floor(s.day / 360)}년 · ${s.colonies[0].name}`;
const site = signal(0);
function openSite(options: { preset?: string; seed?: number }) {
  siteOptions.value = options; site.value = recommendSite(options); heatmap.value = 'terrain'; screen.value = 'site';
}
function SiteScreen() {
  const o = siteOptions.value, body = homeBody(o), s = surfaceOf(o, body.id), problem = placeProblem(s, site.value, facilityDef('base'));
  const heats: [string, string][] = [['terrain', '지형'], ['solar', '태양광'], ['farm', '농업'], ['water', '물'], ['ore', '일반 광석'], ['volatile', '휘발물질'], ['build', '건설비']];
  return <main class="site"><header><button onClick={() => { screen.value = 'title'; }}>← 뒤로</button><h2>첫 거점 자리 고르기</h2>
    <div class="heats">{heats.map(([k, n]) => <button key={k} class={heatmap.value === k ? 'on' : ''} onClick={() => { heatmap.value = k; }}>{n}</button>)}</div></header>
    <div class="maptab"><div class="mapwrap"><MapView key={JSON.stringify(o)} surface={s} selected={site.value} mark={site.value} heat={heatmap.value} facility={null} onPick={(i) => { site.value = i; }} focus={recommendSite(o)} version={0} /><Legend heat={heatmap.value} facility={null} /></div>
      <aside class="side"><section><h3>{body.name}</h3>
        <div class="row"><span>항성계</span><span>{getWorld(o).system.star.name} ({getWorld(o).system.star.type})</span></div>
        <div class="row"><span>유형</span><span>{TYPES[body.type].name}</span></div><div class="row"><span>중력</span><span>{body.gravity} G</span></div>
        <div class="row"><span>대기</span><span>{ATM[body.atm].name}</span></div><div class="row"><span>표면적</span><span>{num(body.area)}</span></div>
        {!isHabitable(body) && <p class="warn">거주지와 노지 농장을 지을 수 없는 행성입니다.</p>}</section>
        <section><h3>고른 자리</h3><p>{tileName(s, site.value)}</p>{problem ? <p class="warn">{problem}</p> : <p class="muted">처음 자리는 추천입니다. 다른 타일을 눌러 바꿀 수 있습니다.</p>}
          <button class="main" disabled={!!problem} onClick={() => startGame(o, site.value)}>여기에 거점 세우기</button></section>
        <section><h3>다른 행성</h3><div class="buttons"><button class={o.preset ? 'on' : ''} onClick={() => openSite({ preset: 'keiron' })}>케이론의 새터</button><button class={o.preset ? '' : 'on'} onClick={() => openSite({ seed: 1 + Math.floor(Math.random() * 999999) })}>무작위</button></div>
          {o.seed !== undefined && <label class="seed">seed <input type="number" value={o.seed} onChange={(e) => openSite({ seed: Math.max(1, Math.floor(Number(e.currentTarget.value)) || 1) })} /></label>}</section>
      </aside></div></main>;
}
const TABS: [Tab, string][] = [['map', '타일 지도'], ['facilities', '시설 관리'], ['people', '인구·관리력'], ['resources', '자원'], ['missions', '미션 (M)']];
function Game() {
  rev.value;
  const c = colony(), g = state(), s = surfaceOf(g.world, c.bodyId), r = report();
  const lack = Object.entries(r.shortage).map(([id, v]) => `${resource[id as keyof typeof resource].name} ${pct(v!)}`);
  const waiting = g.missions.filter((m) => m.status === 'waiting').length;
  return <div class="game"><TopBar /><nav class="tabs"><b>{c.name}</b><Tip body={() => <div>대기 등급과 중력은 건설비, 유지비, 소비재와 편의 요구량에 영향을 줍니다.</div>}><span class="muted">{ATM[s.body.atm].name} · {s.body.gravity} G</span></Tip>
    {TABS.map(([k, n]) => <button key={k} class={tab.value === k ? 'on' : ''} onClick={() => { tab.value = k; }}>{n}{k === 'missions' && g.missions.length ? ` ${g.missions.length - waiting}/${waiting}` : ''}</button>)}
    {lack.length > 0 && <span class="lack">부족: {lack.join(', ')}</span>}{g.over && <span class="lack">살아 있는 사람이 없어 게임이 끝났습니다.</span>}</nav>
    {tab.value === 'map' ? <MapTab /> : tab.value === 'facilities' ? <FacilitiesTab /> : tab.value === 'people' ? <PeopleTab /> : tab.value === 'resources' ? <ResourcesTab /> : <MissionsTab />}
    <LogPanel /></div>;
}
function onKey(e: KeyboardEvent) {
  const el = e.target as HTMLElement;
  if (e.key === 'Escape') {
    if (dialog.value) dialog.value = null; else if (menuOpen.value) menuOpen.value = false; else if (logOpen.value) logOpen.value = false;
    else if (pickedFacility.value || buildMode.value) clearPick(); else if (tab.value !== 'map') tab.value = 'map'; else pickedTile.value = null;
    return;
  }
  if (el.matches('input:not([type=range]):not([type=checkbox])') || e.ctrlKey || e.metaKey || e.altKey || dialog.value || menuOpen.value) return;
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
  return <>{view === 'title' ? <Title /> : view === 'site' ? <SiteScreen /> : <Game />}<Menu /><Dialog /><Toasts /><TipLayer /></>;
}
