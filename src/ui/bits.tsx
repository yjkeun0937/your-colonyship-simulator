import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { TraceRow } from '../world/generator.js';
import { resource, entries } from '../sim/data';
import type { Amounts } from '../sim/types';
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
  return t ? <div class="tooltip" ref={ref}>{t.body()}</div> : null;
}
export function hideTip() { tip.value = null; }
export function Trace({ title, rows, total, unit = '%' }: { title: string; rows: TraceRow[]; total: string; unit?: string }) {
  return <div class="trace"><b>{title}</b>{rows.map((r, i) => <div key={i}><span>{r[0]}</span><span>{traceValue(r, unit)}</span></div>)}<div class="sum"><span>결과</span><span>{total}</span></div></div>;
}
export function Cost({ cost, stock }: { cost: Amounts; stock?: Record<string, number> }) {
  return <span class="cost">{entries(cost).filter(([, v]) => v > 0.04).map(([r, v]) =>
    <span key={r} class={stock && stock[r] < v ? 'warn' : ''} title={resource[r].name}>{resource[r].icon} {resource[r].name} {num(v)}</span>)}</span>;
}
export const Row = ({ name, children }: { name: ComponentChildren; children: ComponentChildren }) => <div class="row"><span>{name}</span><span>{children}</span></div>;
export const Bar = ({ value, kind = '' }: { value: number; kind?: string }) => <span class={`bar ${kind}`}><i style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }} /></span>;
