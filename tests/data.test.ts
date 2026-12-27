import { expect, test } from 'vitest';
import { FACILITIES, RESOURCE_IDS, START, entries, facilityDef, resource } from '../src/sim/data';
import { METRICS } from '../src/world';
import { storageCaps } from '../src/sim/economy';
import { newGame } from '../src/sim/state';
import { shipCells } from '../src/sim/site';

test('시설이 가리키는 자원과 타일 항목이 모두 있다', () => {
  for (const d of FACILITIES) {
    for (const r of [...entries(d.cost), ...entries(d.inputs), ...entries(d.outputs)].map(([k]) => k).concat(d.raw)) expect(RESOURCE_IDS, `${d.name}: ${r}`).toContain(r);
    for (const m of [d.tile, ...Object.values(d.outputTiles ?? {})]) if (m && m !== 'hydro') expect(METRICS, `${d.name}: ${m}`).toHaveProperty(m);
    for (const r of d.raw) expect(d.inputs[r], `${d.name} 원료 ${r}`).toBeGreaterThan(0);
    if (!d.mega) expect(d.days).toBeGreaterThan(0);
  }
});
test('id가 겹치지 않고 시작 시설과 자원이 있다', () => {
  expect(new Set(FACILITIES.map((d) => d.id)).size).toBe(FACILITIES.length);
  for (const [y, v] of Object.entries(START.years)) {
    for (const c of shipCells(y)) if (c.first) expect(facilityDef(c.first)).toBeDefined();
    for (const [r] of entries(v.basic)) expect(resource[r]).toBeDefined();
  }
});
test('시작 자원이 저장 상한 안에 있어 첫 달에 버려지지 않는다', () => {
  for (const y of Object.keys(START.years)) {
  const s = newGame({ preset: 'keiron' }, y), c = s.colonies[0], caps = storageCaps(s, c);
  for (const r of RESOURCE_IDS) expect(c.stock[r], r).toBeLessThanOrEqual(caps[r]);
  }
});
test('광산과 제련소는 모든 티어의 건설 비용이 절반이다', () => {
  expect(facilityDef('mine').cost).toEqual({ metal: 150, parts: 50 });
  expect(facilityDef('mine', 2).cost).toEqual({ metal: 350, parts: 75, precision: 25 });
  expect(facilityDef('smelter').cost).toEqual({ metal: 175, parts: 75 });
  expect(facilityDef('smelter', 3).cost.metal).toBe(600);
});
test('나머지 초반 시설은 1티어만 금속이 싸고 높은 티어의 비용은 그대로다', () => {
  expect(facilityDef('house').cost).toEqual({ metal: 250, polymer: 100 });
  expect(facilityDef('house', 2).cost.metal).toBe(550);
  expect(facilityDef('lab').cost).toEqual({ metal: 500, polymer: 150, precision: 150 });
  expect([1, 2, 3].map((t) => facilityDef('lab', t).research)).toEqual([20, 40, 60]);
  expect(facilityDef('reactor1').cost.metal).toBe(700);
});
test('중합체와 부품은 바닥나도 만드는 공장을 다시 지을 수 있다', () => {
  expect(facilityDef('volatileWell').cost).toEqual({ metal: 300, polymer: 75 });
  expect(facilityDef('polymerPlant').cost).toEqual({ metal: 300, parts: 100 });
  expect(facilityDef('partsFactory').cost).toEqual({ metal: 400, polymer: 150 });
  expect(facilityDef('partsFactory', 2).cost.parts).toBe(150);
});
