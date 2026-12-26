import { signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { colonyById, notice, visitColony, pickedTile, rev, screen, state, hasGame, tab } from '../app/store';
import type { LogEntry, Why } from '../sim/types';
import { dateText } from './format';
import { logOpen } from './TopBar';
import { Tip } from './bits';
import { WhyTip } from './Events';

interface Toast { id: string; kind: string; text: string; tile?: number; colonyId?: number; why?: Why; until: number }
const toasts = signal<Toast[]>([]);
let seen = 0, current: object | null = null, held = false;
const push = (t: Omit<Toast, 'until'>) => { toasts.value = [...toasts.value, { ...t, until: performance.now() + 5000 }].slice(-5); };
/** 알림을 누르면 그 거점의 지도로 간다 */
function visit(x: { tile?: number; colonyId?: number }) {
  const c = x.colonyId === undefined ? undefined : colonyById(x.colonyId);
  if (c) visitColony(c);
  if (x.tile !== undefined) { pickedTile.value = x.tile; tab.value = 'map'; }
}
export function Toasts() {
  const version = rev.value, n = notice.value;
  useEffect(() => {
    if (!hasGame()) return;
    const log = state().log;
    if (current !== state()) { current = state(); seen = log.at(-1)?.id ?? 0; return; }
    for (const l of log) if (l.id > seen) push({ id: `l${l.id}`, kind: l.kind, text: l.text, tile: l.tile, colonyId: l.colonyId, why: l.why });
    seen = Math.max(seen, log.at(-1)?.id ?? 0);
  }, [version]);
  useEffect(() => { if (n) push({ id: `n${n.id}`, kind: 'warn', text: n.text }); }, [n]);
  useEffect(() => {
    const t = setInterval(() => { if (!held && toasts.value.some((x) => x.until < performance.now())) toasts.value = toasts.value.filter((x) => x.until >= performance.now()); }, 250);
    return () => clearInterval(t);
  }, []);
  return <div class="toasts" role="status" onMouseEnter={() => { held = true; }} onMouseLeave={() => { held = false; }}>{toasts.value.map((t) =>
    <button key={t.id} class={`toast ${t.kind}`} onClick={() => { visit(t); held = false; toasts.value = toasts.value.filter((x) => x.id !== t.id); }}>{t.why ? <Tip body={() => <WhyTip why={t.why!} />}>{t.text} <em>왜?</em></Tip> : t.text}</button>)}</div>;
}
const onlyEvents = signal(false);
export function LogPanel() {
  rev.value;
  if (!logOpen.value || screen.value !== 'game') return null;
  const go = (l: LogEntry) => visit(l);
  return <aside class="log"><header><b>지난 알림</b><button onClick={() => { logOpen.value = false; }} aria-label="닫기">✕</button></header>
    <label class="check"><input type="checkbox" checked={onlyEvents.value} onChange={(e) => { onlyEvents.value = e.currentTarget.checked; }} /> 사건만 보기</label>
    {[...state().log].reverse().filter((l) => !onlyEvents.value || l.why).map((l) => <button key={l.id} class={l.kind} onClick={() => go(l)}><small>{dateText(state(), l.day)}</small>{l.why ? <Tip body={() => <WhyTip why={l.why!} />}>{l.text} <em>왜?</em></Tip> : l.text}</button>)}</aside>;
}
