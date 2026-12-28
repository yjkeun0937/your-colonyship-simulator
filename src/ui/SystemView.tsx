import { signal } from '@preact/signals';
import { useEffect, useMemo, useRef } from 'preact/hooks';
import { TYPES } from '../world';
import { bodiesOf, stageOf } from '../sim/explore';
import { getWorld, surfaceOf } from '../sim/world';
import { isHaul, runLeg } from '../sim/transport';
import { voyageDays } from '../sim/ships';
import { tierOf } from '../sim/site';
import { canMap, colonyIcon, craftNow, dialog, design, openPicked, pickedBody, pickedCraft, rev, smoothDay, state } from '../app/store';
import { openShips } from './Ships';
import { glides } from './glide';
import { BodyPanel, brief, stageText } from './Body';
import { SystemScene, type Craft, type Route, type Spot } from './scene';

export const spinning = signal(true);
const infoOn = signal(true);
/** 화면 밖에서 시점을 바꾸는 부탁: 'reset' 또는 천체 id */
export const aim = signal<{ n: number; to: string | null } | null>(null);
export const lookAt = (to: string | null) => { aim.value = { n: (aim.value?.n ?? 0) + 1, to }; };
/** 3D 화면에서 개척선과 우주 거점을 가리키는 이름 */
export const craftId = (colony: number) => `@${colony}`;
const craftsOf = (): Craft[] => (state().arriving ? [] : state().colonies.filter((c) => c.kind !== 'surface').map((c) => ({ id: craftId(c.id), body: c.bodyId, kind: c.kind === 'ship' ? 'ship' : c.habitat ? 'habitat' : 'orbit', faint: !!c.abandoned })));
function pickSpot(id: string | null) { const c = id?.[0] === '@' ? state().colonies.find((x) => x.id === Number(id.slice(1))) : undefined; pickedCraft.value = c?.id ?? null; pickedBody.value = c?.bodyId ?? id; }
let orbitDay = 0;

/** 화물선이 다니는 길. 같은 날 떠나 같은 날 닿는 배들은 한 줄로 모은다. 굵기는 한 번에 나르는 양 */
function haulRoutes(): Route[] {
  const g = state(), out = new Map<string, Route>(), idle = new Map<string, Route>(), now = smoothDay();
  for (const m of g.missions) if (isHaul(m) && m.via === 'ship') {
    const home = g.colonies.find((c) => c.id === m.colonyId)!.bodyId, repeat = m.kind === 'transport' && (m.order.times !== 1 || m.order.mode !== 'fixed') && !m.ending;
    let gone = false;
    for (const q of m.runs) {
      const ship = g.ships.find((x) => x.id === q.ship)!, leg = runLeg(g, m, q);
      if (!leg || leg.from === leg.to) continue;
      const key = `${m.id}|${leg.from}>${leg.to}|${leg.depart}|${leg.arrive}`, r = out.get(key) ?? { ...leg, ships: [], width: 1, kind: 'ship' as const, repeat };
      r.ships.push(ship.tier); if (repeat) r.width += tierOf(ship).slots / 500; out.set(key, r); gone = true;
    }
    if (repeat && !gone && home !== m.body) idle.set(`${home}>${m.body}`, { from: home, to: m.body, depart: now, arrive: now + voyageDays(g, 1, home, m.body), ships: [], width: 1 + m.ships.length, kind: 'ship', repeat, waiting: true });
  }
  return [...out.values(), ...idle.values()];
}
/** 3D 항성계 화면 (13.7) */
export function SystemView() {
  rev.value;
  const g = state(), sys = getWorld(g.world).system, bodies = bodiesOf(g), canvas = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null), frame = useRef<HTMLDivElement>(null), scene = useRef<SystemScene | null>(null), broken = useMemo(() => signal(false), []);
  const hover = useRef<string | null>(null), spots = useRef<Spot[]>([]), labels = useRef(new Map<string, HTMLElement>()), dirty = useRef(true);
  dirty.current = true;
  const routes = (): Route[] => state().missions.flatMap((m): Route[] => {
    if (m.kind !== 'survey' || m.status === 'waiting' || m.legs[m.at]?.[0] !== '이동') return [];
    const from = state().colonies.find((c) => c.id === m.colonyId)?.bodyId ?? state().bodyId;
    return m.target === from ? [] : [{ from, to: m.target, depart: state().day - m.days, arrive: state().day - m.days + m.legs[m.at][1], ships: [0], width: 1, kind: 'probe' as const }];
  }).concat(haulRoutes());
  useEffect(() => {
    const el = canvas.current!, wrap = box.current!;
    let view: SystemScene;
    try { view = scene.current = new SystemScene(el, sys); } catch { broken.value = true; return; }
    const fit = () => { view.resize(wrap.clientWidth, wrap.clientHeight); dirty.current = true; };
    const watch = new ResizeObserver(fit);
    watch.observe(wrap); fit();
    if (spinning.value || Math.abs(orbitDay - smoothDay()) > 2000) orbitDay = smoothDay();
    let handle = 0, tick = 0, still = true;
    const place = (list: Spot[]) => {
      spots.current = list;
      const taken: [number, number, number, number][] = [], order = [...list].sort((a, b) => b.r - a.r), crowd = tick++ % 6 === 0 || still;
      for (const s of order) {
        const label = labels.current.get(s.id);
        if (!label) continue;
        label.style.transform = `translate(${s.x.toFixed(1)}px, ${(s.y + s.r + 3).toFixed(1)}px)`;
        label.hidden = !s.front;
        if (!crowd) continue;
        // 겹치면 작은 천체의 정보부터 숨긴다
        const w = Math.max(60, label.offsetWidth), h = label.offsetHeight, hit = (hh: number) => taken.some((t) => s.x - w / 2 < t[2] && s.x + w / 2 > t[0] && s.y + s.r < t[3] && s.y + s.r + hh > t[1]);
        const full = hit(h), name = full && hit(16);
        label.classList.toggle('brief', full && !name); label.classList.toggle('gone', name);
        if (!name) taken.push([s.x - w / 2, s.y + s.r, s.x + w / 2, s.y + s.r + (full ? 16 : h)]);
      }
      const target = list.find((s) => s.id === (hover.current ?? (craftNow() ? craftId(craftNow()!.id) : pickedBody.value))), f = frame.current!;
      f.hidden = !target || !target.front;
      if (target) { const half = Math.max(12, target.r + 7); f.style.transform = `translate(${target.x - half}px, ${target.y - half}px)`; f.style.width = f.style.height = `${half * 2}px`; f.classList.toggle('soft', !hover.current); }
    };
    const loop = () => {
      handle = requestAnimationFrame(loop);
      // 공전을 다시 켜면 멈춰 있던 동안의 몫도 따라잡는다. 그래야 배가 닿는 곳에 천체가 있다
      const step = spinning.value ? (smoothDay() - orbitDay) * 0.18 : 0;
      if (Math.abs(step) > 1e-3) { orbitDay += step; dirty.current = true; }
      // 움직이는 동안에는 이름표가 겹치는지를 가끔만 살핀다
      const rest = Math.abs(step) <= 1e-3;
      if (rest && !still) dirty.current = true;
      still = rest;
      if (view.bake()) dirty.current = true;
      if (!dirty.current) return;
      dirty.current = false;
      view.render(orbitDay, smoothDay(), !spinning.value, routes(), craftsOf(), place);
    };
    loop();
    let drag: { x: number; y: number; moved: boolean; button: number } | null = null;
    const near = (e: MouseEvent) => {
      const r = el.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      return spots.current.filter((s) => s.front).map((s) => ({ s, d: Math.hypot(s.x - x, s.y - y) })).filter(({ s, d }) => d < Math.max(11, s.r + 4)).sort((a, b) => a.d / Math.max(8, a.s.r) - b.d / Math.max(8, b.s.r))[0]?.s.id ?? null;
    };
    const down = (e: MouseEvent) => { if (e.button === 2) return; e.preventDefault(); drag = { x: e.clientX, y: e.clientY, moved: false, button: e.button }; };
    const move = (e: MouseEvent) => {
      if (drag) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 5) return;
        drag = { ...drag, x: e.clientX, y: e.clientY, moved: true };
        if (drag.button === 1) view.pan(dx, dy); else view.turn(dx, dy);
        dirty.current = true;
      } else { const id = e.target === el ? near(e) : null; if (id !== hover.current) { hover.current = id; el.style.cursor = id ? 'pointer' : ''; dirty.current = true; } }
    };
    const up = (e: MouseEvent) => { const d = drag; drag = null; if (d && !d.moved && d.button === 0) pickSpot(near(e)); };
    const twice = (e: MouseEvent) => { const id = near(e); if (!id) return; if (state().arriving) { view.focus(id); dirty.current = true; } else { pickSpot(id); openPicked(); } };
    const letGo = glides((dx, dy) => { view.pan(-dx * 0.6, -dy * 0.6); dirty.current = true; });
    const wheel = (e: WheelEvent) => { e.preventDefault(); view.zoom(e.deltaY); dirty.current = true; };
    el.addEventListener('mousedown', down); el.addEventListener('dblclick', twice); el.addEventListener('wheel', wheel, { passive: false }); window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
    return () => { letGo(); cancelAnimationFrame(handle); watch.disconnect(); el.removeEventListener('mousedown', down); el.removeEventListener('dblclick', twice); el.removeEventListener('wheel', wheel); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); view.dispose(); scene.current = null; };
  }, [sys]);
  const litOf = (id: string) => g.colonies.filter((c) => c.kind === 'surface' && c.bodyId === id && !c.abandoned).flatMap((c) => c.facilities.filter((f) => !f.idle && !f.broken && !f.demolishing).map((f) => f.tile));
  const looks = bodies.map((b) => `${stageOf(g, b.id)}${litOf(b.id).join()}`).join('|');
  useEffect(() => { for (const b of bodies) scene.current?.look(b.id, { stage: stageOf(g, b.id), surface: canMap(b.id) ? surfaceOf(g, b.id) : null, lit: litOf(b.id) }); dirty.current = true; }, [sys, looks]);
  const ask = aim.value;
  useEffect(() => { if (!ask || !scene.current) return; if (ask.to) scene.current.focus(ask.to); else scene.current.reset(); dirty.current = true; }, [ask]);
  useEffect(() => {
    // Shift를 누르는 동안에는 간략 정보를 모두 보인다
    const key = (e: KeyboardEvent) => { if (e.key === 'Shift') { box.current?.classList.toggle('peek', e.type === 'keydown' && !design.value && !dialog.value); dirty.current = true; } };
    window.addEventListener('keydown', key); window.addEventListener('keyup', key);
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('keyup', key); };
  }, []);
  const picked = pickedBody.value, going = new Set(g.missions.flatMap((m) => (m.kind === 'survey' && m.status !== 'waiting' ? [m.target] : []))), opening = (id: string) => g.missions.find((m) => m.kind === 'expedition' && m.fresh && m.body === id), docked = (id: string) => g.ships.filter((x) => x.body === id && x.at !== null);
  return <div class="system" ref={box}>
    <canvas ref={canvas} class="map" />
    {broken.value ? <div class="flat"><p class="warn">이 브라우저에서는 3D 화면을 열 수 없어 목록으로 보여 줍니다.</p>{bodies.map((b) => <button key={b.id} class={picked === b.id ? 'on' : ''} onClick={() => pickSpot(b.id)}>{b.name} <small>{brief(g, b)} · {stageText(g, b)}</small></button>)}</div>
      : <div class={`names ${infoOn.value ? '' : 'plain'}`}>{bodies.map((b) => <div key={b.id} class={`name-tag ${b.kind} ${stageOf(g, b.id) < 2 ? 'dim' : ''}`} ref={(el) => { if (el) labels.current.set(b.id, el); else labels.current.delete(b.id); }}>
        <b>{b.name}{!g.arriving && g.colonies.filter((c) => c.bodyId === b.id).map((c) => <i key={c.id} class={c.abandoned ? 'faint' : ''}>{colonyIcon(c)}</i>)}{opening(b.id) && <i class="faint" title="거점을 짓는 중">🏗 {Math.floor(opening(b.id)!.progress * 100)}%</i>}{docked(b.id).length > 0 && <button class="dock" title="정박한 화물선 보기" onClick={() => openShips(docked(b.id).map((x) => x.id))}>⛴{docked(b.id).length}</button>}{going.has(b.id) && <i>🛰</i>}<em>{stageText(g, b)}</em></b><span title={`${TYPES[b.type].name}`}>{brief(g, b)}</span></div>)}
        {craftsOf().map((x) => <div key={x.id} class="name-tag craft" ref={(el) => { if (el) labels.current.set(x.id, el); else labels.current.delete(x.id); }}><b>{g.colonies.find((c) => craftId(c.id) === x.id)!.name}</b></div>)}</div>}
    <div class="aim" ref={frame} hidden><i /><i /><i /><i /></div>
    {g.arriving && <div class="arrive"><b>개척선이 머무를 궤도를 고르세요</b><span>한 번 정하면 바꿀 수 없습니다. 행성과 위성을 고를 수 있습니다. 천체를 누르면 자세한 정보가 나옵니다.</span></div>}
    <div class="sky-tools"><button class={spinning.value ? 'on' : ''} title="O" onClick={() => { spinning.value = !spinning.value; }}>공전</button><button class={infoOn.value ? 'on' : ''} title="꺼져 있어도 Shift를 누르는 동안 보입니다" onClick={() => { infoOn.value = !infoOn.value; dirty.current = true; }}>천체 정보</button><button title="0" onClick={() => lookAt(null)}>시점 초기화</button><span class="muted">끌기: 회전·기울기 · 가운데 단추로 끌기·A S D W: 이동 · 휠: 확대{g.arriving ? ' · 두 번 누르기: 그 천체로' : ' · 두 번 누르기나 M: 지도 · F: 시점 옮기기'}</span></div>
    {picked && <BodyPanel id={picked} onFocus={broken.value ? undefined : () => { const c = craftNow(); lookAt(c ? craftId(c.id) : picked); }} />}
  </div>;
}
