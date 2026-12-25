import { expect, test } from 'vitest';
import { RESOURCE_IDS } from '../src/sim/data';
import { newGame } from '../src/sim/state';
import { advanceDay } from '../src/sim/tick';
import { autoplay } from './autoplay';

test('같은 시작은 같은 결과가 되고 저장했다 이어도 같다', () => {
  const a = newGame({ seed: 5 }), b = newGame({ seed: 5 });
  for (let i = 0; i < 400; i++) { advanceDay(a); advanceDay(b); }
  expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  const c = JSON.parse(JSON.stringify(a));
  for (let i = 0; i < 400; i++) { advanceDay(a); advanceDay(c); }
  expect(JSON.stringify(c)).toBe(JSON.stringify(a));
});
test('케이론에서 60년을 자동으로 진행하면 거점이 자란다', { timeout: 60000 }, () => {
  const s = autoplay({ preset: 'keiron' }, 60), c = s.colonies.find((x) => x.kind === 'surface')!;
  expect(s.over).toBe(false);
  expect(c.facilities.length).toBeGreaterThanOrEqual(15);
  expect(c.people).toBeGreaterThan(5);
  for (const id of RESOURCE_IDS) { expect(Number.isFinite(c.stock[id])).toBe(true); expect(c.stock[id]).toBeGreaterThanOrEqual(0); }
});
