import { signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { notice, pickedTile, rev, screen, state, hasGame, tab } from '../app/store';
import type { LogEntry } from '../sim/types';
import { dateText } from './format';
import { logOpen } from './TopBar';

interface Toast { id: string; kind: string; text: string; tile?: number; until: number }
const toasts = signal<Toast[]>([]);
let seen = 0, current: object | null = null, held = false;
const push = (t: Omit<Toast, 'until'>) => { toasts.value = [...toasts.value, { ...t, until: performance.now() + 5000 }].slice(-5); };
export function Toasts() {
  const version = rev.value, n = notice.value;
  useEffect(() => {
    if (!hasGame()) return;
    const log = state().log;
    if (current !== state()) { current = state(); seen = log.at(-1)?.id ?? 0; return; }
    for (const l of log) if (l.id > seen) push({ id: `l${l.id}`, kind: l.kind, text: l.text, tile: l.tile });
    seen = Math.max(seen, log.at(-1)?.id ?? 0);
  }, [version]);
  useEffect(() => { if (n) push({ id: `n${n.id}`, kind: 'warn', text: n.text }); }, [n]);
  useEffect(() => {
    const t = setInterval(() => { if (!held && toasts.value.some((x) => x.until < performance.now())) toasts.value = toasts.value.filter((x) => x.until >= performance.now()); }, 250);
    return () => clearInterval(t);
  }, []);
  return <div class="toasts" role="status" onMouseEnter={() => { held = true; }} onMouseLeave={() => { held = false; }}>{toasts.value.map((t) =>
    <button key={t.id} class={`toast ${t.kind}`} onClick={() => { if (t.tile !== undefined) { pickedTile.value = t.tile; tab.value = 'map'; } held = false; toasts.value = toasts.value.filter((x) => x.id !== t.id); }}>{t.text}</button>)}</div>;
}
export function LogPanel() {
  rev.value;
  if (!logOpen.value || screen.value !== 'game') return null;
  const go = (l: LogEntry) => { if (l.tile !== undefined) { pickedTile.value = l.tile; tab.value = 'map'; } };
  return <aside class="log"><header><b>지난 알림</b><button onClick={() => { logOpen.value = false; }} aria-label="닫기">✕</button></header>
    {[...state().log].reverse().map((l) => <button key={l.id} class={l.kind} onClick={() => go(l)}><small>{dateText(state(), l.day)}</small>{l.text}</button>)}</aside>;
}
