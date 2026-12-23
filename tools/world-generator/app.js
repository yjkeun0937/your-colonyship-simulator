{
'use strict';
const E = Engine;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (v, d = 0) => v.toLocaleString('ko-KR', { maximumFractionDigits: d, minimumFractionDigits: 0 });
const S3 = Math.sqrt(3);

// ───────────── 색
const COVER_COLOR = {
  desert: '#d9b56c', grass: '#8fb255', jungle: '#2f7d46', steppe: '#b39a5b', forest: '#4f8650', cloud: '#3c7a66', barrenHigh: '#9c8d7a', tundra: '#a3a98c', ice: '#eaf3f5',
  regolith: '#9b958d', rock: '#736d69', icefield: '#c9dfe8', icecliff: '#93b4c9', icecrack: '#7fa3a8', lava: '#d0502b', basalt: '#4c4344', ash: '#7d706b',
};
const AST_COLOR = { astC: ['#5d5752', '#46413e'], astM: ['#a88d78', '#8a705f'], astS: ['#b0a080', '#8f8168'] };
const WATER_COLOR = { lake: '#4f9fc0', near: '#357fa8', deep: '#1f5480' };
const FEATURE_COLOR = { uranium: '#b8ff4a', impactC: '#1c1c22', impactM: '#e3d3ff', volcano: '#ff3b1f', geyser: '#c8f6ff', salt: '#ffffff', windgap: '#ffe27a', delta: '#74e06a', cliff: '#ffb04a', crevasse: '#2d5b86', fault: '#ff7ab8', aquifer: '#3aa0ff', cavern: '#2b2024', bedrock: '#8a8f99', permafrost: '#9fd0ff', subocean: '#2f6bff', channel: '#5dffe0' };
const RAMP = ['#24304f', '#2f5a78', '#3f8a86', '#7db56f', '#d6cf5c', '#fff2b0'];
const RAMP_BAD = ['#2c4a4a', '#6d6a4a', '#b0713f', '#d9502f', '#ffd0b8'];
const RAMP_TEMP = ['#3b4cc0', '#7ea6e8', '#e4e8e6', '#eda07a', '#c0392b'];
const RAMP_LEVEL = ['#143a63', '#3f8fb5', '#5f8f52', '#c9b26a', '#8a5a3c', '#ffffff'];
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const css = (c) => `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
const mixc = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
function ramp(stops, t) {
  t = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(t));
  return mixc(rgb(stops[i]), rgb(stops[i + 1]), t - i);
}
/** 타일 바탕색: 피복 색 + 고도 밝기 + 북서쪽 빛의 음영 */
function baseColors(s) {
  if (s.colors) return s.colors;
  s.colors = Array.from({ length: s.N }, (_, i) => {
    if (s.water[i]) {
      const c = rgb(s.frozen[i] ? '#b9d5e0' : WATER_COLOR[s.waterKind[i]]);
      return mixc(c, [6, 18, 40], Math.min(0.35, -s.level[i] / 260));
    }
    const ast = AST_COLOR[s.body.type];
    let c = rgb(ast ? ast[s.cover[i] === 'rock' ? 1 : 0] : COVER_COLOR[s.cover[i]]);
    const nw = s.ring[i * 6 + 2], w = s.ring[i * 6 + 3];
    const up = Math.max(0, nw >= 0 ? s.level[nw] : s.level[i]), left = Math.max(0, s.level[w]);
    const shade = Math.max(-0.3, Math.min(0.3, (s.level[i] - (up + left) / 2) / 45));
    c = shade > 0 ? mixc(c, [255, 250, 235], shade * 0.7) : mixc(c, [12, 14, 24], -shade * 1.2);
    return s.relief[i] === 2 ? mixc(c, [30, 26, 30], 0.14) : c;
  });
  return s.colors;
}

// ───────────── 상태
let sys, body, surf, sel = -1, hover = -1, boxOpen = false;
let surfaces = new Map();
let picks = new Set();
let back = [], ahead = [];
const view = { x: 0, y: 0, k: 6, fit: 6 };
const opts = () => ({ star: $('star').value, hab: $('hab').value, slots: +$('slots').value, belt: $('belt').value, moons: $('moons').value });
const surfaceOf = (b) => {
  if (!surfaces.has(b.id)) surfaces.set(b.id, E.generateSurface(b, sys.star));
  return surfaces.get(b.id);
};

// 주소의 #이름에 옵션과 seed를 담아, 같은 링크면 같은 항성계가 열림
const encode = (o) => (o.preset ? 'keiron' : `s-${o.seed}-${o.star}-${o.hab}-${o.slots}-${o.belt}-${o.moons}`);
function decode(h) {
  if (h === 'keiron') return { ...E.DEFAULTS, preset: 'keiron' };
  const p = h.split('-');
  if (p[0] !== 's' || p.length !== 7) return null;
  const has = (id, v) => [...$(id).options].some((o) => o.value === v);
  if (!/^\d{1,10}$/.test(p[1]) || !['star', 'hab', 'slots', 'belt', 'moons'].every((id, i) => has(id, p[i + 2]))) return null;
  return { seed: +p[1], star: p[2], hab: p[3], slots: +p[4], belt: p[5], moons: p[6] };
}

function load(o, keep) {
  sys = E.generateSystem(o);
  surfaces = new Map();
  if (!o.preset) {
    for (const id of ['star', 'hab', 'slots', 'belt', 'moons']) $(id).value = o[id];
    $('seed').value = o.seed;
  }
  $('keiron').setAttribute('aria-pressed', !!o.preset);
  $('prev').disabled = !back.length; $('next').disabled = !ahead.length;
  try { history.replaceState(null, '', '#' + encode(o)); } catch { /* 주소를 못 바꾸는 곳 */ }
  drawSystem();
  const score = (b) => (b.cols ? (E.isHabitable(b) ? 1e6 : 0) + (b.type === 'terra' ? 1e5 : 0) + b.cols * b.rows : 0);
  const first = [...sys.bodies].sort((a, b) => score(b) - score(a))[0];
  openBody((keep && sys.bodies.find((b) => b.id === keep && b.kind !== 'belt')) || first);
}
function go(o) { if (sys) back.push(sys.options); ahead = []; load(o); }

// ───────────── 항성계 그림
function sphere(cv, s, size) {
  size = Math.round(size);
  const px = size * 2;
  cv.width = cv.height = px; cv.style.width = cv.style.height = `${size}px`;
  const c = cv.getContext('2d'), img = c.createImageData(px, px), col = baseColors(s), R = px / 2;
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
    const u = (x + 0.5 - R) / R, v = (R - y - 0.5) / R, d = u * u + v * v;
    if (d > 1) continue;
    const z = Math.sqrt(1 - d);
    const row = E.rowOfLat(Math.asin(v), s.h);
    const cx = ((Math.atan2(u, z) / (2 * Math.PI) + 0.5) * s.w) | 0;
    const light = Math.max(0.1, -u * 0.72 + v * 0.25 + z * 0.62) * 1.12;
    const p = col[row * s.w + Math.min(s.w - 1, cx)], o = (y * px + x) * 4;
    for (let k = 0; k < 3; k++) img.data[o + k] = p[k] * light;
    img.data[o + 3] = 255 * Math.min(1, (1 - Math.sqrt(d)) * R);
  }
  c.putImageData(img, 0, 0);
}
function giantDisc(cv, b, size) {
  const px = size * 2, r = b.radius * 97 % 1, c = cv.getContext('2d');
  cv.width = cv.height = px; cv.style.width = cv.style.height = `${size}px`;
  const pal = b.giant === '얼음 거인' ? ['#7fb8c9', '#8fc6d2', '#6ea8bf'] : [['#d8b48a', '#b98a62', '#ecd6b4'], ['#c9a27c', '#e7cfa6', '#a5765a']][r > 0.5 ? 1 : 0];
  c.beginPath(); c.arc(px / 2, px / 2, px / 2 - 1, 0, 7); c.clip();
  for (let y = 0; y < px; y++) {
    const t = Math.sin(y / px * 19 + r * 9) + Math.sin(y / px * 43 + r * 5) * 0.5;
    c.fillStyle = css(mixc(rgb(pal[t > 0 ? 0 : 1]), rgb(pal[2]), Math.abs(t) / 2));
    c.fillRect(0, y, px, 1);
  }
  const g = c.createLinearGradient(0, 0, px, px * 0.2);
  g.addColorStop(0.25, '#0000'); g.addColorStop(1, '#050c10e0');
  c.fillStyle = g; c.fillRect(0, 0, px, px);
}
const atmName = (b) => (b.atm ? E.ATM[b.atm].name : '');
function drawSystem() {
  const { star, bodies } = sys, box = $('orrery');
  const W = Math.max(860, $('sky').clientWidth), H = 330, mid = 116;
  const main = bodies.filter((b) => !b.parent);
  const lo = Math.log(main[0].au), hi = Math.log(main[main.length - 1].au);
  const X = (au) => 150 + (Math.log(au) - lo) / (hi - lo) * (W - 220);
  const at = (l) => bodies.filter((b) => b.kind === l).length;
  $('starinfo').innerHTML = `<b>${esc(star.name)}</b><span>${star.type}형 별</span><span>질량 ${star.mass}</span><span>밝기 ${num(star.lum, 3)}</span><span>플레어 ${star.flare}</span><span>금속 함량 ${star.metal}</span>${star.distance ? `<span>${star.distance}광년</span>` : ''}<span>행성 ${at('planet')} · 위성 ${at('moon')} · 네임드 소행성 ${at('asteroid')}</span><span>거주 가능 행성 ${sys.habitable ? '있음' : '없음'}</span>`;
  // 별을 중심으로 한 궤도 호. 가로는 로그 간격
  const arc = (x, extra) => { const r = x + 260; return `<circle cx="-260" cy="${mid}" r="${r}" fill="none" ${extra}/>`; };
  const hzIn = X(sys.hz * 0.85), hzOut = X(sys.hz * 1.2), snow = X(sys.snow);
  let svg = `<svg aria-hidden="true">`;
  svg += arc((hzIn + hzOut) / 2, `stroke="#3d7a5c" stroke-opacity=".38" stroke-width="${hzOut - hzIn}"`);
  for (const b of main) {
    if (b.kind !== 'belt') { svg += arc(X(b.au), 'stroke="#35504c" stroke-width="1"'); continue; }
    const a = X(b.range[0]), z = X(b.range[1]);
    for (let i = 0; i < 260; i++) {
      const h = E.hash32(b.name, i), r = 260 + a + (z - a) * ((h & 1023) / 1023), y = (h >>> 10 & 1023) / 1023 * H - mid;
      svg += `<circle cx="${(Math.sqrt(r * r - y * y) - 260).toFixed(1)}" cy="${(mid + y).toFixed(1)}" r="${(0.6 + (h >>> 20 & 15) / 12).toFixed(1)}" fill="#a99a86" opacity=".7"/>`;
    }
  }
  svg += arc(snow, 'stroke="#9fd0ff" stroke-opacity=".7" stroke-dasharray="3 7"');
  svg += `<circle cx="-260" cy="${mid}" r="335" fill="${star.color}"/><circle cx="-260" cy="${mid}" r="349" fill="none" stroke="${star.color}" stroke-opacity=".25" stroke-width="28"/>`;
  const edge = (x) => { const r = x + 260; return Math.sqrt(r * r - (H - 12 - mid) ** 2) - 260; };
  svg += `<text x="${edge((hzIn + hzOut) / 2)}" y="${H - 10}" text-anchor="middle">거주 영역</text><text x="${edge(snow) + 6}" y="${H - 10}">설선</text></svg>`;
  box.innerHTML = svg + main.map((b) => {
    const kids = bodies.filter((m) => m.parent === b.id);
    const label = b.kind === 'belt' ? '' : `<button type="button" class="planet" data-b="${b.id}"><canvas></canvas><span>${esc(b.name)}<small>${b.type === 'gas' ? b.giant : E.TYPES[b.type].name}</small></span></button>`;
    const title = b.kind === 'belt' ? `<div class="planet" style="height:64px;margin-top:8px;text-align:center;font-weight:500">${esc(b.name)}<small>${b.range[0]}~${b.range[1]} AU</small></div>` : `<small>${b.au} AU</small>`;
    return `<div class="slot" style="left:${X(b.au)}px">${label}${title}${kids.map((k) => `<button type="button" data-b="${k.id}"><canvas></canvas><span>${esc(k.name)}<small>${k.kind === 'asteroid' ? E.TYPES[k.type].name.slice(0, 2) : E.TYPES[k.type].name}</small></span></button>`).join('')}</div>`;
  }).join('');
  let tall = 0;
  for (const el of box.querySelectorAll('[data-b]')) {
    const b = bodies.find((x) => x.id === el.dataset.b), cv = el.querySelector('canvas');
    if (b.type === 'gas') giantDisc(cv, b, b.giant === '얼음 거인' ? 74 : 94);
    else sphere(cv, surfaceOf(b), b.kind === 'asteroid' ? 20 : b.kind === 'moon' ? 18 + b.radius * 32 : 30 + b.radius * 26);
    el.addEventListener('click', () => openBody(b));
  }
  for (const el of box.querySelectorAll('.slot')) tall = Math.max(tall, el.offsetHeight);
  box.style.height = `${Math.max(H, tall + 14)}px`;
}

// ───────────── 천체
function facts(rows) { return `<dl class="facts">${rows.filter((r) => r[1] !== undefined && r[1] !== '').map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`; }
function openBody(b) {
  body = b; sel = hover = -1; closeBox();
  for (const el of $('orrery').querySelectorAll('[data-b]')) el.setAttribute('aria-pressed', el.dataset.b === b.id);
  const parent = sys.bodies.find((x) => x.id === b.parent), T = E.TYPES[b.type];
  const gas = b.type === 'gas';
  surf = gas ? null : surfaceOf(b);
  const what = gas ? `가스 행성(${b.giant})` : `${T.name}${b.kind === 'moon' ? ` · ${esc(parent.name)}의 위성` : b.kind === 'asteroid' ? ` · ${esc(parent.name)}` : ''}`;
  const G = (v) => (v < 0.01 ? '0.01 G 미만' : `${v} G`);
  $('bodyhead').innerHTML = `<div class="top"><h2>${esc(b.name)}</h2><span>${what}</span></div>` + facts(gas ? [
    ['궤도', `${b.au} AU`], ['질량', `지구의 ${num(b.mass, 1)}배`], ['반지름', `지구의 ${b.radius}배`], ['중력', G(b.gravity)], ['평균 기온', `${b.temp}℃`],
  ] : [
    ['궤도', `${b.au} AU`], ['모행성까지', b.dist && `반지름의 ${b.dist}배`], ['중력', G(b.gravity) + (b.gravity > 1.5 ? ' (사람 거주 불가)' : '')], ['대기', `${atmName(b)}${b.pressure ? ` ${b.pressure} bar` : ''}${b.hydro ? ' · 탄화수소' : ''}`],
    ['평균 기온', `${b.temp}℃`], ['물 면적', `${b.water}%`], ['표면적', num(b.area)], ['타일', `${b.cols}×${b.rows} = ${num(b.cols * b.rows)}칸`], ['고유 방열량', num(b.heat)], ['햇빛(지구 = 1)', num(b.flux, 2)],
    ['자기장', b.field], ['조석 계수', b.water ? b.tide : undefined], ['지름', b.diameter && `${b.diameter} km`], ['주변 미행성', b.swarm && `${b.swarm.density} · ${b.swarm.resource}`],
  ]);
  $('surface').hidden = gas; $('giant').hidden = !gas;
  if (gas) {
    const o = E.giantOrbit(b), max = Math.max(1, ...Object.values(o)), air = Object.entries(b.air);
    $('giant').innerHTML = `<p>표면이 없어 타일 지도도 없습니다. 궤도 거점에서 휘발물질과 융합 연료를 채집합니다.</p><h3>궤도 거점 효율</h3><div class="bars">${Object.entries(o).map(([k, v]) => `<span>${k}</span><i style="width:${Math.max(0.5, v / max * 100)}%"></i><b>${num(v * 100, 1)}%</b>`).join('')}</div><h3>대기 조성</h3><div class="bars">${air.map(([k, v]) => `<span>${k}</span><i style="width:${Math.max(0.5, v)}%"></i><b>${v}%</b>`).join('')}</div><h3>휘발물질량</h3><p>지구 질량의 ${b.volatile}배</p>`;
    return;
  }
  picks = new Set([...picks].filter((k) => k.startsWith($('group').value + ':')));
  resize(true);
  refresh();
}

// ───────────── 덮기: 히트맵과 강조
const GROUPS = {
  terrain: ['기본 지형', () => E.TERRAIN.flat().map((n, k) => [k, n]), (s, i) => (s.water[i] ? null : s.elev[i] * 3 + s.relief[i])],
  elev: ['고도', () => E.ELEV.map((n, k) => [k, n]), (s, i) => (s.water[i] ? null : s.elev[i])],
  relief: ['기복', () => E.RELIEF.map((n, k) => [k, n]), (s, i) => (s.water[i] ? null : s.relief[i])],
  rain: ['강수량', () => E.RAIN.map((n, k) => [k, n]), (s, i) => (s.rain[i] < 0 ? null : s.rain[i])],
  cover: ['지표 피복', () => Object.entries(E.COVER).map(([k, c]) => [k, c.name]), (s, i) => s.cover[i]],
  water: ['물 지형', () => [...Object.entries(E.WATERS), ['ice', '얼어붙은 물']], (s, i) => (s.water[i] ? [s.waterKind[i], s.frozen[i] ? 'ice' : ''] : null)],
  feature: ['특이 지형', () => Object.entries(E.FEATURES).map(([k, f]) => [k, f.name]), (s, i) => s.feature[i]],
  site: ['지을 수 있는 시설', () => Object.entries(E.FACILITIES).map(([k, f]) => [k, f[0]]), (s, i) => Object.keys(E.FACILITIES).filter((k) => E.FACILITIES[k][1](s, i))],
};
const keysOf = (g, i) => { const v = GROUPS[g][2](surf, i); return v === null || v === undefined ? [] : Array.isArray(v) ? v.map(String) : [String(v)]; };
let groupCache;
function groupIndex(g) {
  if (groupCache && groupCache.s === surf && groupCache.g === g) return groupCache.m;
  const m = new Map();
  for (let i = 0; i < surf.N; i++) for (const k of keysOf(g, i)) if (k) { if (!m.has(k)) m.set(k, new Set()); m.get(k).add(i); }
  groupCache = { s: surf, g, m };
  return m;
}
const COMMON = { level: [-100, 100], temp: [-150, 150], radiation: [0, 2], launch: [1, 1.3], build: [1, 3], solar: [0, 2], wind: [0, 2], geo: [0, 1.5], tide: [0, 2], farm: [0, 1.5], water: [0, 2], ore: [0, 2], rare: [0, 1.5], volatile: [0, 2], carbon: [0, 1.5], fission: [0, 1], fusion: [0, 1.5], research: [0, 0.3] };
const heat = { key: '', vals: null, lo: 0, hi: 1, cut: -Infinity };
let mask = null;
const show = (key, v, d) => (key === 'level' ? num(v, 0) : key === 'temp' ? `${num(v, 0)}℃` : `${num(v * 100, d ?? (Math.abs(v) < 0.1 ? 1 : 0))}%`);

function computeOverlay() {
  heat.key = $('metric').value;
  if (heat.key) {
    heat.vals = E.layer(surf, heat.key);
    let lo = Infinity, hi = -Infinity;
    for (const v of heat.vals) if (!Number.isNaN(v)) { if (v < lo) lo = v; if (v > hi) hi = v; }
    heat.any = hi > -Infinity; heat.max = hi;
    if (heat.key === 'level') { lo = surf.body.water ? -100 : 0; hi = 100; } else if (!['temp', 'launch', 'build', 'radiation'].includes(heat.key)) lo = 0;
    if ($('common').checked) [lo, hi] = COMMON[heat.key];
    if (hi - lo < 1e-6) hi = lo + 1e-6;
    heat.lo = lo; heat.hi = hi;
    const c = +$('cut').value;
    heat.cut = c ? lo + (hi - lo) * c / 100 : -Infinity;
    $('cutout').textContent = c ? show(heat.key, heat.cut) : '전체';
  } else heat.vals = null;
  for (const id of ['cutbox', 'alphabox', 'commonbox']) $(id).hidden = !heat.key;
  const g = $('group').value, on = picks.size > 0, cut = heat.vals && heat.cut > -Infinity;
  mask = null;
  if (on || cut) {
    mask = new Uint8Array(surf.N);
    const m = on ? groupIndex(g) : null;
    if (on) for (const p of picks) for (const i of m.get(p.slice(g.length + 1)) || []) mask[i] = 1;
    else mask.fill(1);
    if (cut) for (let i = 0; i < surf.N; i++) if (!(heat.vals[i] >= heat.cut)) mask[i] = 0;
  }
}
const heatRamp = () => (heat.key === 'temp' ? RAMP_TEMP : heat.key === 'level' ? (heat.lo < 0 ? RAMP_LEVEL : RAMP_LEVEL.slice(2)) : E.METRICS[heat.key].bad ? RAMP_BAD : RAMP);

// 펼침 메뉴: 누르면 아래로 펼쳐져 모든 항목이 한 번에 보임
function drawMenus() {
  const m = $('metric').value, g = $('group').value;
  const item = (attr, k, now, n) => `<button type="button" data-${attr}="${k}" aria-pressed="${k === now}">${n}</button>`;
  $('heatmenu').innerHTML = `<div class="opts">${item('m', '', m, '없음')}</div>` + ['환경', '발전', '자원'].map((t) => `<h3>${t}</h3><div class="opts">${Object.entries(E.METRICS).filter(([, M]) => M.group === t).map(([k, M]) => item('m', k, m, M.name)).join('')}</div>`).join('');
  $('groups').innerHTML = item('g', '', g, '없음') + Object.entries(GROUPS).map(([k, G]) => item('g', k, g, G[0])).join('');
  drawOpeners();
}
function drawOpeners() {
  const m = $('metric').value, g = $('group').value;
  $('heatbtn').innerHTML = `<span>히트맵</span><b>${m ? E.METRICS[m].name : '없음'}</b>`;
  $('markbtn').innerHTML = `<span>강조</span><b>${g ? GROUPS[g][0] + (picks.size ? ` ${picks.size}개` : '') : '없음'}</b>`;
}
function toggleMenu(id, open) {
  for (const [btn, menu] of [['heatbtn', 'heatmenu'], ['markbtn', 'markmenu']]) {
    const on = btn === id && (open ?? $(menu).hidden);
    $(menu).hidden = !on; $(btn).setAttribute('aria-expanded', on);
  }
}
function drawChips() {
  const g = $('group').value;
  if (!g) { $('chips').innerHTML = ''; return; }
  const m = groupIndex(g);
  $('chips').innerHTML = GROUPS[g][1]().filter(([k]) => m.has(String(k))).map(([k, n]) => `<button type="button" data-k="${g}:${k}" aria-pressed="${picks.has(`${g}:${k}`)}">${n}<span>${num(m.get(String(k)).size)}</span></button>`).join('') || '<span class="zero">이 천체에는 해당하는 타일이 없습니다.</span>';
}
function drawLegend() {
  const count = mask ? ` 강조된 타일 ${num(mask.reduce((a, b) => a + b, 0))}칸` : '';
  if (heat.key) {
    const M = E.METRICS[heat.key];
    $('legend').innerHTML = heat.any ? `<div class="ramp"><span>${M.name}</span><span>${show(heat.key, heat.lo)}</span><i style="background:linear-gradient(90deg,${heatRamp().join(',')})"></i><span>${show(heat.key, heat.hi)}${$('common').checked && heat.max > heat.hi ? ' 이상' : ''}</span><span>${count}</span></div>${M.desc ? `<div>${M.desc}</div>` : ''}` : `이 천체에는 ${M.name} 값을 갖는 타일이 없습니다.`;
  } else {
    const m = new Map();
    for (let i = 0; i < surf.N; i++) {
      const w = surf.water[i], k = w ? (surf.frozen[i] ? '얼어붙은 물' : E.WATERS[surf.waterKind[i]]) : E.COVER[surf.cover[i]].name;
      if (!m.has(k)) { const a = AST_COLOR[surf.body.type]; m.set(k, [0, w ? (surf.frozen[i] ? '#b9d5e0' : WATER_COLOR[surf.waterKind[i]]) : a ? a[surf.cover[i] === 'rock' ? 1 : 0] : COVER_COLOR[surf.cover[i]]]); }
      m.get(k)[0]++;
    }
    $('legend').innerHTML = `<div class="keys">${[...m].sort((a, b) => b[1][0] - a[1][0]).map(([k, [n, c]]) => `<span><i style="background:${c}"></i>${k} ${num(n / surf.N * 100, 1)}%</span>`).join('')}${count ? `<span>${count}</span>` : ''}</div>`;
  }
  // 가장 좋은 타일
  if (!heat.key || heat.key === 'level' || heat.key === 'temp' || !(heat.max > 0)) { $('best').innerHTML = ''; return; }
  const bad = E.METRICS[heat.key].bad, idx = [];
  for (let i = 0; i < surf.N; i++) if (!Number.isNaN(heat.vals[i]) && (bad || heat.vals[i] > 0) && (!mask || mask[i])) idx.push(i);
  idx.sort((a, b) => (bad ? 1 : -1) * (heat.vals[a] - heat.vals[b]));
  $('best').innerHTML = idx.length ? `<h3>${E.METRICS[heat.key].name} ${bad ? '낮은' : '높은'} 타일</h3><ol>${idx.slice(0, 5).map((i) => `<li><button type="button" data-i="${i}"><b>${show(heat.key, heat.vals[i])}</b> ${E.tileName(surf, i)}${surf.feature[i] ? ` · ${E.featureName(surf, i)}` : ''}</button></li>`).join('')}</ol>` : '';
}
function refresh() { computeOverlay(); drawMenus(); drawChips(); drawLegend(); drawTile(); paint(); }

// ───────────── 지도
const cv = $('map'), ctx = cv.getContext('2d');
let cw = 0, ch = 0;
const mapW = () => surf.w * S3, mapH = () => surf.h * 1.5 + 0.5;
function resize(reset) {
  if (!surf) return;
  cw = $('mapbox').clientWidth;
  if (!cw) return;
  const fit = cw / mapW();
  ch = Math.round(Math.min(Math.max(cw / 2.05, 200), 760));
  const d = window.devicePixelRatio || 1;
  cv.width = cw * d; cv.height = ch * d; cv.style.height = `${ch}px`;
  $('tile').style.maxHeight = `${Math.max(ch, Math.min(innerHeight * 0.7, 480))}px`;
  const ratio = reset ? 1 : view.k / view.fit;
  view.fit = Math.min(fit, ch / mapH());
  if (reset) { view.x = mapW() / 2; view.y = mapH() / 2; }
  view.k = view.fit * ratio;
  clampView();
}
function clampView() {
  view.k = Math.max(view.fit, Math.min(60, view.k));
  const half = ch / 2 / view.k;
  view.y = mapH() <= half * 2 ? mapH() / 2 : Math.max(half, Math.min(mapH() - half, view.y));
  view.x = (view.x % mapW() + mapW()) % mapW();
  cv.style.touchAction = view.k > view.fit * 1.01 ? 'none' : 'pan-y';
}
let queued = false;
function paint() { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; draw(); }); } }
function hex(x, y, r) {
  const a = r * S3 / 2;
  ctx.moveTo(x, y - r); ctx.lineTo(x + a, y - r / 2); ctx.lineTo(x + a, y + r / 2); ctx.lineTo(x, y + r); ctx.lineTo(x - a, y + r / 2); ctx.lineTo(x - a, y - r / 2); ctx.closePath();
}
/** 화면에 보이는 타일마다 fn(번호, 화면 x, 화면 y) */
function visible(fn) {
  const { k, x: vx, y: vy } = view, left = vx - cw / 2 / k, y0 = vy - ch / 2 / k;
  // 전체 보기에서는 지도를 정확히 한 바퀴만 그림
  const span = Math.min(cw / k, mapW());
  const pad = span < cw / k ? 0 : 1;
  for (let y = Math.max(0, Math.floor((y0 - 1) / 1.5) - 1); y < surf.h; y++) {
    const sy = (y * 1.5 + 1 - y0) * k;
    if (sy > ch + k) break;
    const off = y % 2 ? S3 : S3 / 2, start = pad ? left : vx - mapW() / 2;
    const c0 = Math.floor((start - off) / S3) + (pad ? 0 : 1), n = pad ? Math.ceil(span / S3) + 2 : surf.w;
    for (let c = c0; c < c0 + n; c++) fn(y * surf.w + ((c % surf.w) + surf.w) % surf.w, (c * S3 + off - left) * k, sy);
  }
}
function draw() {
  if (!surf || !cw) return;
  const d = window.devicePixelRatio || 1, k = view.k, col = baseColors(surf), stops = heat.key ? heatRamp() : null, al = +$('alpha').value / 100;
  ctx.setTransform(d, 0, 0, d, 0, 0);
  ctx.fillStyle = '#0a1515'; ctx.fillRect(0, 0, cw, ch);
  const marks = [], lit = [], lines = [];
  visible((i, x, y) => {
    let c = col[i];
    if (stops) {
      const v = heat.vals[i];
      const grey = (c[0] + c[1] + c[2]) / 3 * 0.4;
      c = mixc(c, Number.isNaN(v) ? [grey * 0.8, grey, grey] : ramp(stops, (v - heat.lo) / (heat.hi - heat.lo)), Number.isNaN(v) ? Math.max(0.75, al) : al);
    }
    if (mask) { if (mask[i]) lit.push([x, y]); else c = mixc(c, [10, 21, 21], 0.74); }
    ctx.fillStyle = css(c);
    ctx.beginPath(); hex(x, y, k * 1.03); ctx.fill();
    if (k > 11 && !surf.water[i] && !stops) lines.push([i, x, y]);
    if ($('dots').checked && surf.feature[i] && k > 3.4 && (!mask || mask[i])) marks.push([surf.feature[i], x, y]);
  });
  // 확대하면 타일 경계와 기복 무늬
  if (k > 9) {
    ctx.beginPath(); visible((i, x, y) => hex(x, y, k)); ctx.strokeStyle = 'rgba(10,21,21,.28)'; ctx.lineWidth = 1; ctx.stroke();
  }
  if (lines.length) {
    ctx.beginPath();
    for (const [i, x, y] of lines) {
      if (surf.relief[i] === 2) for (const o of [-0.35, 0.15]) { ctx.moveTo(x + (o - 0.25) * k, y + 0.62 * k); ctx.lineTo(x + o * k, y + (o < 0 ? 0.2 : 0.1) * k); ctx.lineTo(x + (o + 0.28) * k, y + 0.62 * k); }
      else if (surf.relief[i] === 1) { ctx.moveTo(x - 0.4 * k, y + 0.55 * k); ctx.quadraticCurveTo(x - 0.1 * k, y + 0.25 * k, x + 0.2 * k, y + 0.55 * k); }
      else if (surf.dune[i]) for (const o of [0.35, 0.55]) { ctx.moveTo(x - 0.45 * k, y + o * k); ctx.quadraticCurveTo(x, y + (o - 0.18) * k, x + 0.45 * k, y + o * k); }
    }
    ctx.strokeStyle = 'rgba(20,16,18,.5)'; ctx.lineWidth = Math.max(1, k * 0.06); ctx.stroke();
  }
  if (lit.length && lit.length < 2500) { ctx.beginPath(); for (const [x, y] of lit) hex(x, y, k * 0.95); ctx.strokeStyle = '#ff8f6b'; ctx.lineWidth = Math.max(1, k * 0.1); ctx.stroke(); }
  for (const [f, x, y] of marks) {
    const r = Math.min(9, Math.max(1.6, k * 0.3));
    ctx.beginPath(); ctx.arc(x, y - (k > 11 ? k * 0.18 : 0), r, 0, 7);
    ctx.fillStyle = FEATURE_COLOR[f]; ctx.fill(); ctx.strokeStyle = 'rgba(8,16,16,.85)'; ctx.lineWidth = Math.max(0.8, r * 0.28); ctx.stroke();
  }
  // 아주 크게 확대하면 특이 지형 이름
  if (k > 36 && $('dots').checked) { ctx.font = '500 13px "IBM Plex Sans KR",sans-serif'; ctx.textAlign = 'center'; visible((i, x, y) => { if (!surf.feature[i] || (mask && !mask[i])) return; const t = E.featureName(surf, i); ctx.lineWidth = 3; ctx.strokeStyle = '#0a1515'; ctx.strokeText(t, x, y + 0.38 * k); ctx.fillStyle = '#fff'; ctx.fillText(t, x, y + 0.38 * k); }); }
  for (const [i0, color, w] of [[hover, '#edf3ee', 1.5], [sel, '#ffffff', 3]]) if (i0 >= 0) {
    ctx.beginPath(); visible((i, x, y) => { if (i === i0) hex(x, y, Math.max(k * 0.98, 5)); });
    if (w === 3) { ctx.strokeStyle = '#0a1515'; ctx.lineWidth = 6; ctx.stroke(); }
    ctx.strokeStyle = color; ctx.lineWidth = w; ctx.stroke();
  }
}
function tileAt(px, py) {
  let best = -1, bd = Infinity;
  visible((i, x, y) => { const d = (x - px) ** 2 + (y - py) ** 2; if (d < bd) { bd = d; best = i; } });
  return bd <= (view.k * 1.05) ** 2 ? best : -1;
}
function zoomAt(f, px = cw / 2, py = ch / 2) {
  const wx = view.x + (px - cw / 2) / view.k, wy = view.y + (py - ch / 2) / view.k;
  view.k = Math.max(view.fit, Math.min(60, view.k * f));
  view.x = wx - (px - cw / 2) / view.k; view.y = wy - (py - ch / 2) / view.k;
  clampView(); paint();
}
/** 타일을 고르고 정보 박스를 엶. 박스는 타일의 반대편에 놓음 */
function select(i, center) {
  sel = i; boxOpen = true;
  if (center) { view.x = ((i % surf.w) + 0.5) * S3; view.y = Math.floor(i / surf.w) * 1.5 + 1; clampView(); }
  drawTile(); paint();
  $('tile').scrollTop = 0;
}
function placeBox() {
  const W = mapW(), wx = ((sel % surf.w) + (Math.floor(sel / surf.w) % 2 ? 1 : 0.5)) * S3;
  const dx = ((wx - view.x + W * 1.5) % W + W) % W - W / 2; // 지도 중심에서 본 좌우 거리(동서로 이어짐)
  $('tile').className = dx < 0 ? 'right' : 'left';
}
function closeBox() { boxOpen = false; $('tile').hidden = true; }
const pts = new Map();
let moved = 0, pinch = 0;
const local = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, local(e)); if (pts.size === 1) moved = 0; pinch = 0; });
cv.addEventListener('pointermove', (e) => {
  const p = local(e), old = pts.get(e.pointerId);
  if (old) {
    pts.set(e.pointerId, p);
    if (pts.size === 2) {
      const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch) zoomAt(d / pinch, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
      pinch = d; moved = 99;
    } else {
      moved += Math.hypot(p[0] - old[0], p[1] - old[1]);
      if (moved > 5) { view.x -= (p[0] - old[0]) / view.k; view.y -= (p[1] - old[1]) / view.k; clampView(); $('tip').hidden = true; paint(); }
    }
    return;
  }
  if (e.pointerType === 'touch') return;
  const i = tileAt(...p);
  if (i !== hover) { hover = i; paint(); }
  const tip = $('tip');
  tip.hidden = i < 0;
  if (i >= 0) {
    const v = heat.key ? heat.vals[i] : NaN;
    tip.textContent = E.tileName(surf, i) + (surf.feature[i] ? ` · ${E.featureName(surf, i)}` : '') + (heat.key ? ` · ${E.METRICS[heat.key].name} ${Number.isNaN(v) ? '해당 없음' : show(heat.key, v)}` : '');
    tip.style.left = `${Math.max(4, Math.min(p[0] + 14, cw - tip.offsetWidth - 4))}px`;
    tip.style.top = `${p[1] > 50 ? p[1] - 42 : p[1] + 18}px`;
  }
});
const lift = (e) => {
  const p = pts.get(e.pointerId);
  pts.delete(e.pointerId); pinch = 0;
  if (boxOpen && moved > 5) placeBox(); // 지도를 끌어 타일이 반대쪽으로 가면 박스도 옮김
  if (p && e.type === 'pointerup' && moved <= 5) {
    if (boxOpen) { closeBox(); return; }
    const i = tileAt(...p);
    if (i >= 0) select(i);
  }
};
cv.addEventListener('pointerup', lift); cv.addEventListener('pointercancel', lift);
cv.addEventListener('pointerleave', () => { hover = -1; $('tip').hidden = true; paint(); });
cv.addEventListener('wheel', (e) => {
  if (document.activeElement !== cv && !e.ctrlKey && !e.metaKey) return;
  e.preventDefault(); zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)), ...local(e));
}, { passive: false });
cv.addEventListener('keydown', (e) => {
  if (e.key === '+' || e.key === '=') return zoomAt(1.4);
  if (e.key === '-') return zoomAt(1 / 1.4);
  const d = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!d) return;
  e.preventDefault();
  if (sel < 0) return select(Math.floor(surf.h / 2) * surf.w + Math.floor(surf.w / 2));
  const y = Math.max(0, Math.min(surf.h - 1, Math.floor(sel / surf.w) + d[1]));
  select(y * surf.w + (sel % surf.w + d[0] + surf.w) % surf.w, view.k > view.fit * 1.01);
});

// ───────────── 타일 특성
const openRows = new Set();
function drawTile() {
  const s = surf, i = sel, box = $('tile');
  box.hidden = !boxOpen || i < 0;
  if (box.hidden) return;
  placeBox();
  const y = Math.floor(i / s.w), x = i % s.w, deg = s.lat[y] * 180 / Math.PI, wet = s.water[i], f = s.feature[i], F = f && E.FEATURES[f];
  const rows = wet ? [['물 지형', E.WATERS[s.waterKind[i]]], ['수심 지수', num(-s.level[i])], ['상태', s.frozen[i] ? '얼어붙음' : '액체']]
    : [['기본 지형', E.TERRAIN[s.elev[i]][s.relief[i]]], ['고도', `${E.ELEV[s.elev[i]]} (${num(s.level[i])})`], ['기복', E.RELIEF[s.relief[i]]], ['강수량', s.rain[i] >= 0 ? E.RAIN[s.rain[i]] : '없음'], ['지표 피복', E.COVER[s.cover[i]].name + (s.dune[i] ? ' (사구)' : '')]];
  rows.push(['기온', show('temp', s.temp[i])]);
  const zero = [], groups = { 자원: '', 발전: '', 환경: '' };
  for (const [key, M] of Object.entries(E.METRICS)) {
    if (key === 'level' || key === 'temp') continue;
    const steps = [], v = E.calc(s, i, key, steps);
    if (v === null || v === 0) { zero.push(M.name); continue; }
    groups[M.group] += `<details data-k="${key}"${openRows.has(key) ? ' open' : ''}><summary class="${heat.key === key ? 'on' : ''}"><span>${M.name}</span><i><u style="width:${Math.min(100, v / COMMON[key][1] * 100)}%"></u></i><b>${show(key, v)}</b></summary><div class="steps">${steps.map(([l, op, n]) => `<span>${esc(l)}</span><span>${op} ${op === '×' ? num(n, 3) : show(key, n)}</span>`).join('')}</div></details>`;
  }
  const md = E.massDriver(s, i), sites = Object.entries(E.FACILITIES).filter(([, d]) => d[1](s, i)).map(([, d]) => d[0]);
  const effect = F && (F.main ? `${F.main} +${num(s.bonus[i] * (f === 'geyser' && s.body.type === 'frozen' ? 0.35 : 1) * 100)}%. ` : '') + F.note + (F.note.endsWith('.') ? '' : '.') + (s.research[i] ? ` 연구소를 지으면 연구 +${num(s.research[i] * 100)}%.` : '');
  box.innerHTML = `<button type="button" id="close" aria-label="닫기">×</button><h2>${E.tileName(s, i)}</h2><p class="where">가로 ${x + 1}, 세로 ${y + 1} · ${deg >= 0 ? '북위' : '남위'} ${num(Math.abs(deg))}°</p>
    ${F ? `<div class="feature"><b>${E.featureName(s, i)}</b> ${F.where === '물' ? '물 타일' : F.where} 특이 지형<br>${effect}</div>` : ''}
    <dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
    ${Object.entries(groups).filter(([, h]) => h).map(([g, h]) => `<h3>${{ 자원: '자원 생산 효율', 발전: '발전 효율', 환경: '환경과 건설' }[g]}</h3>${h}`).join('')}
    ${md === null ? '' : `<p class="zero">질량 발사대 에너지 ×${num(md, 2)} (위도·고도)</p>`}
    <p class="zero">없음: ${zero.join(', ')}</p>
    <h3>이 타일에 지을 수 있는 입지 시설</h3><p class="sites">${sites.join(', ') || '없음'}</p>`;
  for (const d of box.querySelectorAll('details')) d.addEventListener('toggle', () => { if (d.isConnected) openRows[d.open ? 'add' : 'delete'](d.dataset.k); });
}

// ───────────── 입력
const readSeed = () => { const v = $('seed').value.replace(/\D/g, ''); return v ? Math.min(+v, 4294967295) : Math.floor(Math.random() * 2 ** 31); };
$('options').addEventListener('submit', (e) => { e.preventDefault(); go({ ...opts(), seed: readSeed() }); });
$('seed').addEventListener('change', () => go({ ...opts(), seed: readSeed() }));
for (const id of ['star', 'hab', 'slots', 'belt', 'moons']) $(id).addEventListener('change', () => go({ ...opts(), seed: readSeed() }));
$('make').addEventListener('click', () => go({ ...opts(), seed: Math.floor(Math.random() * 2 ** 31) }));
$('prev').addEventListener('click', () => { ahead.push(sys.options); load(back.pop()); });
$('next').addEventListener('click', () => { back.push(sys.options); load(ahead.pop()); });
$('keiron').addEventListener('click', () => { if (!sys.options.preset) go({ ...E.DEFAULTS, preset: 'keiron' }); });
$('heatbtn').addEventListener('click', () => toggleMenu('heatbtn'));
$('markbtn').addEventListener('click', () => toggleMenu('markbtn'));
$('heatmenu').addEventListener('click', (e) => {
  const b = e.target.closest('[data-m]');
  if (!b) return;
  $('metric').value = b.dataset.m; $('cut').value = 0;
  toggleMenu('heatbtn', false); refresh(); $('heatbtn').focus({ preventScroll: true });
});
$('groups').addEventListener('click', (e) => {
  const b = e.target.closest('[data-g]');
  if (!b) return;
  $('group').value = b.dataset.g; picks.clear();
  if (!b.dataset.g) toggleMenu('markbtn', false);
  refresh();
  ($('markmenu').hidden ? $('markbtn') : $('groups').querySelector(`[data-g="${b.dataset.g}"]`)).focus({ preventScroll: true });
});
// 박스 바깥을 누르면 닫힘. 지도 위 누르기는 끌기와 구분하려고 lift에서 처리
document.addEventListener('click', (e) => {
  if (boxOpen && e.target !== cv && (e.target.closest('#close') || !e.target.closest('#tile'))) closeBox();
}, true);
addEventListener('keydown', (e) => { if (e.key === 'Escape' && boxOpen) { closeBox(); cv.focus({ preventScroll: true }); } });
$('common').addEventListener('change', refresh);
$('cut').addEventListener('input', () => { computeOverlay(); drawLegend(); paint(); });
$('alpha').addEventListener('input', paint);
$('dots').addEventListener('change', paint);
$('clear').addEventListener('click', () => { $('metric').value = ''; $('group').value = ''; $('cut').value = 0; picks.clear(); refresh(); });
$('chips').addEventListener('click', (e) => {
  const b = e.target.closest('[data-k]');
  if (!b) return;
  const k = b.dataset.k;
  picks[picks.has(k) ? 'delete' : 'add'](k);
  b.setAttribute('aria-pressed', picks.has(k));
  computeOverlay(); drawOpeners(); drawLegend(); paint();
});
$('best').addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) select(+b.dataset.i, true); });
$('zin').addEventListener('click', () => zoomAt(1.6));
$('zout').addEventListener('click', () => zoomAt(1 / 1.6));
$('zfit').addEventListener('click', () => { resize(true); paint(); });
addEventListener('hashchange', () => { const o = decode(location.hash.slice(1)); if (o && encode(o) !== encode(sys.options)) go(o); });
let lastW = 0;
const watcher = new ResizeObserver(() => { const w = document.documentElement.clientWidth; if (w === lastW) return; lastW = w; if (!sys) return; drawSystem(); for (const el of $('orrery').querySelectorAll('[data-b]')) el.setAttribute('aria-pressed', el.dataset.b === body.id); resize(); drawTile(); paint(); });

// 새 판이 올라와 다시 열려도 보던 자리로 돌아감
const state = () => ({ o: sys.options, b: body.id, sel: boxOpen ? sel : -1, m: $('metric').value, g: $('group').value, p: [...picks], c: $('cut').value });
function start(d) {
  const o = (d && d.o) || decode(location.hash.slice(1)) || { ...E.DEFAULTS, seed: 242, star: 'G', hab: 'yes' };
  if (d && d.o) { $('metric').value = d.m; $('group').value = d.g; $('cut').value = d.c; picks = new Set(d.p); }
  load(o, d && d.b);
  if (d && surf && d.sel >= 0 && d.sel < surf.N) select(d.sel);
  watcher.observe(document.documentElement);
}
const hot = window.claude && window.claude.hot;
if (hot && hot.snapshot) hot.snapshot(state);
if (hot && hot.ready) hot.ready(start); else start(hot && hot.data);
}
