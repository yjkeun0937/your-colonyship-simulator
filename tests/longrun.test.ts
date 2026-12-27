import { expect, test } from 'vitest';
import { RESOURCE_IDS } from '../src/sim/data';
import { newGame } from '../src/sim/state';
import { advanceDay } from '../src/sim/tick';
import { play } from './player';
import { autoplay } from './autoplay';

test('같은 시작은 같은 결과가 되고 저장했다 이어도 같다', () => {
  const a = newGame({ seed: 5 }), b = newGame({ seed: 5 });
  for (let i = 0; i < 400; i++) { advanceDay(a); advanceDay(b); }
  expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  const c = JSON.parse(JSON.stringify(a));
  for (let i = 0; i < 400; i++) { advanceDay(a); advanceDay(c); }
  expect(JSON.stringify(c)).toBe(JSON.stringify(a));
});
test('케이론에서 60년을 서툴게 진행해도 끝까지 돌고 자원이 어긋나지 않는다', { timeout: 60000 }, () => {
  const s = autoplay({ preset: 'keiron' }, 60), c = s.colonies.find((x) => x.kind === 'surface')!;
  expect(s.over).toBe(false);
  expect(c.facilities.length).toBeGreaterThanOrEqual(15);
  expect(c.people).toBeGreaterThan(0);
  for (const id of RESOURCE_IDS) { expect(Number.isFinite(c.stock[id])).toBe(true); expect(c.stock[id]).toBeGreaterThanOrEqual(0); }
});
// 배로 식량을 올려 보내며 해동하는 보통 솜씨의 진행. 값을 바꿀 때 이 흐름이 막히면 안 된다
test('케이론에서 30년을 제대로 진행하면 사람을 깨우며 거점이 자란다', { timeout: 60000 }, () => {
  const { s, woken } = play({ preset: 'keiron' }, 30, { rush: true }), c = s.colonies.find((x) => x.kind === 'surface')!;
  expect(s.over).toBe(false);
  expect(c.facilities.length).toBeGreaterThanOrEqual(30);
  expect(c.people).toBeGreaterThan(30);
  expect(woken.n).toBeGreaterThan(3000);
});
