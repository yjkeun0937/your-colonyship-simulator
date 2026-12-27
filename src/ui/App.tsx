import { signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { ATM } from '../world';
import { entries, resource } from '../sim/data';
import { alertGoods } from '../sim/forecast';
import { bodyOf } from '../sim/explore';
import { ENDS } from '../sim/score';
import { fleet, freeShuttles, surfaceColony } from '../sim/transport';
import { getWorld } from '../sim/world';
import { act, canMap, clearPick, closeDesign, colonyIcon, design, dialog, goTo, hereColony, liveHere, loadGame, mapBody, moving, craftNow, nearest, notice, openPicked, openTransport, pickedBody, pickedFacility, pickedTile, place, playing, report, rev, screen, setGame, speed, state, tab, visitColony, type Tab } from '../app/store';
import type { GameState } from '../sim/types';
import { Tip, TipLayer, hideTip } from './bits';
import { DesignWindow } from './Design';
import { MapTab } from './MapTab';
import { Outline } from './Outline';
import { MegaTab, SceneDialog } from './Mega';
import { SystemView, craftId, lookAt, spinning } from './SystemView';
import { ResearchTab } from './Research';
import { PolicyTab, StatsTab } from './Society';
import { Setup } from './Setup';
import { LoadScreen, escLoad } from './Load';
import { VoyageScreen, voyageKey } from './Voyage';
import { NewShip, Refit, ShipsTab, newShip, refit, shipCount, shipsTab } from './Ships';
import { Chase, ReturnAsk, chase } from './Events';
import { Ending } from './Ending';
import { Settings, settingsOpen } from './Settings';
import { Dialog, Menu, menuOpen, openMenu, pickImport } from './Menu';
import { FacilitiesTab, MissionsTab, PeopleTab, ResourcesTab } from './Tabs';
import { LogPanel, Toasts } from './Toasts';
import { TopBar, logOpen, setPlaying } from './TopBar';
import { dateText, num, pct } from './format';
import { glideKey, glideStop, glideUp } from './glide';

const saved = signal<GameState | null>(null), saveNote = signal('');
const lookSaved = () => loadGame().then((s) => { saved.value = s; }).catch((e: Error) => { saveNote.value = e.message; });
function Title() {
  useEffect(() => { void lookSaved(); }, []);
  return <main class="title"><h1>우주정착 시뮬레이션 <span>2.0</span></h1><p>v{__VERSION__} · 10단계 시험판: 점수와 결말, 설정</p>
    <div class="stack">
      {saved.value && <button class="main" onClick={() => setGame(saved.value!)}>이어서 하기 <small>{colonyLine(saved.value)}</small></button>}
      <button class={saved.value ? '' : 'main'} onClick={() => { screen.value = 'setup'; }}>새로 하기</button>
      <button onClick={() => void pickImport()}>파일에서 가져오기</button>
      <button onClick={() => { settingsOpen.value = true; }}>설정과 단축키</button>
    </div>{saveNote.value && <p class="warn">{saveNote.value}</p>}
    <p class="muted">개척선에 짐을 싣고 다른 별로 떠나, 도착한 항성계에 정착합니다.</p></main>;
}
const colonyLine = (s: GameState) => `${s.startYear + Math.floor(s.day / 360)}년 · ${s.shipName}`;
const TABS: [Tab, string][] = [['map', '지도 (M)'], ['facilities', '시설 관리'], ['people', '인구·관리력'], ['resources', '자원'], ['missions', '미션 (J)'], ['research', '연구 (R)'], ['ships', '우주선 (V)'], ['policy', '정책 (P)'], ['mega', '거대 미션 (G)'], ['stats', '통계']];
/** 거점을 가리지 않는 큰 창. Tab으로 넘긴다 (13.4) */
const BIG: Tab[] = ['missions', 'research', 'ships', 'policy', 'mega', 'stats'];
/** 부족 예보 (6.6): 고를 때까지 남는다 */
function AlertBar() {
  const g = state();
  return <>{g.colonies.filter((c) => !c.abandoned).map((c) => {
    const list = Object.entries(c.alerts).filter(([, a]) => a!.state === 'new');
    if (!list.length) return null;
    const mark = (to: 'later' | 'ignored') => act(() => { for (const [, a] of list) a!.state = to; }), other = nearest(c.bodyId, c.id), goods = alertGoods(c);
    const first = Math.min(...list.map(([, a]) => a!.leaveBy));
    return <div class="alert" key={c.id}><b>⚠ {c.name} 부족 예보</b><span>{list.map(([k, a]) => `${resource[k as keyof typeof resource].name} ${a!.day <= g.day + 30 ? '곧' : `${Math.round((a!.day - g.day) / 30)}개월 뒤`} (${num(a!.amount)} 모자람)`).join(', ')}</span>
      {other && first > g.day && <span class="muted">보충은 {dateText(g, first)}까지 출발해야 합니다.</span>}
      {other && entries(goods).length > 0 && <button class="main" onClick={() => openTransport(other.id, c.id, { goods })}>보충 보내기</button>}<button onClick={() => mark('later')}>나중에</button><button onClick={() => mark('ignored')}>무시</button></div>;
  })}</>;
}
function Game() {
  rev.value;
  const g = state(), at = place.value, seen = hereColony(), body = bodyOf(g, at === 'system' ? g.bodyId : seen?.bodyId ?? mapBody.value), home = bodyOf(g, g.bodyId), r = report(), none = !liveHere(), wide = (k: Tab) => k === 'map' || BIG.includes(k);
  const closed = canMap(home.id) ? '' : home.cols ? '궤도 탐사를 마치면 지도가 나옴' : '표면이 없는 천체';
  if (g.arriving) return <div class="game"><header class="arrive-bar"><b>{g.startYear}년</b><span class="muted">{getWorld(g.world).system.star.name} 항성계 · 도착 · 멈춤</span><button onClick={openMenu}>☰ 메뉴</button></header><div class="main-row"><SystemView /></div></div>;
  const lack = Object.entries(r.shortage).map(([id, v]) => `${resource[id as keyof typeof resource].name} ${pct(v!)}`);
  const waiting = g.missions.filter((m) => m.status === 'waiting').length;
  return <div class="game"><TopBar /><nav class="tabs"><span class="places"><button class={at === 'system' ? 'on' : ''} onClick={() => { goTo('system'); tab.value = 'map'; }}>☀ 항성계</button>{g.colonies.map((c) => <button key={c.id} class={seen === c ? 'on' : ''} title={`${c.name}${c.abandoned ? ' (버려짐)' : ''}`} onClick={() => { visitColony(c); if (!wide(tab.value) && !c.abandoned) return; tab.value = 'map'; }}>{colonyIcon(c)} {c.name}</button>)}{!surfaceColony(g, home.id) && <button class={at === 'surface' && body === home ? 'on' : ''} disabled={!!closed} title={closed} onClick={() => { goTo('surface'); tab.value = 'map'; }}>🏙 {home.name} 지표</button>}{at !== 'system' && !seen && (at === 'space' || body !== home) && <button class="on">🔭 {body.name} {at === 'space' ? '궤도' : '지도'}</button>}</span>
    <Tip body={() => <div>대기 등급과 중력은 지표의 건설비, 유지비, 소비재와 편의 요구량에 영향을 줍니다.</div>}><span class="muted">{at === 'surface' ? `${ATM[body.atm].name} · ${body.gravity} G` : at === 'system' ? `${body.name}에 머묾` : `${body.name} 궤도`}</span></Tip>
    {TABS.map(([k, n]) => <button key={k} class={tab.value === k ? 'on' : ''} disabled={none && !wide(k)} title={none && !wide(k) ? (at === 'system' ? '거점을 고르면 볼 수 있음' : '아직 여기에 거점이 없음') : ''} onClick={() => { tab.value = k; }}>{n}{k === 'missions' && g.missions.length ? ` ${g.missions.length - waiting}/${waiting}` : ''}{k === 'ships' && g.ships.length ? ` ${shipCount()}` : ''}</button>)}
    <Tip body={() => <div>셔틀 한 대가 200칸을 싣고 편도 5일로 오갑니다.</div>}><span class="muted">셔틀 {freeShuttles(g, body.id)}/{fleet(g, body.id)}</span></Tip>
    {lack.length > 0 && <span class="lack">부족: {lack.join(', ')}</span>}{g.over && <span class="lack">{ENDS[g.end?.kind ?? 'quit'].name}: 끝난 게임입니다.</span>}</nav><AlertBar />
    <div class="main-row">{tab.value === 'policy' ? <PolicyTab /> : tab.value === 'mega' ? <MegaTab /> : tab.value === 'stats' ? <StatsTab /> : tab.value === 'research' ? <ResearchTab /> : tab.value === 'missions' ? <MissionsTab /> : tab.value === 'ships' ? <ShipsTab /> : tab.value === 'map' || none ? <MapTab /> : tab.value === 'facilities' ? <FacilitiesTab /> : tab.value === 'people' ? <PeopleTab /> : <ResourcesTab />}<Outline /></div>
    <LogPanel /><DesignWindow /><NewShip /><Refit /><SceneDialog /></div>;
}
function onKey(e: KeyboardEvent) {
  const el = e.target as HTMLElement;
  if (e.key === 'Escape') {
    if (dialog.value) dialog.value = null; else if (settingsOpen.value) settingsOpen.value = false; else if (screen.value === 'game' && state().scene) act((x) => { x.scene = null; }); else if (chase.value) chase.value = null; else if (screen.value === 'load') escLoad(); else if (newShip.value) newShip.value = null; else if (refit.value) refit.value = null; else if (menuOpen.value) menuOpen.value = false; else if (design.value) closeDesign(); else if (logOpen.value) logOpen.value = false;
    else if (pickedFacility.value || moving.value !== null) clearPick(); else if (tab.value !== 'map') tab.value = 'map'; else if (place.value === 'system') pickedBody.value = null; else if (pickedTile.value !== null) pickedTile.value = null; else goTo('system');
    return;
  }
  if (el.matches('input:not([type=range]):not([type=checkbox]), select') || e.ctrlKey || e.metaKey || e.altKey || dialog.value || chase.value || menuOpen.value || settingsOpen.value || (screen.value === 'game' && state().end?.seen === false) || design.value || newShip.value || refit.value) return;
  if (e.code === 'KeyF' && e.shiftKey) { if (document.fullscreenElement) void document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => { notice.value = { id: Date.now(), text: '여기서는 전체 화면을 쓸 수 없음' }; }); return; }
  if (screen.value === 'voyage') { voyageKey(e); return; }
  if (screen.value !== 'game') return;
  if (glideKey(e.code)) return;
  if (e.code === 'Space' && !state().arriving) { e.preventDefault(); if (el instanceof HTMLButtonElement) el.blur(); setPlaying(!playing.value); }
  else if (/^Digit[1-5]$/.test(e.code) && !state().arriving) { speed.value = Number(e.code[5]) - 1; setPlaying(true); }
  else if (place.value === 'system' && tab.value === 'map' && e.code === 'KeyO') spinning.value = !spinning.value;
  else if (place.value === 'system' && tab.value === 'map' && e.code === 'Digit0') lookAt(null);
  else if (place.value === 'system' && tab.value === 'map' && e.code === 'KeyF') { const id = pickedBody.value, c = craftNow(); if (id) lookAt(c ? craftId(c.id) : id); else notice.value = { id: Date.now(), text: '천체나 거점을 먼저 고르세요' }; }
  else if (state().arriving) return;
  else if (e.code === 'Tab') {
    e.preventDefault();
    const by = e.shiftKey ? -1 : 1, i = BIG.indexOf(tab.value);
    if (i >= 0) tab.value = BIG[(i + by + BIG.length) % BIG.length];
    else { const list = state().colonies.filter((c) => !c.abandoned), k = list.indexOf(liveHere() ?? list[0]); visitColony(list[(k + by + list.length) % list.length]); }
  }
  else if (e.code === 'KeyP') tab.value = tab.value === 'policy' ? 'map' : 'policy';
  else if (e.code === 'KeyR') tab.value = tab.value === 'research' ? 'map' : 'research';
  else if (e.code === 'KeyG') tab.value = tab.value === 'mega' ? 'map' : 'mega';
  else if (e.code === 'KeyV') tab.value = tab.value === 'ships' ? 'map' : 'ships';
  else if (tab.value === 'ships' && e.code === 'KeyZ') shipsTab.value = 'ships';
  else if (tab.value === 'ships' && e.code === 'KeyX') shipsTab.value = 'shuttles';
  else if (e.code === 'KeyM') { if (place.value === 'system' && tab.value === 'map') openPicked(); else tab.value = 'map'; }
  else if (e.code === 'KeyJ') tab.value = tab.value === 'missions' ? 'map' : 'missions';
}
export function App() {
  useEffect(() => {
    const up = (e: KeyboardEvent) => glideUp(e.code);
    window.addEventListener('keydown', onKey); window.addEventListener('keyup', up); window.addEventListener('blur', glideStop);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', up); window.removeEventListener('blur', glideStop); };
  }, []);
  const view = screen.value;
  useEffect(() => { hideTip(); if (view === 'title') void lookSaved(); }, [view, tab.value]);
  return <>{view === 'title' ? <Title /> : view === 'setup' ? <Setup /> : view === 'load' ? <LoadScreen /> : view === 'voyage' ? <VoyageScreen /> : <Game />}<Ending /><Menu /><Settings /><Dialog /><Chase /><ReturnAsk /><Toasts /><TipLayer /></>;
}
