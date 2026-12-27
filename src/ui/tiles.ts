import type { Surface } from '../world';
import index from '../data/tiles.json';
import artUrl from '../assets/terrain.webp';
import inkUrl from '../assets/pattern.png';

/** 지형 타일 그림. 그림은 tools/tiles/make.py가 만들고, 여기서는 고르고 그리기만 한다 */
interface Tile { art: number; variants: number; ink: number; small: number; color: string }
const TILES = index.tiles as Record<string, Record<string, Tile>>;
const { width: TW, height: TH, columns: COLS } = index;
/** art = 그림, ink = 히트맵용 선 무늬, pale = 채도를 낮춘 그림(지상 조사를 하지 않은 칸) */
type Sheet = 'art' | 'ink' | 'pale';
/** 화면에서 이 폭(픽셀)보다 작은 타일에는 더 굵고 단순한 선 무늬를 쓴다 */
const SMALL = 46;
/** 조사하지 않은 칸에서 빼는 채도의 몫 */
const FADE = 0.5;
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
/** 채도를 낮춘 사본. 밝기는 거의 그대로 둔다 */
function fade(from: HTMLCanvasElement) {
  const c = document.createElement('canvas'), x = c.getContext('2d')!;
  c.width = from.width; c.height = from.height; x.drawImage(from, 0, 0);
  x.globalCompositeOperation = 'saturation'; x.globalAlpha = FADE; x.fillStyle = '#808080'; x.fillRect(0, 0, c.width, c.height);
  x.globalCompositeOperation = 'destination-in'; x.globalAlpha = 1; x.drawImage(from, 0, 0);
  return c;
}
function load(url: string, name: Sheet) {
  const image = new Image();
  image.onload = () => {
    const c = document.createElement('canvas');
    c.width = image.width; c.height = image.height; c.getContext('2d')!.drawImage(image, 0, 0);
    sheets[name] = shrink(c);
    if (name === 'art') sheets.pale = shrink(fade(c));
    for (const f of waiting) f();
  };
  image.src = url;
}
if (typeof Image !== 'undefined') { load(artUrl, 'art'); load(inkUrl, 'ink'); }
/** 그림을 다 읽으면 부른다. 돌려준 함수를 부르면 그만 기다린다 */
export function onTilesReady(f: () => void) { waiting.add(f); return () => { waiting.delete(f); }; }

/** 폭 W인 타일 하나를 그린다. 아직 읽지 못했으면 false */
export function drawTile(ctx: CanvasRenderingContext2D, s: Surface, i: number, sheet: Sheet, cx: number, cy: number, W: number, dpr: number) {
  const list = sheets[sheet];
  if (!list) return false;
  const t = tileOf(s, i), n = sheet !== 'ink' ? t.art + (Math.imul(i + 1, 2654435761) >>> 16) % t.variants : W * dpr < SMALL ? t.small : t.ink;
  const level = Math.max(0, Math.min(list.length - 1, Math.floor(Math.log2(TW / (W * dpr)) + 0.25))), k = 1 / 2 ** level, h = W * TH / TW;
  ctx.drawImage(list[level], (n % COLS) * TW * k, Math.floor(n / COLS) * TH * k, TW * k, TH * k, cx - W / 2, cy - h / 2, W, h);
  return true;
}
