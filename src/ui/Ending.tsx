import type { ComponentChildren } from 'preact';
import { SCORE } from '../sim/data';
import { ENDS, headcount, isFailure, type Result } from '../sim/score';
import { act, rev, screen, state } from '../app/store';
import { Bar, Calc, Row } from './bits';
import { Chart } from './Society';
import { dateText, num } from './format';

/** 점수표 (1.2). 결말 화면과 통계의 "점수"가 함께 쓴다 */
export function ScoreCard({ r }: { r: Result }): ComponentChildren {
  return <section class="card score"><h3>점수</h3>{r.parts.map((p) => <div class="term" key={p.id}><span>{p.name}</span><Bar value={p.value / p.max} /><span class="n"><Calc title={p.name} rows={p.rows} total={`${num(p.value)} / ${p.max}`}>{num(p.value)}</Calc> <small class="muted">/ {p.max}</small></span></div>)}
    <Row name="합계">{num(r.sum)}</Row>{r.factors.map(([n, v]) => <Row key={n} name={n}>×{v.toFixed(2)}</Row>)}
    <Row name={<b>최종 점수</b>}><Calc title="최종 점수" rows={[['합계', num(r.sum)], ...r.factors.map(([n, v]): [string, string] => [n, `×${v.toFixed(2)}`]), ['보정을 모두 곱한 값', `×${r.factor.toFixed(2)}`]]} total={num(r.total)} note={`보정을 모두 곱한 값은 ${SCORE.limit[0]} ~ ${SCORE.limit[1].toFixed(1)} 안으로 맞춥니다.`}><b class="big">{num(r.total)}</b></Calc></Row></section>;
}
/** 결말 화면 (13.13) */
export function Ending() {
  rev.value;
  if (screen.value !== 'game') return null;
  const g = state(), end = g.end;
  if (!end || end.seen) return null;
  const { result: r } = end, E = ENDS[end.kind], h = g.society.history, now = headcount(g), R = g.record, soc = g.society, years = (end.day / 360), tiers = g.colonies.reduce((a, c) => a + c.facilities.filter((f) => (f.tier ?? 1) === 3).length, 0);
  const close = () => act((s) => { s.end!.seen = true; });
  return <div class="shade ending"><div class="dialog" role="dialog" aria-label="결말"><header><span class="icon">{E.icon}</span><div><h2>{E.name}</h2><p>{E.text}</p><p class="muted">{g.shipName} · {dateText(g, end.day)} · 도착한 지 {Math.floor(years)}년</p></div>
    <div class="grade">{isFailure(end.kind) ? null : <b>{r.verdict}</b>}<span>{num(r.total)}점</span></div></header>
    <div class="tags">{r.tags.map((t) => <span key={t}>{t}</span>)}</div>
    <div class="cols"><ScoreCard r={r} />
      <section class="card"><h3>기록</h3><Row name="인구 (깨어 있음 + 동면)">{num(now.awake)} + {num(now.asleep)}명</Row><Row name="가장 많았던 인구">{num(R.people)}명</Row><Row name="떠난 사람">{num(g.deaths)}명</Row>
        <Row name="거점 (가장 많았을 때)">{g.colonies.filter((c) => !c.abandoned && c.kind !== 'ship').length}곳 ({R.colonies}곳)</Row><Row name="T3 시설">{tiers}개</Row><Row name="마친 기술">{g.research.done.length - g.research.start.length}개</Row><Row name="누적 연구">{num(g.research.total)}</Row><Row name="가장 큰 월 에너지 생산">{num(R.energy)}</Row>
        <Row name="통합 / 정당성 / 양극화">{num(soc.cohesion)} / {num(soc.legit)} / {num(soc.polar)}</Row><Row name="큰 재해">{R.disasters}번</Row><Row name="만든 배 / 잃은 배">{g.shipCount} / {R.ships}척</Row></section>
      <section class="card miles"><h3>이정표</h3>{g.milestones.length ? g.milestones.map((m) => <div class="row" key={m.id}><span>{m.name}</span><small class="muted">{dateText(g, m.day)}</small></div>) : <p class="muted">남긴 이정표가 없습니다.</p>}</section></div>
    <Chart id="ending" days={h.map((x) => x.day)} lines={[{ name: '깨어 있는 사람', color: '#6cb6ff', values: h.map((x) => x.people * 100) }, { name: '동면', color: '#b48cf2', values: h.map((x) => x.asleep * 100) }]} unit="명" height={130} />
    <div class="buttons"><button onClick={() => { close(); screen.value = 'title'; }}>처음 화면으로</button><button class="main" onClick={close}>{g.over ? '정착지 둘러보기' : '계속하기'}</button></div></div></div>;
}
