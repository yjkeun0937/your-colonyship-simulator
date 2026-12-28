import { expect, test } from 'vitest';
import { Gate, Watcher, newsSound, type SoundId } from '../src/app/cues';
import { facilityDef } from '../src/sim/data';
import { strike } from '../src/sim/events';
import { addLog, foundColony, newGame } from '../src/sim/state';
import { advanceDay } from '../src/sim/tick';
import { emptyCargo, oneOrder, orderTransport } from '../src/sim/transport';
import { surveyAll } from './ground';

const start = () => { const s = surveyAll(newGame({ preset: 'keiron', seed: 7 } as never, undefined, undefined, false, { calm: true })), c = foundColony(s, 0, facilityDef('control').cost, s.bodyId, 'orbit'); for (const k of ['propellant', 'metal', 'polymer', 'parts', 'energy'] as const) c.stock[k] = 900; return { s, c }; };
const files = Object.keys(import.meta.glob('../src/assets/sfx/*.mp3', { query: '?url' })).map((x) => x.split('/').at(-1)!.replace('.mp3', '')).sort();

test('확정한 소리 19개의 파일이 모두 있다', () => {
  const all: Record<SoundId, 0> = { click: 0, tab: 0, close: 0, deny: 0, step: 0, pause: 0, play: 0, speed: 0, tile: 0, land: 0, good: 0, warn: 0, alarm: 0, breakdown: 0, impact: 0, flare: 0, work: 0, demolish: 0, cancel: 0 };
  expect(files).toEqual(Object.keys(all).sort());
});
test('소식은 좋은 소식과 주의로 나뉘고, 정하지 않은 일은 소리가 없다', () => {
  const { s } = start();
  expect((['good', 'info', 'warn', 'bad'] as const).map((k) => newsSound(addLog(s, k, '시험')))).toEqual(['good', 'good', 'warn', 'warn']);
  const l = addLog(s, 'good', '완공'); l.sound = 'none'; expect(newsSound(l)).toBeNull();
});
test('재난은 자기 소리를 낸다', () => {
  const { s, c } = start(), why = { title: '시험', rows: [] };
  strike(s, c, { name: '소행성 충돌', sound: 'impact', why }); expect(newsSound(s.log.at(-1)!)).toBe('impact');
  strike(s, c, { name: '사고', why, then: () => ['손실'] }); expect(newsSound(s.log.at(-1)!)).toBe('breakdown');
  strike(s, c, { name: '사고', why }); expect(newsSound(s.log.at(-1)!)).not.toBe('breakdown');
});
test('화물이 닿으면 도착 소리만 난다', () => {
  const { s, c } = start(), ears = new Watcher(); ears.reset(s);
  expect(orderTransport(s, { from: c.id, to: s.colonies[0].id, cargo: { ...emptyCargo(), goods: { metal: 100 } }, shuttles: 1, order: oneOrder() })).toBeNull();
  const heard: SoundId[] = [];
  for (let i = 0; i < 12; i++) { const n = s.log.length; advanceDay(s); const x = ears.look(s).news; if (s.log.slice(n).some((l) => l.text.includes('모두 도착함'))) heard.push(...x); }
  expect(heard).toEqual(['land']);
});
test('공사와 철거는 시작할 때 한 번 소리를 낸다', () => {
  const { s, c } = start(), ears = new Watcher(); ears.reset(s);
  s.missions.push({ id: s.nextId++, kind: 'build', colonyId: c.id, status: 'waiting', progress: 0 } as never); expect(ears.look(s).works).toEqual([]);
  const m = s.missions.at(-1)!; m.status = 'active'; expect(ears.look(s).works).toEqual(['work']);
  m.status = 'paused'; expect(ears.look(s).works).toEqual([]); m.status = 'active'; expect(ears.look(s).works).toEqual([]);
  s.missions.push({ ...m, id: s.nextId++, kind: 'demolish' } as never); expect(ears.look(s).works).toEqual(['demolish']);
});
test('알림은 한 번에 하나, 급한 것을 먼저 낸다', () => {
  const g = new Gate(), len = () => 1;
  expect(g.pick(['good', 'impact', 'warn'], 0, 1, len)).toBe('impact');
  expect(g.pick(['warn'], 0.6, 1, len)).toBeNull();
  expect(g.pick(['good'], 2, 1, len)).toBe('good');
  expect(g.pick(['warn'], 2.3, 1, len)).toBe('warn');
  expect(g.pick(['warn'], 2.5, 1, () => 0)).toBeNull();
});
test('30배부터는 도착과 소식을 4초에 한 번까지만 내고, 재난은 줄이지 않는다', () => {
  const g = new Gate(), len = () => 0.1;
  expect(g.pick(['good'], 0, 90, len)).toBe('good');
  expect(g.pick(['land'], 2, 90, len)).toBeNull();
  expect(g.pick(['impact'], 2.1, 90, len)).toBe('impact');
  expect(g.pick(['warn'], 7, 90, len)).toBe('warn');
  expect(g.pick(['good'], 9, 90, len)).toBeNull();
  expect(g.pick(['good'], 9, 9, len)).toBe('good');
});
