// 실행: node --test tools/world-generator/
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('./engine.js');

const systems = [];
for (let seed = 1; seed <= 60; seed++) systems.push(E.generateSystem({ seed }));
const surfaces = systems.slice(0, 20).flatMap((sys) => sys.bodies.filter((b) => b.cols).map((b) => E.generateSurface(b, sys.star)));

test('같은 seed는 같은 결과', () => {
  const a = E.generateSystem({ seed: 7 }), b = E.generateSystem({ seed: 7 });
  assert.deepEqual(a, b);
  const body = a.bodies.find((x) => x.cols);
  assert.deepEqual(E.generateSurface(body, a.star), E.generateSurface(body, a.star));
});
test('궤도 자리 5~8개, 간격 1.5~2.0배', () => {
  for (const sys of systems) {
    const o = sys.bodies.filter((b) => !b.parent).map((b) => b.au);
    assert.ok(o.length >= 5 && o.length <= 8);
    for (let i = 1; i < o.length; i++) assert.ok(o[i] / o[i - 1] > 1.48 && o[i] / o[i - 1] < 2.03, `${o[i] / o[i - 1]}`);
  }
});
test('조건 옵션이 지켜짐', () => {
  for (let seed = 1; seed <= 200; seed++) for (const star of ['F', 'G', 'K', 'M']) {
    assert.equal(E.generateSystem({ seed, star, hab: 'yes' }).habitable, true);
    assert.equal(E.generateSystem({ seed, star, hab: 'no' }).habitable, false);
    const s = E.generateSystem({ seed, star, belt: 'yes', slots: 6 });
    assert.equal(s.star.cls, star);
    assert.equal(s.bodies.filter((b) => b.kind === 'belt').length, 1);
    assert.equal(s.bodies.filter((b) => !b.parent).length, 6);
    assert.equal(E.generateSystem({ seed, star, belt: 'no' }).bodies.some((b) => b.kind === 'belt'), false);
  }
});
test('타일 배치가 문서 표와 같음', () => {
  for (const [area, w, h] of [[300000, 73, 41], [85000, 39, 22], [22000, 20, 11]]) assert.deepEqual(E.gridForArea(area), { h, w });
});
test('물 비율, 분류, 특이 지형 규칙', () => {
  for (const s of surfaces) {
    const water = s.water.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(water / s.N - s.body.water / 100) < 0.5 / s.N + 1e-9);
    for (let i = 0; i < s.N; i++) {
      if (s.water[i]) { assert.ok(s.waterKind[i]); assert.ok(!s.feature[i] || s.feature[i] === 'channel'); continue; }
      assert.ok(s.elev[i] >= 0 && s.relief[i] >= 0 && s.cover[i]);
      const f = s.feature[i];
      if (f && f !== 'uranium') assert.ok(E.featureChance(s, f, i) > 0, f);
      if (f && E.FEATURES[f].m) assert.ok(s.bonus[i] >= E.FEATURES[f].lo - 1e-6 && s.bonus[i] <= E.FEATURES[f].hi + 1e-6);
      if (s.body.type === 'frozen') assert.equal(E.calc(s, i, 'fission'), 0);
    }
    if (s.body.kind === 'planet' && s.h >= 22) assert.ok(s.land.filter((i) => s.bonus[i] >= 0.35 - 1e-6 && s.feature[i] === 'uranium').length >= 2);
  }
});
test('효율 값은 유한하고 계산 과정과 일치', () => {
  for (const s of surfaces) for (let i = 0; i < s.N; i += 7) for (const key of Object.keys(E.METRICS)) {
    const t = [], v = E.calc(s, i, key, t);
    if (v === null) continue;
    assert.ok(Number.isFinite(v), `${key} ${v}`);
    if (t.length) assert.ok(Math.abs(t.reduce((a, [, op, x]) => (op === '×' ? a * x : op === '+' ? a + x : x), 0) - v) < 1e-6);
  }
});
test('동서 끝이 이어짐: 이음매의 고도 차가 안쪽과 비슷함', () => {
  // 이음매 양옆의 고도 차를 모든 이웃 열의 평균과 비교
  let seam = 0, inside = 0;
  for (const s of surfaces.filter((x) => x.w > 30)) for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {
    const d = Math.abs(s.level[y * s.w + x] - s.level[y * s.w + (x + 1) % s.w]);
    if (x === s.w - 1) seam += d; else inside += d / (s.w - 1);
  }
  assert.ok(seam / inside < 1.4, `${seam / inside}`);
});
test('케이론 프리셋', () => {
  const k = E.generateSystem({ preset: 'keiron' });
  const saeter = k.bodies.find((b) => b.name === '새터');
  assert.deepEqual([saeter.cols, saeter.rows, saeter.water, saeter.atm], [73, 41, 72, 'mask']);
});
