import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { TraceRow } from '../world/generator.js';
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
export const Row = ({ name, children }: { name: ComponentChildren; children: ComponentChildren }) => <div class="row"><span>{name}</span><span>{children}</span></div>;
export const Bar = ({ value, kind = '' }: { value: number; kind?: string }) => <span class={`bar ${kind}`}><i style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }} /></span>;
