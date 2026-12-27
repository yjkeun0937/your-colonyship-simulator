import { RULES } from '../sim/data';
import { heatPlaces, type HeatPlace } from '../sim/heat';
import { inSpace, isShip } from '../sim/site';
import { bodyOf } from '../sim/explore';
import type { Colony, GameState } from '../sim/types';
import { colonyIcon, reportOf, rev, state, tab, visitColony } from '../app/store';
import { Bar, Calc, Row } from './bits';
import { num, pct, signed, traceValue } from './format';

const places = (g: GameState) => heatPlaces(g, new Map(g.colonies.filter((c) => !c.abandoned).map((c) => [c.id, reportOf(c)])));
/** 그 거점이 열을 쌓는 곳. 같은 천체의 지표 거점들은 하나를 함께 쓴다 */
export const heatOf = (g: GameState, c: Colony) => places(g).find((h) => h.list.some((x) => x.colony === c));
const minus = (v: number) => (v < 0.05 ? '0' : `−${num(v)}`);
const span = (m: number) => (m < 24 ? `${Math.max(1, Math.ceil(m))}개월` : `${num(m / 12)}년`);
const tone = (v: number) => (v > 0.05 ? 'bad' : v < -0.05 ? 'pos' : '');
/** 앞으로: 언제 다음 과열 단계에 닿는지, 언제 다 식는지 */
function ahead(h: HeatPlace) {
  if (h.months === null) return h.net > 0.05 ? '가장 높은 단계' : h.stock > 0.05 ? '그대로' : '여유 있음';
  return h.next !== null ? `${span(h.months)} 뒤 과열 ${pct(h.next)}` : `${span(h.months)} 뒤 모두 식음`;
}
const spare = (h: HeatPlace) => h.cooling + h.out - h.in;
export function HeatTip({ h, c }: { h: HeatPlace; c: Colony }) {
  const mine = h.list.find((x) => x.colony === c)!, rest = h.list.filter((x) => x.colony !== c), sum = (k: 'in' | 'out') => rest.reduce((a, x) => a + x[k], 0);
  return <div class="trace"><b>{isShip(c) ? '개척선' : inSpace(c) ? '우주 거점' : '천체'} 과열</b>
    <Row name="들어오는 열">+{num(mine.in)}</Row><Row name="방열소">{minus(mine.out)}</Row>
    {rest.length > 0 && <Row name={`같은 천체의 다른 거점 ${rest.length}곳`}>{signed(sum('in') - sum('out'))}</Row>}
    <Row name="고유 방열량">−{num(h.cooling)}</Row>
    <div class="sum"><span>매달 쌓이는 양</span><span class={tone(h.net)}>{signed(h.net)}</span></div>
    {spare(h) > 0.05 && <Row name="방열 여유">{num(spare(h))} <small class="muted">(쌓인 열보다 더 식지는 않음)</small></Row>}
    <Row name="쌓인 열 / 과열 100%">{num(h.stock)} / {num(h.limit)}</Row><Row name="앞으로">{ahead(h)}</Row>
    <p>누르면 모든 거점의 방열 정보를 봅니다.</p></div>;
}
/** 모든 거점의 방열 정보 (13.11). 열을 함께 쌓는 거점들은 한 묶음으로 보인다 */
export function HeatStat() {
  rev.value;
  const g = state(), list = places(g).sort((a, b) => b.share - a.share || b.net - a.net);
  const title = (h: HeatPlace) => (h.key === 'ship' ? '개척선' : bodyOf(g, h.list[0].colony.bodyId).name + (inSpace(h.list[0].colony) ? ' 궤도' : ' 지표'));
  const come = (c: Colony, v: number) => <Calc title={`${c.name}에서 나오는 열`} rows={reportOf(c).heatRows.map((x) => [x[0], traceValue(x, '')])} total={num(v)}>{num(v)}</Calc>;
  return <div class="scroll"><table class="heat"><thead><tr><th>열이 쌓이는 곳</th><th>거점</th><th class="n">들어오는 열</th><th class="n">방열소</th><th class="n">고유 방열량</th><th class="n">매달 쌓이는 양</th><th class="n">방열 여유</th><th class="n">쌓인 열</th><th>과열</th><th>영향</th><th>앞으로</th></tr></thead>
    <tbody>{list.map((h) => h.list.map((x, i) => <tr key={x.colony.id}>{i === 0 && <td rowSpan={h.list.length}>{title(h)}</td>}
      <td><button class="plain" onClick={() => { visitColony(x.colony); tab.value = 'map'; }}>{colonyIcon(x.colony)} {x.colony.name}</button></td><td class="n">{come(x.colony, x.in)}</td><td class="n">{minus(x.out)}</td>
      {i === 0 && <><td class="n" rowSpan={h.list.length}>−{num(h.cooling)}</td>
        <td class="n" rowSpan={h.list.length}><Calc title="매달 쌓이는 양" rows={[['들어오는 열', `+${num(h.in)}`], ['방열소', minus(h.out)], ['고유 방열량', `−${num(h.cooling)}`], ...(h.net > h.in - h.out - h.cooling + 0.05 ? [['쌓인 열보다 더 식지는 않음', ''] as [string, string]] : [])]} total={signed(h.net)}><b class={tone(h.net)}>{signed(h.net)}</b></Calc></td>
        <td class={`n ${spare(h) < -0.05 ? 'bad' : ''}`} rowSpan={h.list.length}>{spare(h) < 0 ? '−' : ''}{num(Math.abs(spare(h)))}</td>
        <td class="n" rowSpan={h.list.length}>{num(h.stock)} <small class="muted">/ {num(h.limit)}</small></td>
        <td rowSpan={h.list.length}><Bar value={h.share} /> <b class={h.loss ? 'bad' : h.share > 0.5 ? 'warn' : ''}>{pct(h.share)}</b></td>
        <td rowSpan={h.list.length}>{h.loss ? <span class="bad">산출·편의 −{pct(h.loss)}</span> : <span class="muted">없음</span>}</td>
        <td rowSpan={h.list.length} class={h.next !== null ? h.months! < RULES.economy.warningMonths ? 'bad' : 'warn' : 'muted'}>{ahead(h)}</td></>}</tr>))}</tbody></table>
    <p class="muted">쌓인 열이 고유 방열량의 {RULES.heat.overheatMonths}달치면 과열 100%입니다. {RULES.heat.stages.map((s) => `${pct(s.at)}부터 산출과 편의 −${pct(s.loss)}`).join(', ')}. 같은 천체의 지표 거점들은 열을 함께 쌓고, 우주 거점은 따로 쌓습니다.</p></div>;
}
