import { RULES } from './data';
import { siteOf } from './site';
import type { MonthReport } from './economy';
import type { Colony, GameState } from './types';

/** 열을 함께 쌓는 곳: 천체의 지표 거점들, 우주 거점 하나, 개척선 (9.4) */
export interface HeatPlace {
  key: string; list: { colony: Colony; in: number; out: number }[];
  in: number; /** 방열소 */ out: number; /** 고유 방열량 */ cooling: number; /** 매달 쌓이는 양. 음수면 식는다 */ net: number;
  stock: number; /** 과열 100%가 되는 양 */ limit: number; share: number; loss: number;
  /** 다음 과열 단계까지의 개월. 식는 중이면 모두 식을 때까지. 변화가 없으면 null */ months: number | null; next: number | null;
}
export function heatPlaces(state: GameState, reports: Map<number, MonthReport>): HeatPlace[] {
  const out: HeatPlace[] = [];
  for (const colony of state.colonies) {
    const r = reports.get(colony.id);
    if (colony.abandoned || !r) continue;
    const site = siteOf(state, colony), row = { colony, in: r.heatIn, out: r.radiated }, old = out.find((x) => x.key === site.heatKey);
    if (old) { old.list.push(row); old.in += row.in; old.out += row.out; }
    else out.push({ key: site.heatKey, list: [row], in: row.in, out: row.out, cooling: site.cooling, net: 0, stock: state.heat[site.heatKey] ?? 0, limit: site.cooling * RULES.heat.overheatMonths, share: 0, loss: 0, months: null, next: null });
  }
  for (const x of out) {
    const net = x.in - x.out - x.cooling, stages = RULES.heat.stages;
    x.net = Math.max(net, -x.stock); // 쌓인 열보다 더 식지는 않는다
    x.share = x.stock / x.limit;
    x.loss = stages.reduce((v, s) => (x.share >= s.at ? s.loss : v), 0);
    x.next = net > 0 ? stages.find((s) => s.at > x.share)?.at ?? null : null;
    x.months = x.next !== null ? (x.next * x.limit - x.stock) / net : net < 0 && x.stock > 0 ? x.stock / -net : null;
  }
  return out;
}
