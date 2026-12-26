import { clamp, round } from './rng';
import { coverOf, featureName, type Surface } from './surface';
import { ATM, BUILD_TERRAIN, ELEV, FIELD, FLARE, LV, ORE_TERRAIN, RAIN, RELIEF, TERRAIN, WATERS, type FeatureId } from './tables';

/** 타일 값과 계산 과정 (5.9). 과정 한 줄 = [이름, 기호('' = 기준값), 값] */
export type TraceRow = [string, '' | '×' | '+', number];
export const METRICS: Record<string, { name: string; group: string; unit: string; bad?: boolean; desc?: string }> = {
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
export const gravityBuild = (g: number) => 1 + 0.3 * (g <= 1 ? 1 - g : Math.min(1, (g - 1) / 0.5));
class Acc {
  v: number;
  constructor(private trace: TraceRow[] | undefined, label: string, v: number) { this.v = v; trace?.push([label, '', v]); }
  mul(l: string, x: number) { this.v *= x; if (x !== 1) this.trace?.push([l, '×', x]); return this; }
  add(l: string, x: number) { this.v += x; if (x) this.trace?.push([l, '+', x]); return this; }
}
const LEVELS = [LV.trace, LV.low, LV.base, LV.high, LV.vhigh];

/** 숫자 또는 null(해당 없음). trace를 주면 계산 과정을 쌓는다 */
export function calc(s: Surface, i: number, key: string, trace?: TraceRow[]): number | null {
  const rich = s.rich?.[key], v = base(s, i, key, trace);
  if (!rich || !v) return v;
  trace?.push(['특이 광상 (탐사 발견)', '×', rich]);
  return v * rich;
}
function base(s: Surface, i: number, key: string, trace?: TraceRow[]): number | null {
  const b = s.body, T = s.T, wet = s.water[i] === 1, e = s.elev[i], r = s.relief[i], f = s.feature[i], bonus = s.bonus[i], c = coverOf(s, i);
  const lat = s.lat[Math.floor(i / s.w)], cos = Math.cos(lat), air = b.atm !== 'none', asteroid = b.kind === 'asteroid', magma = s.cover[i] === 'lavaSea';
  const terrain = wet ? '' : TERRAIN[e][r], fname = f ? featureName(s, i) : '', start = (label: string, v: number) => new Acc(trace, label, v);
  const add = (a: Acc, k: FeatureId, x: number, label = fname) => { if (f === k) a.add(label, bonus * x); return a; };
  const onCover = (a: Acc) => a.mul(`${c?.name} 피복`, c?.gain?.[key] ?? 1);
  if (key === 'level') return s.level[i];
  if (key === 'temp') return s.temp[i];
  if (key === 'radiation') return start(`대기 ${ATM[b.atm].name}`, { none: 1, suit: 0.5, mask: 0.1, breathable: 0.1, hostile: 0.02 }[b.atm]).mul(`자기장 ${b.field}`, FIELD[b.field]).mul(`플레어 ${s.star.flare}`, FLARE[s.star.flare]).mul(wet ? '해수면' : ELEV[e], wet ? 1 : [1, 1.25, 1.6][e]).v;
  if (magma) return null; // 용암 바다에는 아무것도 지을 수 없다
  if (wet && key !== 'solar' && key !== 'water' && key !== 'tide') return null;
  switch (key) {
    case 'launch': return start('기준(극지·저고도)', 1).add('위도(적도일수록 자전 도움)', 0.2 * cos).add(ELEV[e], air ? [0, 0.05, 0.1][e] : [0, 0.01, 0.02][e]).v;
    case 'build': {
      const a = start(`${terrain} 지형`, BUILD_TERRAIN[e][r]).mul(`${c?.name} 피복`, c?.cost ?? 1);
      if (f === 'permafrost' || f === 'crevasse') a.mul(fname, 1.2);
      return a.mul(`대기 ${ATM[b.atm].name}`, ATM[b.atm].build).mul(`중력 ${b.gravity} G`, gravityBuild(b.gravity)).v;
    }
    case 'solar': {
      const sky = !air ? 1.2 : b.atm === 'hostile' ? 0.7 : b.type === 'ocean' ? 0.85 : 1;
      const a = start('항성 거리(밝기 ÷ 거리²)', b.flux).mul(!air ? '대기 없는 하늘' : `${T.name} 하늘`, sky).mul('위도', 0.45 + 0.65 * cos);
      if (!wet) {
        a.mul(ELEV[e], air ? [1, 1.07, 1.15][e] : [1, 1.01, 1.03][e]).mul(`${RELIEF[r]}(그림자)`, terrain === '협곡' ? 0.75 : r === 2 ? 0.85 : 1);
        if (s.rain[i] >= 0) a.mul(`강수량 ${RAIN[s.rain[i]]}`, [1.1, 1, 0.8][s.rain[i]]);
        if (f === 'impactM') a.mul(fname, 0.9);
        if (f === 'impactC') a.mul(fname, 0.95);
        onCover(a);
      }
      return a.v;
    }
    case 'wind': {
      if (!air) return 0;
      const a = start(`대기 ${ATM[b.atm].name}`, ATM[b.atm].wind).mul(ELEV[e], [0.75, 0.95, 1.2][e]).mul(terrain, terrain === '협곡' ? 0.5 : terrain === '능선' ? 1.2 : r === 1 ? 1.1 : 1).mul('국지 편차', 0.9 + 0.2 * s.luck[i]);
      return add(add(a, 'cliff', 1), 'windgap', 1).v;
    }
    case 'geo': return f === 'volcano' || f === 'fault' || f === 'geyser' ? start(fname, bonus * (f === 'geyser' && b.type === 'frozen' ? 0.35 : 1)).v : 0;
    case 'tide':
      if (!wet) return null;
      if (s.frozen[i] || !s.tideShape) return 0;
      return add(start('천체 조석 계수', b.tide).mul('해안 근접도·좁음도', s.tideShape[i]).mul('국지 편차', 0.8 + 0.4 * s.luck[i]), 'channel', 1).v;
    case 'farm': {
      if (b.atm !== 'breathable' && b.atm !== 'mask' || f === 'salt' || !c?.farm) return 0;
      const t = s.temp[i], warm = clamp((t + 6) / 14, 0, 1) * clamp((52 - t) / 18, 0, 1);
      if (warm === 0) return 0;
      const a = start(`${c.name} 피복`, c.farm).mul(T.name, T.farm).mul(`${RELIEF[r]}(토양)`, [1, 0.85, 0.45][r]);
      return add(add(a, 'delta', 1), 'oasis', 1).add('인접 화산·삼각주', s.farmNear[i]).mul(`기온 ${Math.round(t)}℃`, round(warm, 3)).v;
    }
    case 'water': {
      if (wet) return s.frozen[i] ? start('얼어붙은 물', 1.3).v : add(start(WATERS[s.waterKind[i]!], s.waterKind[i] === 'lake' || s.waterKind[i] === 'open' ? 2 : 1.6), 'upwelling', 1).v;
      const shade = s.cover[i] === 'shadeIce';
      const a = asteroid || b.type === 'frozen' ? onCover(start(`${T.name} 기초`, T.water).mul('국지 편차', 0.8 + 0.4 * s.vein[i])) : b.type === 'arid' ? start('건조 행성(대수층만)', 0)
        : b.type === 'barren' ? start(shade ? '극지 그늘의 얼음' : '물 없음', shade ? 0.35 : 0) : b.type === 'volcanic' ? start('화산 천체 기초', T.water)
          : b.type === 'cold' ? start(c!.name, s.cover[i] === 'ice' ? 1.6 : 0.9) : start(`강수량 ${RAIN[s.rain[i]]}`, [0.2, 0.7, 1.2][s.rain[i]]).mul(T.name, T.water);
      add(a, 'aquifer', 1); add(a, 'subocean', 1); add(a, 'crevasse', 1); add(a, 'geyser', 0.6); add(a, 'oasis', 0.8);
      return add(a, 'delta', 1).v;
    }
    case 'ore': {
      const a = onCover(start(`${T.name} 기초`, T.ore).mul(terrain, ORE_TERRAIN[e][r])).mul('광맥 흐름', 0.55 + 0.9 * s.vein[i]).mul('별 금속 함량', round(s.star.metal ** 0.25, 3));
      return add(add(add(a, 'volcano', 0.5), 'fault', 0.5), 'geode', 1).v;
    }
    case 'rare': {
      const a = start(`${T.name} 기초`, T.rare).mul('광맥 흐름', T.rare ? 0.55 + 0.9 * s.vein[i] : 1).add('드문 광상', s.rareSpot[i]);
      return add(add(add(add(a, 'impactM', 1), 'salt', 1), 'geode', 0.5), 'fault', b.atm === 'hostile' ? 0.9 : 0.6, '열수 광상(단층대)').v;
    }
    case 'volatile': {
      const low = b.hydro ? LV.high : T.vol, hot = b.atm === 'hostile';
      const a = onCover(start(b.hydro ? '탄화수소 대기형' : hot ? '기초(공격적 대기로 한 단계 위)' : `${T.name} 기초`, hot ? LEVELS[LEVELS.indexOf(low) + 1] ?? low : low).mul(ELEV[e], [1.1, 1, 0.85][e]).mul('국지 편차', 0.6 + 0.8 * s.gasvein[i]));
      add(a, 'crevasse', 0.5);
      return b.type === 'frozen' ? add(a, 'geyser', 0.8).v : a.v;
    }
    case 'carbon': return asteroid ? start(`${T.name} 기초`, T.carbon!).mul('국지 편차', 0.8 + 0.4 * s.luck[i]).v : f === 'impactC' ? start(fname, bonus).v : 0;
    case 'fission': return asteroid ? start(`${T.name} 기초`, T.fission! * 0.3).mul('국지 편차', 0.8 + 0.4 * s.luck[i]).v : f === 'uranium' ? start(fname, bonus).v : 0;
    case 'fusion': return air || !T.fusion ? 0 : onCover(start(`${T.name} 표토의 헬륨3`, T.fusion)).mul('국지 편차', 0.85 + 0.3 * s.gasvein[i]).v;
    case 'research': return s.research[i] ? start(s.life === i ? '생명 흔적' : fname, s.research[i]).v : 0;
  }
  return null;
}
const cache = new WeakMap<Surface, Record<string, Float32Array>>();
/** 한 항목의 전체 타일 값(해당 없음은 NaN) */
export function layer(s: Surface, key: string): Float32Array {
  let m = cache.get(s);
  if (!m) cache.set(s, m = {});
  return m[key] ??= Float32Array.from({ length: s.N }, (_, i) => calc(s, i, key) ?? NaN);
}
export function tileName(s: Surface, i: number): string {
  if (s.water[i]) return (s.frozen[i] ? '얼어붙은 ' : '') + WATERS[s.waterKind[i]!];
  if (s.cover[i] === 'lavaSea') return '용암 바다';
  const c = coverOf(s, i)!;
  return `${s.relief[i] === 2 && c.rough ? c.rough : c.adj} ${TERRAIN[s.elev[i]][s.relief[i]]}`;
}
/** 가스 행성 궤도 거점의 기초 효율 (5.9 표) */
export const giantOrbit = (b: { giant?: string; flux: number }) => ({ volatile: LV.vhigh, fusion: b.giant === '가스 거인' ? LV.base : LV.mid, solar: b.flux });
