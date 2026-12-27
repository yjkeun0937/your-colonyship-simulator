import { expect, test } from 'vitest';
import { FACILITIES } from '../src/sim/data';
import { groupOf } from '../src/ui/marks';

test('지을 수 있는 시설과 모듈은 모두 건설 패널의 분류 탭 가운데 하나에 있다', () => {
  expect(FACILITIES.filter((d) => !groupOf(d.category)).map((d) => d.name)).toEqual([]);
});
test('우주에만 짓는 모듈은 우주 거점에서 고를 수 있다', () => {
  expect(FACILITIES.filter((d) => ['space', 'gas'].includes(d.place as string) && !d.unique && !d.mega && !d.space).map((d) => d.name)).toEqual([]);
});
