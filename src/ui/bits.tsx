import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { TraceRow } from '../world';
import { resource, entries } from '../sim/data';
import type { Amounts, ResourceId } from '../sim/types';
import { num, traceValue } from './format';

const tip = signal<{ x: number; y: number; body: () => ComponentChildren } | null>(null);
/** 마우스를 올리면 설명이나 계산 과정을 보여 주는 칸 (13.14) */
export function Tip({ body, children, class: cls = '' }: { body: () => ComponentChildren; children: ComponentChildren; class?: string }) {
  const show = (e: MouseEvent) => { tip.value = { x: e.clientX, y: e.clientY, body }; };
  return <span class={`tip ${cls}`} onMouseEnter={show} onMouseMove={show} onMouseLeave={() => { tip.value = null; }}>{children}</span>;
}
export function TipLayer() {
  const ref = useRef<HTMLDivElement>(null), t = tip.value;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !t) return;
    const w = el.offsetWidth, h = el.offsetHeight;
    el.style.left = `${Math.max(6, t.x + 16 + w > innerWidth ? t.x - w - 12 : t.x + 16)}px`;
    el.style.top = `${Math.max(6, Math.min(t.y + 14, innerHeight - h - 8))}px`;
  });
  const body = t?.body();
  return body ? <div class="tooltip" ref={ref}>{body}</div> : null;
}
/** 마우스 자리에 설명을 띄운다. 지도처럼 칸이 요소로 나뉘지 않은 곳에서 쓴다. */
export function showTip(x: number, y: number, body: () => ComponentChildren) { tip.value = { x, y, body }; }
export function hideTip() { tip.value = null; }
export function Trace({ title, rows, total, unit = '%' }: { title: string; rows: TraceRow[]; total: string; unit?: string }) {
  return <div class="trace"><b>{title}</b>{rows.map((r, i) => <div key={i}><span>{r[0]}</span><span>{traceValue(r, unit)}</span></div>)}<div class="sum"><span>결과</span><span>{total}</span></div></div>;
}
/** 한 줄에 자원 하나씩 "비축/필요". 보호량 때문에 쓸 수 없는 몫이 있으면 함께 적는다. */
export function Costs({ cost, stock, keep }: { cost: Amounts; stock: Record<ResourceId, number>; keep: (r: ResourceId) => number }) {
  return <>{entries(cost).filter(([, v]) => v > 0.04).map(([r, v]) => { const short = stock[r] - keep(r) < v - 1e-6; return <Row key={r} name={`${resource[r].icon} ${resource[r].name}`}>
    <b class={short ? 'bad' : ''}>{num(stock[r])}</b>/{num(v)}{short && stock[r] >= v ? <small class="warn"> 보호량 {num(keep(r))}</small> : null}</Row>; })}</>;
}
/** 숫자 조절 단추의 한 번 양: 그냥 1, Shift 10, Ctrl 100, Shift+Ctrl 1,000 */
export const stepSize = (e: MouseEvent) => (e.shiftKey ? 10 : 1) * (e.ctrlKey || e.metaKey ? 100 : 1);
/** [−][값][+]. 범위를 넘으면 가장 가까운 값으로 맞춘다 */
export function Step({ value, min = 0, max = Infinity, onChange, label }: { value: number; min?: number; max?: number; onChange: (n: number) => void; label: string }) {
  // 적는 동안 날짜가 지나 다시 그려져도 글자를 지우지 않는다
  const [text, setText] = useState<string | null>(null);
  const fit = (n: number) => Math.max(min, Math.min(max, Math.round(n))), hint = '클릭 1 · Shift 10 · Ctrl 100 · Shift+Ctrl 1,000';
  return <span class="step"><button aria-label={`${label} 줄이기`} title={hint} disabled={value <= min} onClick={(e) => onChange(fit(value - stepSize(e)))}>−</button>
    <input type="number" min={min} aria-label={label} value={text ?? value} onInput={(e) => setText(e.currentTarget.value)} onBlur={() => setText(null)} onChange={(e) => { const n = fit(Number(e.currentTarget.value) || 0); setText(null); onChange(n); }} />
    <button aria-label={`${label} 늘리기`} title={hint} disabled={value >= max} onClick={(e) => onChange(fit(value + stepSize(e)))}>+</button></span>;
}
/** 숫자 조절 한 줄. 이름, 단추, 덧붙이는 말의 자리를 맞춘다 */
export const StepRow = ({ note, name, ...step }: { name: string; note: ComponentChildren; value: number; min?: number; max?: number; onChange: (n: number) => void }) => <div class="row steps"><span>{name}</span><Step label={name} {...step} /><small class="muted">{note}</small></div>;
/** 계산으로 나온 값. 마우스를 올리면 산출 내역이 나온다 */
export function Calc({ title, rows, total, note, children, class: cls = '' }: { title: string; rows: [ComponentChildren, ComponentChildren][]; total?: ComponentChildren; note?: string; children: ComponentChildren; class?: string }) {
  return <Tip class={`calc ${cls}`} body={() => <div class="trace"><b>{title}</b>{rows.map(([a, b], i) => <div key={i}><span>{a}</span><span>{b}</span></div>)}{total !== undefined && <div class="sum"><span>결과</span><span>{total}</span></div>}{note && <p>{note}</p>}</div>}>{children}</Tip>;
}
export const Row = ({ name, children }: { name: ComponentChildren; children: ComponentChildren }) => <div class="row"><span>{name}</span><span>{children}</span></div>;
export const Bar = ({ value, kind = '' }: { value: number; kind?: string }) => <span class={`bar ${kind}`}><i style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }} /></span>;
