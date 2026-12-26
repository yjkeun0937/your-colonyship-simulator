import { expect, test } from 'vitest';
import tiles from '../src/data/tiles.json';
import { calc, generateSurface, generateSystem, isHabitable, isHidden, type Body } from '../src/world';

const N = 400, systems = Array.from({ length: N }, (_, i) => generateSystem({ seed: i }));
const all = systems.flatMap((y) => y.bodies);
const share = (list: unknown[], of: unknown[]) => list.length / of.length;

test('같은 seed는 같은 항성계와 지형을 만든다', () => {
  const a = generateSystem({ seed: 77 }), b = generateSystem({ seed: 77 });
  expect(a).toEqual(b);
  const body = a.bodies.find((x) => x.cols)!;
  expect(generateSurface(body, a.star)).toEqual(generateSurface(b.bodies.find((x) => x.id === body.id)!, b.star));
});
test('행성 유형은 기획 문서의 조건과 점검 계산의 분포를 따른다', () => {
  for (const b of all) {
    if (b.kind === 'belt') continue;
    if (b.type === 'terra' || b.type === 'ocean') { expect(isAirOk(b)).toBe(true); expect(b.water).toBeGreaterThanOrEqual(5); expect(b.temp).toBeGreaterThanOrEqual(-5); }
    if (b.type === 'barren' || b.kind === 'asteroid') expect(b.atm).toBe('none');
    if (b.type === 'frozen') { expect(b.kind).toBe('moon'); expect(b.flux).toBeLessThan(0.14); }
    if (b.type === 'arid') expect(b.water).toBeLessThan(5);
  }
  const live = systems.filter((y) => y.bodies.some((b) => b.kind === 'planet' && b.type !== 'gas' && isHabitable(b)));
  expect(share(live, systems)).toBeGreaterThan(0.49);
  expect(share(live, systems)).toBeLessThan(0.65);
});
const isAirOk = (b: Body) => b.atm === 'mask' || b.atm === 'breathable';
test('도움 천체 보장을 켜면 네 가지 천체가 늘 있다', () => {
  for (let i = 0; i < 120; i++) {
    const { bodies } = generateSystem({ seed: i, help: true }), home = bodies.find((b) => b.inHz)!;
    expect(isHabitable(home)).toBe(true);
    expect(bodies.some((b) => b.parent === home.id)).toBe(true);
    expect(bodies.some((b) => b.kind === 'belt')).toBe(true);
    expect(bodies.some((b) => b.hydro)).toBe(true);
  }
});
test('소행성은 2~4개가 서로 40도 이상 떨어져 있다', () => {
  for (const y of systems.slice(0, 150)) {
    const list = y.bodies.filter((b) => b.kind === 'asteroid');
    if (!list.length) continue;
    expect(list.length).toBeGreaterThanOrEqual(2); expect(list.length).toBeLessThanOrEqual(4);
    for (const a of list) for (const b of list) if (a !== b) expect(Math.abs(Math.atan2(Math.sin(a.phase - b.phase), Math.cos(a.phase - b.phase)))).toBeGreaterThan(40 / 180 * Math.PI - 1e-6);
  }
});
test('모든 유형의 지형이 숫자로 계산되고 특이 지형은 조건을 지킨다', () => {
  const seen = new Set<string>();
  for (const y of systems) for (const b of y.bodies) {
    const key = `${b.type}/${b.atm}`;
    if (!b.cols || seen.has(key)) continue;
    seen.add(key);
    const s = generateSurface(b, y.star);
    for (let i = 0; i < s.N; i++) {
      for (const k of ['solar', 'wind', 'geo', 'tide', 'farm', 'water', 'ore', 'rare', 'volatile', 'carbon', 'fission', 'fusion', 'build', 'radiation']) { const v = calc(s, i, k); if (v !== null) expect(v, `${key} ${k}`).toBeGreaterThanOrEqual(0); }
      if (b.type === 'frozen' && s.feature[i] === 'uranium') throw new Error('빙결 천체에 우라늄');
      if (s.cover[i] === 'lavaSea') { expect(calc(s, i, 'ore')).toBeNull(); expect(s.feature[i]).toBeNull(); }
    }
    if (b.type === 'volcanic') { const n = s.cover.filter((c) => c === 'lavaSea').length / s.N; expect(n).toBeGreaterThan(0.01); expect(n).toBeLessThan(0.155); }
    if (b.kind === 'planet' && s.h >= 22 && b.type !== 'gas') expect(s.land.filter((i) => s.feature[i] === 'uranium' && s.bonus[i] >= 0.35).length).toBeGreaterThanOrEqual(2);
  }
  expect(seen.size).toBeGreaterThanOrEqual(14);
  expect(isHidden('uranium')).toBe(true);
});
test('케이론에는 시험용 위성 넷이 있다', () => {
  const { bodies } = generateSystem({ preset: 'keiron' }), of = (n: string) => bodies.find((b) => b.name === n)!;
  expect([of('불티').type, of('살얼음').type, of('안개').atm, of('안개').odd, of('서리').parent]).toEqual(['volcanic', 'frozen', 'suit', 'high', 'p5']);
});
test('나올 수 있는 지형마다 타일 그림이 있다', () => {
  const missing = new Set<string>();
  for (let i = 0; i < 30; i++) for (const body of systems[i].bodies.filter((b) => b.cols)) {
    const s = generateSurface(body, systems[i].star);
    for (let t = 0; t < s.N; t++) {
      const forms = (tiles.tiles as Record<string, Record<string, unknown>>)[s.water[t] ? s.waterKind[t]! : s.cover[t]!];
      // 용암 바다는 높낮이와 관계없이 그림 하나를 쓴다
      if (!forms || (!s.water[t] && s.cover[t] !== 'lavaSea' && !forms[s.elev[t] * 3 + s.relief[t]])) missing.add(`${s.cover[t]} ${s.waterKind[t]} ${s.elev[t]}${s.relief[t]}`);
    }
  }
  expect([...missing]).toEqual([]);
});
