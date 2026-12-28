import { prefs } from './prefs';
import { HAND, RANK, Gate, type SoundId } from './cues';

/** 효과음을 읽고 낸다. 소리가 없는 환경에서는 아무 일도 하지 않는다 */
const FILES = import.meta.glob('../assets/sfx/*.mp3', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const able = typeof window !== 'undefined' && 'AudioContext' in window, clips = new Map<SoundId, AudioBuffer>(), gate = new Gate();
let ctx: AudioContext | null = null, talk: { node: AudioBufferSourceNode; gain: GainNode } | null = null;
/** 한 파일로 묶은 빌드에서는 소리가 주소 안에 글자로 들어 있다 */
async function bytes(url: string) {
  if (!url.startsWith('data:')) return (await fetch(url)).arrayBuffer();
  const raw = atob(url.slice(url.indexOf(',') + 1)), out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out.buffer;
}
export function loadSounds() {
  if (!able) return;
  const reader = new OfflineAudioContext(1, 1, 44100);
  for (const [path, url] of Object.entries(FILES)) void bytes(url).then((b) => reader.decodeAudioData(b)).then((b) => { clips.set(path.split('/').at(-1)!.replace('.mp3', '') as SoundId, b); }).catch(() => { /* 읽지 못한 소리는 내지 않는다 */ });
  document.addEventListener('visibilitychange', () => { if (document.hidden) void ctx?.suspend(); else void ctx?.resume(); });
}
/** 브라우저는 누르거나 친 뒤에만 소리를 허락한다 */
export function wakeSound() { if (!able) return; ctx ??= new AudioContext(); if (ctx.state === 'suspended' && !document.hidden) void ctx.resume(); }
function play(id: SoundId, rate = 1) {
  const p = prefs.value, clip = clips.get(id);
  if (!ctx || !clip || !p.sound || p.volume <= 0 || document.hidden) return null;
  const node = ctx.createBufferSource(), gain = ctx.createGain();
  node.buffer = clip; node.playbackRate.value = rate; gain.gain.value = (p.volume / 100) ** 2 * 1.25;
  node.connect(gain).connect(ctx.destination); node.start();
  return { node, gain };
}

let waiting: { id: SoundId; rate: number } | null = null;
/** 조작의 소리. 한 번의 조작에서 가장 앞서는 하나만 낸다 */
export function cue(id: SoundId, rate = 1) {
  if (!able) return;
  if (!waiting) setTimeout(() => { const x = waiting!; waiting = null; if (!HAND.has(x.id) || prefs.value.hand) play(x.id, x.rate); }, 0);
  if (!waiting || RANK.indexOf(id) < RANK.indexOf(waiting.id)) waiting = { id, rate };
}
/** 게임에서 일어난 일의 소리. 더 급한 소리가 오면 울리던 것을 줄여 끈다 */
export function news(list: SoundId[], speed: number) {
  if (!ctx || !list.length || !prefs.value.sound) return;
  const id = gate.pick(list, ctx.currentTime, speed, (x) => clips.get(x)?.duration ?? 0);
  if (!id) return;
  if (talk) { talk.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.03); talk.node.stop(ctx.currentTime + 0.2); }
  talk = play(id);
}
