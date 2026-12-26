import { buildRings, classify, components, distances, field, latOfRow, type Grid } from './grid';
import { between, drawBonus, drawClump, normal, rng } from './rng';
import type { Body, Star } from './system';
import { COVER, COVER_TABLE, FEATURES, FEATURE_ORDER, RATES, RESEARCH, TYPES, type FeatureId, type TypeDef, type WaterKind } from './tables';

/** 천체 표면 (5.2~5.10). 고도 → 물 → 지형 → 기온·강수량 → 피복 → 특이 지형 순서로 만든다 */
export interface Surface extends Grid {
  body: Body; star: Star; T: TypeDef; lat: Float32Array; land: number[]; craters: Set<number>;
  /** 육지 뭉침 정도 −3~3 */ clump: number;
  water: Uint8Array; waterKind: (WaterKind | null)[]; frozen: Uint8Array; channel: (string | null)[]; tideShape: Float32Array | null;
  /** 고도 지수: 육지 0~100, 물은 음수(깊이) */ level: Float32Array;
  elev: Int8Array; relief: Int8Array; /** 강수량을 쓰지 않는 곳은 −1 */ rain: Int8Array; /** 1 = 비그늘, −1 = 바람받이 */ shadow: Int8Array;
  temp: Float32Array; cover: (string | null)[]; dune: Uint8Array;
  feature: (FeatureId | null)[]; bonus: Float32Array; research: Float32Array;
  farmNear: Float32Array; vein: Float32Array; gasvein: Float32Array; luck: Float32Array; rareSpot: Float32Array;
  /** 탐사로 찾은 특이 광상: 자원 효율에 곱하는 값 (5.15) */ rich?: Record<string, number>;
  /** 생명 흔적이 나온 타일 */ life?: number;
}
const DEG = 180 / Math.PI;

export function generateSurface(b: Body, star: Star): Surface {
  const { cols: w, rows: h, seed, type } = b, T = TYPES[type], N = w * h, ring = buildRings(w, h);
  const air = b.atm !== 'none', green = b.atm === 'breathable' || b.atm === 'mask', rainy = !!T.rain && (type !== 'arid' || green);
  const freq = 0.15 * Math.max(0.75, (41 / h) ** 0.55), all = Array.from({ length: N }, (_, i) => i);
  const bytes = (v: number) => new Int8Array(N).fill(v), floats = () => new Float32Array(N);
  const s: Surface = {
    w, h, N, ring, body: b, star, T, lat: new Float32Array(h).map((_, y) => latOfRow(y, h)), land: [], craters: new Set(), clump: 0,
    water: new Uint8Array(N), waterKind: new Array(N).fill(null), frozen: new Uint8Array(N), channel: new Array(N).fill(null), tideShape: null,
    level: floats(), elev: bytes(-1), relief: bytes(-1), rain: bytes(-1), shadow: bytes(0), temp: floats(), cover: new Array(N).fill(null), dune: new Uint8Array(N),
    feature: new Array(N).fill(null), bonus: floats(), research: floats(), farmNear: floats(), vein: floats(), gasvein: floats(), luck: floats(), rareSpot: floats(),
  };
  const each = (i: number, fn: (j: number, k: number) => void) => { for (let k = 0; k < 6; k++) { const j = ring[i * 6 + k]; if (j >= 0) fn(j, k); } };

  // 1. 고도: 대륙 노이즈 + 산줄기 + 뭉침 정도. 음수면 잘게 부서지고, 양수면 한 점 둘레로 육지(물이 적으면 바다)가 모인다
  const cr = rng(seed, 'clump');
  if (b.water >= 5) s.clump = drawClump(cr);
  const height = field(w, h, seed, 'height', freq * (s.clump < 0 ? 1 - 0.55 * s.clump : 1), 5), ridge = field(w, h, seed, 'ridge', freq * 1.5, 3);
  for (let i = 0; i < N; i++) height[i] += 0.22 * (1 - Math.abs(ridge[i] - 0.5) * 4);
  if (s.clump > 0) {
    const lat0 = Math.asin(1.6 * cr() - 0.8), lon0 = 2 * Math.PI * cr(), sign = b.water >= 50 ? 1 : -1;
    for (let i = 0; i < N; i++) {
      const y = Math.floor(i / w), lon = 2 * Math.PI * (i % w + (y % 2 ? 0.5 : 0)) / w;
      height[i] += sign * 0.13 * s.clump * (Math.sin(lat0) * Math.sin(s.lat[y]) + Math.cos(lat0) * Math.cos(s.lat[y]) * Math.cos(lon - lon0));
    }
  }
  if (type === 'barren' || b.kind === 'asteroid') digCraters(s, height);
  // 2. 물: 물 비율에 맞춰 해수면을 정한다
  const nWater = Math.round(N * b.water / 100), order = [...all].sort((p, q) => height[p] - height[q]);
  for (let k = 0; k < nWater; k++) s.water[order[k]] = 1;
  const sea = height[order[nWater]], top = height[order[N - 1]], bottom = height[order[0]];
  for (let i = 0; i < N; i++) s.level[i] = s.water[i] ? -100 * (sea - height[i]) / (sea - bottom || 1) : 100 * (height[i] - sea) / (top - sea || 1);
  s.land = all.filter((i) => !s.water[i]);
  // 3. 기본 지형: 고도 × 기복(이웃과의 고도 차)
  classify(height, s.land, T.elev, s.elev);
  const slope = floats();
  for (const i of s.land) each(i, (j) => { slope[i] = Math.max(slope[i], Math.abs(height[i] - Math.max(sea, height[j]))); });
  classify(slope, s.land, T.rel, s.relief);
  // 4. 기온(위도·고도)과 강수량
  const amp = { none: 110, hostile: 12, suit: 70, mask: 52, breathable: 52 }[b.atm];
  for (let i = 0; i < N; i++) {
    const c = Math.cos(s.lat[Math.floor(i / w)]);
    s.temp[i] = Math.max(-265, b.temp + amp * (c * c - 0.667) - (air ? [0, 8, 20][Math.max(0, s.elev[i])] : 0));
  }
  if (rainy) dropRain(s, freq);
  // 5. 물 지형: 호수·근해·원양, 얼어붙은 물, 조류 수로
  if (nWater) {
    const big = b.water < 5 ? Infinity : Math.min(30, Math.max(6, nWater * 0.1)); // 물이 5% 미만이면 모두 내륙 호수
    for (const comp of components(s, (i) => s.water[i] === 1)) if (comp.length < big) for (const i of comp) s.waterKind[i] = 'lake';
    const toLand = distances(s, s.land, 2);
    for (const i of all) if (s.water[i]) {
      s.waterKind[i] ??= toLand.has(i) ? 'near' : 'deep';
      s.frozen[i] = s.temp[i] < (type === 'cold' ? -4 : -10) ? 1 : 0;
    }
    findChannels(s);
  }
  // 6. 지표 피복과 특이 지형. 화산 천체는 화산을 먼저 찍고 둘레를 용암으로 덮는다
  if (type === 'volcanic') placeFeature(s, 'volcano');
  coverTiles(s, freq);
  if (type === 'frozen') openWater(s);
  if (b.kind !== 'asteroid') for (const f of FEATURE_ORDER) if (type !== 'volcanic' || f !== 'volcano') placeFeature(s, f);
  guaranteeUranium(s);
  for (const i of all) if (s.channel[i] && !s.frozen[i]) setFeature(s, i, 'channel', true);
  // 7. 이웃 보너스와 광맥 흐름
  for (const i of s.land) each(i, (j) => { s.farmNear[i] = Math.max(s.farmNear[i], s.feature[j] === 'volcano' ? 0.2 : s.feature[j] === 'delta' ? 0.3 : 0); });
  s.vein = field(w, h, seed, 'vein', freq * 2.2, 3);
  s.gasvein = field(w, h, seed, 'volatile', freq * 1.8, 3);
  const lr = rng(seed, 'tiles');
  for (let i = 0; i < N; i++) {
    s.luck[i] = lr();
    const hit = lr() < 0.04, v = drawBonus(lr, { m: 0.55, s: 0.4, lo: 0.2, hi: 1.5 });
    if (hit && v && T.rare === 0.1) s.rareSpot[i] = v;
  }
  if (nWater) tideShape(s);
  return s;
}

/** 충돌구. s.craters에는 바닥 칸을 모은다 */
function digCraters(s: Surface, height: Float32Array) {
  const r = rng(s.body.seed, 'craters'), n = Math.round(s.N / 45);
  for (let c = 0; c < n; c++) {
    const start = Math.floor(r() * s.N), rad = r() < 0.75 ? 1 : r() < 0.7 ? 2 : 3;
    for (const [i, d] of distances(s, [start], rad + 1)) {
      if (d < rad) s.craters.add(i);
      height[i] += d < rad ? -0.13 : d === rad ? 0.07 : 0.02;
    }
  }
}
/** 강수량 = 위도 띠 + 바다와의 거리 + 비그늘 + 노이즈. 순위로 나누므로 유형별 비율은 그대로다 (5.7) */
function dropRain(s: Surface, freq: number) {
  const { w, ring } = s, wet = field(w, s.h, s.body.seed, 'rain', freq * 1.1, 4), seas: number[] = [];
  for (let i = 0; i < s.N; i++) if (s.water[i]) seas.push(i);
  const toSea = distances(s, seas, 8);
  for (const i of s.land) {
    const d = Math.abs(s.lat[Math.floor(i / w)]) * DEG;
    wet[i] += 0.16 * Math.cos(d * Math.PI / 28) * (d < 70 ? 1 : 0.3) + (seas.length ? 0.14 * (1 - (toSea.get(i) ?? 9) / 9) : 0);
    const up = d >= 30 && d < 60 ? 3 : 0; // 바람이 불어오는 쪽: 위도 30~60도는 서쪽, 나머지는 동쪽
    let j = i;
    for (let k = 1; k <= 4; k++) {
      j = ring[j * 6 + up];
      if (s.water[j]) break;
      if (s.elev[j] === 2 && s.elev[i] < 2) { s.shadow[i] = 1; wet[i] -= 0.16 * (1 - (k - 1) / 4); break; }
    }
    const down = ring[i * 6 + (up + 3) % 6];
    if (!s.shadow[i] && s.elev[i] < 2 && !s.water[down] && s.elev[down] === 2) { s.shadow[i] = -1; wet[i] += 0.08; }
  }
  classify(wet, s.land, s.T.rain!, s.rain);
}
/** 해협·좁은 만 판별 (5.8 조류 수로) */
function findChannels(s: Surface) {
  const isW = (j: number) => j >= 0 && s.water[j] === 1, narrow = new Uint8Array(s.N), label = new Int32Array(s.N).fill(-1);
  for (let i = 0; i < s.N; i++) {
    if (!s.water[i]) continue;
    let arcs = 0;
    for (let k = 0; k < 6; k++) if (!isW(s.ring[i * 6 + k]) && isW(s.ring[i * 6 + (k + 5) % 6])) arcs++;
    if (arcs >= 2) narrow[i] = 1;
  }
  const open = components(s, (i) => s.water[i] === 1 && !narrow[i]);
  open.forEach((c, n) => { for (const i of c) label[i] = n; });
  for (const comp of components(s, (i) => narrow[i] === 1)) {
    const adj = new Set<number>();
    for (const i of comp) for (let k = 0; k < 6; k++) { const j = s.ring[i * 6 + k]; if (j >= 0 && label[j] >= 0) adj.add(label[j]); }
    const big = [...adj].filter((a) => open[a].length >= 30).length, inside = [...adj].reduce((t, a) => t + (open[a].length < 30 ? open[a].length : 0), 0);
    const kind = big >= 2 ? '해협' : big === 1 && comp.length >= 2 && comp.length <= 3 && inside <= 5 ? '좁은 만' : null;
    if (kind) for (const i of comp) s.channel[i] = kind;
  }
}
function tideShape(s: Surface) {
  const out = s.tideShape = new Float32Array(s.N), toLand = distances(s, s.land, 8);
  for (let i = 0; i < s.N; i++) {
    if (!s.water[i]) continue;
    const near = 1 - Math.min(8, (toLand.get(i) ?? 9) - 1) / 8;
    let n = 0, l = 0;
    for (const [j, d] of distances(s, [i], 2)) if (d) { n++; if (!s.water[j]) l++; }
    out[i] = 0.2 + 0.5 * near + 0.3 * l / n;
  }
}

function coverTiles(s: Surface, freq: number) {
  const { body: b, w } = s, t = b.type, mix = field(w, s.h, b.seed, 'cover', freq * 1.6, 3);
  const crack = t === 'frozen' ? field(w, s.h, b.seed, 'crack', freq * 0.9, 2) : null;
  const wind = t === 'arid' ? field(w, s.h, b.seed, 'dune', freq * 1.2, 2, 3) : null;
  const vents = t === 'volcanic' ? distances(s, s.land.filter((i) => s.feature[i] === 'volcano'), 3) : null;
  for (const i of s.land) {
    const e = s.elev[i], r = s.relief[i], T = s.temp[i], lat = Math.abs(s.lat[Math.floor(i / w)]) * DEG;
    let c: string;
    if (t === 'cold') c = b.atm === 'suit' ? (lat < 50 && e < 2 ? 'frostSoil' : 'ice') : (s.rain[i] === 0 || T > -6) && e < 2 ? 'tundra' : 'ice';
    else if (s.rain[i] >= 0) c = COVER_TABLE[Math.max(e, T < -8 ? 2 : T < 2 ? 1 : 0)][s.rain[i]]; // 고위도의 추위도 고도처럼 피복을 한 단계 올린다
    else if (t === 'arid') c = ['drySand', 'dryRock', 'dryHigh'][e];
    else if (t === 'frozen') c = r === 2 ? 'icecliff' : Math.abs(crack![i] - 0.5) < 0.035 ? 'icecrack' : 'icefield';
    else if (t === 'volcanic') { const d = vents!.get(i) ?? 9; c = d <= 1 ? 'lava' : d <= 3 && mix[i] > 0.5 ? 'ash' : 'basalt'; }
    else if (t === 'barren' && lat >= 70 && r >= 1) c = 'shadeIce';
    else c = r === 2 || (r === 1 && mix[i] > 0.52) ? 'rock' : 'regolith';
    s.cover[i] = c;
    if (wind && (c === 'desert' || c === 'drySand') && r === 0 && wind[i] > 0.48) s.dune[i] = 1;
  }
  if (vents) {
    // 용암 바다: 화산 2칸 안의 저고도에 뭉쳐서 표면의 5~15%
    const want = Math.round(s.N * between(rng(b.seed, 'lavaSea'), 0.05, 0.15));
    s.land.filter((i) => s.elev[i] === 0 && (vents.get(i) ?? 9) <= 2 && !s.feature[i]).sort((p, q) => mix[q] - mix[p]).slice(0, want).forEach((i) => { s.cover[i] = 'lavaSea'; });
  }
}
/** 빙결 천체의 5%: 균열 빙원에 거대 상승 수류 하나와 둘레 1~4칸의 드러난 바다 (5.8, 5.10) */
function openWater(s: Surface) {
  const r = rng(s.body.seed, 'upwelling'), lucky = r() < 0.05, spots = s.land.filter((i) => s.cover[i] === 'icecrack');
  if (!lucky || !spots.length) return;
  const at = spots[Math.floor(r() * spots.length)], around = Array.from(s.ring.slice(at * 6, at * 6 + 6)).filter((j) => j >= 0), n = 1 + Math.floor(r() * 4), start = Math.floor(r() * 6);
  for (const i of [at, ...around.map((_, k) => around[(k + start) % around.length]).slice(0, n)]) {
    s.water[i] = 1; s.waterKind[i] = 'open'; s.cover[i] = null; s.elev[i] = s.relief[i] = -1;
  }
  s.land = s.land.filter((i) => !s.water[i]);
  setFeature(s, at, 'upwelling', true);
}

/** 특이 지형이 그 타일에 생길 확률. 0이면 조건에 맞지 않음 (5.8) */
export function featureChance(s: Surface, f: FeatureId, i: number): number {
  const b = s.body, t = b.type, e = s.elev[i], r = s.relief[i], c = s.cover[i], [rate, weights] = RATES[f] ?? [1, {}], p = rate * (weights[t] ?? 0);
  if (c === 'lavaSea') return 0;
  const geo = b.atm === 'hostile' ? 2 : 1, rain = t === 'arid' ? Math.max(0, s.rain[i]) : s.rain[i], dry = t === 'arid' && s.rain[i] < 0;
  const coast = () => { for (let k = 0; k < 6; k++) { const j = s.ring[i * 6 + k]; if (j >= 0 && s.water[j] && s.waterKind[j] !== 'lake' && s.waterKind[j] !== 'open') return true; } return false; };
  // 불모의 추락지는 절반을 뺀 나머지를 충돌구 바닥에 모은다
  const impact = () => (t !== 'barren' ? p : s.craters.has(i) ? (p - rate / 2) * s.N / Math.max(1, s.craters.size) : rate / 2);
  switch (f) {
    case 'uranium': return p;
    case 'impactC': case 'impactM': return r <= 1 ? impact() : 0;
    case 'volcano': return e >= 1 && r === 2 ? p * geo : 0;
    case 'geyser': return t === 'frozen' ? (c === 'icecrack' ? 0.08 : 0) : e <= 1 && (t === 'volcanic' || dry || rain >= 1) ? p * geo : 0;
    case 'salt': return e <= 1 && r === 0 && rain === 0 ? p : 0;
    case 'oasis': return (c === 'desert' || c === 'steppe') && e <= 1 && r <= 1 ? p : 0;
    case 'windgap': {
      if (b.atm === 'none' || e === 2) return 0;
      const high = [0, 1, 2, 3, 4, 5].map((k) => { const j = s.ring[i * 6 + k]; return j >= 0 && s.elev[j] === 2; });
      return high.filter(Boolean).length <= 3 && [0, 1, 2].some((k) => high[k] && high[k + 3]) ? 1 : 0;
    }
    case 'delta': return e === 0 && r === 0 && rain >= 1 && coast() ? p : 0;
    case 'cliff': return r >= 1 && b.atm !== 'none' && coast() ? (e >= 1 ? 0.2 : 0.05) : 0;
    case 'crevasse': return c === 'icecrack' ? 0.15 : 0;
    case 'subocean': return t === 'frozen' ? 0.06 : 0;
    case 'fault': return r >= 1 ? p * geo : 0;
    case 'aquifer': return rain >= 0 && rain <= 1 ? p : 0;
    case 'geode': case 'cavern': return r >= 1 ? p : 0;
    case 'permafrost': return s.temp[i] < -2 && (e === 2 || Math.abs(s.lat[Math.floor(i / s.w)]) > 0.96) ? p : 0;
    case 'bedrock': return p * (r <= 1 ? 1 : 0.01 / 0.035);
  }
  return 0;
}
export function setFeature(s: Surface, i: number, f: FeatureId, force = false): boolean {
  const d = FEATURES[f], r = rng(s.body.seed, 'bonus', f, i);
  let v: number | null = 0;
  if (d.bonus) {
    v = drawBonus(r, d.bonus);
    if (v === null) { if (!force) return false; v = d.bonus.lo; }
  }
  s.feature[i] = f; s.bonus[i] = v;
  s.research[i] = d.research ? drawBonus(r, RESEARCH) ?? RESEARCH.lo : 0;
  return true;
}
function placeFeature(s: Surface, f: FeatureId) {
  const r = rng(s.body.seed, 'place', f);
  for (const i of s.land) {
    const x = r();
    if (!s.feature[i] && x < featureChance(s, f, i)) setFeature(s, i, f);
  }
}
/** 35~100% 우라늄 광맥 */
export function richVein(r: () => number): number {
  let x;
  do x = 0.3 * Math.exp(0.8 * normal(r)); while (x < 0.35 || x >= 1);
  return x;
}
/** 화성급 이상 암석 행성은 35% 이상 광맥을 최소 2개 보장 (5.8) */
function guaranteeUranium(s: Surface) {
  const b = s.body;
  if (b.kind !== 'planet' || s.h < 22) return;
  let have = s.land.filter((i) => s.feature[i] === 'uranium' && s.bonus[i] >= 0.35).length;
  const free = s.land.filter((i) => !s.feature[i] && s.cover[i] !== 'lavaSea'), r = rng(b.seed, 'uranium+');
  while (have < 2 && free.length) {
    const i = free.splice(Math.floor(r() * free.length), 1)[0];
    s.feature[i] = 'uranium'; s.bonus[i] = richVein(r); have++;
  }
}
/** 대기 없는 천체의 지하 물은 얼음, 불모·화산의 동굴은 용암 동굴로 부른다 */
export function featureName(s: Surface, i: number): string {
  const f = s.feature[i], t = s.body.type;
  if (!f) return '';
  if (f === 'geyser' && t === 'frozen') return '얼음 간헐천';
  if (f === 'cavern' && (t === 'barren' || t === 'volcanic')) return '용암 동굴';
  if (f === 'aquifer' && s.body.atm === 'none') return '지하 얼음';
  if (f === 'channel') return `조류 수로(${s.channel[i]})`;
  return FEATURES[f].name;
}
export const coverOf = (s: Surface, i: number) => (s.cover[i] ? COVER[s.cover[i]!] : null);
