import { expect, test } from 'vitest';
import { GLIDE, speedUp } from '../src/ui/glide';

test('화면 이동은 점점 빨라지다가 최대 속도를 지키고, 떼면 멈춘다', () => {
  let v: [number, number] = [0, 0];
  const seen: number[] = [];
  for (let i = 0; i < 100; i++) { v = speedUp(v, [1, 0], 0.016); seen.push(v[0]); }
  expect(seen[0]).toBeLessThan(GLIDE.max * 0.05);
  expect(seen[20]).toBeGreaterThan(seen[5]);
  expect(seen[99]).toBe(GLIDE.max);
  for (let i = 0; i < 20; i++) v = speedUp(v, [0, 0], 0.016);
  expect(v).toEqual([0, 0]);
  for (let i = 0; i < 100; i++) v = speedUp(v, [1, -1], 0.016);
  expect(Math.hypot(...v)).toBeCloseTo(GLIDE.max, 5);
});
