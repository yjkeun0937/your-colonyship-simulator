import { ATM, HEAT_AREA, type TraceRow } from '../world';
import { RULES, defOf } from './data';
import { inSpace, isShip, nameIn, shipLeft, siteOf } from './site';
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
/** 고유 방열량의 산출 내역 */
export function coolingRows(state: GameState, c: Colony): TraceRow[] {
  const site = siteOf(state, c), b = site.body;
  if (inSpace(c)) { const each = isShip(c) ? RULES.ship.heatPerCell : RULES.space.station.cooling; return [[`${isShip(c) ? '남은 칸' : '칸'} (개)`, '', site.cooling / each], ['칸마다', '×', each]]; }
  const own = b.heat, rows: TraceRow[] = [[`면적 ${b.area.toLocaleString()} ÷ ${HEAT_AREA.toLocaleString()}`, '', b.area / HEAT_AREA], [`대기 (${ATM[b.atm].name})`, '×', ATM[b.atm].heat]];
  if (site.cooling - own > 0.01) rows.push(['엘리베이터 열 배출 모듈', '+', site.cooling - own]);
  return rows;
}
/** 방열소와 방열 모듈이 내보내는 열의 내역. 같은 종류와 티어, 같은 효율끼리 묶는다 */
export function radiatorRows(state: GameState, c: Colony, r: MonthReport): TraceRow[] {
  const site = siteOf(state, c), sums = new Map<string, { n: number; v: number }>();
  for (const f of c.facilities) {
    const d = defOf(f), rate = r.results.get(f.id)?.rate;
    if (!d.radiates || rate === undefined) continue;
    const k = d.mega ? 1 : site.radiator(f.tile), base = d.radiates * (inSpace(c) ? k : 1), air = inSpace(c) || k === 1 ? '' : `, 대기 효율 ${Math.round(k * 100)}%`;
    const key = `${nameIn(c, f)}#${Math.round(base * 10) / 10}${air}${rate < 0.995 ? `, 가동률 ${Math.round(rate * 100)}%` : ''}`, x = sums.get(key) ?? { n: 0, v: 0 };
    x.n++; x.v += d.radiates * k * rate; sums.set(key, x);
  }
  const rows: TraceRow[] = [...sums].map(([key, x]) => { const [name, rest] = key.split('#'); return [`${name} ${x.n}개 (하나에 ${rest})`, '+', x.v]; });
  if (isShip(c)) { const n = shipLeft(state, c, 'radiator'); if (n) rows.push([`처음부터 달린 방열 칸 ${n}개 (하나에 ${RULES.ship.radiator})`, '+', n * RULES.ship.radiator]); }
  return rows;
}
