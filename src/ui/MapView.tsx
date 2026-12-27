import { useEffect, useRef } from 'preact/hooks';
import { METRICS, layer, type Surface } from '../world';
import { facilityDef } from '../sim/data';
import { buildFactor, placeProblem } from '../sim/world';
import type { Colony } from '../sim/types';
import type { MonthReport } from '../sim/economy';
import { ANOMALY, type Anomaly } from '../sim/explore';
import { distances } from '../world';
import { drawFacility, drawNote, drawShare } from './marks';
import { glides } from './glide';
import { drawTile, onTilesReady, tileColor } from './tiles';

/** 히트맵 구간: [이 값 미만, 색, 이름]. 이웃한 구간의 색상과 밝기가 뚜렷이 다르다. */
type Band = [number, string, string];
const EFFICIENCY: Band[] = [[0.3, '#51366b', '30% 미만'], [0.6, '#93322f', '30~60%'], [0.8, '#cf6a26', '60~80%'], [1, '#e8b93a', '80~100%'], [1.2, '#a5cc3f', '100~120%'], [1.5, '#27a055', '120~150%'], [Infinity, '#3fdbe0', '150% 이상']];
const BUILD: Band[] = [[1.15, '#3fdbe0', '×1.15 미만'], [1.3, '#27a055', '×1.15~1.3'], [1.5, '#a5cc3f', '×1.3~1.5'], [1.75, '#e8b93a', '×1.5~1.75'], [2.1, '#cf6a26', '×1.75~2.1'], [Infinity, '#93322f', '×2.1 이상']];
const TEMP: Band[] = [[-20, '#4a5fd0', '−20℃ 미만'], [0, '#5fb0e8', '−20~0℃'], [15, '#4fae86', '0~15℃'], [30, '#a5cc3f', '15~30℃'], [45, '#e8b93a', '30~45℃'], [Infinity, '#c8402f', '45℃ 이상']];
/** 히트맵: 선 무늬의 바탕색, 그 위에 덮는 구간 색의 진하기, 값이 없거나 지을 수 없는 칸을 덮는 색 */
const BASE = '#2b333d', TINT = 0.6, NONE = '#0d141d';
const bandsOf = (metric: string) => (metric === 'build' ? BUILD : metric === 'temp' ? TEMP : EFFICIENCY);
const colorOf = (bands: Band[], v: number) => bands.find((b) => Math.round(v * 100) / 100 < b[0])![1];
/** 지도에 칠할 항목. 어느 칸이든 산출이 거의 같은 시설은 건설비로 칠한다. */
function shownMetric(heat: string, facility: string | null) {
  if (!facility) return heat === 'terrain' ? null : heat;
  const tile = facilityDef(facility).tile;
  return !tile || tile === 'hydro' ? 'build' : tile;
}
export function Legend({ heat, facility }: { heat: string; facility: string | null }) {
  const metric = shownMetric(heat, facility);
  return metric && <div class="legend"><b>{metric === 'build' ? '건설비 배율' : METRICS[metric].name}</b>{bandsOf(metric).map(([, color, name]) => <span key={name}><i style={{ background: `color-mix(in srgb, ${color} ${TINT * 100}%, ${BASE})` }} />{name}</span>)}</div>;
}

/** 지도에 그릴 공사. ghost면 빈 타일에 지을 시설을 흐리게 그린다 */
export interface Work { tile: number; type: string; label: string; wait: boolean; ghost: boolean; tier?: number; /** 진행 바에 채울 몫 0~1 */ share?: number }
export interface MapProps {
  /** 추락한 우주 거점의 잔해가 막은 칸 */ debris?: number[];
  surface: Surface; colony?: Colony | null; works?: Work[]; report?: MonthReport; selected: number | null; heat: string; facility: string | null;
  onPick: (tile: number, clientY: number) => void; onHover?: (tile: number | null, x: number, y: number) => void; focus: number; version: number;
  /** 지상 조사한 칸. 없으면 조사 상태를 그리지 않는다 */ known?: Set<number>; signs?: Anomaly[]; /** 조사할 범위 */ zone?: Set<number> | null;
  /** 정확히 모르는 효율의 범위 */ range?: (tile: number, metric: string, value: number) => [number, number] | null;
}
/** 이웃한 여섯 칸의 방향과, 그쪽 변의 두 꼭짓점 */
const SIDES = [[1, 0, 1, 2], [0, -1, 0, 1], [-1, -1, 5, 0], [-1, 0, 4, 5], [-1, 1, 3, 4], [0, 1, 2, 3]];
/** 파손된 시설의 칸을 덮는 색 */
export const BROKEN = 'rgba(226,32,32,.55)';
/** 특이 지형을 알리는 점의 색 */
export const FEATURE_DOT = '#ffe14d';
export const SIGN_COLOR: Record<string, string> = { 방사선: '#d7f05a', 중력: '#d59bff', 수분: '#7fd0ff' };
/** 지상 조사를 하지 않은 칸을 덮는 빗금 (13.6). 칸 경계와 상관없이 이어지고 지도와 함께 움직인다 */
function veilOf(ctx: CanvasRenderingContext2D, W: number, dpr: number, dx: number, dy: number) {
  const side = W / Math.max(1, Math.round(W / 8)), n = Math.max(3, Math.round(side * dpr)), c = document.createElement('canvas'), x = c.getContext('2d')!;
  c.width = c.height = n; x.fillStyle = 'rgba(10,16,24,.2)'; x.fillRect(0, 0, n, n); x.strokeStyle = 'rgba(8,13,20,.62)';
  x.lineWidth = n * 0.27;
  for (const k of [-1, 0, 1]) { x.beginPath(); x.moveTo((k - 0.5) * n, n * 1.5); x.lineTo((k + 1.5) * n, -n * 0.5); x.stroke(); }
  const pattern = ctx.createPattern(c, 'repeat')!;
  pattern.setTransform(new DOMMatrix([side / n, 0, 0, side / n, dx, dy]));
  return pattern;
}
export function MapView(p: MapProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef({ x: 0, y: 0, size: 0, hover: -1, drag: null as null | { x: number; y: number; moved: boolean; button: number }, w: 0, h: 0 });
  const props = useRef(p);
  props.current = p;
  const cache = useRef({ key: '', ok: null as Uint8Array | null, build: null as Float32Array | null, seen: '', values: null as Float32Array | null, zones: new Map<number, Set<number>>() });
  const queued = useRef(false);

  const draw = () => {
    queued.current = false;
    const el = canvas.current, v = view.current, q = props.current, s = q.surface;
    const ctx = el?.getContext('2d');
    if (!el || !ctx || !v.w) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0b1119'; ctx.fillRect(0, 0, v.w, v.h);
    const W = v.size, H = W * 0.866, R = W / Math.sqrt(3);
    const def = q.facility ? facilityDef(q.facility) : null, metric = shownMetric(q.heat, q.facility);
    const key = `${s.body.id}|${s.body.seed}|${q.facility}|${q.known?.size}`;
    if (cache.current.key !== key) {
      cache.current = { seen: '', values: null, zones: new Map(), key, ok: def ? Uint8Array.from({ length: s.N }, (_, i) => (placeProblem(s, i, def) ? 0 : 1)) : null, build: Float32Array.from({ length: s.N }, (_, i) => buildFactor(s, i, undefined, def ?? undefined)) };
    }
    const ok = cache.current.ok, factor = cache.current.build!;
    let values = metric === 'build' && def ? factor : metric ? layer(s, metric) : null;
    if (values && metric && q.range) {
      // 범위로만 아는 칸은 범위의 가운데 값으로 칠한다. 참값이 색으로 드러나지 않게 한다
      if (cache.current.seen !== metric) { const raw = values, range = q.range; cache.current.seen = metric; cache.current.values = Float32Array.from(raw, (v, i) => { const r = range(i, metric, v); return r ? Math.sqrt(r[0] * r[1]) : v; }); }
      values = cache.current.values!;
    }
    const bands = metric ? bandsOf(metric) : [];
    const facilities = new Map(q.colony?.facilities.map((f) => [f.tile, f]));
    const works = new Map(q.works?.map((m) => [m.tile, m]));
    const path = (cx: number, cy: number, k: number) => {
      const r = R * k; ctx.beginPath();
      for (let a = 0; a < 6; a++) { const t = Math.PI / 3 * a - Math.PI / 2; ctx.lineTo(cx + r * Math.cos(t), cy + r * Math.sin(t)); }
      ctx.closePath();
    };
    const y0 = Math.max(0, Math.floor((v.y - v.h / 2) / H - 1)), y1 = Math.min(s.h - 1, Math.ceil((v.y + v.h / 2) / H + 1));
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const top: (() => void)[] = [], veil = q.known && !metric ? veilOf(ctx, W, dpr, v.w / 2 - v.x, v.h / 2 - v.y) : null, dark = (i: number) => !!veil && !q.known!.has(i);
    for (let y = y0; y <= y1; y++) {
      const shift = y % 2 ? 0.5 : 0;
      const x0 = Math.floor((v.x - v.w / 2) / W - shift - 1), x1 = Math.ceil((v.x + v.w / 2) / W - shift + 1);
      for (let x = x0; x <= x1; x++) {
        const i = y * s.w + ((x % s.w) + s.w) % s.w;
        const cx = (x + shift) * W - v.x + v.w / 2, cy = y * H - v.y + v.h / 2;
        const f = facilities.get(i), m = works.get(i), val = values ? values[i] : NaN;
        const blocked = ok !== null && !ok[i];
        let color = '';
        if (blocked) color = NONE;
        else if (values) color = Number.isNaN(val) || val === 0 && metric !== 'temp' ? (NONE) : colorOf(bands, val);
        // 지형 지도는 그림 타일, 히트맵은 흰 선 무늬 위에 구간 색을 비치게 덮는다
        if (!color) { if (!drawTile(ctx, s, i, dark(i) ? 'pale' : 'art', cx, cy, W, dpr)) { path(cx, cy, 0.95); ctx.fillStyle = tileColor(s, i); ctx.fill(); } if (dark(i)) { path(cx, cy, 1.01); ctx.fillStyle = veil!; ctx.fill(); } }
        else {
          const none = color === NONE;
          path(cx, cy, 0.97); ctx.fillStyle = BASE; ctx.fill();
          drawTile(ctx, s, i, 'ink', cx, cy, W * 0.97, dpr);
          ctx.globalAlpha = none ? 0.8 : TINT; ctx.fillStyle = color; ctx.fill(); ctx.globalAlpha = 1;
        }
        if (f) {
          const r = q.report?.results.get(f.id), dim = f.idle || f.demolishing || f.broken || !!q.colony?.abandoned;
          drawFacility(ctx, f.type, f.tier ?? 1, cx, cy, W, f.broken ? 0.75 : dim ? 0.4 : 1);
          if (f.broken) { path(cx, cy, 1); ctx.fillStyle = BROKEN; ctx.fill(); }
          const label = f.demolishing ? '' : f.broken ? '파손' : f.idle ? '쉬는 중' : r && r.rate < 0.995 ? `${Math.round(r.rate * 100)}%` : '';
          if (W > 40) { if (label && !m) top.push(() => drawNote(ctx, label, f.broken ? '#ffd0c8' : r?.capped || f.idle ? '#c3ccd6' : '#ffb35c', cx, cy, W, label.endsWith('%'))); }
          else if (r && r.rate < 0.5 && !r.capped && !dim) { ctx.fillStyle = '#ff9a3c'; ctx.beginPath(); ctx.arc(cx - W * 0.27, cy - W * 0.27, W * 0.1, 0, 7); ctx.fill(); }
        }
        if (m) {
          const wait = m.wait;
          if (m.ghost) drawFacility(ctx, m.type, m.tier ?? 1, cx, cy, W, 0.45);
          if (m.share !== undefined) top.push(() => drawShare(ctx, m.share!, wait ? '#ffb35c' : '#7ee0a8', cx, cy, W));
          if (W > 34 && m.label) top.push(() => drawNote(ctx, m.label, wait ? '#ffb35c' : '#7ee0a8', cx, cy, W));
          top.push(() => { path(cx, cy, 0.9); ctx.setLineDash(wait ? [W * 0.12, W * 0.08] : []); ctx.lineWidth = Math.max(1.2, W * 0.04); ctx.strokeStyle = wait ? '#ffb35c' : '#7ee0a8'; ctx.stroke(); ctx.setLineDash([]); });
        }
        if (!f && !m) {
          if (values && W > 34 && !blocked && !Number.isNaN(val) && (val !== 0 || metric === 'temp')) {
            const both = def !== null && metric !== 'build' && W > 44;
            const write = (text: string, y: number) => { ctx.strokeText(text, cx, y); ctx.fillText(text, cx, y); };
            // 무늬 위에서도 읽히도록 어두운 테두리를 두른다
            ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(8,12,18,.85)'; ctx.lineWidth = Math.max(2.5, W * 0.05); ctx.lineJoin = 'round';
            // 확대할수록 글자는 천천히 커지고 아래쪽에 놓여, 위쪽의 무늬가 드러난다
            const F = Math.min(W, 58 + (W - 58) * 0.45);
            ctx.font = `700 ${Math.round(F * 0.24)}px system-ui,sans-serif`;
            const span = metric && q.range?.(i, metric, layer(s, metric)[i]);
            if (span) ctx.font = `700 ${Math.round(F * 0.2)}px system-ui,sans-serif`;
            write(span ? `${Math.round(span[0] * 100)}~${Math.round(span[1] * 100)}` : metric === 'temp' ? `${Math.round(val)}°` : metric === 'build' ? `×${val.toFixed(2)}` : `${Math.round(val * 100)}%`, cy + W * (both ? 0 : 0.17));
            if (both) { ctx.font = `500 ${Math.round(F * 0.18)}px system-ui,sans-serif`; write(`건설 ×${factor[i].toFixed(2)}`, cy + F * 0.23); }
          }
          if (s.feature[i] && !values && W > 9) { ctx.beginPath(); ctx.arc(cx, cy, Math.max(1.8, W * 0.1), 0, 7); ctx.fillStyle = FEATURE_DOT; ctx.fill(); ctx.lineWidth = Math.max(1, W * 0.035); ctx.strokeStyle = '#16120a'; ctx.stroke(); }
        }
        if (q.debris?.includes(i)) top.push(() => { path(cx, cy, 0.9); ctx.fillStyle = 'rgba(40,16,12,.75)'; ctx.fill(); if (W > 12) { ctx.font = `${Math.round(W * 0.42)}px "Segoe UI Emoji","Noto Color Emoji",sans-serif`; ctx.fillStyle = '#fff'; ctx.fillText('💥', cx, cy); } });
        const edge = (inside: (i: number) => boolean, color: string, width: number, dash: number[] = []) => {
          if (!inside(i)) return;
          for (const [dx, dy, a, b] of SIDES) {
            const ny = y + dy, nx = x + (dy ? dx + (y % 2 ? 1 : 0) : dx);
            if (ny >= 0 && ny < s.h && inside(ny * s.w + ((nx % s.w) + s.w) % s.w)) continue;
            top.push(() => { ctx.beginPath(); for (const k of [a, b]) { const t = Math.PI / 3 * k - Math.PI / 2; ctx.lineTo(cx + R * 0.98 * Math.cos(t), cy + R * 0.98 * Math.sin(t)); } ctx.setLineDash(dash); ctx.lineWidth = width; ctx.strokeStyle = color; ctx.stroke(); ctx.setLineDash([]); });
          }
        };
        if (q.known?.size && q.known.size < s.N) edge((j) => q.known!.has(j), '#ffffffb0', 1.5);
        if (f) edge((j) => facilities.has(j), '#cfd6dd', 3);
        if (q.zone) { edge((j) => q.zone!.has(j), '#6fe0ff', 2.5); if (q.zone.has(i)) { path(cx, cy, 0.95); ctx.fillStyle = 'rgba(111,224,255,.16)'; ctx.fill(); } }
        for (const a of q.signs ?? []) {
          let z = cache.current.zones.get(a.tile);
          if (!z) cache.current.zones.set(a.tile, z = new Set(distances(s, [a.tile], 2).keys()));
          edge((j) => z.has(j), SIGN_COLOR[a.kind], 2, [5, 4]);
          if (a.tile === i) top.push(() => { ctx.font = `${Math.round(Math.max(13, W * 0.42))}px "Segoe UI Emoji","Noto Color Emoji",sans-serif`; ctx.fillStyle = SIGN_COLOR[a.kind]; ctx.strokeStyle = '#000a'; ctx.lineWidth = 3; ctx.strokeText(ANOMALY[a.kind].icon, cx, cy); ctx.fillText(ANOMALY[a.kind].icon, cx, cy); });
        }
        if (i === v.hover || i === q.selected) top.push(() => { path(cx, cy, 0.98); ctx.lineWidth = i === q.selected ? 3 : 1.5; ctx.strokeStyle = i === q.selected ? '#fff' : 'rgba(255,255,255,.6)'; ctx.stroke(); });
      }
    }
    for (const job of top) job();
  };
  const request = () => { if (!queued.current) { queued.current = true; requestAnimationFrame(draw); } };
  const clampView = () => {
    const v = view.current, s = props.current.surface, H = v.size * 0.866, full = s.h * H;
    v.size = Math.max(v.h / (s.h * 0.866 + 1), Math.max(8, Math.min(120, v.size)));
    v.y = full <= v.h ? full / 2 - H / 2 : Math.max(v.h / 2 - H, Math.min(full - v.h / 2, v.y));
    const total = s.w * v.size;
    v.x = ((v.x % total) + total) % total;
  };
  const center = (tile: number) => {
    const v = view.current, s = props.current.surface, y = Math.floor(tile / s.w);
    v.x = (tile % s.w + (y % 2 ? 0.5 : 0)) * v.size; v.y = y * v.size * 0.866; clampView();
  };
  const tileAt = (e: MouseEvent) => {
    const v = view.current, s = props.current.surface, box = canvas.current!.getBoundingClientRect(), H = v.size * 0.866;
    const px = e.clientX - box.left - v.w / 2 + v.x, py = e.clientY - box.top - v.h / 2 + v.y;
    let best = -1, near = Infinity;
    for (let y = Math.floor(py / H); y <= Math.floor(py / H) + 1; y++) {
      if (y < 0 || y >= s.h) continue;
      const shift = y % 2 ? 0.5 : 0, x = Math.round(px / v.size - shift);
      const d = (px - (x + shift) * v.size) ** 2 + (py - y * H) ** 2;
      if (d < near) { near = d; best = y * s.w + ((x % s.w) + s.w) % s.w; }
    }
    return near < v.size ** 2 * 0.4 ? best : -1;
  };
  useEffect(() => {
    const el = canvas.current!, v = view.current;
    const fit = () => {
      const w = el.clientWidth, h = el.clientHeight, first = !v.w;
      v.w = w; v.h = h;
      el.width = w * devicePixelRatio; el.height = h * devicePixelRatio;
      if (first) { v.size = 58; center(props.current.focus); }
      clampView(); draw();
    };
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    const ready = onTilesReady(request);
    const move = (e: MouseEvent) => {
      if (v.drag) {
        const dx = e.clientX - v.drag.x, dy = e.clientY - v.drag.y;
        if (v.drag.moved || Math.abs(dx) + Math.abs(dy) > 5) { v.drag = { ...v.drag, x: e.clientX, y: e.clientY, moved: true }; props.current.onHover?.(null, 0, 0); v.x -= dx; v.y -= dy; clampView(); request(); }
      } else if (e.target === el) {
        const t = tileAt(e);
        props.current.onHover?.(t < 0 ? null : t, e.clientX, e.clientY);
        if (t !== v.hover) { v.hover = t; request(); }
      }
    };
    const up = (e: MouseEvent) => {
      const d = v.drag;
      v.drag = null;
      if (d && !d.moved && d.button === 0) { const t = tileAt(e); if (t >= 0) props.current.onPick(t, e.clientY); }
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const box = el.getBoundingClientRect(), ox = e.clientX - box.left - v.w / 2, oy = e.clientY - box.top - v.h / 2, old = v.size;
      v.size *= Math.exp(-e.deltaY * 0.0012);
      const s = props.current.surface;
      v.size = Math.max(v.h / (s.h * 0.866 + 1), Math.max(8, Math.min(120, v.size)));
      const k = v.size / old;
      v.x = (v.x + ox) * k - ox; v.y = (v.y + oy) * k - oy;
      clampView(); request();
    };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
    el.addEventListener('wheel', wheel, { passive: false });
    const still = glides((dx, dy) => { v.x += dx; v.y += dy; v.hover = -1; props.current.onHover?.(null, 0, 0); clampView(); request(); });
    return () => { still(); ready(); watch.disconnect(); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); el.removeEventListener('wheel', wheel); };
  }, []);
  const seen = useRef(p.focus);
  useEffect(() => { if (seen.current !== p.focus) { seen.current = p.focus; center(p.focus); } request(); });
  return <canvas ref={canvas} class="map" onMouseDown={(e) => { if (e.button !== 2) { e.preventDefault(); view.current.drag = { x: e.clientX, y: e.clientY, moved: false, button: e.button }; } }}
    onMouseLeave={() => { view.current.hover = -1; p.onHover?.(null, 0, 0); request(); }} />;
}
