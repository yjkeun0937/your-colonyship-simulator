import type { Category } from '../sim/types';
import { facilityDef, resource, topTier } from '../sim/data';

export const CATEGORY: Record<string, string> = { 서비스: '#4d86c9', 에너지: '#c9a13a', 식량: '#5fa052', 채취: '#a8744a', 생산: '#7a68b8', 연구: '#3f9d9d', 특수: '#8a8f99' };
/** 건설 패널의 분류 탭과 거기에 넣는 분류 (13.17). 모든 분류가 어느 한 탭에 있어야 한다 */
export const GROUPS: { name: string; of: Category[] }[] = [...(['서비스', '에너지', '식량', '채취', '생산'] as Category[]).map((c) => ({ name: c as string, of: [c] })), { name: '연구·특수', of: ['연구', '특수'] }];
export const groupOf = (c: Category) => GROUPS.find((g) => g.of.includes(c))?.name;
const EMOJI = '"Segoe UI Emoji","Noto Color Emoji",sans-serif';
/** 굵은 번개. 가운데가 0, 0이고 높이가 1이다 */
const BOLT = [[0.12, -0.5], [-0.32, 0.08], [-0.04, 0.08], [-0.16, 0.5], [0.32, -0.12], [0.05, -0.12], [0.26, -0.5]];

/** 타일에 그릴 큰 그림과 오른쪽 아래의 작은 그림 (13.6). 큰 그림이 null이면 번개다 */
export function marksOf(type: string): { main: string | null; sub?: string } {
  const d = facilityDef(type);
  if (type === 'mine') return { main: d.icon, sub: resource.ore.icon };
  if (type === 'smelter') return { main: d.icon, sub: resource.metal.icon };
  if (type === 'womb') return { main: facilityDef('medical').icon, sub: d.icon };
  if (d.category === '채취') return { main: facilityDef('mine').icon, sub: d.icon };
  if (d.category === '생산') return { main: facilityDef('smelter').icon, sub: d.icon };
  if (d.category === '에너지') return { main: null, sub: d.icon };
  return { main: d.icon };
}

/** 시설 하나를 타일 가운데에 작게 그린다. W는 타일의 너비, faint는 그림의 진하기 */
export function drawFacility(ctx: CanvasRenderingContext2D, type: string, tier: number, cx: number, cy: number, W: number, faint = 1) {
  const { main, sub } = marksOf(type), detail = W >= 26, size = W * (detail ? 0.5 : 0.62), line = Math.max(1, W * 0.014);
  const box = (x: number, y: number, a: number) => {
    ctx.fillStyle = '#16202c'; ctx.fillRect(x - a / 2, y - a / 2, a, a);
    ctx.globalAlpha = 0.6 * (0.4 + 0.6 * faint); ctx.fillStyle = CATEGORY[facilityDef(type).category]; ctx.fillRect(x - a / 2, y - a / 2, a, a); ctx.globalAlpha = 1;
    ctx.lineWidth = line; ctx.strokeStyle = '#000'; ctx.strokeRect(x - a / 2, y - a / 2, a, a);
  };
  const icon = (text: string, x: number, y: number, a: number) => { ctx.globalAlpha = faint; ctx.font = `${Math.round(a)}px ${EMOJI}`; ctx.fillStyle = '#fff'; ctx.fillText(text, x, y + a * 0.06); ctx.globalAlpha = 1; };
  box(cx, cy, size);
  if (W > 13) {
    if (main) icon(main, cx, cy, size * 0.74);
    else {
      const a = size * 0.84;
      ctx.beginPath(); for (const [x, y] of BOLT) ctx.lineTo(cx + x * a, cy + y * a); ctx.closePath();
      ctx.globalAlpha = faint; ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(1.5, W * 0.03); ctx.strokeStyle = '#1a1405'; ctx.stroke(); ctx.fillStyle = '#ffd42e'; ctx.fill(); ctx.globalAlpha = 1;
    }
  }
  if (!detail) return;
  if (sub) { const a = W * 0.25, x = cx + W * 0.215, y = cy + W * 0.205; box(x, y, a); icon(sub, x, y, a * 0.74); }
  if (topTier(type) > 1) {
    ctx.font = `700 ${Math.round(W * 0.15)}px "Times New Roman",Georgia,serif`; ctx.textAlign = 'right'; ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(2, W * 0.035); ctx.strokeStyle = '#000'; ctx.fillStyle = '#fff';
    const x = cx + size / 2 - W * 0.025, y = cy - size / 2 + W * 0.09, text = 'I'.repeat(tier);
    ctx.letterSpacing = `${(W * 0.012).toFixed(1)}px`; ctx.strokeText(text, x, y); ctx.fillText(text, x, y); ctx.letterSpacing = '0px'; ctx.textAlign = 'center';
  }
}
/** 그림 아래에 적는 짧은 글. 지형 위에서도 읽히도록 어두운 테두리를 두른다. big = 큰 그림의 아래 변에 닿는 큰 글자 (가동률) */
export function drawNote(ctx: CanvasRenderingContext2D, text: string, color: string, cx: number, cy: number, W: number, big = false) {
  const size = Math.round(W * (big ? 0.24 : 0.16)), y = cy + W * (big ? 0.35 : 0.42);
  ctx.font = `700 ${size}px system-ui,sans-serif`; ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(2.5, W * 0.05); ctx.strokeStyle = 'rgba(8,12,18,.9)'; ctx.fillStyle = color;
  ctx.strokeText(text, cx, y); ctx.fillText(text, cx, y);
}
/** 공사 진행 바. 타일 높이의 가운데에 너비의 80%로 놓고 왼쪽부터 채운다 */
export function drawShare(ctx: CanvasRenderingContext2D, share: number, color: string, cx: number, cy: number, W: number) {
  const w = W * 0.8, h = Math.max(3, W * 0.1), x = cx - w / 2, y = cy - h / 2;
  ctx.fillStyle = 'rgba(8,12,18,.92)'; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = color; ctx.fillRect(x, y, w * Math.max(0, Math.min(1, share)), h);
  ctx.lineWidth = Math.max(1, W * 0.014); ctx.strokeStyle = '#000'; ctx.strokeRect(x, y, w, h);
}
