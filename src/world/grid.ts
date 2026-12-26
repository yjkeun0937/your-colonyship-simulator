import { clamp, hash32 } from './rng';

/** 육각 타일판: 동서는 이어지고 극 바깥은 이웃 없음(−1) */
export interface Grid { w: number; h: number; N: number; ring: Int32Array }
const RING_E = [[1, 0], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]], RING_O = [[1, 0], [1, -1], [0, -1], [-1, 0], [0, 1], [1, 1]];
export function buildRings(w: number, h: number): Int32Array {
  const ring = new Int32Array(w * h * 6);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let k = 0; k < 6; k++) {
    const [dx, dy] = (y % 2 ? RING_O : RING_E)[k], ny = y + dy;
    ring[(y * w + x) * 6 + k] = ny < 0 || ny >= h ? -1 : ny * w + (x + dx + w) % w;
  }
  return ring;
}
/** 여러 출발점에서 limit칸까지의 거리 */
export function distances(s: Grid, from: number[], limit: number): Map<number, number> {
  const d = new Map(from.map((i) => [i, 0]));
  let edge = from;
  for (let step = 1; step <= limit && edge.length; step++) {
    const next: number[] = [];
    for (const i of edge) for (let k = 0; k < 6; k++) {
      const j = s.ring[i * 6 + k];
      if (j >= 0 && !d.has(j)) { d.set(j, step); next.push(j); }
    }
    edge = next;
  }
  return d;
}
export function components(s: Grid, test: (i: number) => boolean): number[][] {
  const seen = new Uint8Array(s.N), out: number[][] = [];
  for (let i = 0; i < s.N; i++) {
    if (seen[i] || !test(i)) continue;
    const comp = [i]; seen[i] = 1;
    for (let q = 0; q < comp.length; q++) for (let k = 0; k < 6; k++) {
      const j = s.ring[comp[q] * 6 + k];
      if (j >= 0 && !seen[j] && test(j)) { seen[j] = 1; comp.push(j); }
    }
    out.push(comp);
  }
  return out;
}

/** 이퀄어스 도법의 세로 좌표 ↔ 위도 (5.2) */
const EE = [1.340264, -0.081106, 0.000893, 0.003796], EE_MAX = 1.3173627591574;
/** 줄 번호 → 위도(라디안) */
export function latOfRow(y: number, h: number): number {
  const target = (1 - 2 * (y + 0.5) / h) * EE_MAX;
  let t = target / 1.34;
  for (let i = 0; i < 8; i++) {
    const t2 = t * t, t6 = t2 ** 3;
    t -= (t * (EE[0] + EE[1] * t2 + t6 * (EE[2] + EE[3] * t2)) - target) / (EE[0] + 3 * EE[1] * t2 + t6 * (7 * EE[2] + 9 * EE[3] * t2));
  }
  return Math.asin(clamp(2 / Math.sqrt(3) * Math.sin(t), -1, 1));
}
export function rowOfLat(lat: number, h: number): number {
  const t = Math.asin(Math.sqrt(3) / 2 * Math.sin(lat)), t2 = t * t, t6 = t2 ** 3;
  return clamp(Math.floor((1 - t * (EE[0] + EE[1] * t2 + t6 * (EE[2] + EE[3] * t2)) / EE_MAX) / 2 * h), 0, h - 1);
}

function lattice(x: number, y: number, z: number, s: number) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1440662683) + s | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n = Math.imul(n ^ (n >>> 15), 2246822519);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
const ease = (t: number) => t * t * (3 - 2 * t), mix = (a: number, b: number, t: number) => a + (b - a) * t;
export function noise3(x: number, y: number, z: number, s: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z), u = ease(x - ix), v = ease(y - iy), w = ease(z - iz);
  const c = (i: number, j: number, k: number) => lattice(ix + i, iy + j, iz + k, s);
  return mix(mix(mix(c(0, 0, 0), c(1, 0, 0), u), mix(c(0, 1, 0), c(1, 1, 0), u), v), mix(mix(c(0, 0, 1), c(1, 0, 1), u), mix(c(0, 1, 1), c(1, 1, 1), u), v), w);
}
/** 노이즈 한 장. 가로를 원통 둘레로 감아 동서가 이어진다 */
export function field(w: number, h: number, seed: number, stream: string, freq: number, octaves = 4, stretchY = 1): Float32Array {
  const out = new Float32Array(w * h), s = hash32(seed, stream) | 0, R = w / (2 * Math.PI);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = 2 * Math.PI * (x + (y % 2 ? 0.5 : 0)) / w, px = R * Math.cos(a), py = R * Math.sin(a), pz = y * Math.sqrt(3) / 2 * stretchY;
    let v = 0, amp = 1, f = freq, tot = 0;
    for (let k = 0; k < octaves; k++) {
      v += amp * noise3(px * f + k * 17.3, py * f + k * 5.1, pz * f, s + k * 1013 | 0);
      tot += amp; amp *= 0.5; f *= 2;
    }
    out[y * w + x] = v / tot;
  }
  return out;
}
/** 값의 순위로 구간을 나눈다. cuts = 누적 비율 */
export function classify(values: Float32Array, idx: number[], cuts: number[], out: Int8Array) {
  if (!idx.length) return;
  const sorted = idx.map((i) => values[i]).sort((a, b) => a - b), th = cuts.map((c) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * c))]);
  for (const i of idx) out[i] = th.reduce((n, t) => n + (values[i] >= t ? 1 : 0), 0);
}
