import { signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { ATM } from '../world';
import { entries, resource } from '../sim/data';
import { alertGoods } from '../sim/forecast';
import { bodyOf } from '../sim/explore';
import { fleet, freeShuttles } from '../sim/transport';
import { getWorld } from '../sim/world';
import { act, atHome, canMap, clearPick, closeDesign, design, dialog, goTo, landColony, loadGame, mapBody, moving, notice, openTransport, pickedBody, pickedFacility, pickedTile, place, playing, report, rev, screen, setGame, shipColony, speed, state, tab, type Tab } from '../app/store';
import type { GameState } from '../sim/types';
import { Tip, TipLayer, hideTip } from './bits';
import { DesignWindow } from './Design';
import { MapTab } from './MapTab';
import { Outline } from './Outline';
import { SystemView, lookAt, spinning } from './SystemView';
import { Setup } from './Setup';
import { Dialog, Menu, menuOpen, openMenu, pickImport } from './Menu';
import { FacilitiesTab, MissionsTab, PeopleTab, ResourcesTab } from './Tabs';
import { LogPanel, Toasts } from './Toasts';
import { TopBar, logOpen, setPlaying } from './TopBar';
import { dateText, num, pct } from './format';

const saved = signal<GameState | null>(null), saveNote = signal('');
const lookSaved = () => loadGame().then((s) => { saved.value = s; }).catch((e: Error) => { saveNote.value = e.message; });
function Title() {
  useEffect(() => { void lookSaved(); }, []);
  return <main class="title"><h1>우주정착 시뮬레이션 <span>2.0</span></h1><p>v{__VERSION__} · 3단계 시험판: 항성계와 탐사</p>
    <div class="stack">
      {saved.value && <button class="main" onClick={() => setGame(saved.value!)}>이어서 하기 <small>{colonyLine(saved.value)}</small></button>}
      <button class={saved.value ? '' : 'main'} onClick={() => { screen.value = 'setup'; }}>새로 하기</button>
      <button onClick={() => void pickImport()}>파일에서 가져오기</button>
    </div>{saveNote.value && <p class="warn">{saveNote.value}</p>}
    <p class="muted">개척선이 항성계에 도착한 때부터 시작합니다. 화물선과 우주 거점, 연구, 이벤트는 다음 단계에서 들어갑니다.</p></main>;
}
const colonyLine = (s: GameState) => `${s.startYear + Math.floor(s.day / 360)}년 · ${s.shipName}`;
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
  const g = state(), at = place.value, far = at === 'surface' && !atHome(), body = bodyOf(g, at === 'surface' ? mapBody.value : g.bodyId), home = bodyOf(g, g.bodyId), r = report(), ship = shipColony(), land = landColony(), none = at === 'system' || at === 'surface' && (far || !land);
  const closed = canMap(home.id) ? '' : home.cols ? '궤도 탐사를 마치면 지도가 나옴' : '표면이 없는 천체';
  if (g.arriving) return <div class="game"><header class="arrive-bar"><b>{g.startYear}년</b><span class="muted">{getWorld(g.world).system.star.name} 항성계 · 도착 · 멈춤</span><button onClick={openMenu}>☰ 메뉴</button></header><div class="main-row"><SystemView /></div></div>;
  const lack = Object.entries(r.shortage).map(([id, v]) => `${resource[id as keyof typeof resource].name} ${pct(v!)}`);
  const waiting = g.missions.filter((m) => m.status === 'waiting').length;
  return <div class="game"><TopBar /><nav class="tabs"><span class="places"><button class={at === 'system' ? 'on' : ''} onClick={() => { goTo('system'); tab.value = 'map'; }}>☀ 항성계</button><button class={at === 'ship' ? 'on' : ''} onClick={() => goTo('ship')}>🚀 {ship.name}</button><button class={at === 'surface' && !far ? 'on' : ''} disabled={!!closed} title={closed} onClick={() => goTo('surface')}>🏙 {land ? land.name : `${home.name} 지표`}</button>{far && <button class="on">🔭 {body.name} 지도</button>}</span>
    <Tip body={() => <div>대기 등급과 중력은 지표의 건설비, 유지비, 소비재와 편의 요구량에 영향을 줍니다.</div>}><span class="muted">{at === 'surface' ? '' : `${home.name} 궤도 · `}{ATM[body.atm].name} · {body.gravity} G</span></Tip>
    {TABS.map(([k, n]) => <button key={k} class={tab.value === k ? 'on' : ''} disabled={none && k !== 'map' && k !== 'missions'} title={none && k !== 'map' && k !== 'missions' ? (at === 'surface' && !far ? '아직 지표에 거점이 없음' : '거점을 고르면 볼 수 있음') : ''} onClick={() => { tab.value = k; }}>{n}{k === 'missions' && g.missions.length ? ` ${g.missions.length - waiting}/${waiting}` : ''}</button>)}
    <Tip body={() => <div>셔틀 한 대가 200칸을 싣고 편도 5일로 오갑니다.</div>}><span class="muted">셔틀 {freeShuttles(g)}/{fleet(g)}</span></Tip>
    {lack.length > 0 && <span class="lack">부족: {lack.join(', ')}</span>}{g.over && <span class="lack">살아 있는 사람이 없어 게임이 끝났습니다.</span>}</nav><AlertBar />
    <div class="main-row">{tab.value === 'missions' ? <MissionsTab /> : tab.value === 'map' || none ? <MapTab key={`${at}${at === 'surface' ? mapBody.value : ''}`} /> : tab.value === 'facilities' ? <FacilitiesTab /> : tab.value === 'people' ? <PeopleTab /> : <ResourcesTab />}<Outline /></div>
    <LogPanel /><DesignWindow /></div>;
}
function onKey(e: KeyboardEvent) {
  const el = e.target as HTMLElement;
  if (e.key === 'Escape') {
    if (dialog.value) dialog.value = null; else if (menuOpen.value) menuOpen.value = false; else if (design.value) closeDesign(); else if (logOpen.value) logOpen.value = false;
    else if (pickedFacility.value || moving.value !== null) clearPick(); else if (tab.value !== 'map') tab.value = 'map'; else if (place.value === 'system') pickedBody.value = null; else pickedTile.value = null;
    return;
  }
  if (el.matches('input:not([type=range]):not([type=checkbox])') || e.ctrlKey || e.metaKey || e.altKey || dialog.value || menuOpen.value || design.value) return;
  if (e.code === 'KeyF') { if (document.fullscreenElement) void document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => { notice.value = { id: Date.now(), text: '여기서는 전체 화면을 쓸 수 없음' }; }); return; }
  if (screen.value !== 'game') return;
  if (e.code === 'Space' && !state().arriving) { e.preventDefault(); if (el instanceof HTMLButtonElement) el.blur(); setPlaying(!playing.value); }
  else if (/^Digit[1-5]$/.test(e.code) && !state().arriving) { speed.value = Number(e.code[5]) - 1; setPlaying(true); }
  else if (place.value === 'system' && tab.value === 'map' && e.code === 'KeyO') spinning.value = !spinning.value;
  else if (place.value === 'system' && tab.value === 'map' && e.code === 'Digit0') lookAt(null);
  else if (state().arriving) return;
  else if (e.code === 'KeyM') tab.value = tab.value === 'missions' ? 'map' : 'missions';
}
export function App() {
  useEffect(() => { window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey); }, []);
  const view = screen.value;
  useEffect(() => { hideTip(); if (view === 'title') void lookSaved(); }, [view, tab.value]);
  return <>{view === 'title' ? <Title /> : view === 'setup' ? <Setup /> : <Game />}<Menu /><Dialog /><Toasts /><TipLayer /></>;
}
