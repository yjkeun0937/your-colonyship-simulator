import { facilityDef, topTier } from '../sim/data';
import { cellsOf, hullCells, isShip, ringAt, spinAt, type CellKind, type ShipCell } from '../sim/site';
import type { MonthReport } from '../sim/economy';
import type { Colony, GameState } from '../sim/types';
import { state } from '../app/store';
import { CATEGORY } from './marks';
import type { Work } from './MapView';

export const CELL: Record<CellKind, { name: string; icon: string; color: string; desc: string }> = {
  cargo: { name: '빈 칸', icon: '', color: '#1b2a38', desc: '화물탑재부의 빈 칸입니다. 우주 모듈을 지을 수 있습니다.' },
  ext: { name: '확장 골조', icon: '＋', color: '#17332f', desc: '비어 있는 골조입니다. 우주 모듈을 지을 수 있습니다.' },
  engine: { name: '추진장치', icon: '🚀', color: '#5a3a2c', desc: '도착한 뒤에는 쓰지 않습니다. 해체하면 합금과 부품을 돌려받습니다.' },
  radiator: { name: '방열 모듈', icon: '♨', color: '#6b3a3f', desc: '매달 열 3을 우주로 내보냅니다.' },
  tank: { name: '연료 탱크', icon: '⛽', color: '#4c4a2c', desc: '추진제를 1,000까지 담습니다.' },
  shield: { name: '방어벽', icon: '🛡', color: '#3d4754', desc: '우주 쓰레기와 소천체 충돌 피해를 줄입니다.' },
  strut: { name: '구조 골조', icon: '', color: '#2b333d', desc: '배를 잇는 골조입니다.' },
};
const W = 40, H = W * 0.866, R = W / Math.sqrt(3);
const HEX = Array.from({ length: 6 }, (_, i) => { const t = Math.PI / 3 * i - Math.PI / 2; return `${(R * 0.95 * Math.cos(t)).toFixed(2)},${(R * 0.95 * Math.sin(t)).toFixed(2)}`; }).join(' ');
/** 개척선이나 우주 거점의 칸. 거점이 null이면 아직 세우지 않은 7칸짜리 우주 거점이다 */
export const spaceCells = (g: GameState, c: Colony | null): ShipCell[] => (c && isShip(c) ? hullCells(g, c) : cellsOf(c).map((at) => ({ ...at, kind: 'cargo', first: '', step: 0 })));
export const cellText = (g: GameState, c: Colony | null, tile: number) => (c && isShip(c) ? `${hullCells(g, c)[tile]?.x}, ${hullCells(g, c)[tile]?.y}번 칸` : !tile ? '가운데 칸' : c?.habitat ? (tile < 19 ? '가운데 저중력 구역' : '회전하는 고리') : `${ringAt(c, tile)}번째 고리`);
/** 개척선과 우주 거점의 칸. 개척선은 왼쪽이 앞이다 (3.2, 4.5) */
export function ShipView(p: { cells: ShipCell[]; colony: Colony | null; report?: MonthReport; works: Work[]; selected: number | null; buildable: ((tile: number) => boolean) | null; onPick: (i: number, clientY: number) => void; onHover: (i: number | null, x: number, y: number) => void }) {
  state();
  const { cells, colony: c0 } = p, at = cells.map((c) => ({ x: (c.x + (Math.abs(c.y) % 2 ? 0.5 : 0)) * W, y: c.y * H }));
  const x0 = Math.min(...at.map((a) => a.x)) - W, x1 = Math.max(...at.map((a) => a.x)) + W, y0 = Math.min(...at.map((a) => a.y)) - W, y1 = Math.max(...at.map((a) => a.y)) + W;
  const facilities = new Map((c0?.facilities ?? []).map((f) => [f.tile, f])), works = new Map(p.works.map((w) => [w.tile, w]));
  return <svg class="ship" viewBox={`${x0} ${y0} ${x1 - x0} ${y1 - y0}`} role="img" aria-label="칸 지도" onMouseLeave={() => p.onHover(null, 0, 0)}>
    {cells.map((c, i) => {
      if (c0?.hull?.removed.includes(i)) return null;
      const f = facilities.get(i), w = works.get(i), d = f && facilityDef(f.type), r = f && p.report?.results.get(f.id), dark = p.buildable !== null && !p.buildable(i), off = f && (f.idle || f.demolishing || f.broken);
      const hurt = !!f?.broken || !!c0?.hull?.broken?.includes(i), label = w?.label ?? (f?.broken ? '파손' : undefined) ?? (f?.idle ? '쉬는 중' : f?.pods ? `${Math.round(f.pods.full / d!.podRoom! * 100)}%` : r && r.rate < 0.995 ? `${Math.round(r.rate * 100)}%` : '');
      const own = w?.ghost ? w : f, tier = own && topTier(own.type, true) > 1 ? own.tier ?? 1 : 0;
      return <g key={i} transform={`translate(${at[i].x} ${at[i].y})`} class="hex" opacity={dark ? 0.3 : 1} onClick={(e) => p.onPick(i, e.clientY)} onMouseMove={(e) => p.onHover(i, e.clientX, e.clientY)}>
        <polygon points={HEX} fill={hurt ? '#d42a2a' : d ? CATEGORY[d.category] : CELL[c.kind].color} fill-opacity={hurt ? 0.8 : d ? (off ? 0.22 : 0.6) : 1} stroke={i === p.selected ? '#fff' : w ? (w.wait ? '#ffb35c' : '#7ee0a8') : c.kind === 'ext' && !d ? '#2f8f77' : c0 && !isShip(c0) && spinAt(c0, i) ? '#6d5aa8' : '#0b1119'} stroke-width={i === p.selected || w ? 2 : 1} stroke-dasharray={w?.wait ? '4 3' : undefined} />
        <text y={label ? -2 : 1} font-size={d || w?.ghost ? 17 : 13} opacity={off && !hurt || w?.ghost ? 0.45 : d ? 1 : 0.6}>{w?.ghost ? facilityDef(w.type).icon : d ? d.icon : CELL[c.kind].icon}</text>
        {tier && <text x={W * 0.36} y={-W * 0.23} class="tier" opacity={w?.ghost || off && !hurt ? 0.7 : 1}>{'I'.repeat(tier)}</text>}
        {w?.share !== undefined && <g><rect x={-W * 0.4} y={-2} width={W * 0.8} height={4} fill="#080c12" stroke="#000" stroke-width={0.6} /><rect x={-W * 0.4} y={-2} width={W * 0.8 * w.share} height={4} fill={w.wait ? '#ffb35c' : '#7ee0a8'} /></g>}
        {label && <text y={12} font-size={8.5} class="label" fill={w ? (w.wait ? '#ffb35c' : '#7ee0a8') : '#dfe7ef'}>{label}</text>}
      </g>;
    })}</svg>;
}
