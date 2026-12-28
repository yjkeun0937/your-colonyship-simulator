import { between, clamp, hash32, intBetween, pick, rng, round, weighted, type Rng } from './rng';
import { ATM, DENSITY, STARS, SWARM, type Atmosphere, type BodyType, type StarClass } from './tables';

/** 항성계 생성 (5.1, 5.3). 같은 옵션과 seed는 늘 같은 결과를 만든다 */
export interface SystemOptions {
  seed?: number; preset?: string; star?: StarClass | 'any'; /** 거주 영역 행성 */ hab?: 'any' | 'yes' | 'no'; /** 도움 천체 보장 (3.1) */ help?: boolean;
}
export interface Star { id: string; name: string; cls: StarClass; type: string; mass: number; lum: number; flare: string; metal: number; color: string }
export interface Body {
  id: string; kind: 'planet' | 'moon' | 'asteroid' | 'belt'; name: string; type: BodyType; au: number; atm: Atmosphere;
  gravity: number; /** 지구 반지름 = 1 */ radius: number; temp: number; field: string; /** 물 비율 % */ water: number;
  /** 궤도의 첫 각도 (라디안) */ phase: number;
  parent?: string; /** 위성: 모행성 반지름의 몇 배 거리에 있는지 */ dist?: number;
  /** 거주 영역 행성 */ inHz?: boolean; /** 탄화수소 대기형 위성 */ hydro?: boolean; /** 이름 붙은 대기 이상 */ odd?: 'high' | 'low';
  giant?: '가스 거인' | '얼음 거인'; /** 목성 질량 = 1 */ mj?: number; air?: Record<string, number>;
  range?: [number, number]; swarm?: { density: string; trait: string };
  /** 여기부터는 모든 천체를 만든 뒤에 채운다. 표면이 없으면 cols = 0 */
  cols: number; rows: number; area: number; heat: number; flux: number; seed: number; tide: number;
}
export interface StarSystem { star: Star; bodies: Body[]; /** 거주 영역의 기준 거리 */ hz: number; snow: number; seed: number | string }
type Draft = Omit<Body, 'cols' | 'rows' | 'area' | 'heat' | 'flux' | 'seed' | 'tide' | 'phase'> & { rows?: number; phase?: number };

const STAR_NAMES = ['하랑', '이오란', '벨라린', '나리온', '소렌', '아르케', '타비스', '엘로아', '미하르', '카이로', '루미엔', '세레스', '오리안', '다니엘라', '시온', '라헬'];
const PLANET_NAMES = ['누리', '가람', '한울', '너울', '여울', '아라', '마루', '하늬', '윤슬', '노을', '이랑', '다솜', '보람', '미리내', '가온', '라온', '해솔', '늘봄', '단비', '새벽', '들샘', '소담', '타래', '빛길'];
const MOON_NAMES = ['징검', '받침', '버금', '곁', '길동무', '등불', '반디', '이슬', '서리', '싸라기', '눈꽃', '수정', '조약', '디딤돌', '살얼음', '한톨'];
const BELT_NAMES = ['모래톱', '돌무리', '자갈목'];
const ASTEROID_NAMES = ['무쇠', '숯돌', '조각달', '콩알', '차돌', '몽돌', '검댕', '길쭉이'];

const starLum = (cls: StarClass, m: number) => (cls === 'M' ? 0.23 * m ** 2.3 : m ** 4);
const rockyGravity = (R: number) => R * (0.38 + 0.62 * R); // 지구 1 G, 화성급 0.38 G, 달급 0.15 G 근처
const warmth = (flux: number) => 278 * flux ** 0.25 - 273;
/** 목표 표면적(지구 크기 = 300,000) → 타일 배치 (5.2) */
export function gridForArea(area: number) {
  const ratio = 2.0546 * Math.sqrt(3) / 2;
  const h = Math.max(1, Math.round(Math.sqrt(area / 100 / ratio)));
  return { h, w: Math.round(ratio * h) };
}

// ───────────────────────── 행성 유형을 정하는 순서 (5.3)
export type Zone = 'hot' | 'warm' | 'cool' | 'icy';
type Thick = 'none' | 'thin' | 'thick';
export const escapeSpeed = (b: { gravity: number; radius: number }) => 11.2 * Math.sqrt(b.gravity * b.radius);
/** 대기 유지력. 1 미만이면 대기를 잃는다 */
export function airHold(flux: number, gravity: number, radius: number, erosion: number) {
  const v = escapeSpeed({ gravity, radius });
  return v < 1.8 ? 0 : 0.52 * (v / 5) ** 4 / (flux * erosion);
}
export const zoneOf = (flux: number): Zone => (flux > 1.5 ? 'hot' : flux >= 0.7 ? 'warm' : flux >= 0.137 ? 'cool' : 'icy');
/** 같은 굴림 u를 쓰므로 유지력이 커지면 대기가 얇아지는 일이 없다 */
function thickness(hold: number, u: number, z: Zone): Thick {
  if (z === 'icy') return hold >= 1 && u < 0.8 ? 'thin' : 'none';
  if (hold < 1) return 'none';
  if (hold < 3) return u < 0.7 ? 'thin' : 'none';
  return u < { hot: 0.9, warm: 0.85, cool: 0.6 }[z] ? 'thick' : 'thin';
}
/** 대기 이상까지 넣은 대기 두께. 두께가 실제로 달라졌을 때만 이름을 붙인다 */
function airOf(r: Rng, hold: number, z: Zone): { thick: Thick; odd?: 'high' | 'low' } {
  const u = r(), base = thickness(hold, u, z), roll = r(), side = r(), size = between(r, 2, 3);
  if (roll >= 0.2) return { thick: base };
  const high = side < 0.5, thick = thickness(hold * (high ? size : 0.5), u, z);
  return thick === base ? { thick } : { thick, odd: high ? 'high' : 'low' };
}
/** 5.3의 표에서 먼저 맞는 줄로 유형을 정한다 */
export function typeOf(z: Zone, thick: Thick, temp: number, water: number, active: boolean): { type: BodyType; atm: Atmosphere } {
  const atm: Atmosphere = thick === 'none' ? 'none' : thick === 'thin' ? 'suit' : temp > 50 ? 'hostile' : temp < -25 ? 'suit' : 'mask';
  const type: BodyType = active && (atm === 'none' || atm === 'hostile') ? 'volcanic' : z === 'icy' ? 'frozen' : atm === 'none' ? 'barren'
    : atm === 'hostile' || water < 5 ? 'arid' : temp < -5 || atm === 'suit' ? 'cold' : water >= 80 ? 'ocean' : 'terra';
  return { type, atm };
}
/** 특별한 천체는 일반 유형의 파생형으로 다룬다 (5.3). 첫 개발에서는 비워 두고, 난수도 따로 쓴다 */
interface Variant { base: BodyType; chance: number; when: (b: Body, star: Star) => boolean; change: Partial<Body> }
const VARIANTS: Variant[] = [];

export const isHabitable = (b: { atm: Atmosphere; gravity: number }) => (b.atm === 'breathable' || b.atm === 'mask') && b.gravity <= 1.5;
/** 토착 식생이 있는 천체 (5.7) */
export const hasLife = (b: Body) => b.cols > 0 && (b.atm === 'breathable' || b.atm === 'mask');

interface Maker { out: Draft[]; star: Star; name: (pool: string[]) => string; help: boolean }
export function generateSystem(options: SystemOptions): StarSystem {
  if (options.preset === 'keiron') return keiron();
  const seed = options.seed ?? 0, hab = options.hab ?? 'any', help = !!options.help, r = rng(seed, 'star');
  const roll = weighted(r, (Object.keys(STARS) as StarClass[]).map((k) => [k, STARS[k].rate] as const));
  const cls = options.star && options.star !== 'any' ? options.star : roll, def = STARS[cls];
  const mass = round(between(r, ...def.mass)), lum = round(starLum(cls, mass), 4), flare = weighted(r, def.flare);
  const star: Star = {
    id: 'star', name: pick(r, STAR_NAMES), cls, type: `${cls}${clamp(Math.round((def.mass[1] - mass) / (def.mass[1] - def.mass[0]) * 9), 0, 9)}V`,
    mass, lum, flare, metal: round(between(r, 0.3, 1.6)), color: def.color,
  };
  const hz = Math.sqrt(lum), snow = 2.7 * hz;

  // 궤도 자리: 거주 영역을 기준으로 안팎으로 ×1.5~2.0씩
  const q = rng(seed, 'orbits'), n = intBetween(q, 5, 8), inner = intBetween(q, 1, Math.min(2, n - 4)), lucky = q() < 0.8;
  const wantHz = hab === 'yes' || hab === 'any' && (lucky || help);
  const gap = Math.sqrt(between(q, 1.8, 2)), slots = [hz * (wantHz ? between(q, 0.92, 1.15) : gap)], anchor = slots[0];
  if (!wantHz) slots.unshift(hz / gap);
  while (slots.filter((x) => x < anchor).length < inner) slots.unshift(slots[0] / between(q, 1.5, 2));
  while (slots.length < n) slots.push(slots[slots.length - 1] * between(q, 1.5, 2));
  // 소행성대: 설선에 가장 가까운 자리
  let belt = -1;
  if (q() < 0.7 || help) {
    const outer = slots.filter((x) => x >= snow), free = slots.filter((x) => !(wantHz && x === anchor) && !(outer.length === 1 && x === outer[0]));
    belt = free.reduce((a, b) => (Math.abs(Math.log(a / snow)) <= Math.abs(Math.log(b / snow)) ? a : b));
  }

  const nr = rng(seed, 'names'), used = new Set([star.name]);
  const name = (pool: string[]) => {
    const free = pool.filter((x) => !used.has(x)), x = free.length ? pick(nr, free) : `천체 ${used.size}`;
    used.add(x);
    return x;
  };
  const make: Maker = { out: [], star, name, help: help && hab !== 'no' };
  let giants = 0;
  slots.forEach((au, i) => {
    const b = rng(seed, 'body', i), id = `p${i + 1}`;
    if (au === belt) addBelt(make, b, id, au);
    else if (au >= snow) addGiant(make, b, id, au, giants++);
    else addRocky(make, b, id, au, wantHz && au === anchor);
  });
  if (help) ensureHydro(make, rng(seed, 'help'));
  return finish(star, make.out, hz, snow, seed);
}

/** 고유 방열량 = 면적 ÷ 이 값 × 대기 보정 (9.4) */
export const HEAT_AREA = 1000;
function finish(star: Star, drafts: Draft[], hz: number, snow: number, seed: number | string): StarSystem {
  const bodies = drafts.map((d): Body => {
    const b: Body = { cols: 0, rows: 0, area: 0, heat: 0, tide: 0, ...d, phase: d.phase ?? 2 * Math.PI * rng(seed, 'phase', d.id)(), flux: star.lum / d.au ** 2, seed: hash32(seed, 'surface', d.id) };
    const v = rng(seed, 'variant', d.id);
    for (const x of VARIANTS) if (v() < x.chance && x.base === b.type && x.when(b, star)) { Object.assign(b, x.change); break; }
    if (b.kind === 'belt' || b.type === 'gas') return b;
    const g = b.kind === 'asteroid' ? { h: b.rows, w: gridForArea(1.779 * b.rows * b.rows * 100).w } : gridForArea(300000 * b.radius ** 2);
    b.rows = g.h; b.cols = g.w; b.area = g.w * g.h * 100;
    b.heat = Math.max(0.1, round(b.area / HEAT_AREA * ATM[b.atm].heat, 1));
    return b;
  });
  // 조석 계수: 큰 위성과 항성의 (질량 ÷ 거리³). 지구(달 1 + 태양 0.46) = 1
  for (const b of bodies) {
    if (b.kind !== 'planet' || b.type === 'gas') continue;
    const moons = bodies.filter((m) => m.parent === b.id).reduce((s, m) => s + (m.gravity * m.radius ** 2 / 0.0123) * (60.3 / (m.dist! * b.radius)) ** 3, 0);
    b.tide = round(clamp((moons + Math.min(1, 0.46 * star.mass / b.au ** 3)) / 1.46, 0.05, 2));
  }
  return { star, bodies, hz, snow, seed };
}

function addBelt(make: Maker, r: Rng, id: string, au: number) {
  make.out.push({ id, kind: 'belt', name: make.name(BELT_NAMES), type: 'astS', atm: 'none', gravity: 0, radius: 0, temp: 0, field: '없음', water: 0, au: round(au, 3), range: [round(au * 0.92, 3), round(au * 1.08, 3)] });
  const n = intBetween(r, 2, 4), odds: Record<string, number> = { astC: 50, astS: 30, astM: 20 };
  // 같은 거리에서 서로 40도 이상 떨어지게 놓는다
  let angle = 2 * Math.PI * r();
  const spare = 2 * Math.PI - n * Math.PI * 2 / 9, cuts = Array.from({ length: n }, () => r()), sum = cuts.reduce((a, b) => a + b, 0) + 1e-9;
  for (let k = 0; k < n; k++) {
    const type = weighted(r, Object.entries(odds)) as BodyType;
    odds[type] /= 2;
    addAsteroid(make, r, `${id}a${k + 1}`, make.name(ASTEROID_NAMES), id, au, type, intBetween(r, 5, 8), angle % (2 * Math.PI));
    angle += Math.PI * 2 / 9 + spare * cuts[k] / sum;
  }
}
function addAsteroid(make: Maker, r: Rng, id: string, name: string, parent: string, au: number, type: BodyType, rows: number, phase: number) {
  make.out.push({
    id, kind: 'asteroid', name, parent, au: round(au, 3), type, atm: 'none', rows, gravity: round(between(r, 0.01, 0.04), 3), radius: 0.02 + rows * 0.004, phase,
    temp: Math.round(warmth(make.star.lum / au ** 2)), field: '없음', water: 0, swarm: { density: weighted(r, DENSITY), trait: weighted(r, SWARM[type]) },
  });
}
function addGiant(make: Maker, r: Rng, id: string, au: number, order: number) {
  const { star } = make, gas = r() < (order === 0 ? 0.75 : 0.4), flux = star.lum / au ** 2, teq = warmth(flux);
  giantBody(make, r, id, make.name(PLANET_NAMES), au, gas, gas ? round(between(r, 0.2, 2.5), 1) : round(between(r, 0.04, 0.08), 3));
  const n = gas ? intBetween(r, 1, 3) : intBetween(r, 0, 1);
  let dist = between(r, 5, 8);
  for (let k = 0; k < n; k++) {
    const io = k === 0 && gas && r() < 0.3;
    const radius = round(io ? between(r, 0.24, 0.32) : between(r, 0.2, 0.48), 3), gravity = round(radius * (io ? 0.63 : between(r, 0.31, 0.37)), 3);
    const air = airOf(r, airHold(flux, gravity, radius, STARS[star.cls].erosion), 'icy'), { type, atm } = typeOf('icy', io ? 'none' : air.thick, teq, 0, io), hydro = atm === 'suit';
    make.out.push({
      id: `${id}m${k + 1}`, kind: 'moon', name: make.name(MOON_NAMES), parent: id, au: round(au, 3), dist: round(dist, 1), radius, type, atm, hydro, odd: io ? undefined : air.odd,
      gravity, temp: Math.round(teq + (io ? 25 : hydro ? 8 : 0)), field: '없음', water: 0,
    });
    dist *= between(r, 1.5, 2);
  }
}
function giantBody(make: Maker, r: Rng, id: string, name: string, au: number, gas: boolean, mj: number) {
  const m = mj * 317.8, radius = round(gas ? 11.2 * mj ** 0.05 : 3.9 * (m / 17) ** 0.3, 1);
  const h2 = gas ? Math.round(between(r, 86, 91)) : Math.round(between(r, 78, 82)), ch4 = gas ? round(between(r, 0.2, 0.6), 1) : round(between(r, 1.5, 3), 1);
  make.out.push({
    id, kind: 'planet', type: 'gas', giant: gas ? '가스 거인' : '얼음 거인', name, au: round(au, 3), mj, radius, atm: 'hostile', water: 0,
    gravity: round(m / radius ** 2), temp: Math.round(warmth(make.star.lum / au ** 2)), field: '강함', air: { 수소: h2, 헬륨: round(100 - h2 - ch4, 1), 메탄: ch4 },
  });
}
function rockyBody(star: Star, r: Rng, au: number, inHz: boolean) {
  const flux = star.lum / au ** 2, teq = warmth(flux), z = zoneOf(flux);
  const radius = round(inHz ? between(r, 0.7, 1.2) : Math.exp(between(r, Math.log(0.4), Math.log(1.45))), 3), gravity = round(rockyGravity(radius) * between(r, 0.93, 1.07));
  const { thick, odd } = airOf(r, airHold(flux, gravity, radius, STARS[star.cls].erosion), z);
  let temp = teq + 5, water = 0;
  if (thick === 'none') temp = teq;
  else if (thick === 'thick') temp = teq + (z === 'hot' ? between(r, 180, 380) : z === 'warm' ? between(r, 12, 45) + (r() < 0.08 ? 80 : 0) : between(r, 25, 60));
  const x = r();
  if (thick !== 'none' && z === 'warm') {
    water = x < 0.15 ? between(r, 0, 4) : x < 0.25 ? between(r, 5, 24) : x < 0.82 ? between(r, 25, 79) : between(r, 80, 95);
    if (thick === 'thin') water = temp < -5 ? Math.min(water, 30) : 0;
  } else if (thick !== 'none' && z === 'cool') water = x < 0.7 ? between(r, 5, 40) : between(r, 0, 4);
  water = Math.round(water); temp = Math.round(temp);
  let { type, atm } = typeOf(z, thick, temp, water, r() < (thick === 'thick' && temp > 50 ? 0.5 : 0.12));
  if (atm === 'hostile' || type === 'volcanic') water = 0;
  if (atm === 'mask' && r() < (type === 'arid' ? 0.1 : type !== 'cold' && water >= 25 ? 0.25 : 0)) atm = 'breathable';
  const roll = r() + (gravity - 0.6) * 0.5, field = roll > 0.75 ? '강함' : roll > 0.45 ? '보통' : roll > 0.2 ? '약함' : '없음';
  return { radius, gravity, type, atm, odd, temp, water, field };
}
function addRocky(make: Maker, r: Rng, id: string, au: number, inHz: boolean) {
  const { star, out } = make, help = make.help && inHz;
  let b = rockyBody(star, r, au, inHz);
  while (help && !isHabitable(b)) b = rockyBody(star, r, au, inHz);
  out.push({ id, kind: 'planet', name: make.name(PLANET_NAMES), au: round(au, 3), inHz, ...b });
  const n = inHz ? (r() < 0.65 || help ? intBetween(r, 1, 2) : 0) : b.gravity > 0.6 && r() < 0.35 ? 1 : 0;
  let dist = between(r, 22, 60);
  for (let k = 0; k < n; k++) {
    const mr = round(between(r, 0.15, 0.3), 3);
    out.push({ id: `${id}m${k + 1}`, kind: 'moon', name: make.name(MOON_NAMES), parent: id, au: round(au, 3), dist: round(dist, 1), radius: mr, gravity: round(rockyGravity(mr)), type: 'barren', atm: 'none', temp: Math.round(warmth(star.lum / au ** 2)), water: 0, field: '없음' });
    dist *= between(r, 1.6, 2.2);
  }
}
/** 도움 천체 보장: 탄화수소 대기형 위성이 없으면 하나 만든다 */
function ensureHydro(make: Maker, r: Rng) {
  if (make.out.some((b) => b.hydro)) return;
  const ice = make.out.filter((b) => b.type === 'frozen'), giant = make.out.find((b) => b.type === 'gas');
  if (ice.length) { const b = ice.reduce((a, x) => (x.gravity * x.radius > a.gravity * a.radius ? x : a)); Object.assign(b, { atm: 'suit', hydro: true, odd: undefined, temp: b.temp + 8 }); }
  else if (giant) {
    const moons = make.out.filter((b) => b.parent === giant.id), radius = round(between(r, 0.38, 0.46), 3);
    make.out.splice(make.out.indexOf(giant) + moons.length + 1, 0, { id: `${giant.id}m${moons.length + 1}`, kind: 'moon', name: make.name(MOON_NAMES), parent: giant.id, au: giant.au, dist: round(Math.max(5, ...moons.map((m) => m.dist!)) * 1.7, 1), radius, gravity: round(radius * 0.34, 3), type: 'frozen', atm: 'suit', hydro: true, temp: giant.temp + 8, field: '없음', water: 0 });
  }
}

/** 케이론 프리셋: 전작의 기준 항성계 (5.1). 비교용이라 큰 문제가 없으면 바꾸지 않는다 */
function keiron(): StarSystem {
  const star: Star = { id: 'star', name: '케이론', cls: 'K', type: 'K1V', mass: 0.8, lum: 0.41, flare: '높음', metal: 1, color: STARS.K.color };
  const r = rng('keiron'), T = (au: number) => Math.round(warmth(star.lum / au ** 2)), make: Maker = { out: [], star, name: () => '', help: false };
  const moon = (id: string, name: string, parent: string, au: number, dist: number, radius: number, gravity: number, x: Partial<Draft>): Draft => ({ id, kind: 'moon', name, parent, au, dist, radius, gravity, type: 'frozen', atm: 'none', temp: T(au), water: 0, field: '없음', ...x });
  make.out.push(
    { id: 'p1', kind: 'planet', name: '불씨', au: 0.24, radius: 0.535, gravity: 0.38, type: 'barren', atm: 'none', temp: T(0.24), water: 0, field: '약함' },
    { id: 'p2', kind: 'planet', name: '새터', au: 0.638, radius: 1, gravity: 1, type: 'terra', atm: 'mask', temp: 21, water: 72, field: '보통', inHz: true },
    moon('p2m1', '디딤', 'p2', 0.638, 42, 0.2, 0.1, { type: 'barren' }),
    { id: 'p3', kind: 'belt', name: '자갈띠', type: 'astS', atm: 'none', gravity: 0, radius: 0, temp: 0, field: '없음', water: 0, au: 1.37, range: [1.26, 1.48] },
  );
  ([['쇠알', 'astM', 5], ['검은콩', 'astC', 6], ['둥근돌', 'astS', 7], ['긴돌', 'astM', 6]] as const).forEach(([name, type, rows], i) => addAsteroid(make, r, `p3a${i + 1}`, name, 'p3', 1.37, type, rows, i * Math.PI / 2 + 0.4));
  giantBody(make, r, 'p4', '미르', 3.2, true, 0.7);
  make.out.push(moon('p4m1', '불티', 'p4', 3.2, 6, 0.29, 0.18, { type: 'volcanic', temp: T(3.2) + 25 }), moon('p4m2', '살얼음', 'p4', 3.2, 10, 0.25, 0.08, {}), moon('p4m3', '안개', 'p4', 3.2, 18, 0.42, 0.14, { atm: 'suit', hydro: true, odd: 'high', temp: T(3.2) + 8 }));
  giantBody(make, r, 'p5', '고요', 7.5, false, 0.05);
  make.out.push(moon('p5m1', '서리', 'p5', 7.5, 9, 0.3, 0.1, {}));
  const hz = Math.sqrt(star.lum);
  return finish(star, make.out, hz, 2.7 * hz, 'keiron');
}
