import { useMemo } from 'preact/hooks';
import { tileName } from '../world';
import { RULES, entries, resource } from '../sim/data';
import { ANOMALY, anomaliesOf, bodiesOf, bodyOf, howFor, planSurvey, rangeOf, stageOf, surveyFrom, surveyProblem, surveyedShare, surveyedTiles, type SurveyPlan } from '../sim/explore';
import { orderSurvey, reserveOf, surveyMissing } from '../sim/missions';
import { recommendSite } from '../sim/state';
import { sumAmounts } from '../sim/transport';
import { surfaceOf } from '../sim/world';
import type { Amounts, SurveyHow } from '../sim/types';
import { act, closeDesign, heatmap, rev, state, survey, type SurveyDraft } from '../app/store';
import { Calc, Costs, Row, Tip } from './bits';
import { brief, icons, stageText } from './Body';
import { Choice, Frame } from './Design';
import { Legend, MapView } from './MapView';
import { dateText, num, pct } from './format';

const HOW: Record<SurveyHow, string> = { scan: '궤도 탐사', orbiter: '궤도 탐사선', lander: '착륙 탐사선', field: '현지 조사' };
const days = (n: number) => `${num(n)}일`;
const Days = ({ plan }: { plan: SurveyPlan }) => <Calc title="걸리는 날" rows={plan.legs.map(([n, d]) => [n, days(d)])} total={days(plan.days)} note="조사 사건이 일어나면 달라질 수 있습니다.">{days(plan.days)}</Calc>;
const Fuel = ({ plan }: { plan: SurveyPlan }) => <Calc title="탐사선 추진제" rows={[...plan.dv.map(([n, v]): [string, string] => [n, `${v.toFixed(1)} km/s`]), ['무게 (선체 + 화물)', num(plan.fuel.mass)], ['분사 속도', `÷ ${RULES.explore.probeExhaust}`], ['규모 계수', `× ${RULES.shuttle.scale}`]]} total={num(plan.fuel.amount)}>{num(plan.fuel.amount)}</Calc>;
function Events({ how }: { how: SurveyHow }) {
  const E = RULES.explore.events, rows: [string, number][] = [['조사 기간이 늘어남 (+30~80%)', E.longer], ['조사 기간이 줄어듦 (×0.7)', E.shorter], ...(how === 'lander' ? [['장비 고장: 조사 반경 −1', E.broken] as [string, number]] : []), ...(how === 'field' ? [['드론 일부를 잃음 (0.1~0.3)', E.droneLoss] as [string, number]] : [['탐사선을 잃음', E.lost] as [string, number]])];
  return <section class="check-list"><h3>일어날 수 있는 일</h3>{rows.map(([n, p]) => <Row key={n} name={n}>{pct(p)}</Row>)}</section>;
}
/** 탐사 설계 창 (13.16) */
export function SurveyDesign() {
  rev.value;
  const g = state(), d = survey.value!, set = (x: Partial<SurveyDraft>) => { survey.value = { ...d, ...x }; }, all = bodiesOf(g);
  const orbit = all.filter((b) => stageOf(g, b.id) < 2), ground = all.filter((b) => { const h = howFor(g, b.id); return h === 'lander' || h === 'field'; });
  const target = d.target && ground.some((b) => b.id === d.target) ? d.target : ground[0]?.id ?? null, how: SurveyHow = d.ground ? (target && howFor(g, target) === 'field' ? 'field' : 'lander') : 'orbiter';
  const plans = d.ground ? (target ? [{ id: target, plan: planSurvey(g, how, target, d.tile) }] : []) : d.targets.map((id) => ({ id, plan: planSurvey(g, 'orbiter', id, null) }));
  const cost = plans.reduce<Amounts>((a, x) => sumAmounts(a, x.plan.cost), {}), from = surveyFrom(g, how, target ?? g.bodyId);
  const problem = d.ground ? (target ? surveyProblem(g, how, target, d.tile) : '지상 조사를 할 수 있는 천체가 없음') : plans.length ? plans.map((x) => surveyProblem(g, 'orbiter', x.id, null)).find(Boolean) ?? null : '조사할 천체를 고르세요';
  const missing = problem ? [] : [...new Set(plans.flatMap((x) => surveyMissing(g, how, x.id, d.tile)))], lack = entries(cost).filter(([r, v]) => from.stock[r] - reserveOf(g, from, r) < v).map(([r]) => resource[r].name);
  const order = () => { let ok = true; for (const x of plans) ok = act((s) => orderSurvey(s, how, x.id, d.ground ? d.tile : null)) && ok; if (ok) { survey.value = null; closeDesign(); rev.value++; } };
  const last = Math.max(0, ...plans.map((x) => x.plan.result)), one = plans[0]?.plan;
  return <Frame title="탐사 미션 설계" sub={d.ground ? `지상 조사 · ${HOW[how]}` : '궤도 탐사'} problem={problem} missing={[...new Set([...missing, ...(plans.length > 1 ? lack.map((n) => `${n} (모두 합치면)`) : [])])]} onOrder={order} ok={plans.length > 1 ? `미션 ${plans.length}개 만들기` : '미션 만들기'} left={<>
    <section class="line"><span>종류</span><Choice options={[[false, '궤도 탐사 (천체 전체)'], [true, '지상 조사 (고른 곳 둘레)']]} value={d.ground} onPick={(v) => set({ ground: v })} /><span>만들 곳</span><b>{from.name}</b></section>
    {d.ground ? <GroundPick target={target} plan={one} tile={d.tile} onTarget={(id) => set({ target: id, tile: null })} onTile={(tile) => set({ target, tile })} />
      : <section class="items"><h3>대상 <small>여러 천체를 한꺼번에 고를 수 있습니다. 천체마다 미션이 하나씩 생깁니다</small></h3>
        {orbit.length ? <table><thead><tr><th></th><th>천체</th><th>정보</th><th>공개 단계</th><th class="n">이동</th><th class="n">조사</th><th class="n">모두</th><th class="n">추진제</th></tr></thead><tbody>
          {orbit.map((b) => { const p = planSurvey(g, 'orbiter', b.id, null), why = surveyProblem(g, 'orbiter', b.id, null), on = d.targets.includes(b.id), pick = () => { if (!why) set({ targets: on ? d.targets.filter((x) => x !== b.id) : [...d.targets, b.id] }); };
            return <tr key={b.id} class={`pick ${on ? 'on' : ''}`} onClick={pick}><td><input type="checkbox" aria-label={b.name} checked={on} disabled={!!why} onClick={(e) => { e.stopPropagation(); pick(); }} /></td><td><b>{icons(b)} {b.name}</b>{b.parent && <small class="muted"> {bodyOf(g, b.parent).name}{b.kind === 'moon' ? '의 위성' : ''}</small>}</td><td class="muted">{why ?? brief(g, b).replace(/^\S+ /, '')}</td><td>{stageText(g, b)}</td><td class="n">{days(p.legs[1][1])}</td><td class="n">{days(p.legs[2][1])}</td><td class="n"><Days plan={p} /></td><td class="n"><Fuel plan={p} /></td></tr>; })}</tbody></table> : <p class="muted">모든 천체의 궤도 탐사를 마쳤습니다.</p>}</section>}
  </>} right={<><section><h3>요약</h3>
      <Row name="미션">{plans.length}개</Row>{one && <Row name={plans.length > 1 ? '마지막 결과' : '결과가 나오는 날'}><b>{plans.length === 1 && how !== 'field' ? <Days plan={one} /> : days(last)}</b></Row>}{one && !missing.length && <Row name="">{dateText(g, g.day + last)}</Row>}
      {how === 'field' && one && <Row name="드론이 돌아오는 날"><Days plan={one} /></Row>}
      {d.ground && one && one.tiles.length > 0 && <Row name="새로 밝힐 칸"><b>{one.fresh}</b> / {one.tiles.length}</Row>}
      {d.ground && one && <Row name="조사 반경">{RULES.explore[how === 'field' ? 'field' : 'lander'].radius}칸</Row>}
      {how !== 'field' && one && plans.length === 1 && <Row name="추진제"><Fuel plan={one} /></Row>}
      <Row name="관리력">{how === 'field' ? <Tip class="calc" body={() => <div>드론이 돌아올 때까지 묶입니다.</div>}>드론 1</Tip> : <Tip class="calc" body={() => <div>탐사선을 조립하는 {RULES.explore.assembly}일 동안만 묶이고, 발사하면 돌아옵니다.</div>}>{plans.length} (조립 동안)</Tip>}</Row></section>
    {entries(cost).length > 0 && <section><h3>재료 <small>{from.name} 비축/필요량</small></h3><Costs cost={cost} stock={from.stock} keep={(r) => reserveOf(g, from, r)} /></section>}
    <Events how={how} /></>} />;
}
function GroundPick({ target, plan, tile, onTarget, onTile }: { target: string | null; plan?: SurveyPlan; tile: number | null; onTarget: (id: string) => void; onTile: (tile: number) => void }) {
  const g = state(), list = bodiesOf(g).filter((b) => { const h = howFor(g, b.id); return h === 'lander' || h === 'field'; });
  const zone = useMemo(() => (plan?.tiles.length ? new Set(plan.tiles) : null), [target, tile, plan?.radius]);
  if (!target) return <section><p class="muted">궤도 탐사를 마친 천체만 지상 조사를 할 수 있습니다.</p></section>;
  const s = surfaceOf(g, target), signs = anomaliesOf(g, target), b = bodyOf(g, target), base = g.colonies.find((c) => c.kind === 'surface' && c.bodyId === target);
  return <section class="ground"><h3>대상 <Choice options={list.map((x) => [x.id, `${icons(x)} ${x.name}`] as [string, string])} value={target} onPick={onTarget} /><small>{stageText(g, b)}{surveyedShare(g, b) > 0 ? '까지 조사함' : ''}</small></h3>
    <div class="buttons">{signs.map((a) => <Tip key={a.tile} body={() => <div>{ANOMALY[a.kind].note}<br />{tileName(s, a.tile)} 둘레 2칸</div>}><button class={tile === a.tile ? 'on' : ''} onClick={() => onTile(a.tile)}>{ANOMALY[a.kind].icon} {ANOMALY[a.kind].name}</button></Tip>)}<span class="muted">지도에서 중심 타일을 누르거나 이상 징후를 고르세요.</span></div>
    <div class="mini"><MapView key={target} surface={s} colony={base} selected={tile} heat={heatmap.value} facility={null} known={surveyedTiles(g, target)} signs={signs} zone={zone} range={(i, m, v) => rangeOf(g, s, i, m, v)} onPick={(i) => onTile(i)} focus={tile ?? base?.facilities[0]?.tile ?? signs[0]?.tile ?? recommendSite(g, target)} version={rev.value} /><Legend heat={heatmap.value} facility={null} /></div></section>;
}
