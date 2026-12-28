import type { GameState, LogEntry } from '../sim/types';

/** 어떤 일에 어떤 소리를 내는지 (13.18). 소리를 내는 일은 sound.ts가 한다 */
export type HandSound = 'click' | 'tab' | 'close' | 'deny' | 'step' | 'pause' | 'play' | 'speed' | 'tile';
export type NewsSound = 'land' | 'good' | 'warn' | 'alarm' | 'breakdown' | 'impact' | 'flare';
export type SoundId = HandSound | NewsSound | 'work' | 'demolish' | 'cancel';
/** 한 번의 조작에 여러 소리가 걸리면 앞의 것 하나만 낸다 */
export const RANK: SoundId[] = ['deny', 'demolish', 'work', 'cancel', 'speed', 'tab', 'close', 'play', 'pause', 'tile', 'step', 'click'];
export const HAND = new Set<SoundId>(['click', 'tab', 'close', 'deny', 'step', 'pause', 'play', 'speed', 'tile']);
/** 급한 정도. 재난 3, 주의 2, 나머지 1 */
export const urgency = (id: SoundId) => (id === 'alarm' || id === 'breakdown' || id === 'impact' || id === 'flare' ? 3 : id === 'warn' ? 2 : 1);
/** 알림의 소리. 따로 정한 것이 없으면 좋은 소식이거나 주의다. 'none'은 소리를 아직 정하지 않은 일 */
export const newsSound = (l: LogEntry): NewsSound | null => (l.sound === 'none' ? null : l.sound ?? (l.kind === 'warn' || l.kind === 'bad' ? 'warn' : 'good'));

const WORK = new Set(['build', 'upgrade', 'repair', 'move', 'frame', 'shipbuild', 'refit']), WRECK = new Set(['demolish', 'dismantle', 'scrap']);
/** 시작한 공사들. 앞서 본 것과 견주어 새로 시작한 것을 찾는다 */
export function worksOf(state: GameState): Map<string, 'work' | 'demolish'> {
  const out = new Map<string, 'work' | 'demolish'>();
  for (const m of state.missions) {
    if (m.kind === 'expedition') { for (const x of m.items) if (x.done || x.progress > 0 || x.late) out.set(`${m.id}:${x.tile}`, 'work'); continue; }
    if (m.status === 'waiting') continue;
    if (WORK.has(m.kind)) out.set(String(m.id), 'work'); else if (WRECK.has(m.kind)) out.set(String(m.id), 'demolish');
  }
  return out;
}
/** 지난번에 본 뒤로 생긴 일을 소리로 바꾼다 */
export class Watcher {
  private log = 0; private landed = 0; private works = new Set<string>(); private of: GameState | null = null;
  reset(s: GameState) { this.of = s; this.log = s.log.at(-1)?.id ?? 0; this.landed = s.landed ?? 0; this.works = new Set(worksOf(s).keys()); }
  look(s: GameState): { news: SoundId[]; works: ('work' | 'demolish')[] } {
    if (this.of !== s) { this.reset(s); return { news: [], works: [] }; }
    const now = worksOf(s), works = [...now].filter(([k]) => !this.works.has(k)).map(([, v]) => v), news = s.log.filter((l) => l.id > this.log).map(newsSound).filter((x) => x !== null) as SoundId[];
    if ((s.landed ?? 0) > this.landed) news.push('land');
    this.reset(s);
    return { news, works };
  }
}

const SAME_GAP = 0.5, FAST = 30, FAST_GAP = 4;
/** 알림 소리의 문지기. 한 번에 하나만, 급한 것을 먼저 낸다 */
export class Gate {
  private same = new Map<SoundId, number>(); private last = [-1e9, -1e9, -1e9, -1e9]; private level = 0; private until = 0;
  /** 여럿 가운데 지금 낼 하나. 없으면 null. rate = 재생 배속, length = 소리의 길이(초) */
  pick(list: SoundId[], now: number, rate: number, length: (id: SoundId) => number): SoundId | null {
    const id = list.reduce<SoundId | null>((a, x) => (a && urgency(a) >= urgency(x) ? a : x), null);
    if (!id) return null;
    const u = urgency(id);
    if (now - (this.same.get(id) ?? -1e9) < SAME_GAP) return null;
    if (now < this.until && (u < this.level || u === this.level && u < 3)) return null;
    if (rate >= FAST && u < 3 && this.last.some((t, k) => k >= u && now - t < FAST_GAP)) return null;
    this.same.set(id, now); this.last[u] = now; this.level = u; this.until = now + length(id);
    return id;
  }
}
