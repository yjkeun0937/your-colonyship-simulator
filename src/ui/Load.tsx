import { signal } from '@preact/signals';
import { START, entries, facilityDef, resource } from '../sim/data';
import { computeMonth } from '../sim/economy';
import { CARGO, HOLDS, KITS, MACHINE, MODULES, PLACES, addKit, countOf, holdGroup, isMachine, kitCost, lackOf, loadTiles, moduleProblem, pour, powerOf, putProblem, recommended, room, supplies, survivalOf, usedRoom, type Load, type LoadCell } from '../sim/departure';
import { shipCells } from '../sim/site';
import { arrivalYear, distanceOf, newGame } from '../sim/state';
import { getWorld } from '../sim/world';
import type { Amounts, ResourceId } from '../sim/types';
import { dialog, launch, notice, refuse, screen } from '../app/store';
import { crew, departure, dropLoad, keepLoad, load, named, rush, secret, setLoad, shipName, trip, world } from '../app/trip';
import { Calc, Step, Tip } from './bits';
import { amounts, num, signed } from './format';
import { CATEGORY } from './marks';
import { GradeText } from './Setup';
import { CELL } from './ShipView';

/** 적재 화면 (13.20). 왼쪽 그림판, 가운데 개척선, 오른쪽 도착 직후 예상 */
type Tool = { kind: 'cell'; type: string } | { kind: 'goods'; id: ResourceId } | null;
export const tool = signal<Tool>(null);
const place = signal<string>('terra'), hover = signal<number | null>(null), split = signal<number | null>(null), kit = signal('mine'), saving = signal(false), nameText = signal('');
let drag: { tile: number; moved: boolean } | null = null, painted = -1;
const say = (text: string) => { notice.value = { id: Date.now(), text }; };
const copy = (): Load => structuredClone(load.value);
const GROUP = { solid: '고체', liquid: '액체', gas: '기체' } as const;
const iconOf = (type: string) => (type === 'drones' ? '🤖' : type === 'androids' ? '🦾' : HOLDS.includes(type) ? { solidHold: '📦', liquidHold: '🛢️', gasHold: '🎈' }[type]! : facilityDef(type).icon);
const nameOf = (type: string) => (isMachine(type) ? MACHINE[type] : HOLDS.includes(type) ? `${GROUP[holdGroup(type) as 'solid']} 구획` : facilityDef(type).space ?? facilityDef(type).name);
const colorOf = (type: string) => (type === 'sleep' ? '#2d6f9f' : isMachine(type) ? '#6a5a86' : HOLDS.includes(type) ? '#7a5f2c' : CATEGORY[facilityDef(type).category]);
function put(tile: number) {
  const t = tool.value, next = copy();
  if (!t) return;
  if (t.kind === 'goods') { if (next[tile] && pour(next[tile], t.id)) setLoad(next); return; }
  if (next[tile]?.type === t.type) return;
  const why = putProblem(departure.value, next, tile, t.type);
  if (why) { refuse(why); return; }
  next[tile] = { type: t.type, ...(HOLDS.includes(t.type) ? { goods: {} } : {}) }; setLoad(next);
}
function clear(tile: number) {
  const next = copy(), c = next[tile];
  if (!c) return;
  if (usedRoom(c.goods)) { c.goods = {}; setLoad(next); return; }
  const why = putProblem(departure.value, next, tile, null);
  if (why) { refuse(why); return; }
  delete next[tile]; setLoad(next);
}
function swap(a: number, b: number) { const next = copy(), x = next[a], y = next[b]; if (y) next[a] = y; else delete next[a]; if (x) next[b] = x; else delete next[b]; setLoad(next); }
const W = 40, H = W * 0.866, R = W / Math.sqrt(3);
const HEX = Array.from({ length: 6 }, (_, i) => { const t = Math.PI / 3 * i - Math.PI / 2; return `${(R * 0.95 * Math.cos(t)).toFixed(2)},${(R * 0.95 * Math.sin(t)).toFixed(2)}`; }).join(' ');
function Hull({ year, whole }: { year: string; whole: boolean }) {
  const cells = shipCells(year), mine = new Set(loadTiles(year)), at = cells.map((c) => ({ x: (c.x + (Math.abs(c.y) % 2 ? 0.5 : 0)) * W, y: c.y * H })), l = load.value, t = tool.value;
  const show = cells.map((c, i) => ({ c, i })).filter(({ c }) => whole || c.kind === 'cargo' || c.kind === 'ext'), xs = show.map(({ i }) => at[i].x), ys = show.map(({ i }) => at[i].y), x0 = Math.min(...xs) - W * 0.7, y0 = Math.min(...ys) - W * 0.7, w = Math.max(...xs) + W * 0.7 - x0, h = Math.max(...ys) + W * 0.7 - y0;
  const fits = (i: number) => mine.has(i) && (!t || t.kind === 'cell' || holdGroup(l[i]?.type ?? 'sleep') === resource[t.id].storage);
  return <svg class={whole ? 'hull small' : 'hull'} viewBox={`${x0} ${y0} ${w} ${h}`} role="img" aria-label={whole ? '개척선 전체' : '화물탑재부'} onMouseLeave={() => { hover.value = null; }} onMouseUp={() => { drag = null; painted = -1; }}>
    {show.map(({ c, i }) => {
      const cell: LoadCell | undefined = mine.has(i) ? l[i] : c.first ? { type: c.first } : undefined, free = mine.has(i) && !cell, goods = entries(cell?.goods ?? {}), fixed = !mine.has(i);
      const text = !cell ? (free ? '빈 칸' : '') : cell.type === 'sleep' ? '사람 10' : isMachine(cell.type) ? `${MACHINE[cell.type]} ${START.load[cell.type]}` : HOLDS.includes(cell.type) ? (goods.length ? goods.map(([, v]) => num(v)).join(' · ') : '비어 있음') : nameOf(cell.type).replace(' 모듈', '');
      if (whole) return <polygon key={i} points={HEX} transform={`translate(${at[i].x} ${at[i].y})`} fill={cell ? colorOf(cell.type) : CELL[c.kind].color} fill-opacity={cell || c.kind !== 'ext' ? 1 : 0.4} stroke="#0b1119" />;
      return <g key={i} data-tile={i} class={`hex ${fixed ? 'fixed' : ''}`} transform={`translate(${at[i].x} ${at[i].y})`} opacity={t && !fits(i) ? 0.35 : 1}
        onMouseDown={(e) => { if (fixed) return; e.preventDefault(); if (e.shiftKey) { clear(i); return; } if (tool.value) { painted = i; put(i); } else drag = { tile: i, moved: false }; }}
        onMouseEnter={(e) => { hover.value = i; if (fixed || !(e.buttons & 1)) return; if (tool.value && painted >= 0 && painted !== i) { painted = i; put(i); } else if (drag && drag.tile !== i) drag.moved = true; }}
        onMouseUp={() => { if (drag && !fixed) { if (drag.moved && drag.tile !== i) swap(drag.tile, i); else if (!drag.moved && l[i] && HOLDS.includes(l[i].type)) split.value = i; } drag = null; painted = -1; }}>
        <polygon points={HEX} fill={cell ? colorOf(cell.type) : c.kind === 'ext' ? 'none' : '#141d27'} fill-opacity={cell ? (HOLDS.includes(cell.type) && !goods.length ? 0.35 : fixed ? 0.35 : 0.85) : 1} stroke={t && fits(i) ? '#7fdcff' : free || cell && HOLDS.includes(cell.type) && !goods.length ? '#ffb35c' : c.kind === 'ext' ? '#2f6f63' : hover.value === i ? '#fff' : '#0b1119'} stroke-width={t && fits(i) ? 2 : 1} stroke-dasharray={free || c.kind === 'ext' || cell && HOLDS.includes(cell.type) && !goods.length ? '3 2' : undefined} />
        <text y={text ? -5 : 1} font-size={goods.length > 1 ? 11 : 15}>{goods.length ? goods.map(([r]) => resource[r].icon).join('') : cell ? iconOf(cell.type) : ''}</text><text y={10} font-size={goods.length > 2 ? 4.6 : 6.2} class="label">{text}</text></g>;
    })}</svg>;
}
const same = (t: Tool) => { const now = tool.value; return !!now && !!t && now.kind === t.kind && (now.kind === 'cell' ? now.type === (t as { type: string }).type : now.id === (t as { id: string }).id); };
function Brush({ t, icon, name, off, note, tip }: { t: NonNullable<Tool>; icon: string; name: string; off?: string | null; note?: string; tip?: string }) {
  return <Tip body={() => <div class="trace"><b>{icon} {name}</b>{tip && <p>{tip}</p>}{off && <p class="warn">{off}</p>}</div>}><button class={`${same(t) ? 'on' : ''} ${off ? 'locked' : ''}`} disabled={!!off && t.kind === 'cell'} onClick={() => { tool.value = same(t) ? null : t; }}><i>{icon}</i>{name}{note && <em>{note}</em>}</button></Tip>;
}
function Palette() {
  const y = departure.value, l = load.value, kits = KITS(place.value), types = [...new Set(['mine', 'solar', 'hydroponics', 'dome', 'smelter', 'volatileWell', 'polymerPlant', 'partsFactory', 'goodsFactory', 'carbonMine', 'precisionFab', 'lab', 'shipyard', 'womb'])];
  const add = (need: Amounts) => { const next = copy(), left = addKit(y, next, need); setLoad(next); if (entries(left).length) refuse(`자리가 모자라 못 담음: ${amounts(left)}`); else say('모자란 자재를 담음'); };
  const kitTip = (name: string, list: string[]) => () => { const need = kitCost(list, place.value), lack = lackOf(y, l, need); return <div class="trace wide"><b>{name}</b>{entries(need).map(([r, v]) => <div key={r}><span>{resource[r].icon} {resource[r].name}</span><span>{num(v)}{lack[r] ? <b class="warn"> ({num(lack[r]!)} 모자람)</b> : ' ✓'}</span></div>)}<p>모자란 만큼만 화물 구획에 담습니다. 실제로는 자원이라 다른 데 써도 됩니다.</p></div>; };
  return <aside class="palette load"><h4>사람과 기계</h4><div class="brushes"><Brush t={{ kind: 'cell', type: 'sleep' }} icon="🧊" name="동면 모듈" tip={`포드 1,000개. ${START.years[y].sleep.join('~')}칸까지 실을 수 있습니다. 동력로와 연료는 실은 포드에 맞춰집니다.`} /><Brush t={{ kind: 'cell', type: 'drones' }} icon="🤖" name="드론" tip={`한 칸에 ${START.load.drones}단위. 보관 상태로 도착하고 칸은 비게 됩니다.`} /><Brush t={{ kind: 'cell', type: 'androids' }} icon="🦾" name="안드로이드" off={y === '2050' ? '2070년부터 실을 수 있음' : null} tip={`한 칸에 ${START.load.androids}단위`} /></div>
    <h4>화물 구획 <small>한 칸 1,000</small></h4><div class="brushes">{HOLDS.map((h) => <Brush key={h} t={{ kind: 'cell', type: h }} icon={iconOf(h)} name={GROUP[holdGroup(h) as 'solid']} tip="칸에 놓은 다음 아래에서 자원을 골라 담으세요. 도착한 뒤에는 새로 지을 수 없습니다." />)}</div>
    {(['solid', 'liquid', 'gas'] as const).map((g) => <div key={g} class={HOLDS.some((h) => holdGroup(h) === g && countOf(l, h)) ? '' : 'dim'}><h4>{GROUP[g]} 구획에 담을 자원</h4><div class="brushes">{CARGO.filter((r) => r.storage === g).map((r) => <Brush key={r.id} t={{ kind: 'goods', id: r.id }} icon={r.icon} name={r.name} note={room(r.id) > 1 ? '500' : undefined} tip={room(r.id) > 1 ? '자리를 두 배로 차지해 한 칸에 500까지 담습니다.' : '한 칸에 1,000까지 담습니다.'} />)}</div></div>)}
    <h4>설치 시설 <small>쉬는 상태로 도착</small></h4><div class="brushes">{MODULES.filter((d) => moduleProblem('2090', d.id) === null).map((d) => <Brush key={d.id} t={{ kind: 'cell', type: d.id }} icon={d.icon} name={nameOf(d.id).replace(' 모듈', '')} off={moduleProblem(y, d.id)} tip={`${d.desc ?? ''}${d.grade === 'human' ? ' 사람을 깨워야 가동합니다.' : ''}`} />)}</div>
    <h4>자재 꾸러미 <small>모자란 만큼 담기</small></h4><div class="buttons">{PLACES.map((p) => <button key={p.id} class={place.value === p.id ? 'on' : ''} title={`건설 보정 ×${p.k}`} onClick={() => { place.value = p.id; }}>{p.name}</button>)}</div>
    <div class="buttons">{kits.map((k) => <Tip key={k.id} body={kitTip(k.name, k.types)}><button onClick={() => add(kitCost(k.types, place.value))}>{k.name}</button></Tip>)}</div>
    <div class="buttons"><select aria-label="시설 자재" value={kit.value} onChange={(e) => { kit.value = e.currentTarget.value; }}>{types.map((t) => <option key={t} value={t}>{facilityDef(t).name}</option>)}</select><Tip body={kitTip(facilityDef(kit.value).name, [kit.value])}><button onClick={() => add(kitCost([kit.value], place.value))}>자재 담기</button></Tip></div></aside>;
}
let seen = { key: '', state: null as ReturnType<typeof newGame> | null };
/** 이대로 도착했을 때의 상태 (항해 이벤트는 빼고) */
function arrival(): ReturnType<typeof newGame> {
  const key = JSON.stringify([world.value, departure.value, load.value, crew.value]);
  if (seen.key !== key || !seen.state) seen = { key, state: newGame(world.value, departure.value, shipName.value, true, {}, { load: load.value, crew: crew.value, probes: false }) };
  return seen.state!;
}
function Forecast() {
  const y = departure.value, l = load.value, s = arrival(), ship = s.colonies[0], r = computeMonth(s, ship), n = countOf(l, 'sleep'), people = n * 1000, rate = survivalOf(y, rush.value), base = START.years[y].survival, { basic, extra, fuel } = supplies(y, l), reactor = ship.facilities.find((f) => f.type.startsWith('reactor'))!, d = facilityDef(reactor.type), k = powerOf(y, n), out = d.outputs.energy! * k, pads = countOf(l, 'shuttlePad'), up = r.after.energy - ship.stock.energy;
  const list = [...new Set([...Object.keys(basic), ...Object.keys(extra)])] as ResourceId[], R = rush.value ? (START.rush as unknown as Record<string, { loss: number; more: number }>)[rush.value] : null;
  return <aside class="side wide"><h3>도착 직후 예상</h3><div class="units"><span><small>🧊 사람</small><b>{n * 10}</b></span><span><small>🤖 드론</small><b>{ship.drones.stored + ship.drones.active}</b></span><span><small>🦾 안드로이드</small><b>{ship.androids.stored + ship.androids.active}</b></span></div>
    <div class="row"><span>동면 인원 / 생존 예상</span><Calc title="생존 예상" rows={[['실은 인원', num(people)], [`${y}년 생존율`, `× ${base * 100}%`], ['출발 상황', `× ${(rate / base).toFixed(2)}`]]} total={`약 ${num(people * rate)}명`} note="포드마다 따로 굴려 실제 인원은 조금 달라집니다. 항해 이벤트(동면 실패)는 넣지 않았습니다.">{num(people)} / 약 <b>{num(people * rate)}</b>명</Calc></div>
    <p class="muted right">{y}년 생존율 {base * 100}% × {rush.value ? '긴급' : '정상'} 출발 {(rate / base).toFixed(2)}</p>
    <div class="row"><span>메인 AI 관리력</span><b>{facilityDef('mainAI').ai}</b></div>
    <div class="row"><span>에너지 (매달 남는 양)</span><Calc title="에너지" rows={[['주 동력로', num(out)], ['포드와 시설이 쓰는 양', `−${num(out - up)}`]]} total={signed(up)}><b class={up < 0 ? 'bad' : ''}>{signed(up)}</b></Calc></div>
    <div class="row"><span>열 (생기는 양 / 방열)</span><b class={r.heatIn > r.radiated ? 'bad' : 'pos'}>{num(r.heatIn)} / {num(r.radiated)}</b></div>
    <div class="row"><span>동력로 연료</span><Calc title="동력로 연료" rows={[[resource[fuel].name, num(basic[fuel]!)], ['매달 쓰는 양', num(d.inputs[fuel]! * k)]]} total={`${(basic[fuel]! / (d.inputs[fuel]! * k) / 12).toFixed(0)}년분`}>{(basic[fuel]! / (d.inputs[fuel]! * k) / 12).toFixed(0)}년분</Calc></div>
    <div class="row"><span>셔틀</span><Calc title="셔틀" rows={[['거점 통제 모듈', '1대'], ['셔틀 격납 모듈 (켠 뒤)', `${pads}대`]]}>{pads ? `1대, 격납을 켜면 ${1 + pads}대` : '1대'}</Calc></div>
    <h3>비축</h3><table class="stocks"><thead><tr><th>자원</th><th>기본 보급</th><th>추가 보급</th><th>총 보급</th></tr></thead><tbody>{list.map((id) => { const a = basic[id] ?? 0, b = extra[id] ?? 0, safe = id === fuel || id === 'propellant' ? a : 0, open = a + b - safe; return <tr key={id}><td>{resource[id].icon} {resource[id].name}</td><td>{num(a)}</td><td class="pos">{b ? `+${num(b)}` : ''}</td><td>{R && open ? <Calc title="긴급 출발의 손상" rows={[['기본 손상', `−${R.loss * 100}%`], ['추가 손상', `${R.more * 100}% 확률로 −20~40%`]]} total={`${num(safe + open * (1 - R.loss) * 0.6)}~${num(safe + open * (1 - R.loss))}`}><b>{num(a + b)}</b></Calc> : <b>{num(a + b)}</b>}</td></tr>; })}</tbody></table>
    <h3>지을 수 있는 것</h3><table class="stocks can"><tbody>{[0, 1].map((i) => <tr key={i}><td>{KITS('terra')[i].name}</td>{PLACES.map((p) => { const K = KITS(p.id)[i], lack = lackOf(y, l, kitCost(K.types, p.id)); return <td key={p.id}><Tip body={() => <div class="trace"><b>{p.name}: {K.name}</b>{entries(lack).map(([r2, v]) => <div key={r2}><span>{resource[r2].name}</span><span>{num(v)} 모자람</span></div>)}<p>모자란 금속은 현지 생산과 개척선 해체로 채울 수 있습니다. 휘발물질이 없는 위성에서는 중합체를 만들 수 없습니다.</p></div>}><span class={entries(lack).length ? 'warn' : 'pos'}>{p.name} {entries(lack).length ? '모자람' : '✓'}</span></Tip></td>; })}</tr>)}</tbody></table>
    <p class="muted">항해에서 생기는 일은 넣지 않은 값입니다.</p></aside>;
}
/** 구획 하나에 자원을 나눠 담는 작은 창 */
function Split() {
  const i = split.value, c = i === null ? null : load.value[i];
  if (i === null || !c || !HOLDS.includes(c.type)) return null;
  const close = () => { split.value = null; }, used = usedRoom(c.goods);
  return <div class="shade" onClick={close}><div class="dialog" role="dialog" aria-label="구획에 담기" onClick={(e) => e.stopPropagation()}><h2>{iconOf(c.type)} {nameOf(c.type)} <small class="muted">{num(used)} / 1,000</small></h2>
    {CARGO.filter((r) => r.storage === holdGroup(c.type)).map((r) => { const v = c.goods?.[r.id] ?? 0, max = v + Math.floor((START.load.hold - used) / room(r.id)); return <div class="row steps" key={r.id}><span>{r.icon} {r.name}</span><Step label={r.name} value={v} max={max} onChange={(n) => { const next = copy(), goods = { ...next[i].goods, [r.id]: n }; if (!n) delete goods[r.id]; next[i].goods = goods; setLoad(next); }} /><small class="muted">{room(r.id) > 1 ? '자리 ×2' : ''}</small></div>; })}
    <div class="buttons"><button class="main" onClick={close}>닫기</button></div></div></div>;
}
function Saves() {
  if (!saving.value) return null;
  const mine = named.value.filter((x) => x.year === departure.value), close = () => { saving.value = false; };
  return <div class="shade" onClick={close}><div class="dialog" role="dialog" aria-label="내 적재" onClick={(e) => e.stopPropagation()}><h2>내 적재 <small class="muted">{departure.value}년</small></h2>
    {mine.map((n) => <div class="row" key={n.name}><span>{n.name}</span><span class="buttons"><button onClick={() => { setLoad(structuredClone(n.load)); close(); }}>불러오기</button><button onClick={() => dropLoad(n)}>지우기</button></span></div>)}{!mine.length && <p class="muted">이 출발 연도로 저장한 적재가 없습니다.</p>}
    <div class="buttons"><input maxLength={16} placeholder="이름" aria-label="적재 이름" value={nameText.value} onInput={(e) => { nameText.value = e.currentTarget.value; }} /><button disabled={!nameText.value.trim()} onClick={() => { keepLoad(nameText.value.trim()); nameText.value = ''; }}>지금 적재 저장</button><button class="main" onClick={close}>닫기</button></div></div></div>;
}
export function LoadScreen() {
  const y = departure.value, l = load.value, tiles = loadTiles(y), cells = Object.values(l), empty = tiles.length - cells.length, holds = cells.filter((c) => HOLDS.includes(c.type)), void0 = holds.filter((c) => !usedRoom(c.goods)).length, half = holds.filter((c) => usedRoom(c.goods) && usedRoom(c.goods) < 1000).length, machines = cells.filter((c) => isMachine(c.type)).length, sleep = countOf(l, 'sleep'), [lo, hi] = START.years[y].sleep;
  const s = arrival(), r = computeMonth(s, s.colonies[0]), checks = [empty && `빈 칸 ${empty}`, void0 && `빈 구획 ${void0}`, half && `덜 찬 구획 ${half}`, r.heatIn > r.radiated && '열이 쌓임', !countOf(l, 'drones') && '드론 없음'].filter(Boolean) as string[], wipe = () => { const next: Load = {}; tiles.filter((i) => l[i]?.type === 'sleep').slice(0, Math.max(lo, 0)).forEach((i) => { next[i] = { type: 'sleep' }; }); setLoad(next); };
  const over = hover.value, c = over === null ? null : l[over];
  return <main class="site"><header><h2>개척선 적재</h2><b>{shipName.value}</b><span class="muted">{y}년 출발 · {secret.value === 'open' ? `${getWorld(world.value).system.star.name} 항성계` : '비공개 항성계'} {distanceOf(world.value).toFixed(1)}광년 · {arrivalYear(world.value, y)}년 도착</span><span class="end"><GradeText /></span></header>
    <div class="maptab"><Palette /><div class="loading"><div class="sum"><b>배분 칸 {cells.length} / {tiles.length}</b>{empty > 0 && <span class="warn">{empty}칸 비어 있음</span>}<span>동면 <b>{sleep}</b> <small>({lo}~{hi}칸)</small> · 화물 <b>{holds.length}</b> · 기계 <b>{machines}</b> · 시설 <b>{cells.length - sleep - holds.length - machines}</b></span></div>
      <Hull year={y} whole /><Hull year={y} whole={false} />
      <p class="muted">{c ? `${nameOf(c.type)}${c.goods && usedRoom(c.goods) ? `: ${amounts(c.goods)}` : ''}${HOLDS.includes(c.type) ? ' · 누르면 나눠 담기' : ''}` : '고르고 클릭하거나 끌어 놓기 · 고르지 않고 끌면 자리 바꾸기 · Shift+클릭 비우기 · Esc 고른 것 놓기'}</p></div><Forecast /></div>
    <footer class="launch"><button onClick={() => { tool.value = null; screen.value = 'setup'; }}>← 새 게임 설정</button><button onClick={() => setLoad(recommended(y))}>추천 적재</button><button onClick={wipe}>비우기</button><button onClick={() => { saving.value = true; }}>내 적재</button>{checks.length > 0 && <span>확인할 것 <b class="warn">{checks.join(' · ')}</b></span>}
      <button class="main go" onClick={() => { dialog.value = { title: '출발할까요?', lines: [`${shipName.value}이 ${num(sleep * 1000)}명을 싣고 떠납니다. 떠난 뒤에는 짐을 바꿀 수 없습니다.`, ...(checks.length ? [`확인할 것: ${checks.join(', ')}`] : [])], ok: '출발', good: true, action: () => { tool.value = null; launch(trip()); } }; }}>출발</button></footer><Split /><Saves /></main>;
}
/** Esc: 고른 것 놓기, 창 닫기. 할 일이 없으면 false */
export function escLoad(): boolean { if (split.value !== null) split.value = null; else if (saving.value) saving.value = false; else if (tool.value) tool.value = null; else return false; return true; }
