import type { BonusRange } from './rng';

/** 기획 문서 5장의 표. 문서에 없는 수치는 가안이다. */
export type Atmosphere = 'breathable' | 'mask' | 'suit' | 'hostile' | 'none';
export type BodyType = 'terra' | 'ocean' | 'arid' | 'cold' | 'barren' | 'frozen' | 'volcanic' | 'gas' | 'astC' | 'astM' | 'astS';
export type FeatureId = 'uranium' | 'impactC' | 'impactM' | 'volcano' | 'geyser' | 'salt' | 'windgap' | 'delta' | 'cliff' | 'crevasse' | 'oasis' | 'fault' | 'aquifer' | 'cavern' | 'bedrock' | 'permafrost' | 'subocean' | 'geode' | 'channel' | 'upwelling';
export type Depth = '표면' | '지하' | '물';

export const ELEV = ['저고도', '중고도', '고고도'];
export const RELIEF = ['평탄', '완만', '험준'];
export const RAIN = ['희소', '평균', '과다'];
export const TERRAIN = [['평원', '구릉', '협곡'], ['고원', '산지', '단애'], ['고산 대지', '능선', '산맥']];
export const ATM: Record<Atmosphere, { name: string; icon: string; build: number; wind: number; heat: number }> = {
  breathable: { name: '호흡 가능', icon: '🙂', build: 1, wind: 1, heat: 1 },
  mask: { name: '마스크', icon: '😷', build: 1.1, wind: 1, heat: 1 },
  suit: { name: '압력복', icon: '🧑‍🚀', build: 1.3, wind: 0.4, heat: 0.7 },
  hostile: { name: '공격적', icon: '☠', build: 1.5, wind: 1.5, heat: 0.6 },
  none: { name: '대기 없음', icon: '✕', build: 1.3, wind: 0, heat: 0.3 },
};
/** 지표 피복. farm = 농업 계수, adj = 타일 이름에 붙는 말, gain·cost = 자원 효율과 건설비 배율 (5.7) */
export interface CoverDef { name: string; adj: string; rough?: string; farm: number; gain?: Record<string, number>; cost?: number }
export const COVER: Record<string, CoverDef> = {
  desert: { name: '사막', adj: '사막', rough: '암석 사막', farm: 0.15 },
  grass: { name: '초원·온대림', adj: '초원', rough: '암반', farm: 1.25 },
  jungle: { name: '우림', adj: '우림', rough: '암벽 계곡림', farm: 0.95 },
  steppe: { name: '건조 스텝', adj: '스텝', rough: '암석 황무지', farm: 0.45 },
  forest: { name: '중고도 삼림', adj: '삼림', rough: '암벽 삼림', farm: 0.9 },
  cloud: { name: '운무림', adj: '운무림', rough: '암벽 운무림', farm: 0.7 },
  barrenHigh: { name: '고산 황무지', adj: '황무지', farm: 0.05 },
  tundra: { name: '툰드라', adj: '툰드라', farm: 0.15 },
  ice: { name: '만년설·빙하', adj: '만년설', farm: 0 },
  drySand: { name: '사막', adj: '사막', rough: '암석 사막', farm: 0 },
  dryRock: { name: '암석 황무지', adj: '암석 황무지', farm: 0 },
  dryHigh: { name: '고산 황무지', adj: '황무지', farm: 0 },
  frostSoil: { name: '동토', adj: '동토', farm: 0 },
  regolith: { name: '레골리스', adj: '레골리스', farm: 0, gain: { fusion: 1.1 } },
  rock: { name: '암반', adj: '암반', farm: 0, gain: { ore: 1.1, fusion: 0.7 } },
  shadeIce: { name: '그늘 얼음', adj: '그늘 얼음', farm: 0 },
  icefield: { name: '빙원', adj: '빙원', farm: 0 },
  icecliff: { name: '얼음 절벽', adj: '얼음', farm: 0 },
  icecrack: { name: '균열 빙원', adj: '균열 빙원', farm: 0, gain: { water: 1.2 } },
  lava: { name: '용암 평원', adj: '용암', farm: 0, gain: { ore: 1.1 }, cost: 1.2 },
  basalt: { name: '현무암', adj: '현무암', farm: 0 },
  ash: { name: '화산재', adj: '화산재', farm: 0, gain: { volatile: 1.3, solar: 0.9 } },
  lavaSea: { name: '용암 바다', adj: '용암 바다', farm: 0 },
};
export const COVER_TABLE = [['desert', 'grass', 'jungle'], ['steppe', 'forest', 'cloud'], ['barrenHigh', 'tundra', 'ice']];
export type WaterKind = 'lake' | 'near' | 'deep' | 'open';
export const WATERS: Record<WaterKind, string> = { lake: '호수', near: '근해', deep: '원양', open: '드러난 바다' };

export const LV = { none: 0, trace: 0.03, low: 0.4, mid: 0.7, base: 1, high: 1.5, vhigh: 2.5 };
/** 유형별 고도·기복·강수량의 누적 비율(5.8)과 기초 자원(5.9 표의 단계를 숫자로 바꾼 가안) */
export interface TypeDef {
  name: string; icon: string; elev: [number, number]; rel: [number, number]; rain?: [number, number];
  farm: number; water: number; ore: number; rare: number; vol: number; carbon?: number; fission?: number; fusion?: number;
}
const gas: TypeDef = { name: '가스 행성', icon: '🪐', elev: [0, 0], rel: [0, 0], farm: 0, water: 0, ore: 0, rare: 0, vol: 0 };
export const TYPES: Record<BodyType, TypeDef> = {
  terra: { name: '지구형', icon: '🌍', elev: [0.45, 0.8], rel: [0.45, 0.8], rain: [0.3, 0.75], farm: 1, water: 1, ore: LV.base, rare: 0.1, vol: LV.base },
  ocean: { name: '해양', icon: '🌊', elev: [0.55, 0.87], rel: [0.4, 0.8], rain: [0.05, 0.4], farm: 0.8, water: 1.2, ore: LV.low, rare: 0.1, vol: LV.base },
  arid: { name: '건조', icon: '🏜', elev: [0.4, 0.78], rel: [0.5, 0.82], rain: [0.88, 0.985], farm: 0.8, water: 0, ore: LV.base, rare: 0, vol: LV.low },
  cold: { name: '한랭', icon: '❄', elev: [0.45, 0.8], rel: [0.45, 0.78], rain: [0.35, 0.8], farm: 0.8, water: 1.2, ore: LV.base, rare: 0.1, vol: LV.low },
  barren: { name: '불모', icon: '🌑', elev: [0.45, 0.8], rel: [0.4, 0.75], farm: 0, water: 0, ore: LV.base, rare: 0, vol: LV.trace, fusion: LV.base },
  frozen: { name: '빙결', icon: '🧊', elev: [0.5, 0.85], rel: [0.5, 0.82], farm: 0, water: LV.high, ore: LV.low, rare: 0, vol: LV.low, fusion: LV.low },
  volcanic: { name: '화산', icon: '🌋', elev: [0.4, 0.72], rel: [0.35, 0.7], farm: 0, water: 0.2, ore: LV.high, rare: 0.7, vol: LV.low, fusion: LV.mid },
  gas,
  astC: { name: 'C형(탄소질) 소행성', icon: '☄', elev: [0.4, 0.75], rel: [0.3, 0.7], farm: 0, water: LV.mid, ore: LV.low, rare: LV.low, vol: LV.mid, carbon: LV.high, fission: LV.low, fusion: LV.mid },
  astM: { name: 'M형(금속질) 소행성', icon: '☄', elev: [0.4, 0.75], rel: [0.3, 0.7], farm: 0, water: LV.low, ore: LV.high, rare: LV.high, vol: LV.low, carbon: LV.low, fission: LV.low, fusion: LV.mid },
  astS: { name: 'S형(규산염) 소행성', icon: '☄', elev: [0.4, 0.75], rel: [0.3, 0.7], farm: 0, water: LV.low, ore: LV.base, rare: LV.mid, vol: LV.low, carbon: LV.low, fission: LV.high, fusion: LV.mid },
};
export const ORE_TERRAIN = [[0.8, 1.05, 1.25], [0.85, 1.2, 1.15], [0.8, 1, 1.35]];
export const BUILD_TERRAIN = [[1, 1.1, 1.5], [1.05, 1.25, 1.6], [1.2, 1.35, 1.9]];

/** 특이 지형. 보너스 분포(중앙값 m, 퍼짐 s, 하한, 상한)는 우라늄 광맥 말고는 모두 가안 */
export interface FeatureDef { name: string; where: Depth; bonus: BonusRange | null; main: string | null; note: string; research?: boolean }
const F = (name: string, where: Depth, b: [number, number, number, number] | null, main: string | null, note: string, research = false): FeatureDef => ({ name, where, bonus: b && { m: b[0], s: b[1], lo: b[2], hi: b[3] }, main, note, research });
export const FEATURES: Record<FeatureId, FeatureDef> = {
  uranium: F('우라늄 광맥', '지하', [0.3, 0.8, 0.1, 2], '분열 연료', '분열 연료를 얻는 유일한 지형'),
  impactC: F('C형 소행성 추락지', '표면', [0.8, 0.4, 0.3, 2], '결정질 탄소', '태양광 −5%', true),
  impactM: F('M형 소행성 추락지', '표면', [0.8, 0.4, 0.3, 2], '희소 광석', '태양광 −10%', true),
  volcano: F('화산', '표면', [1, 0.35, 0.4, 2.5], '지열', '일반 광석 증가, 인접 농업 증가. 낮은 확률로 분화', true),
  geyser: F('간헐천', '표면', [0.55, 0.3, 0.25, 1.2], '지열', '물 증가. 부식성 증기로 유지비 증가'),
  salt: F('염호', '표면', [0.7, 0.4, 0.25, 1.8], '희소 광석', '농업 불가'),
  windgap: F('바람길', '표면', [0.45, 0.35, 0.15, 1.2], '풍력', '일반 시설 유지비 소폭 증가'),
  delta: F('삼각주', '표면', [0.6, 0.3, 0.25, 1.3], '농업', '담수 풍부, 인접 농업 증가. 홍수 위험, 연약 지반'),
  cliff: F('해안 절벽', '표면', [0.5, 0.35, 0.2, 1.3], '풍력', '침식으로 유지비 소폭 증가'),
  crevasse: F('크레바스 지대', '표면', [0.5, 0.35, 0.2, 1.2], '물', '휘발물질 증가, 건설비 증가. 낮은 확률로 균열 확장', true),
  oasis: F('오아시스', '표면', [0.8, 0.3, 0.4, 1.6], '농업', '물 증가. 사막의 식량 거점'),
  fault: F('단층대', '지하', [0.6, 0.4, 0.2, 1.6], '지열', '일반·희소 광석 증가. 낮은 확률로 지진, 대형 구조물 건설비 증가', true),
  aquifer: F('대수층', '지하', [0.8, 0.35, 0.3, 1.8], '물', '땅속에 고인 물'),
  cavern: F('지하 공동', '지하', null, null, '방사선·극한 기온·폭풍을 막는 지하 거주구 보너스', true),
  bedrock: F('안정 암반', '지하', null, null, '대형 구조물·이착륙장·저장 시설에 알맞은 땅'),
  permafrost: F('영구동토', '지하', null, null, '건설비 증가, 발열 시설은 지반 침하'),
  subocean: F('얼음 아래 바다', '지하', [0.8, 0.35, 0.3, 1.8], '물', '두꺼운 얼음층 아래의 바다', true),
  geode: F('거대 정동', '지하', [0.2, 0.3, 0.1, 0.4], '일반 광석', '희소 광석도 조금 증가'),
  channel: F('조류 수로', '물', [0.5, 0.4, 0.2, 1.5], '조력', '해협 또는 좁은 만'),
  upwelling: F('원인 불명의 거대 상승 수류', '물', [1.2, 0.3, 0.6, 2.5], '물', '얼음 아래에서 따뜻한 물이 끊임없이 솟아오릅니다. 원인은 알 수 없습니다.'),
};
export const isHidden = (f: FeatureId | null) => f !== null && FEATURES[f].where === '지하';
/** 놓는 순서. 한 타일에 하나만 놓인다 */
export const FEATURE_ORDER: FeatureId[] = ['uranium', 'impactC', 'impactM', 'volcano', 'windgap', 'delta', 'oasis', 'cliff', 'geyser', 'salt', 'crevasse', 'subocean', 'fault', 'geode', 'aquifer', 'cavern', 'permafrost', 'bedrock'];
/** 기준 발생률과 유형별 배수 (5.8 가중치 표). 없는 유형에는 나오지 않는다 */
type Weights = Partial<Record<BodyType, number>>;
const land = { terra: 1, ocean: 1, arid: 1, cold: 1 };
export const RATES: Partial<Record<FeatureId, [number, Weights]>> = {
  volcano: [0.035, { ...land, barren: 0.2, volcanic: 6 }],
  geyser: [0.015, { ...land, volcanic: 1.3 }],
  fault: [0.025, { ...land, barren: 1, volcanic: 1.5 }],
  impactM: [0.005, { ...land, barren: 3, volcanic: 1 }],
  impactC: [0.004, { ...land, barren: 3, frozen: 0.5, volcanic: 1 }],
  salt: [0.035, { ...land, arid: 1.5 }],
  oasis: [0.002, { terra: 1.5, ocean: 2, arid: 1 }],
  aquifer: [0.03, { ...land, arid: 1.5, cold: 0.5 }],
  cavern: [0.02, { ...land, barren: 1.5, volcanic: 2 }],
  geode: [0.005, { ...land, barren: 0.5, volcanic: 1.5 }],
  permafrost: [0.1, { ...land, cold: 2.5 }],
  bedrock: [0.035, { ...land, barren: 1, frozen: 1, volcanic: 1 }],
  uranium: [0.015, { ...land, barren: 1, volcanic: 1 }],
  delta: [0.12, { terra: 1, ocean: 1 }],
};
export const RESEARCH: BonusRange = { m: 0.15, s: 0.3, lo: 0.05, hi: 0.4 };

export type StarClass = 'F' | 'G' | 'K' | 'M';
/** erosion = 별의 대기 침식 계수 (5.3) */
export const STARS: Record<StarClass, { rate: number; mass: [number, number]; erosion: number; flare: [string, number][]; color: string }> = {
  F: { rate: 0.12, mass: [1.1, 1.4], erosion: 0.8, flare: [['낮음', 0.8], ['보통', 0.2]], color: '#f3f0ff' },
  G: { rate: 0.28, mass: [0.85, 1.1], erosion: 1, flare: [['낮음', 0.6], ['보통', 0.4]], color: '#fff0b8' },
  K: { rate: 0.32, mass: [0.6, 0.85], erosion: 1.5, flare: [['보통', 0.55], ['높음', 0.45]], color: '#ffc27a' },
  M: { rate: 0.28, mass: [0.2, 0.55], erosion: 3, flare: [['높음', 0.45], ['매우 높음', 0.55]], color: '#ff8d62' },
};
export const FIELD: Record<string, number> = { 강함: 0.6, 보통: 0.85, 약함: 1.1, 없음: 1.3 };
export const FLARE: Record<string, number> = { 낮음: 0.9, 보통: 1, 높음: 1.2, '매우 높음': 1.45 };
/** 미행성 모디파이어 (5.1): 밀도 하나 + 특성 하나 */
export const DENSITY: [string, number][] = [['희박', 30], ['보통', 50], ['조밀', 20]];
export const DENSITY_RATE: Record<string, number> = { 희박: 0.7, 보통: 1, 조밀: 1.5 };
const trait = (c: number[]): [string, number][] => ['얼음질', '탄화수소질', '탄소질', '규산염질', '금속질'].map((n, i) => [n, c[i]]);
export const SWARM: Record<string, [string, number][]> = { astC: trait([30, 30, 25, 10, 5]), astS: trait([10, 10, 10, 45, 25]), astM: trait([5, 5, 5, 40, 45]) };
export const SWARM_RESOURCE: Record<string, string> = { 얼음질: '물', 탄화수소질: '휘발물질', 탄소질: '결정질 탄소', 규산염질: '일반 광석', 금속질: '희소 광석' };
export const ODD_AIR = {
  high: { name: '비정상적 고압 대기', note: '이 천체는 모델이 예측한 것보다 비정상적으로 두꺼운 대기를 가지고 있습니다.' },
  low: { name: '비정상적 희박 대기', note: '이 천체는 모델이 예측한 것보다 비정상적으로 희박한 대기를 가지고 있습니다.' },
};
