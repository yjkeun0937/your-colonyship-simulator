// 항성계·지형 생성 엔진 (화면과 분리된 순수 계산).
// 규칙은 "우주정착2.0_기획문서" 5장과 7.6을 따른다. 같은 옵션과 seed는 늘 같은 결과를 만든다.
// 문서에 수치가 없는 값은 이 파일 위쪽 표에 모아 두었다(가안).
(function (root) {
'use strict';

// ───────────────────────── 난수: seed·용도·번호마다 독립된 난수열
function hash32(...parts) {
  const s = parts.join('\u0001');
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (a ^ b) >>> 0;
}
function rng(...parts) {
  let a = hash32(...parts);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const between = (r, a, b) => a + (b - a) * r();
const intBetween = (r, a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function normal(r) {
  return Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
}
/** 로그정규 보너스(5.8): 상한을 넘으면 다시 뽑고, 하한 미만이면 null(특이 지형을 만들지 않음) */
function drawBonus(r, d) {
  let x;
  do x = d.m * Math.exp(d.s * normal(r)); while (x > d.hi);
  return x < d.lo ? null : x;
}

// ───────────────────────── 표
const ELEV = ['저고도', '중고도', '고고도'];
const RELIEF = ['평탄', '완만', '험준'];
const RAIN = ['희소', '평균', '과다'];
const TERRAIN = [['평원', '구릉', '협곡'], ['고원', '산지', '단애'], ['고산 대지', '능선', '산맥']];
const ATM = {
  breathable: { name: '호흡 가능', build: 1, wind: 1, heat: 1 },
  mask: { name: '마스크', build: 1.1, wind: 1, heat: 1 },
  suit: { name: '압력복', build: 1.3, wind: 0.4, heat: 0.7 },
  hostile: { name: '공격적', build: 1.5, wind: 1.5, heat: 0.6 },
  none: { name: '대기 없음', build: 1.3, wind: 0, heat: 0.3 },
};
// 지표 피복: farm = 농업 계수, water = 물 계수, adj = 타일 이름에 붙는 말
const COVER = {
  desert: { name: '사막', adj: '사막', rough: '암석 사막', farm: 0.15 },
  grass: { name: '초원·온대림', adj: '초원', rough: '암반', farm: 1.25 },
  jungle: { name: '우림', adj: '우림', rough: '암벽 계곡림', farm: 0.95 },
  steppe: { name: '건조 스텝', adj: '스텝', rough: '암석 황무지', farm: 0.45 },
  forest: { name: '중고도 삼림', adj: '삼림', rough: '암벽 삼림', farm: 0.9 },
  cloud: { name: '운무림', adj: '운무림', rough: '암벽 운무림', farm: 0.7 },
  barrenHigh: { name: '고산 황무지', adj: '황무지', farm: 0.05 },
  tundra: { name: '툰드라', adj: '툰드라', farm: 0.15 },
  ice: { name: '만년설·빙하', adj: '만년설', farm: 0 },
  regolith: { name: '레골리스', adj: '레골리스', farm: 0 },
  rock: { name: '암반', adj: '암반', farm: 0 },
  icefield: { name: '빙원', adj: '빙원', farm: 0 },
  icecliff: { name: '얼음 절벽', adj: '얼음', farm: 0 },
  icecrack: { name: '균열 빙원', adj: '균열 빙원', farm: 0 },
  lava: { name: '용암 평원', adj: '용암', farm: 0 },
  basalt: { name: '현무암', adj: '현무암', farm: 0 },
  ash: { name: '화산재', adj: '화산재', farm: 0 },
};
const COVER_TABLE = [['desert', 'grass', 'jungle'], ['steppe', 'forest', 'cloud'], ['barrenHigh', 'tundra', 'ice']];
const WATERS = { lake: '호수', near: '근해', deep: '원양' };

// 행성 유형: 고도·기복·강수량 구간의 누적 비율, 기초 자원(5.9 표의 단계를 숫자로 바꾼 가안)
const LV = { none: 0, trace: 0.03, low: 0.4, mid: 0.7, base: 1, high: 1.5, vhigh: 2.5 };
const TYPES = {
  terra: { name: '지구형', elev: [0.45, 0.8], rel: [0.45, 0.8], rain: [0.3, 0.75], farm: 1, water: 1, ore: LV.base, rare: 0.1, vol: LV.base, solar: 1 },
  ocean: { name: '해양', elev: [0.55, 0.87], rel: [0.4, 0.8], rain: [0.05, 0.4], farm: 0.8, water: 1.2, ore: LV.low, rare: 0.1, vol: LV.base, solar: 0.85 },
  arid: { name: '건조 행성', elev: [0.4, 0.78], rel: [0.5, 0.82], rain: [0.88, 0.985], farm: 0.8, water: 0, ore: LV.base, rare: 0, vol: LV.low, solar: 1.1 },
  cold: { name: '한랭 행성', elev: [0.45, 0.8], rel: [0.45, 0.78], rain: [0.35, 0.8], farm: 0.8, water: 1.2, ore: LV.base, rare: 0.1, vol: LV.low, solar: 0.95 },
  barren: { name: '불모', elev: [0.45, 0.8], rel: [0.4, 0.75], farm: 0, water: 0, ore: LV.base, rare: 0, vol: LV.trace, solar: 1.2, fusion: LV.base },
  frozen: { name: '빙결', elev: [0.5, 0.85], rel: [0.5, 0.82], farm: 0, water: LV.high, ore: LV.low, rare: 0, vol: LV.low, solar: 1, fusion: LV.low },
  volcanic: { name: '화산', elev: [0.4, 0.72], rel: [0.35, 0.7], farm: 0, water: 0.2, ore: LV.high, rare: 0.7, vol: LV.low, solar: 1, fusion: LV.mid },
  gas: { name: '가스 행성' },
  astC: { name: 'C형(탄소질) 소행성', elev: [0.4, 0.75], rel: [0.3, 0.7], farm: 0, water: LV.mid, ore: LV.low, rare: LV.low, vol: LV.mid, carbon: LV.high, fission: LV.low, solar: 1.2, fusion: LV.mid },
  astM: { name: 'M형(금속질) 소행성', elev: [0.4, 0.75], rel: [0.3, 0.7], farm: 0, water: LV.low, ore: LV.high, rare: LV.high, vol: LV.low, carbon: LV.low, fission: LV.mid, solar: 1.2, fusion: LV.mid },
  astS: { name: 'S형(규산염) 소행성', elev: [0.4, 0.75], rel: [0.3, 0.7], farm: 0, water: LV.low, ore: LV.base, rare: LV.mid, vol: LV.low, carbon: LV.low, fission: LV.low, solar: 1.2, fusion: LV.mid },
};
const ORE_TERRAIN = [[0.8, 1.05, 1.25], [0.85, 1.2, 1.15], [0.8, 1, 1.35]];
const BUILD_TERRAIN = [[1, 1.1, 1.5], [1.05, 1.25, 1.6], [1.2, 1.35, 1.9]];

// 특이 지형: 보너스 분포(중앙값 m, 퍼짐 s, 하한, 상한). 우라늄 광맥 말고는 모두 가안
const F = (name, where, m, s, lo, hi, main, note, research) => ({ name, where, m, s, lo, hi, main, note, research });
const FEATURES = {
  uranium: F('우라늄 광맥', '지하', 0.3, 0.8, 0.1, 2, '분열 연료', '분열 연료를 얻는 유일한 지형'),
  impactC: F('C형 소행성 추락지', '표면', 0.8, 0.4, 0.3, 2, '결정질 탄소', '태양광 −5%', true),
  impactM: F('M형 소행성 추락지', '표면', 0.8, 0.4, 0.3, 2, '희소 광석', '태양광 −10%, 통신 소폭 하락', true),
  volcano: F('화산', '표면', 1, 0.35, 0.4, 2.5, '지열', '일반 광석 증가, 인접 농업 증가. 낮은 확률로 분화', true),
  geyser: F('간헐천', '표면', 0.55, 0.3, 0.25, 1.2, '지열', '물 증가. 부식성 증기로 유지비 증가'),
  salt: F('염호', '표면', 0.7, 0.4, 0.25, 1.8, '희소 광석', '농업 불가'),
  windgap: F('바람길', '표면', 0.45, 0.35, 0.15, 1.2, '풍력', '일반 시설 유지비 소폭 증가'),
  delta: F('삼각주', '표면', 0.6, 0.3, 0.25, 1.3, '농업', '담수 풍부, 인접 농업 증가. 홍수 위험, 연약 지반'),
  cliff: F('해안 절벽', '표면', 0.5, 0.35, 0.2, 1.3, '풍력', '관측·통신 범위 증가. 침식으로 유지비 소폭 증가'),
  crevasse: F('크레바스 지대', '표면', 0.5, 0.35, 0.2, 1.2, '물', '휘발물질 증가, 건설비 증가. 낮은 확률로 균열 확장', true),
  fault: F('단층대', '지하', 0.6, 0.4, 0.2, 1.6, '지열', '일반·희소 광석 증가. 낮은 확률로 지진, 대형 구조물 건설비 증가', true),
  aquifer: F('대수층', '지하', 0.8, 0.35, 0.3, 1.8, '물', '심층 양수 시설. 초기 시추 투자 필요'),
  cavern: F('지하 공동', '지하', null, 0, 0, 0, null, '방사선·극한 기온·폭풍을 막는 지하 거주구 보너스', true),
  bedrock: F('안정 암반', '지하', null, 0, 0, 0, null, '대형 구조물·우주공항·지하 창고 건설비와 유지비 감소'),
  permafrost: F('영구동토', '지하', null, 0, 0, 0, null, '건설비 증가, 발열 시설은 지반 침하'),
  subocean: F('얼음 아래 바다', '지하', 0.8, 0.35, 0.3, 1.8, '물', '두꺼운 얼음층 시추 비용', true),
  channel: F('조류 수로', '물', 0.5, 0.4, 0.2, 1.5, '조력', '해협 또는 좁은 만'),
};
const FEATURE_ORDER = ['uranium', 'impactC', 'impactM', 'volcano', 'windgap', 'delta', 'cliff', 'geyser', 'salt', 'crevasse', 'subocean', 'fault', 'aquifer', 'cavern', 'permafrost', 'bedrock'];
const RESEARCH = { m: 0.15, s: 0.3, lo: 0.05, hi: 0.4 };

// ───────────────────────── 항성계
const STAR_RANGE = {
  F: { mass: [1.1, 1.4], flare: [['낮음', 0.8], ['보통', 0.2]], color: '#f3f0ff' },
  G: { mass: [0.85, 1.1], flare: [['낮음', 0.6], ['보통', 0.4]], color: '#fff0b8' },
  K: { mass: [0.6, 0.85], flare: [['보통', 0.55], ['높음', 0.45]], color: '#ffc27a' },
  M: { mass: [0.2, 0.55], flare: [['높음', 0.45], ['매우 높음', 0.55]], color: '#ff8d62' },
};
const STAR_NAMES = ['하랑', '이오란', '벨라린', '나리온', '소렌', '아르케', '타비스', '엘로아', '미하르', '카이로', '루미엔', '세레스', '오리안', '다니엘라', '시온', '라헬'];
const PLANET_NAMES = ['누리', '가람', '한울', '너울', '여울', '아라', '마루', '하늬', '윤슬', '노을', '이랑', '다솜', '보람', '미리내', '가온', '라온', '해솔', '늘봄', '단비', '새벽', '들샘', '소담', '타래', '빛길'];
const MOON_NAMES = ['징검', '받침', '버금', '곁', '길동무', '등불', '반디', '이슬', '서리', '싸라기', '눈꽃', '수정', '조약', '디딤돌', '살얼음', '한톨'];
const BELT_NAMES = ['모래톱', '돌무리', '자갈목'];
const ASTEROID_NAMES = ['무쇠', '숯돌', '조각달', '콩알', '차돌', '몽돌', '검댕', '길쭉이'];
const FIELD = { '강함': 0.6, '보통': 0.85, '약함': 1.1, '없음': 1.3 };
const FLARE = { '낮음': 0.9, '보통': 1, '높음': 1.2, '매우 높음': 1.45 };

const starLum = (type, m) => (type === 'M' ? 0.23 * m ** 2.3 : m ** 4);
const rockyGravity = (R) => R * (0.38 + 0.62 * R); // 지구 1 G, 화성급 0.38 G, 달급 0.15 G 근처
/** 목표 표면적(지구 크기 = 300,000) → 타일 배치 (5.2) */
function gridForArea(area) {
  const ratio = 2.0546 * Math.sqrt(3) / 2;
  const h = Math.max(1, Math.round(Math.sqrt(area / 100 / ratio)));
  return { h, w: Math.round(ratio * h) };
}
const DEFAULTS = { seed: 20261222, star: 'any', hab: 'any', slots: 0, belt: 'any', moons: 'normal', preset: '' };

function finishBody(b) {
  if (b.kind === 'belt' || b.type === 'gas') return b;
  const g = b.kind === 'asteroid' ? { h: b.rows, w: gridForArea(1.779 * b.rows * b.rows * 100).w } : gridForArea(300000 * b.radius ** 2);
  b.rows = g.h; b.cols = g.w; b.area = g.w * g.h * 100;
  b.heat = Math.round(b.area / 100 * ATM[b.atm].heat);
  return b;
}

function generateSystem(options) {
  const o = { ...DEFAULTS, ...options };
  if (o.preset === 'keiron') return keiron();
  const seed = o.seed;
  const r = rng(seed, 'star');
  const roll = r();
  const type = o.star !== 'any' ? o.star : roll < 0.12 ? 'F' : roll < 0.4 ? 'G' : roll < 0.72 ? 'K' : 'M';
  const sr = STAR_RANGE[type];
  const mass = round(between(r, ...sr.mass));
  const lum = round(starLum(type, mass), 4);
  const fr = r();
  const flare = fr < sr.flare[0][1] ? sr.flare[0][0] : sr.flare[1][0];
  const star = {
    id: 'star', kind: 'star', name: pick(r, STAR_NAMES),
    cls: type, type: `${type}${clamp(Math.round((sr.mass[1] - mass) / (sr.mass[1] - sr.mass[0]) * 9), 0, 9)}V`,
    mass, lum, flare, metal: round(between(r, 0.3, 1.6)), color: sr.color,
  };
  const hz = Math.sqrt(lum), snow = 2.7 * hz;

  // 궤도 자리: 거주 영역을 기준으로 안팎으로 ×1.5~2.0씩
  const q = rng(seed, 'orbits');
  const n = o.slots || intBetween(q, 5, 8);
  const inner = intBetween(q, 1, Math.min(2, n - 4));
  const wantHz = o.hab === 'yes' || (o.hab === 'any' && q() < 0.8);
  let slots;
  if (wantHz) slots = [hz * between(q, 0.92, 1.15)];
  else { const gap = Math.sqrt(between(q, 1.8, 2)); slots = [hz * gap]; }
  const anchor = slots[0];
  const hzSlot = wantHz ? anchor : -1;
  if (!wantHz) slots.unshift(hz * hz / anchor);
  while (slots.filter((x) => x < anchor).length < inner) slots.unshift(slots[0] / between(q, 1.5, 2));
  while (slots.length < n) slots.push(slots[slots.length - 1] * between(q, 1.5, 2));

  // 소행성대: 설선에 가장 가까운 자리
  let beltSlot = -1;
  const beltRoll = q();
  if (o.belt === 'yes' || (o.belt === 'any' && beltRoll < 0.7)) {
    const outer = slots.filter((x) => x >= snow);
    const cand = slots.filter((x) => x !== hzSlot && !(outer.length === 1 && x === outer[0]));
    beltSlot = cand.reduce((a, b) => (Math.abs(Math.log(a / snow)) <= Math.abs(Math.log(b / snow)) ? a : b));
  }

  const nr = rng(seed, 'names');
  const used = new Set([star.name]);
  const name = (pool) => {
    const free = pool.filter((x) => !used.has(x));
    const x = free.length ? pick(nr, free) : `천체 ${used.size}`;
    used.add(x);
    return x;
  };
  const bodies = [];
  let giants = 0;
  slots.forEach((au, i) => {
    const b = rng(seed, 'body', i);
    const id = `p${i + 1}`;
    if (au === beltSlot) { addBelt(bodies, b, id, name, au, snow, star); return; }
    if (au >= snow) { addGiant(bodies, b, id, name, au, star, giants++, o.moons); return; }
    addRocky(bodies, b, id, name, au, star, au === hzSlot, o);
  });
  return finishSystem({ star, bodies, hz, snow, options: o, seed });
}

function finishSystem(sys) {
  for (const b of sys.bodies) {
    b.seed = hash32(sys.seed, 'surface', b.id);
    b.flux = sys.star.lum / b.au ** 2;
    finishBody(b);
  }
  // 조석 계수: 큰 위성과 항성의 (질량 ÷ 거리³). 지구(달 1 + 태양 0.46) = 1
  for (const b of sys.bodies) {
    if (b.kind !== 'planet' || b.type === 'gas') { b.tide = 0; continue; }
    const moons = sys.bodies.filter((m) => m.parent === b.id);
    const fromMoons = moons.reduce((s, m) => s + (m.gravity * m.radius ** 2 / 0.0123) * (60.3 / (m.dist * b.radius)) ** 3, 0);
    const fromStar = Math.min(1, 0.46 * sys.star.mass / b.au ** 3);
    b.tide = round(clamp((fromMoons + fromStar) / 1.46, 0.05, 2));
  }
  sys.habitable = sys.bodies.some(isHabitable);
  return sys;
}
const isHabitable = (b) => (b.atm === 'breathable' || b.atm === 'mask') && b.gravity <= 1.5;

function addBelt(bodies, r, id, name, au, snow, star) {
  const lo = round(au * 0.85, 3), hi = round(au * 1.18, 3);
  bodies.push({ id, kind: 'belt', name: name(BELT_NAMES), au, range: [lo, hi] });
  const n = intBetween(r, 2, 4);
  for (let k = 0; k < n; k++) {
    const at = between(r, lo, hi);
    // 안쪽은 금속질, 바깥쪽은 탄소질이 많음
    const c = clamp(0.35 + 0.8 * Math.log(at / snow), 0.15, 0.7);
    const x = r();
    const type = x < c ? 'astC' : x < c + (1 - c) * 0.5 ? 'astM' : 'astS';
    addAsteroid(bodies, r, `${id}a${k + 1}`, name(ASTEROID_NAMES), id, at, type, star);
  }
}
function addAsteroid(bodies, r, id, name, parent, au, type, star, km) {
  km = km || Math.round(between(r, 8, 45));
  bodies.push({
    id, kind: 'asteroid', name, parent, au: round(au, 3), type, atm: 'none', diameter: km, rows: km < 16 ? 5 : km < 28 ? 6 : 7,
    gravity: round(km / 12742 * 0.55, 4), radius: km / 12742, temp: Math.round(278 * (star.lum / au ** 2) ** 0.25 - 273), field: '없음', water: 0,
    swarm: { density: pick(r, ['희박', '보통', '조밀']), resource: pick(r, type === 'astC' ? ['물', '휘발물질', '결정질 탄소'] : type === 'astM' ? ['일반 광석', '희소 광석'] : ['일반 광석', '희소 광석', '물']) },
  });
}
function addGiant(bodies, r, id, name, au, star, order, moonOpt) {
  const gas = r() < (order === 0 ? 0.75 : 0.4);
  giantBody(bodies, r, id, name(PLANET_NAMES), au, gas, gas ? round(between(r, 0.2, 2.5), 1) : round(between(r, 0.04, 0.08), 3), star);
  let n = gas ? intBetween(r, 1, 3) : intBetween(r, 0, 1);
  if (moonOpt === 'few') n = Math.min(n, 1);
  if (moonOpt === 'many') n += intBetween(r, 1, 2);
  const teq = 278 * (star.lum / au ** 2) ** 0.25 - 273;
  let dist = between(r, 5, 8);
  for (let k = 0; k < n; k++) {
    const io = k === 0 && gas && r() < 0.3;
    const radius = round(io ? between(r, 0.24, 0.32) : between(r, 0.2, 0.42), 3);
    const titan = !io && radius > 0.28 && r() < 0.3;
    bodies.push({
      id: `${id}m${k + 1}`, kind: 'moon', name: name(MOON_NAMES), parent: id, au: round(au, 3), dist: round(dist, 1), radius,
      type: io ? 'volcanic' : 'frozen', atm: titan ? 'suit' : 'none', hydro: titan,
      gravity: round(radius * (io ? 0.63 : between(r, 0.31, 0.37)), 3), temp: Math.round(teq + (io ? 25 : titan ? 8 : 0)), field: '없음', water: 0,
    });
    dist *= between(r, 1.5, 2);
  }
}
function giantBody(bodies, r, id, name, au, gas, mj, star) {
  const m = mj * 317.8;
  const radius = round(gas ? 11.2 * mj ** 0.05 : 3.9 * (m / 17) ** 0.3, 1);
  const h2 = gas ? Math.round(between(r, 86, 91)) : Math.round(between(r, 78, 82));
  const ch4 = gas ? round(between(r, 0.2, 0.6), 1) : round(between(r, 1.5, 3), 1);
  bodies.push({
    id, kind: 'planet', type: 'gas', giant: gas ? '가스 거인' : '얼음 거인', name, au: round(au, 3), mj, mass: round(m, 1), radius,
    gravity: round(m / radius ** 2), temp: Math.round(278 * (star.lum / au ** 2) ** 0.25 - 273), field: '강함',
    air: { 수소: h2, 헬륨: round(100 - h2 - ch4, 1), 메탄: ch4 }, volatile: round(m * (gas ? 0.04 : 0.6), 1),
  });
}
function addRocky(bodies, r, id, name, au, star, inHz, o) {
  const flux = star.lum / au ** 2;
  const teq = 278 * flux ** 0.25 - 273;
  const forced = inHz && o.hab === 'yes';
  const radius = round(inHz ? between(r, 0.7, 1.2) : Math.exp(between(r, Math.log(0.4), Math.log(1.45))), 3);
  const gravity = round(rockyGravity(radius) * between(r, 0.93, 1.07));
  let type, atm = 'none', temp = Math.round(teq), water = 0, pressure = 0;
  if (inHz) {
    pressure = round(Math.exp(forced ? between(r, Math.log(0.6), Math.log(3)) : between(r, Math.log(0.15), Math.log(6))));
    const co2 = between(r, 1, 14);
    temp = Math.round(teq + 12 * Math.log2(1 + pressure) + co2 * 0.6);
    const x = r();
    water = Math.round(x < 0.15 ? between(r, 0, 4) : x < 0.8 ? between(r, 25, 79) : between(r, 80, 95));
    if (forced) temp = clamp(temp, -8, 38);
    if (temp > 50 || pressure > 5) { atm = 'hostile'; type = r() < 0.5 ? 'volcanic' : 'arid'; water = 0; temp = Math.max(temp, 60); }
    else if (pressure < 0.3 || temp < -25) { atm = 'suit'; type = temp < -5 ? 'cold' : 'arid'; water = type === 'cold' ? Math.min(water, 30) : Math.min(water, 2); }
    else {
      type = temp < -4 ? 'cold' : water >= 80 ? 'ocean' : water <= 4 ? 'arid' : 'terra';
      atm = water >= 25 && r() < 0.25 ? 'breathable' : 'mask';
    }
  } else if (flux > 1.5) {
    if (gravity < 0.5 || flux > 4) type = r() < 0.25 ? 'volcanic' : 'barren';
    else { atm = 'hostile'; type = r() < 0.6 ? 'volcanic' : 'arid'; pressure = Math.round(between(r, 8, 90)); temp = Math.round(teq + between(r, 180, 380)); }
  } else if (gravity >= 0.3 && r() < 0.6) {
    atm = 'suit'; pressure = round(between(r, 0.01, 0.25)); temp = Math.round(teq + 5);
    type = r() < 0.6 ? 'cold' : 'arid'; water = type === 'cold' ? Math.round(between(r, 5, 30)) : 0;
  } else type = r() < 0.12 ? 'volcanic' : 'barren';
  const fieldRoll = r() + (gravity - 0.6) * 0.5;
  const field = fieldRoll > 0.75 ? '강함' : fieldRoll > 0.45 ? '보통' : fieldRoll > 0.2 ? '약함' : '없음';
  bodies.push({ id, kind: 'planet', name: name(PLANET_NAMES), au: round(au, 3), radius, gravity, type, atm, temp, water, pressure, field, inHz });
  let n = inHz ? (r() < 0.65 ? intBetween(r, 1, 2) : 0) : gravity > 0.6 && r() < 0.35 ? 1 : 0;
  if (o.moons === 'few') n = Math.min(n, 1);
  if (o.moons === 'many') n += 1;
  let dist = between(r, 22, 60);
  for (let k = 0; k < n; k++) {
    const mr = round(between(r, 0.15, 0.3), 3);
    bodies.push({ id: `${id}m${k + 1}`, kind: 'moon', name: name(MOON_NAMES), parent: id, au: round(au, 3), dist: round(dist, 1), radius: mr, gravity: round(rockyGravity(mr)), type: 'barren', atm: 'none', temp: Math.round(teq), water: 0, field: '없음' });
    dist *= between(r, 1.6, 2.2);
  }
}

/** 케이론 프리셋: 전작의 기준 항성계 */
function keiron() {
  const star = { id: 'star', kind: 'star', name: '케이론', cls: 'K', type: 'K1V', mass: 0.8, lum: 0.41, flare: '높음', metal: 1, color: STAR_RANGE.K.color, distance: 11.9 };
  const r = rng('keiron');
  const T = (au) => Math.round(278 * (star.lum / au ** 2) ** 0.25 - 273);
  const bodies = [
    { id: 'p1', kind: 'planet', name: '불씨', au: 0.24, radius: 0.535, gravity: 0.38, type: 'barren', atm: 'none', temp: T(0.24), water: 0, field: '약함' },
    { id: 'p2', kind: 'planet', name: '새터', au: 0.638, radius: 1, gravity: 1, type: 'terra', atm: 'mask', temp: 21, water: 72, pressure: 1.2, field: '보통', inHz: true },
    { id: 'p2m1', kind: 'moon', name: '디딤', parent: 'p2', au: 0.638, dist: 42, radius: 0.2, gravity: 0.1, type: 'barren', atm: 'none', temp: T(0.638), water: 0, field: '없음' },
    { id: 'p3', kind: 'belt', name: '자갈띠', au: 1.37, range: [1.1, 1.7] },
  ];
  addAsteroid(bodies, r, 'p3a1', '쇠알', 'p3', 1.18, 'astM', star, 11);
  addAsteroid(bodies, r, 'p3a2', '검은콩', 'p3', 1.58, 'astC', star, 24);
  addAsteroid(bodies, r, 'p3a3', '둥근돌', 'p3', 1.4, 'astS', star, 40);
  addAsteroid(bodies, r, 'p3a4', '긴돌', 'p3', 1.29, 'astM', star, 18);
  giantBody(bodies, r, 'p4', '미르', 3.2, true, 0.7, star);
  giantBody(bodies, r, 'p5', '고요', 7.5, false, 0.05, star);
  const hz = Math.sqrt(star.lum);
  return finishSystem({ star, bodies, hz, snow: 2.7 * hz, seed: 'keiron', options: { ...DEFAULTS, preset: 'keiron' } });
}

// ───────────────────────── 육각 타일: 동서는 이어지고 극 바깥은 이웃 없음(-1)
const RING_E = [[1, 0], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]];
const RING_O = [[1, 0], [1, -1], [0, -1], [-1, 0], [0, 1], [1, 1]];
function buildRings(w, h) {
  const ring = new Int32Array(w * h * 6);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let k = 0; k < 6; k++) {
    const [dx, dy] = (y % 2 ? RING_O : RING_E)[k];
    const ny = y + dy;
    ring[(y * w + x) * 6 + k] = ny < 0 || ny >= h ? -1 : ny * w + (x + dx + w) % w;
  }
  return ring;
}
/** 줄 번호 → 위도(라디안). 이퀄어스 도법의 세로 좌표를 거꾸로 풀음 */
const EE = [1.340264, -0.081106, 0.000893, 0.003796];
const EE_MAX = 1.3173627591574;
function latOfRow(y, h) {
  const target = (1 - 2 * (y + 0.5) / h) * EE_MAX;
  let t = target / 1.34;
  for (let i = 0; i < 8; i++) {
    const t2 = t * t, t6 = t2 ** 3;
    t -= (t * (EE[0] + EE[1] * t2 + t6 * (EE[2] + EE[3] * t2)) - target) / (EE[0] + 3 * EE[1] * t2 + t6 * (7 * EE[2] + 9 * EE[3] * t2));
  }
  return Math.asin(clamp(2 / Math.sqrt(3) * Math.sin(t), -1, 1));
}
function rowOfLat(lat, h) {
  const t = Math.asin(Math.sqrt(3) / 2 * Math.sin(lat)), t2 = t * t, t6 = t2 ** 3;
  return clamp(Math.floor((1 - t * (EE[0] + EE[1] * t2 + t6 * (EE[2] + EE[3] * t2)) / EE_MAX) / 2 * h), 0, h - 1);
}

// ───────────────────────── 노이즈: 가로를 원통 둘레로 감아 동서가 이어짐
function lattice(x, y, z, s) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1440662683) + s | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n = Math.imul(n ^ (n >>> 15), 2246822519);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
function noise3(x, y, z, s) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const f = (t) => t * t * (3 - 2 * t);
  const u = f(x - ix), v = f(y - iy), w = f(z - iz);
  const L = (a, b, t) => a + (b - a) * t;
  const c = (i, j, k) => lattice(ix + i, iy + j, iz + k, s);
  return L(L(L(c(0, 0, 0), c(1, 0, 0), u), L(c(0, 1, 0), c(1, 1, 0), u), v), L(L(c(0, 0, 1), c(1, 0, 1), u), L(c(0, 1, 1), c(1, 1, 1), u), v), w);
}
function field(w, h, seed, stream, freq, octaves = 4, stretchY = 1) {
  const out = new Float32Array(w * h), s = hash32(seed, stream) | 0, R = w / (2 * Math.PI);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = 2 * Math.PI * (x + (y % 2 ? 0.5 : 0)) / w;
    const px = R * Math.cos(a), py = R * Math.sin(a), pz = y * Math.sqrt(3) / 2 * stretchY;
    let v = 0, amp = 1, f = freq, tot = 0;
    for (let k = 0; k < octaves; k++) {
      v += amp * noise3(px * f + k * 17.3, py * f + k * 5.1, pz * f, s + k * 1013 | 0);
      tot += amp; amp *= 0.5; f *= 2;
    }
    out[y * w + x] = v / tot;
  }
  return out;
}
/** 값의 순위로 구간을 나눔. cuts = 누적 비율 */
function classify(values, idx, cuts, out) {
  const sorted = idx.map((i) => values[i]).sort((a, b) => a - b);
  const th = cuts.map((c) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * c))]);
  for (const i of idx) out[i] = th.reduce((n, t) => n + (values[i] >= t ? 1 : 0), 0);
}

// ───────────────────────── 천체 표면
function generateSurface(b, star) {
  const { cols: w, rows: h, seed, type } = b;
  const T = TYPES[type], N = w * h, ring = buildRings(w, h);
  const s = { body: b, star, w, h, N, ring, T };
  const air = b.atm !== 'none';
  const rainy = !!T.rain;
  const freq = 0.15 * Math.max(0.75, (41 / h) ** 0.55);
  s.lat = new Float32Array(h).map((_, y) => latOfRow(y, h));
  const all = Array.from({ length: N }, (_, i) => i);
  const each = (i, fn) => { for (let k = 0; k < 6; k++) { const j = ring[i * 6 + k]; if (j >= 0) fn(j, k); } };

  // 1. 고도: 대륙 노이즈 + 산줄기. 불모 천체와 소행성에는 충돌구를 팜
  const height = field(w, h, seed, 'height', freq, 5);
  const ridge = field(w, h, seed, 'ridge', freq * 1.5, 3);
  for (let i = 0; i < N; i++) height[i] += 0.22 * (1 - Math.abs(ridge[i] - 0.5) * 4);
  s.craters = new Set();
  if (type === 'barren' || type.startsWith('ast')) {
    const cr = rng(seed, 'craters'), n = Math.round(N / 45);
    for (let c = 0; c < n; c++) {
      const start = Math.floor(cr() * N), rad = cr() < 0.75 ? 1 : cr() < 0.7 ? 2 : 3;
      s.craters.add(start);
      const dist = distances(s, [start], rad + 1);
      for (const [i, d] of dist) height[i] += d <= rad - 1 || d === 0 ? -0.13 : d === rad ? 0.07 : 0.02;
    }
  }
  // 2. 물: 물 비율에 맞춰 해수면을 정함
  s.water = new Uint8Array(N);
  const nWater = Math.round(N * (b.water || 0) / 100);
  const order = [...all].sort((p, q) => height[p] - height[q]);
  for (let k = 0; k < nWater; k++) s.water[order[k]] = 1;
  const sea = nWater ? height[order[nWater]] : height[order[0]];
  const top = height[order[N - 1]], bottom = height[order[0]];
  s.level = new Float32Array(N); // 고도 지수: 육지 0~100, 물은 음수(깊이)
  for (let i = 0; i < N; i++) s.level[i] = s.water[i] ? -100 * (sea - height[i]) / (sea - bottom || 1) : 100 * (height[i] - sea) / (top - sea || 1);
  const land = all.filter((i) => !s.water[i]);
  s.land = land;

  // 3. 기본 지형: 고도 × 기복(이웃과의 고도 차)
  s.elev = new Int8Array(N).fill(-1); s.relief = new Int8Array(N).fill(-1); s.rain = new Int8Array(N).fill(-1);
  classify(height, land, T.elev, s.elev);
  const slope = new Float32Array(N);
  for (const i of land) each(i, (j) => { slope[i] = Math.max(slope[i], Math.abs(height[i] - Math.max(sea, height[j]))); });
  classify(slope, land, T.rel, s.relief);

  // 4. 기온(위도·고도)과 강수량(위도 띠 + 바다와의 거리 + 노이즈)
  const amp = b.atm === 'none' ? 110 : b.atm === 'hostile' ? 12 : b.atm === 'suit' ? 70 : 52;
  s.temp = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const c = Math.cos(s.lat[Math.floor(i / w)]);
    s.temp[i] = Math.max(-265, b.temp + amp * (c * c - 0.667) - (air ? [0, 8, 20][Math.max(0, s.elev[i])] : 0));
  }
  if (rainy) {
    const wet = field(w, h, seed, 'rain', freq * 1.1, 4);
    const waterIdx = all.filter((i) => s.water[i]);
    const toSea = distances(s, waterIdx, 8);
    for (const i of land) {
      const d = Math.abs(s.lat[Math.floor(i / w)]) * 180 / Math.PI;
      const band = 0.16 * Math.cos(d * Math.PI / 28) * (d < 70 ? 1 : 0.3);
      wet[i] += band + (waterIdx.length ? 0.14 * (1 - (toSea.get(i) ?? 9) / 9) : 0);
    }
    classify(wet, land, T.rain, s.rain);
  }

  // 5. 물 지형: 호수·근해·원양, 얼어붙은 물, 조류 수로
  s.waterKind = new Array(N).fill(null);
  s.frozen = new Uint8Array(N);
  s.channel = new Array(N).fill(null);
  if (nWater) {
    const big = b.water < 5 ? Infinity : Math.min(30, Math.max(6, nWater * 0.1)); // 물이 5% 미만이면 모두 내륙 호수
    for (const comp of components(s, (i) => s.water[i])) if (comp.length < big) comp.forEach((i) => { s.waterKind[i] = 'lake'; });
    const toLand = distances(s, land, 2);
    for (const i of all) if (s.water[i]) {
      if (!s.waterKind[i]) s.waterKind[i] = toLand.has(i) ? 'near' : 'deep';
      s.frozen[i] = s.temp[i] < (type === 'cold' ? -4 : -10) ? 1 : 0;
    }
    findChannels(s);
  }

  // 6. 특이 지형과 지표 피복. 화산 천체는 화산을 먼저 찍고 둘레를 용암으로 덮음
  s.feature = new Array(N).fill(null); s.bonus = new Float32Array(N); s.research = new Float32Array(N);
  s.cover = new Array(N).fill(null); s.dune = new Uint8Array(N);
  if (type === 'volcanic') placeFeature(s, 'volcano');
  coverTiles(s, freq);
  if (!type.startsWith('ast')) for (const f of FEATURE_ORDER) if (!(type === 'volcanic' && f === 'volcano')) placeFeature(s, f);
  guaranteeUranium(s);
  for (const i of all) if (s.channel[i] && !s.frozen[i]) setFeature(s, i, 'channel', true);

  // 7. 이웃 보너스와 광맥 흐름
  s.farmNear = new Float32Array(N);
  for (const i of land) each(i, (j) => {
    if (s.feature[j] === 'volcano') s.farmNear[i] = Math.max(s.farmNear[i], 0.2);
    if (s.feature[j] === 'delta') s.farmNear[i] = Math.max(s.farmNear[i], 0.3);
  });
  s.vein = field(w, h, seed, 'vein', freq * 2.2, 3);
  s.gasvein = field(w, h, seed, 'volatile', freq * 1.8, 3);
  s.luck = new Float32Array(N); s.rareSpot = new Float32Array(N);
  const lr = rng(seed, 'tiles');
  for (let i = 0; i < N; i++) {
    s.luck[i] = lr();
    const hit = lr() < 0.04, v = drawBonus(lr, { m: 0.55, s: 0.4, lo: 0.2, hi: 1.5 });
    if (hit && v && T.rare === 0.1) s.rareSpot[i] = v;
  }
  if (nWater) tideShape(s);
  return s;
}

/** 여러 출발점에서 limit칸까지의 거리 */
function distances(s, from, limit) {
  const d = new Map(from.map((i) => [i, 0]));
  let edge = from;
  for (let step = 1; step <= limit && edge.length; step++) {
    const next = [];
    for (const i of edge) for (let k = 0; k < 6; k++) {
      const j = s.ring[i * 6 + k];
      if (j >= 0 && !d.has(j)) { d.set(j, step); next.push(j); }
    }
    edge = next;
  }
  return d;
}
function components(s, test) {
  const seen = new Uint8Array(s.N), out = [];
  for (let i = 0; i < s.N; i++) {
    if (seen[i] || !test(i)) continue;
    const comp = [i]; seen[i] = 1;
    for (let q = 0; q < comp.length; q++) for (let k = 0; k < 6; k++) {
      const j = s.ring[comp[q] * 6 + k];
      if (j >= 0 && !seen[j] && test(j)) { seen[j] = 1; comp.push(j); }
    }
    out.push(comp);
  }
  return out;
}
/** 해협·좁은 만 판별 (5.8 조류 수로, sim/해협_좁은만_판별.py와 같은 방법) */
function findChannels(s) {
  const isW = (j) => j >= 0 && s.water[j] === 1;
  const narrow = new Uint8Array(s.N), label = new Int32Array(s.N).fill(-1);
  for (let i = 0; i < s.N; i++) {
    if (!s.water[i]) continue;
    let arcs = 0;
    for (let k = 0; k < 6; k++) if (!isW(s.ring[i * 6 + k]) && isW(s.ring[i * 6 + (k + 5) % 6])) arcs++;
    if (arcs >= 2) narrow[i] = 1;
  }
  const open = components(s, (i) => s.water[i] && !narrow[i]);
  open.forEach((c, n) => c.forEach((i) => { label[i] = n; }));
  for (const comp of components(s, (i) => narrow[i])) {
    const adj = new Set();
    for (const i of comp) for (let k = 0; k < 6; k++) { const j = s.ring[i * 6 + k]; if (j >= 0 && label[j] >= 0) adj.add(label[j]); }
    const big = [...adj].filter((a) => open[a].length >= 30), small = [...adj].filter((a) => open[a].length < 30);
    const kind = big.length >= 2 ? '해협' : big.length === 1 && comp.length >= 2 && comp.length <= 3 && small.reduce((t, a) => t + open[a].length, 0) <= 5 ? '좁은 만' : null;
    if (kind) comp.forEach((i) => { s.channel[i] = kind; });
  }
}
function tideShape(s) {
  s.tideShape = new Float32Array(s.N);
  const toLand = distances(s, s.land, 8);
  for (let i = 0; i < s.N; i++) {
    if (!s.water[i]) continue;
    const near = 1 - Math.min(8, (toLand.get(i) ?? 9) - 1) / 8;
    let n = 0, l = 0;
    for (const [j, d] of distances(s, [i], 2)) if (d) { n++; if (!s.water[j]) l++; }
    s.tideShape[i] = 0.2 + 0.5 * near + 0.3 * l / n;
  }
}

function coverTiles(s, freq) {
  const { body: b, w } = s, t = b.type;
  const mix = field(w, s.h, b.seed, 'cover', freq * 1.6, 3);
  const crack = t === 'frozen' ? field(w, s.h, b.seed, 'crack', freq * 0.9, 2) : null;
  const wind = t === 'arid' ? field(w, s.h, b.seed, 'dune', freq * 1.2, 2, 3) : null;
  const vents = t === 'volcanic' ? distances(s, s.land.filter((i) => s.feature[i] === 'volcano'), 3) : null;
  for (const i of s.land) {
    const e = s.elev[i], r = s.relief[i], T = s.temp[i];
    let c;
    if (t === 'cold') c = (s.rain[i] === 0 || T > -6) && e < 2 ? 'tundra' : 'ice';
    else if (s.rain[i] >= 0) c = COVER_TABLE[Math.max(e, T < -8 ? 2 : T < 2 ? 1 : 0)][s.rain[i]]; // 고위도의 추위도 고도처럼 피복을 한 단계 올림
    else if (t === 'frozen') c = r === 2 ? 'icecliff' : Math.abs(crack[i] - 0.5) < 0.035 ? 'icecrack' : 'icefield';
    else if (t === 'volcanic') { const d = vents.get(i) ?? 9; c = d <= 1 ? 'lava' : d <= 3 && mix[i] > 0.5 ? 'ash' : 'basalt'; }
    else c = r === 2 || (r === 1 && mix[i] > 0.52) ? 'rock' : 'regolith';
    s.cover[i] = c;
    if (wind && c === 'desert' && r === 0 && wind[i] > 0.48) s.dune[i] = 1;
  }
}

/** 특이 지형이 그 타일에 생길 확률. 0이면 조건에 맞지 않음 (5.8 주요 생성 조건, 확률은 가안) */
function featureChance(s, f, i) {
  const b = s.body, t = b.type, e = s.elev[i], r = s.relief[i], rain = s.rain[i], c = s.cover[i];
  const geo = b.atm === 'hostile' ? 2 : 1;
  const rocky = t !== 'frozen';
  const coast = () => { for (let k = 0; k < 6; k++) { const j = s.ring[i * 6 + k]; if (j >= 0 && s.water[j] && s.waterKind[j] !== 'lake') return true; } return false; };
  switch (f) {
    case 'uranium': return rocky ? 0.015 : 0;
    case 'impactC': return r <= 1 ? (t === 'barren' ? (s.craters.has(i) ? 0.12 : 0.004) : 0.004) : 0;
    case 'impactM': return r <= 1 && rocky ? (t === 'barren' ? (s.craters.has(i) ? 0.18 : 0.006) : 0.005) : 0;
    case 'volcano': return e >= 1 && r === 2 && rocky ? geo * (t === 'volcanic' ? 0.22 : t === 'barren' ? 0.006 : 0.035) : 0;
    case 'geyser':
      if (t === 'frozen') return c === 'icecrack' ? 0.08 : 0;
      if (t === 'volcanic') return e <= 1 ? 0.02 * geo : 0;
      return e <= 1 && rain >= 1 ? 0.015 * geo : 0;
    case 'salt': return e <= 1 && r === 0 && rain === 0 ? (t === 'arid' ? 0.05 : 0.035) : 0;
    case 'windgap': {
      if (b.atm === 'none' || e === 2) return 0;
      const hi = [0, 1, 2, 3, 4, 5].map((k) => { const j = s.ring[i * 6 + k]; return j >= 0 && s.elev[j] === 2; });
      const n = hi.filter(Boolean).length;
      return n <= 3 && [0, 1, 2].some((k) => hi[k] && hi[k + 3]) ? 0.7 : 0;
    }
    case 'delta': return e === 0 && r === 0 && rain >= 1 && t !== 'cold' && coast() ? 0.12 : 0;
    case 'cliff': return r >= 1 && b.atm !== 'none' && coast() ? (e >= 1 ? 0.2 : 0.05) : 0;
    case 'crevasse': return c === 'icecrack' ? 0.15 : 0;
    case 'subocean': return t === 'frozen' ? 0.06 : 0;
    case 'fault': return r >= 1 && rocky ? 0.025 * geo : 0;
    case 'aquifer': return rain >= 0 && rain <= 1 ? 0.03 : 0;
    case 'cavern': return r >= 1 && rocky ? 0.02 : 0;
    case 'permafrost': return rain >= 0 && s.temp[i] < -2 && (e === 2 || Math.abs(s.lat[Math.floor(i / s.w)]) > 0.96) ? (t === 'cold' ? 0.25 : 0.1) : 0;
    case 'bedrock': return r <= 1 ? 0.035 : 0.01;
  }
  return 0;
}
function setFeature(s, i, f, force) {
  const d = FEATURES[f], r = rng(s.body.seed, 'bonus', f, i);
  let v = 0;
  if (d.m) {
    v = drawBonus(r, d);
    if (v === null) { if (!force) return false; v = d.lo; }
  }
  s.feature[i] = f; s.bonus[i] = v;
  if (d.research) s.research[i] = drawBonus(r, RESEARCH) ?? RESEARCH.lo;
  return true;
}
function placeFeature(s, f) {
  const r = rng(s.body.seed, 'place', f);
  for (const i of s.land) {
    const x = r();
    if (!s.feature[i] && x < featureChance(s, f, i)) setFeature(s, i, f);
  }
}
/** 화성급 이상 암석 행성은 35% 이상 광맥을 최소 2개 보장 (5.8) */
function guaranteeUranium(s) {
  const b = s.body;
  if (b.kind !== 'planet' || b.type === 'frozen' || s.h < 22) return;
  let have = s.land.filter((i) => s.feature[i] === 'uranium' && s.bonus[i] >= 0.35).length;
  const free = s.land.filter((i) => !s.feature[i]), r = rng(b.seed, 'uranium+');
  while (have < 2 && free.length) {
    const i = free.splice(Math.floor(r() * free.length), 1)[0];
    let x;
    do x = 0.3 * Math.exp(0.8 * normal(r)); while (x < 0.35 || x >= 1);
    s.feature[i] = 'uranium'; s.bonus[i] = x; have++;
  }
}

// ───────────────────────── 타일 값과 계산 과정
// calc(표면, 타일, 항목, 과정?) → 숫자 또는 null(해당 없음). 과정 배열을 주면 [이름, 기호, 값]을 쌓음
const METRICS = {
  level: { name: '고도', group: '환경', unit: '', desc: '해수면(또는 가장 낮은 곳) 0, 가장 높은 곳 100' },
  temp: { name: '기온', group: '환경', unit: '℃' },
  radiation: { name: '방사선', group: '환경', unit: '%', bad: true, desc: '대기도 자기장도 없는 저고도 = 약 130%' },
  launch: { name: '발사 효율', group: '환경', unit: '%' },
  build: { name: '건설비 배율', group: '환경', unit: '%', bad: true, desc: '지형 × 대기 등급 × 중력' },
  solar: { name: '태양광', group: '발전', unit: '%' },
  wind: { name: '풍력', group: '발전', unit: '%' },
  geo: { name: '지열', group: '발전', unit: '%' },
  tide: { name: '조력', group: '발전', unit: '%' },
  farm: { name: '농업(노지)', group: '자원', unit: '%' },
  water: { name: '물', group: '자원', unit: '%' },
  ore: { name: '일반 광석', group: '자원', unit: '%' },
  rare: { name: '희소 광석', group: '자원', unit: '%' },
  volatile: { name: '휘발물질', group: '자원', unit: '%' },
  carbon: { name: '결정질 탄소', group: '자원', unit: '%' },
  fission: { name: '분열 연료', group: '자원', unit: '%' },
  fusion: { name: '융합 연료', group: '자원', unit: '%' },
  research: { name: '연구 보너스', group: '자원', unit: '%' },
};
function acc(trace, label, v) {
  if (trace) trace.push([label, '', v]);
  return {
    v,
    mul(l, x) { this.v *= x; if (trace && x !== 1) trace.push([l, '×', x]); return this; },
    add(l, x) { this.v += x; if (trace && x) trace.push([l, '+', x]); return this; },
  };
}
const gravityBuild = (g) => 1 + 0.3 * (g <= 1 ? 1 - g : Math.min(1, (g - 1) / 0.5));

function calc(s, i, key, trace) {
  const b = s.body, T = s.T, wet = s.water[i], e = s.elev[i], r = s.relief[i], f = s.feature[i], bonus = s.bonus[i], c = s.cover[i];
  const lat = s.lat[Math.floor(i / s.w)], cos = Math.cos(lat), air = b.atm !== 'none', asteroid = b.kind === 'asteroid';
  const terrain = wet ? '' : TERRAIN[e][r];
  const fname = f ? featureName(s, i) : '';
  const add = (a, keyF, k, label) => { if (f === keyF) a.add(label || fname, bonus * k); return a; };
  switch (key) {
    case 'level': return s.level[i];
    case 'temp': return s.temp[i];
    case 'radiation': {
      const base = { none: 1, suit: 0.5, mask: 0.1, breathable: 0.1, hostile: 0.02 }[b.atm];
      return acc(trace, `대기 ${ATM[b.atm].name}`, base).mul(`자기장 ${b.field}`, FIELD[b.field]).mul(`플레어 ${s.star.flare}`, FLARE[s.star.flare]).mul(wet ? '해수면' : ELEV[e], wet ? 1 : [1, 1.25, 1.6][e]).v;
    }
    case 'launch':
      if (wet) return null;
      return acc(trace, '기준(극지·저고도)', 1).add('위도(적도일수록 자전 도움)', 0.2 * cos).add(ELEV[e], air ? [0, 0.05, 0.1][e] : [0, 0.01, 0.02][e]).v;
    case 'build': {
      if (wet) return null;
      const a = acc(trace, `${terrain} 지형`, BUILD_TERRAIN[e][r]);
      if (f === 'permafrost' || f === 'crevasse') a.mul(fname, 1.2);
      return a.mul(`대기 ${ATM[b.atm].name}`, ATM[b.atm].build).mul(`중력 ${b.gravity} G`, gravityBuild(b.gravity)).v;
    }
    case 'solar': {
      const a = acc(trace, '항성 거리(밝기 ÷ 거리²)', b.flux).mul(`${T.name} 하늘`, b.atm === 'hostile' ? 0.7 : T.solar).mul('위도', 0.45 + 0.65 * cos);
      if (!wet) {
        a.mul(ELEV[e], air ? [1, 1.07, 1.15][e] : [1, 1.01, 1.03][e]).mul(`${RELIEF[r]}(그림자)`, terrain === '협곡' ? 0.75 : r === 2 ? 0.85 : 1);
        if (s.rain[i] >= 0) a.mul(`강수량 ${RAIN[s.rain[i]]}`, [1.1, 1, 0.8][s.rain[i]]);
        if (f === 'impactM') a.mul(fname, 0.9);
        if (f === 'impactC') a.mul(fname, 0.95);
      }
      return a.v;
    }
    case 'wind': {
      if (wet) return null;
      if (!air) return 0;
      const a = acc(trace, `대기 ${ATM[b.atm].name}`, ATM[b.atm].wind).mul(ELEV[e], [0.75, 0.95, 1.2][e]).mul(terrain, terrain === '협곡' ? 0.5 : terrain === '능선' ? 1.2 : r === 1 ? 1.1 : 1).mul('국지 편차', 0.9 + 0.2 * s.luck[i]);
      add(a, 'cliff', 1); return add(a, 'windgap', 1).v;
    }
    case 'geo': {
      if (wet) return null;
      if (f !== 'volcano' && f !== 'fault' && f !== 'geyser') return 0;
      return acc(trace, fname, bonus * (f === 'geyser' && b.type === 'frozen' ? 0.35 : 1)).v;
    }
    case 'tide': {
      if (!wet) return null;
      if (s.frozen[i]) return 0;
      const a = acc(trace, '천체 조석 계수', b.tide).mul('해안 근접도·좁음도', s.tideShape[i]).mul('국지 편차', 0.8 + 0.4 * s.luck[i]);
      return add(a, 'channel', 1).v;
    }
    case 'farm': {
      if (wet) return null;
      if (b.atm !== 'breathable' && b.atm !== 'mask') return 0;
      if (f === 'salt' || !COVER[c].farm) return 0;
      const t = s.temp[i], warm = clamp((t + 6) / 14, 0, 1) * clamp((52 - t) / 18, 0, 1);
      if (warm === 0) return 0;
      const a = acc(trace, `${COVER[c].name} 피복`, COVER[c].farm).mul(`${T.name}`, T.farm).mul(`${RELIEF[r]}(토양)`, [1, 0.85, 0.45][r]);
      add(a, 'delta', 1);
      a.add('인접 화산·삼각주', s.farmNear[i]);
      return a.mul(`기온 ${Math.round(t)}℃`, round(warm, 3)).v;
    }
    case 'water': {
      if (wet) return s.frozen[i] ? acc(trace, '얼어붙은 물', 1.3).v : acc(trace, WATERS[s.waterKind[i]], s.waterKind[i] === 'lake' ? 2 : 1.6).v;
      let a;
      if (asteroid || b.type === 'frozen') a = acc(trace, `${T.name} 기초`, T.water).mul('국지 편차', 0.8 + 0.4 * s.vein[i]);
      else if (b.type === 'arid') a = acc(trace, '건조 행성(대수층만)', 0);
      else if (b.type === 'barren') a = acc(trace, Math.abs(lat) > 1.2 && r >= 1 ? '극지 그늘의 얼음' : '물 없음', Math.abs(lat) > 1.2 && r >= 1 ? 0.35 : 0);
      else if (b.type === 'volcanic') a = acc(trace, '화산 천체 기초', T.water);
      else if (b.type === 'cold') a = acc(trace, COVER[c].name, c === 'ice' ? 1.6 : 0.9);
      else a = acc(trace, `강수량 ${RAIN[s.rain[i]]}`, [0.2, 0.7, 1.2][s.rain[i]]).mul(T.name, T.water);
      add(a, 'aquifer', 1); add(a, 'subocean', 1); add(a, 'crevasse', 1); add(a, 'geyser', 0.6);
      return add(a, 'delta', 1).v;
    }
    case 'ore': {
      if (wet) return null;
      const a = acc(trace, `${T.name} 기초`, T.ore).mul(terrain, ORE_TERRAIN[e][r]).mul('광맥 흐름', 0.55 + 0.9 * s.vein[i]).mul('별 금속 함량', round(s.star.metal ** 0.25, 3));
      add(a, 'volcano', 0.5);
      return add(a, 'fault', 0.5).v;
    }
    case 'rare': {
      if (wet) return null;
      const a = acc(trace, `${T.name} 기초`, T.rare).mul('광맥 흐름', T.rare ? 0.55 + 0.9 * s.vein[i] : 1).add('드문 광상', s.rareSpot[i]);
      add(a, 'impactM', 1); add(a, 'salt', 1);
      return add(a, 'fault', b.atm === 'hostile' ? 0.9 : 0.6, '열수 광상(단층대)').v;
    }
    case 'volatile': {
      if (wet) return null;
      const lv = [LV.trace, LV.low, LV.base, LV.high, LV.vhigh];
      let base = b.hydro ? LV.high : T.vol;
      if (b.atm === 'hostile') base = lv[lv.indexOf(base) + 1] ?? base;
      const a = acc(trace, b.hydro ? '탄화수소 대기형' : b.atm === 'hostile' ? '기초(공격적 대기로 한 단계 위)' : `${T.name} 기초`, base).mul(ELEV[e], [1.1, 1, 0.85][e]).mul('국지 편차', 0.6 + 0.8 * s.gasvein[i]);
      add(a, 'crevasse', 0.5);
      return b.type === 'frozen' ? add(a, 'geyser', 0.8).v : a.v;
    }
    case 'carbon':
      if (wet) return null;
      if (asteroid) return acc(trace, `${T.name} 기초`, T.carbon).mul('국지 편차', 0.8 + 0.4 * s.luck[i]).v;
      return f === 'impactC' ? acc(trace, fname, bonus).v : 0;
    case 'fission':
      if (wet) return null;
      if (asteroid) return acc(trace, `${T.name} 기초`, T.fission * 0.3).mul('국지 편차', 0.8 + 0.4 * s.luck[i]).v;
      return f === 'uranium' ? acc(trace, fname, bonus).v : 0;
    case 'fusion':
      if (wet) return null;
      if (air || !T.fusion) return 0;
      return acc(trace, `${T.name} 표토의 헬륨3`, T.fusion).mul(COVER[c].name, c === 'regolith' ? 1.1 : 0.75).mul('국지 편차', 0.85 + 0.3 * s.gasvein[i]).v;
    case 'research':
      if (wet) return null;
      return s.research[i] ? acc(trace, fname, s.research[i]).v : 0;
  }
  return null;
}
const cache = new WeakMap();
/** 한 항목의 전체 타일 값(해당 없음은 NaN) */
function layer(s, key) {
  let m = cache.get(s);
  if (!m) cache.set(s, m = {});
  if (!m[key]) {
    const a = new Float32Array(s.N);
    for (let i = 0; i < s.N; i++) { const v = calc(s, i, key); a[i] = v === null ? NaN : v; }
    m[key] = a;
  }
  return m[key];
}

function featureName(s, i) {
  const f = s.feature[i];
  if (!f) return '';
  if (f === 'geyser' && s.body.type === 'frozen') return '얼음 간헐천';
  if (f === 'cavern' && (s.body.type === 'barren' || s.body.type === 'volcanic')) return '용암 동굴';
  if (f === 'channel') return `조류 수로(${s.channel[i]})`;
  return FEATURES[f].name;
}
function tileName(s, i) {
  if (s.water[i]) return (s.frozen[i] ? '얼어붙은 ' : '') + WATERS[s.waterKind[i]];
  const c = COVER[s.cover[i]], t = TERRAIN[s.elev[i]][s.relief[i]];
  return `${s.relief[i] === 2 && c.rough ? c.rough : c.adj} ${t}`;
}
/** 땅을 가리는 시설의 건설 가능 여부 (7.6) */
const FACILITIES = {
  settle: ['거주지', (s, i) => !s.water[i] && (s.body.atm === 'breathable' || s.body.atm === 'mask') && s.body.gravity <= 1.5],
  farm: ['노지 농장', (s, i) => calc(s, i, 'farm') > 0],
  water: ['수자원 채취소', (s, i) => calc(s, i, 'water') > 0],
  mine: ['일반 광산', (s, i) => calc(s, i, 'ore') > 0],
  rare: ['희소 광물 광산', (s, i) => calc(s, i, 'rare') > 0],
  vol: ['휘발물질 추출소', (s, i) => calc(s, i, 'volatile') > 0],
  carbon: ['결정질 탄소 정제소', (s, i) => calc(s, i, 'carbon') > 0 && (s.body.type === 'astC' || s.feature[i] === 'impactC')],
  fission: ['분열 연료 정제소', (s, i) => s.feature[i] === 'uranium' || (s.body.type === 'astM' && calc(s, i, 'fission') > 0)],
  fusion: ['융합 연료 추출소', (s, i) => calc(s, i, 'fusion') > 0],
  geo: ['지열 발전소', (s, i) => calc(s, i, 'geo') > 0],
  wind: ['풍력 발전소', (s, i) => calc(s, i, 'wind') > 0],
  tide: ['조력 발전소', (s, i) => calc(s, i, 'tide') > 0],
  launcher: ['질량·스웜 발사대', (s, i) => !s.water[i] && s.body.atm === 'none'],
  swarm: ['미행성 포획 자원 추출소', (s) => s.body.kind === 'asteroid'],
  yard: ['조선소', (s, i) => !s.water[i] && s.body.gravity <= 0.2],
};
/** 질량 발사대 에너지 배율: 적도 −50%, 고고도 −20% (4.4) */
function massDriver(s, i) {
  if (s.water[i] || s.body.atm !== 'none') return null;
  return (1 - 0.5 * Math.cos(s.lat[Math.floor(i / s.w)])) * [1, 0.9, 0.8][s.elev[i]];
}
/** 가스 행성 궤도 거점의 기초 효율 (5.9 표) */
const giantOrbit = (b) => ({ 휘발물질: LV.vhigh, '융합 연료': b.giant === '가스 거인' ? LV.base : LV.mid, 태양광: b.flux });

const api = { DEFAULTS, ELEV, RELIEF, RAIN, TERRAIN, ATM, COVER, WATERS, TYPES, FEATURES, METRICS, FACILITIES, generateSystem, generateSurface, calc, layer, tileName, featureName, isHabitable, massDriver, giantOrbit, latOfRow, rowOfLat, gridForArea, gravityBuild, distances, featureChance, hash32 };
root.Engine = api;
if (typeof module !== 'undefined') module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
