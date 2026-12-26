import type { Surface } from '../world';
import index from '../data/tiles.json';
import artUrl from '../assets/terrain.webp';
import inkUrl from '../assets/pattern.png';

/** 지형 타일 그림. 그림은 tools/tiles/make.py가 만들고, 여기서는 고르고 그리기만 한다 */
interface Tile { art: number; variants: number; ink: number; color: string }
const TILES = index.tiles as Record<string, Record<string, Tile>>;
const { width: TW, height: TH, columns: COLS } = index;
/** art = 그림, black·white = 히트맵용 선 무늬 */
type Sheet = 'art' | 'black' | 'white';
/** 크기를 반씩 줄인 그림들. 멀리서 볼 때 자글거리지 않게 한다 */
const sheets: Partial<Record<Sheet, HTMLCanvasElement[]>> = {};
const waiting = new Set<() => void>();
const picked = new Map<string, Tile>();

/** 물은 종류로, 땅은 지표와 지형(고도 × 3 + 기복)으로 고른다. 그림이 없는 조합은 기복이 같은 것, 그것도 없으면 첫 그림 */
export function tileOf(s: Surface, i: number): Tile {
  const name = s.water[i] ? (s.frozen[i] ? 'seaice' : s.waterKind[i] ?? 'near') : s.cover[i] ?? 'rock';
  const form = s.water[i] ? 0 : s.elev[i] * 3 + s.relief[i], key = `${name}${form}`;
  let t = picked.get(key);
  if (!t) {
    const forms = TILES[name] ?? TILES.rock, near = [form, ...[0, 1, 2].map((e) => e * 3 + (form % 3))].find((f) => forms[f]);
    picked.set(key, t = near === undefined ? Object.values(forms)[0] : forms[near]);
  }
  return t;
}
/** 그림의 평균색. 3D 천체와, 그림을 읽기 전의 지도가 쓴다 */
export const tileColor = (s: Surface, i: number) => tileOf(s, i).color;

function shrink(first: HTMLCanvasElement) {
  const list = [first];
  for (let k = 0; k < 3; k++) {
    const from = list[k], to = document.createElement('canvas');
    to.width = from.width / 2; to.height = from.height / 2;
    to.getContext('2d')!.drawImage(from, 0, 0, to.width, to.height);
    list.push(to);
  }
  return list;
}
function load(url: string, names: Sheet[]) {
  const image = new Image();
  image.onload = () => {
    for (const name of names) {
      const c = document.createElement('canvas'), ctx = c.getContext('2d')!;
      c.width = image.width; c.height = image.height; ctx.drawImage(image, 0, 0);
      if (name === 'black') { ctx.globalCompositeOperation = 'source-in'; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, c.width, c.height); }
      sheets[name] = shrink(c);
    }
    for (const f of waiting) f();
  };
  image.src = url;
}
if (typeof Image !== 'undefined') { load(artUrl, ['art']); load(inkUrl, ['black', 'white']); }
/** 그림을 다 읽으면 부른다. 돌려준 함수를 부르면 그만 기다린다 */
export function onTilesReady(f: () => void) { waiting.add(f); return () => { waiting.delete(f); }; }

/** 폭 W인 타일 하나를 그린다. 아직 읽지 못했으면 false */
export function drawTile(ctx: CanvasRenderingContext2D, s: Surface, i: number, sheet: Sheet, cx: number, cy: number, W: number, dpr: number) {
  const list = sheets[sheet];
  if (!list) return false;
  const t = tileOf(s, i), n = sheet === 'art' ? t.art + (Math.imul(i + 1, 2654435761) >>> 16) % t.variants : t.ink;
  const level = Math.max(0, Math.min(list.length - 1, Math.floor(Math.log2(TW / (W * dpr)) + 0.25))), k = 1 / 2 ** level, h = W * TH / TW;
  ctx.drawImage(list[level], (n % COLS) * TW * k, Math.floor(n / COLS) * TH * k, TW * k, TH * k, cx - W / 2, cy - h / 2, W, h);
  return true;
}
