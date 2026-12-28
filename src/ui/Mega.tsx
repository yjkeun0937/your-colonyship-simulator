import { linkRows } from './traces';
import { cue } from '../app/sound';
import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { MEGA, RULES, entries, megaDef, resource } from '../sim/data';
import { beamDistance, beamEfficiency, beamMost, beamProblem, batchOf, linkRoom, linkTier, linkUsed, orderBeam, setBeam, swarmEnergy, swarmPower } from '../sim/beam';
import { GRADES } from '../sim/departure';
import { has } from '../sim/research';
import { cancelMega, hostsFor, isDone, megaMission, megaName, megaProblem, megaTechs, siteNeed, siteShare, stageCost, stageMissing, startMega, supportCost, supportRows, targetsFor, waiting } from '../sim/mega';
import { colonyOf, missionDays, orderSwarm, pauseMission, reserveOf, setInvest, sleepersOf } from '../sim/missions';
import { emptyCargo, oneOrder } from '../sim/transport';
import { LOOK, expectedDue, factsText, gradeIndex, sight, starName, toggleWatch, watchDays, watchProblem } from '../sim/stars';
import type { Amounts, Beam, Colony, Facility, GameState, Mega, MegaId, Star } from '../sim/types';
import { act, colonyIcon, dialog, haul, nearest, openTransport, reportOf, rev, state, tab } from '../app/store';
import { Bar, Calc, Row, Step, StepRow, Tip } from './bits';
import { InvestButtons, MissionInfo } from './Mission';
import { amounts, dateText, num, pct, signed, toward } from './format';

/** 거대 미션, 에너지 전송, 이웃 항성계를 한 창에서 본다 (3.5, 9.5, 9.7) */
export type Late = 'megas' | 'beams' | 'stars';
export const lateTab = signal<Late>('megas');
export function openLate(t: Late) { lateTab.value = t; tab.value = 'mega'; }
const host = signal<Partial<Record<MegaId, number>>>({}), pair = signal<{ from: number | null; to: number | null }>({ from: null, to: null });
const hostText = (c: Colony) => `${colonyIcon(c)} ${c.name}`;
const span = (days: number) => (days >= 360 ? `${(days / 360).toFixed(1)}년` : `${Math.ceil(days)}일`);

/** 지지율과 낮을 때의 불이익 (12.5) */
function Support({ g, kind }: { g: GameState; kind: MegaId }) {
  state();
  const rows = supportRows(g, kind), v = Math.max(0, Math.min(100, rows.reduce((a, r) => a + r[1], 0))), [morale, legit] = supportCost(kind, v);
  return <Calc title="지지율" rows={rows.map(([n, x], i) => [n, i ? signed(x) : num(x)])} total={`${Math.round(v)}%`} note={morale ? `착수하면 사기 ${signed(morale)}, 정당성 ${signed(legit)} (5년에 걸쳐 사라짐)` : '50% 이상이면 착수해도 불이익이 없습니다.'}><b class={v < 50 ? 'bad' : ''}>{Math.round(v)}%</b></Calc>;
}
function StageTip({ g, m, kind, body }: { g: GameState; m?: Mega; kind: MegaId; body: string }) {
  const list = [MEGA.prep, ...megaDef(kind).stages];
  return <div class="trace wide"><b>{megaDef(kind).name}의 단계</b>{list.map((s, i) => <div key={i} class={m && i < m.step ? 'muted' : ''}><span>{m && i < m.step ? '✓ ' : ''}{i ? `${i}. ` : ''}{s.name} <small>{s.months}개월, 관리력 {s.crew}</small></span><span>{amounts(stageCost(g, { kind, body, load: m?.load }, i))}</span></div>)}</div>;
}
function Start({ g, kind }: { g: GameState; kind: MegaId }) {
  state();
  const hosts = hostsFor(g, kind), c = hosts.find((x) => x.id === host.value[kind]) ?? hosts[0] ?? null, why = megaProblem(g, kind, c), def = megaDef(kind);
  const go = () => { const s = supportRows(g, kind).reduce((a, r) => a + r[1], 0), [morale, legit] = supportCost(kind, s), run = () => act((x) => startMega(x, kind, colonyOf(x, c!.id))); if (!morale) run(); else dialog.value = { title: `${def.name} 착수`, ok: '착수', lines: [`지지율이 ${Math.round(Math.max(0, s))}%로 낮습니다.`, `사기 ${signed(morale)}, 정당성 ${signed(legit)}이 붙고 5년에 걸쳐 사라집니다.`], action: run }; };
  return <span class="actions">{hosts.length > 1 && <select aria-label={`${def.name}을 맡을 거점`} value={c?.id} onChange={(e) => { host.value = { ...host.value, [kind]: Number(e.currentTarget.value) }; }}>{hosts.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}{hosts.length === 1 && <small class="muted">{hostText(c!)}</small>}
    {why ? <small class="muted">{why}</small> : <button class="main" onClick={go}>착수</button>}</span>;
}
/** 사이트가 찾는 자재를 가장 많이 가진 다른 거점 */
const richest = (g: GameState, c: Colony, need: Amounts) => { const worth = (x: Colony) => entries(need).reduce((a, [r, v]) => a + Math.min(v, Math.max(0, x.stock[r] - reserveOf(g, x, r))), 0); return g.colonies.filter((x) => !x.abandoned && x.id !== c.id).sort((a, b) => worth(b) - worth(a))[0]; };
/** 새 개척선의 화물과 인구 구성, 탐사선의 목적지 (3.5) */
function Choices({ g, m }: { g: GameState; m: Mega }) {
  state();
  if (m.kind !== 'ark' && m.kind !== 'probe') return null;
  const locked = m.kind === 'ark' ? m.step > 5 || m.crowd !== undefined : false, c = colonyOf(g, m.host), list = targetsFor(g, m.kind), set = (x: Partial<Mega>) => act((s) => { Object.assign(s.megas.find((q) => q.id === m.id)!, x); });
  const load = (x: Partial<NonNullable<Mega['load']>>) => { const next = { size: 0, asleep: false, ...m.load, ...x }; if (next.asleep && !m.load?.asleep) dialog.value = { title: '동면 인원을 태움', ok: '태우기로 함', lines: ['다시 깨어 있는 모습을 보지 못하고 떠나보냅니다.', '출항하면 정당성 −12, 사기 −12가 붙고 10년에 걸쳐 회복됩니다.'], action: () => { set({ load: next }); } }; else set({ load: next }); };
  return <div class="picks"><Row name="목적지">{locked ? <b>{starName(g, m.star!)}</b> : <select aria-label="목적지" value={m.star ?? ''} onChange={(e) => set({ star: e.currentTarget.value || undefined })}><option value="">고르기</option>{list.map((id) => <option key={id} value={id}>{starName(g, id)}{id === 'earth' ? '' : ` (${g.stars.find((s) => s.id === id)!.ly}광년)`}</option>)}</select>}</Row>
    {m.kind === 'ark' && <><Row name="화물 구성"><span class="choices">{MEGA.ark.sizes.map((s, i) => <button key={s.name} disabled={locked} class={m.load && m.load.size === i ? 'on' : ''} onClick={() => load({ size: i })}>{s.name} <small>{num(s.units * 100)}명, 화물 ×{s.k}</small></button>)}</span></Row>
      <Row name="인구 구성"><span class="choices"><button disabled={locked} class={m.load && !m.load.asleep ? 'on' : ''} onClick={() => load({ asleep: false })}>깨어 있는 인원 <small>{num(c.people * 100)}명 있음</small></button><button disabled={locked} class={m.load?.asleep ? 'on' : ''} onClick={() => load({ asleep: true })}>동면 인원 <small>{num(sleepersOf(c))}명 있음</small></button></span></Row>
      {m.load?.asleep && <p class="bad">출항하면 정당성 −12, 사기 −12. 달마다 0.1씩 회복해 10년 뒤 사라집니다.</p>}</>}
    {m.kind === 'ark' && list.length === 1 && !locked && <p class="muted">다른 별을 고르려면 망원경 추정치나 탐사선 자료가 있어야 합니다. 지구로는 언제든 돌아갈 수 있습니다.</p>}</div>;
}
/** 진행 중인 거대 미션 하나: 단계, 건설 사이트의 자재, 고를 것 */
function Going({ g, m }: { g: GameState; m: Mega }) {
  state();
  const def = megaDef(m.kind), x = megaMission(g, m)!, stages = [MEGA.prep, ...def.stages], now = stages[m.step], c = colonyOf(g, m.host), need = siteNeed(g, m), days = missionDays(g, x), wait = waiting(g, m), why = wait ? [...new Set([...stageMissing(g, x), ...x.missing])] : [], other = nearest(c.bodyId, c.id);
  const send = () => { openTransport(richest(g, c, siteNeed(g, m)).id, c.id); haul.value = { ...haul.value!, cargo: emptyCargo(), order: { ...oneOrder(), mode: 'fill', times: 0, site: m.id }, round: true }; };
  const quit = () => { dialog.value = { title: `${megaName(g, m)} 중단`, ok: '중단', lines: ['끝낸 단계는 모두 사라집니다.', `사이트의 자재는 ${c.name}으로 돌아갑니다. 진행 중인 단계의 자재는 진행한 만큼 덜 돌려받습니다.`], action: () => { if (act((s) => cancelMega(s, m.id))) cue('cancel'); } }; };
  return <section class="card mega"><h3>{def.icon} {megaName(g, m)} <small class="muted">{hostText(c)}</small></h3>
    <Tip body={() => <StageTip g={g} m={m} kind={m.kind} body={m.body} />}><div class="stages">{stages.map((_, i) => <span key={i} class={i < m.step ? 'done' : i === m.step ? 'now' : ''}><i style={i === m.step ? { width: `${x.progress * 100}%` } : undefined} /><b>{i || '준비'}</b></span>)}</div></Tip>
    <Row name={`지금 단계: ${now.name}`}>{wait ? <span class="warn">사이트 {pct(siteShare(g, m))}</span> : `${x.status === 'paused' ? '중지, ' : ''}${Math.floor(x.progress * 100)}%, ${span(days * (1 - x.progress))} 남음`}</Row>
    <InvestButtons value={x.invest} days={(n) => days * (x.invest / n) ** RULES.construction.investPower} onPick={(n) => act((s) => setInvest(s, x.id, n))} />
    {wait && entries(need).length > 0 && <table class="site-stock"><thead><tr><th>자재</th><th class="n">사이트 / 필요</th><th class="n">{c.name} 비축</th></tr></thead><tbody>{entries(need).map(([r, v]) => { const have = m.stock[r] ?? 0; return <tr key={r}><td>{resource[r].icon} {resource[r].name}</td><td class="n"><b class={have < v - 0.5 ? 'warn' : 'pos'}>{num(have)}</b> / {num(v)}</td><td class="n">{num(c.stock[r])}{reserveOf(g, c, r) > 0 && <small class="muted"> 보호량 {num(reserveOf(g, c, r))}</small>}</td></tr>; })}</tbody></table>}
    {why.length > 0 && <p class="warn">기다리는 것: {why.join(', ')}</p>}
    <Choices g={g} m={m} />
    <div class="buttons"><button class={m.fill ? 'on' : ''} title="맡은 거점의 비축에서 보호량을 남기고 저절로 옮깁니다" onClick={() => act((s) => { const q = s.megas.find((y) => y.id === m.id)!; q.fill = !q.fill; })}>거점 비축에서 채우기: {m.fill ? '켬' : '끔'}</button>
      {other && <button title="마지막 단계까지, 사이트에 모자란 자재를 되풀이해 보냅니다" onClick={send}>다른 거점에서 보내기</button>}{x.status !== 'waiting' && <button onClick={() => act((s) => pauseMission(s, x.id))}>{x.status === 'paused' ? '다시 시작' : '일시 중지'}</button>}{m.colony === undefined && <button class="danger" onClick={quit}>중단</button>}</div></section>;
}
function Megas() {
  const g = state(), going = g.megas.filter((m) => !isDone(m));
  return <>{going.length > 0 && <div class="cards wide">{going.map((m) => <Going key={m.id} g={g} m={m} />)}</div>}
    <table class="megas"><thead><tr><th>거대 미션</th><th>효과</th><th>필요한 기술</th><th>단계</th><th>지지율</th><th>완성</th><th>착수</th></tr></thead><tbody>{MEGA.list.map((d) => {
      const techs = megaTechs(d.id), got = techs.filter((t) => has(g, t.id)).length, mine = g.megas.filter((m) => m.kind === d.id), made = mine.filter(isDone), c = hostsFor(g, d.id)[0], body = c?.bodyId ?? g.bodyId, now = mine.find((m) => !isDone(m));
      return <tr key={d.id}><td><b>{d.icon} {d.name}</b></td><td class="muted text">{d.text}</td><td><Calc title="필요한 기술" rows={techs.map((t) => [t.name, has(g, t.id) ? <span class="pos">마침</span> : <span class="bad">{t.stage}단계</span>])}><b class={got < techs.length ? 'warn' : 'pos'}>{got}</b> / {techs.length}</Calc></td>
        <td><Tip class="calc" body={() => <StageTip g={g} kind={d.id} body={body} />}>{d.stages.length}단계, {(d.stages.reduce((a, s) => a + s.months, MEGA.prep.months) / 12).toFixed(1)}년</Tip></td><td><Support g={g} kind={d.id} /></td>
        <td>{made.length ? d.many ? `${made.length}` : <span class="pos">완성</span> : '-'}</td><td>{now ? <small class="warn">진행 중 ({now.step}/{d.stages.length})</small> : !d.many && made.length && d.id !== 'elevator' ? <small class="muted">하나만 지음</small> : <Start g={g} kind={d.id} />}</td></tr>; })}</tbody></table></>;
}

// ───────────────────────── 에너지 전송과 스웜
const endName = (g: GameState, id: number | null) => (id === null ? '☀ 다이슨 스웜' : hostText(colonyOf(g, id)));
function Efficiency({ g, from, to, value }: { g: GameState; from: number | null; to: number; value: number }) {
  const d = beamDistance(g, from, to), a = from === null ? 3 : linkTier(colonyOf(g, from)), b = linkTier(colonyOf(g, to)), t = Math.min(a, b), fall = RULES.beam.perAu[t - 1];
  return <Calc title="전송 효율" rows={[['보내는 쪽 티어', from === null ? '스웜 (T3로 봄)' : `T${a}`], ['받는 쪽 티어', `T${b}`], [`T${t} 기본 효율`, pct(RULES.beam.base[t - 1] ?? 0)], ['거리', d ? `${d.toFixed(2)} AU` : '같은 천체계'], ...(d && fall ? [['거리에 따른 손실', `−${(fall * d * 100).toFixed(1)}%p`] as [string, string]] : [])]} total={pct(value)} note="거리는 매년 1월 1일에 다시 잽니다. 손실은 보내는 거점의 폐열이 됩니다.">{pct(value)}</Calc>;
}
function BeamRow({ g, b }: { g: GameState; b: Beam }) {
  state();
  const most = beamMost(g, b.from, b.to, b), set = (n: number) => act((s) => setBeam(s, b.id, n)), sent = b.from === null ? b.sent : reportOf(colonyOf(g, b.from)).beamOut && b.sent;
  return <tr><td>{endName(g, b.from)}</td><td>{endName(g, b.to)}</td><td class="actions"><button title="전송을 없앱니다" onClick={() => set(0)}>0</button><Step label="보낼 에너지" value={b.amount} min={1} max={Math.max(1, most)} onChange={set} /><button onClick={() => set(most)}>모두</button></td><td><Efficiency g={g} from={b.from} to={b.to} value={b.eff} /></td>
    <td class="n">{num(sent)}</td><td class="n pos">{num(b.got)}</td><td>{b.eff <= 0 ? <span class="bad">거리가 너무 멂</span> : sent < b.amount - 0.5 ? <span class="warn">보낼 에너지가 모자람</span> : <span class="muted">보내는 중</span>}</td></tr>;
}
function Beams() {
  const g = state(), links = g.colonies.filter((c) => !c.abandoned && linkTier(c)), { from, to } = pair.value, pick = links.some((c) => c.id === to) ? to : links.find((c) => c.id !== from)?.id ?? null, a = from === null && !g.swarm ? links.find((c) => c.id !== pick)?.id ?? null : from, why = pick === null ? '에너지 전송소가 있는 거점이 없음' : beamProblem(g, a, pick), most = pick === null || why ? 0 : beamMost(g, a, pick);
  const power = swarmPower(g), used = g.beams.reduce((v, b) => v + (b.from === null ? b.amount : 0), 0);
  return <><div class="cards"><section class="card"><h3>☀ 다이슨 스웜</h3><Row name="스웜 구획">{num(g.swarm)}</Row><Row name="매달 모으는 에너지"><Calc title="스웜 에너지" rows={[['구획', num(g.swarm)], ['구획마다', `×${RULES.swarm.energy}`]]} total={num(power)}>{num(power)}</Calc></Row><Row name="보내기로 한 양"><Calc title="보내기로 한 양" rows={g.beams.filter((b) => b.from === null).map((b) => [endName(g, b.to), num(b.amount)])} total={num(used)}><b class={used > power ? 'bad' : ''}>{num(used)}</b></Calc></Row>
      <p class="muted">스웜 공장이 구획을 만들고, 대기 없는 천체의 스웜 발사대가 올립니다. 모은 에너지는 쌓이지 않고 전송으로만 꺼내 씁니다. 다른 천체계로 보내려면 받는 곳의 전송소가 T2 이상이어야 합니다.</p></section>
    <section class="card"><h3>📡 전송소</h3>{links.length ? links.map((c) => <Row key={c.id} name={`${hostText(c)} T${linkTier(c)}`}><Calc title="전송 용량" rows={linkRows(c)} total={`남음 ${num(linkRoom(c) - linkUsed(g, c))}`}><b class={linkUsed(g, c) >= linkRoom(c) ? 'warn' : ''}>{num(linkUsed(g, c))}</b> / {num(linkRoom(c))}</Calc></Row>) : <p class="muted">에너지 전송소를 두 거점에 지으면 에너지를 보낼 수 있습니다.</p>}<p class="muted">보내는 양과 받는 양을 합쳐 용량을 씁니다.</p></section>
    <section class="card"><h3>새 전송</h3><Row name="보내는 곳"><select aria-label="보내는 곳" value={a ?? ''} onChange={(e) => { pair.value = { from: e.currentTarget.value === '' ? null : Number(e.currentTarget.value), to: pick }; }}>{g.swarm > 0 && <option value="">다이슨 스웜</option>}{links.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Row>
      <Row name="받는 곳"><select aria-label="받는 곳" value={pick ?? ''} onChange={(e) => { pair.value = { from: a, to: Number(e.currentTarget.value) }; }}>{links.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Row>
      {pick !== null && !why && <><Row name="효율"><Efficiency g={g} from={a} to={pick} value={beamEfficiency(g, a, pick)} /></Row><Row name="가장 많이 보낼 양"><Calc title="가장 많이 보낼 양" rows={[a === null ? ['스웜의 남은 에너지', num(power - used)] : ['보내는 곳의 남은 전송 용량', num(linkRoom(colonyOf(g, a)) - linkUsed(g, colonyOf(g, a)))], ['받는 곳의 남은 전송 용량', num(linkRoom(colonyOf(g, pick)) - linkUsed(g, colonyOf(g, pick)))]]} total={num(most)} note="둘 가운데 적은 쪽입니다.">{num(most)}</Calc></Row></>}
      <button class="main" disabled={!!why || most < 1} onClick={() => act((s) => orderBeam(s, a, pick!, Math.min(most, 50)))}>{why ?? (most < 1 ? '남은 전송 용량이 없음' : '전송 시작')}</button></section></div>
    {g.beams.length > 0 && <table class="beams"><thead><tr><th>보내는 곳</th><th>받는 곳</th><th>매달 보낼 에너지</th><th>효율</th><th class="n">지난달 보냄</th><th class="n">받음</th><th>상태</th></tr></thead><tbody>{g.beams.map((b) => <BeamRow key={b.id} g={g} b={b} />)}</tbody></table>}</>;
}
/** 스웜 발사대의 발사 미션 (13.16의 작은 창을 타일 정보 안에 둔다) */
const shot = signal({ batch: 99, times: 0 });
export function SwarmPad({ c, f }: { c: Colony; f: Facility }) {
  const g = state(), max = batchOf(f), n = Math.min(shot.value.batch, max), e = swarmEnergy(g, c, f), busy = g.missions.find((m) => m.kind === 'swarm' && m.facilityId === f.id);
  if (busy) return <MissionInfo m={busy} />;
  return <><h4>스웜 발사</h4><StepRow name="한 번에 올릴 구획" value={n} min={1} max={max} note={`최대 ${max}`} onChange={(v) => { shot.value = { ...shot.value, batch: v }; }} /><StepRow name="횟수 (0 = 계속)" value={shot.value.times} max={999} note={shot.value.times ? `${n * shot.value.times}구획` : '계속'} onChange={(v) => { shot.value = { ...shot.value, times: v }; }} />
    <Row name="⚡ 한 번의 에너지"><Calc title="구획 하나의 에너지" rows={e.rows.map(([a, op, v]) => [a, op ? `×${v.toFixed(2)}` : num(v)])} total={num(e.value)}>{num(e.value * n)}</Calc></Row><Row name="🪞 스웜 구획 비축">{num(c.stock.swarm)}</Row>
    <button class="main wide" onClick={() => act((s, k) => orderSwarm(s, k, f.id, n, shot.value.times))}>스웜 발사 시작</button></>;
}

// ───────────────────────── 이웃 항성계
const grade = (fit: number) => GRADES[gradeIndex(fit)][0];
function Fit({ s }: { s: Star }): ComponentChildren {
  if (s.known) return <b>{grade(s.truth.fit)}</b>;
  if (!s.guess) return '-';
  const [a, b] = s.guess.fit.map(grade);
  return a === b ? a : `${a} ~ ${b}`;
}
function Stars() {
  const g = state(), eye = sight(g);
  return <><p class="muted">{eye === 'none' ? '거대 우주 망원경이 관측을 시작하면 이웃 별의 추정치를 얻습니다.' : eye === 'fine' ? '간섭계 정밀도로 관측합니다. 이미 본 별도 다시 볼 수 있습니다.' : '기본 정밀도로 관측합니다. 간섭계를 마치면 더 정확해집니다.'}{g.watch.length > 0 && ` 지금 보는 별: ${starName(g, g.watch[0].star)}, ${Math.ceil(g.watch[0].left / 30)}개월 남음.`}</p>
    <table class="stars"><thead><tr><th>별</th><th>종류</th><th class="n">거리</th><th class="n">밝기 (태양 = 1)</th><th>자료</th><th>알아낸 것</th><th>예상 적합도</th><th>관측</th><th>탐사선</th></tr></thead><tbody>{g.stars.map((s) => {
      const why = watchProblem(g, s), at = g.watch.findIndex((w) => w.star === s.id), p = g.farProbes.find((x) => x.star === s.id);
      return <tr key={s.id}><td><b>{s.name}</b></td><td>{s.cls}</td><td class="n">{s.ly}광년</td><td class="n">{s.light}</td><td>{s.known ? <span class="pos">실제 값</span> : s.guess ? `추정치${s.guess.fine ? ' (간섭계)' : ''}` : <span class="muted">없음</span>}</td>
        <td class="muted text">{s.known ? factsText(s.truth).join(', ') : s.guess ? `${LOOK[s.guess.look]}, ${s.guess.stable ? '안정된 별로 보임' : '불안정한 별로 보임'}, 행성 약 ${s.guess.planets}개${s.guess.giant ? ', 거대행성' : ''}${s.guess.belt ? ', 소행성대' : ''}` : '-'}</td><td><Fit s={s} /></td>
        <td>{at >= 0 ? <button class="on" onClick={() => act((x) => toggleWatch(x, s.id))}>{at ? `${at + 1}번째 (빼기)` : '보는 중 (멈추기)'}</button> : why ? <small class="muted">{s.known || eye === 'none' ? '-' : why}</small> : <button onClick={() => act((x) => toggleWatch(x, s.id))}>관측 ({Math.round(watchDays(s) / 30)}개월)</button>}</td>
        <td>{p ? <Calc title="고속 외우주 탐사선" rows={[['떠난 날', dateText(g, p.sent)], ['예정대로면 자료가 오는 날', dateText(g, expectedDue(p, s))]]} note="15%는 소실되어 자료가 오지 않습니다.">가는 중</Calc> : '-'}</td></tr>; })}</tbody></table>
    {g.arks.length > 0 && <section><h3>떠난 개척선</h3>{g.arks.map((a, i) => <Row key={i} name={dateText(g, a.day)}>{toward(starName(g, a.star))}, {num(MEGA.ark.sizes[a.size].units * 100)}명{a.asleep ? ' (동면)' : ''}</Row>)}</section>}</>;
}
const VIEWS: [Late, string][] = [['megas', '거대 미션'], ['beams', '에너지 전송과 스웜'], ['stars', '이웃 항성계']];
export function MegaTab() {
  rev.value;
  const now = lateTab.value;
  return <div class="page mega-page"><div class="choices">{VIEWS.map(([k, n]) => <button key={k} class={now === k ? 'on' : ''} onClick={() => { lateTab.value = k; }}>{n}</button>)}</div>{now === 'megas' ? <Megas /> : now === 'beams' ? <Beams /> : <Stars />}</div>;
}
/** 진행 요약의 줄 (13.9): 완료한 것과 진행 중인 것을 모두 */
export const megaCount = (g: GameState) => { const going = g.megas.filter((m) => !isDone(m)).length; return going ? `${g.megas.length} (${going} 진행 중)` : g.megas.length; };
export function MegaLines() {
  const g = state();
  if (!g.megas.length && !g.swarm) return <div class="flight"><small>아직 없음</small></div>;
  return <>{[...g.megas].sort((a, b) => Number(isDone(a)) - Number(isDone(b)) || a.id - b.id).map((m) => { const x = megaMission(g, m), d = megaDef(m.kind); return <button class="work mega-line" key={m.id} onClick={() => openLate('megas')}><Tip body={() => <StageTip g={g} m={m} kind={m.kind} body={m.body} />}>{d.icon} {megaName(g, m)}</Tip>
    <small class={x && waiting(g, m) ? 'warn' : ''}>{!x ? '완성' : waiting(g, m) ? `${m.step ? `${m.step}단계` : '준비'} 자재 ${pct(siteShare(g, m))}` : `${m.step ? `${m.step}단계` : '준비'} ${Math.floor(x.progress * 100)}%`}</small>{x && <Bar value={(m.step + x.progress) / (d.stages.length + 1)} kind="good" />}</button>; })}
    {g.swarm > 0 && <button class="work" onClick={() => openLate('beams')}><span>☀ 다이슨 스웜</span><small>{num(g.swarm)}구획</small></button>}</>;
}
/** 완공 사건 창 (3.5의 ★) */
export function SceneDialog() {
  rev.value;
  const g = tab.value && state(), s = g && g.scene;
  if (!s) return null;
  const close = () => act((x) => { x.scene = null; });
  return <div class="shade" onClick={close}><div class="dialog scene" role="dialog" aria-label={s.title} onClick={(e) => e.stopPropagation()}><div class="art"><i>{s.icon}</i></div><h2>{s.title}</h2><p>{s.text}</p><div class="buttons"><button class="main" onClick={close}>확인</button></div></div></div>;
}
