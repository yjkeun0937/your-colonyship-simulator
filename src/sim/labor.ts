import { RULES, defOf, facilityDef } from './data';
import { optionId } from './policy';
import { factor, fieldOf } from './effects';
import type { Colony, Crew, Facility, GameState, Mission } from './types';

export const noCrew = (): Crew => ({ ai: 0, human: 0, drone: 0, android: 0 });
export const crewSize = (c: Crew) => c.ai + c.human + c.drone + c.android;

/** 관리력을 채우는 순서. 일손 배치 정책이 정한다 (8.2) */
export const orderOf = (state: GameState, colony: number) => RULES.labor.order[optionId(state, 'hands', colony) as 'people' | 'machines'] as (keyof Crew)[];
/** 배분 순서 (6.6): 1 생명유지, 2 식량·물, 3 에너지, 4 일손, 5 그 밖, 6 연구 */
export function stageOf(type: string): number {
  const d = facilityDef(type);
  if (d.housing || d.podRoom) return 1;
  if (d.category === '식량' || type === 'waterPump') return 2;
  if (d.category === '에너지') return 3;
  return d.category === '연구' ? 6 : 5;
}
/** 시설 하나가 바라는 관리력. 자동화 연구가 줄인다 (8.2, 10.7) */
export const laborNeed = (state: GameState, c: Colony, type: string) => (facilityDef(type).grade === 'auto' ? 0 : (facilityDef(type).staff ?? 1) * factor(state, `labor.${fieldOf(type)}`, c.id) * factor(state, 'labor.all', c.id));
/** 기계 1단위가 내는 관리력 (8.2) */
export const mightOf = (state: GameState) => ({ drone: factor(state, 'labor.drone'), android: factor(state, 'labor.android') });
export const running = (f: Facility) => !f.idle && !f.demolishing && !f.broken;

export function crewOf(missions: Mission[], colonyId: number): Crew {
  const sum = noCrew();
  for (const m of missions) if (m.colonyId === colonyId && m.status === 'active') {
    for (const k of ['ai', 'human', 'drone', 'android'] as const) sum[k] += m.crew[k];
  }
  return sum;
}
/** total = 채운 비율, need = 바라는 관리력 */
export interface LaborPlan { fill: Map<number, Crew & { total: number; need: number }>; used: Crew; spare: Crew; need: number }

/**
 * 관리력 배치 (8.2). 먼저 배분 순서대로 시설마다 채울 양을 정하고,
 * 그 양을 rules.json의 배치 순서(기본은 메인 AI, 사람 먼저)대로 채운다. 기계는 1차 시설(식량·채취)부터, 사람은 그 반대로 맡는다.
 */
export function assignLabor(state: GameState, colony: Colony, supply: Crew): LaborPlan {
  const list = colony.facilities.filter((f) => running(f) && facilityDef(f.type).grade !== 'auto').map((f) => {
    const def = facilityDef(f.type);
    return { id: f.id, need: laborNeed(state, colony, f.type), grade: def.grade, stage: stageOf(f.type), primary: def.category === '식량' || def.category === '채취' };
  });
  // 등급별로 쓸 수 있는 일손: 사람 / 사람+메인 AI+안드로이드 / 모두
  const left = { human: supply.human, android: supply.human + supply.ai + supply.android, drone: crewSize(supply) };
  const amount = new Map<number, number>();
  for (const stage of [1, 2, 3, 5, 6]) {
    const n = { human: 0, android: 0, drone: 0 };
    for (const f of list) if (f.stage === stage) n[f.grade as 'human' | 'android' | 'drone'] += f.need;
    const ratio = { human: 0, android: 0, drone: 0 };
    let open: ('human' | 'android' | 'drone')[] = (['human', 'android', 'drone'] as const).filter((g) => n[g] > 0);
    // 모두 같은 비율로 올리다가 일손이 바닥난 등급부터 멈춘다
    while (open.length) {
      const has = (g: 'human' | 'android' | 'drone') => (open.includes(g) ? n[g] : 0);
      const h = has('human'), a = h + has('android'), d = a + has('drone');
      const step = Math.max(0, Math.min(1 - ratio[open[0]], h ? left.human / h : Infinity, a ? left.android / a : Infinity, left.drone / d));
      for (const g of open) ratio[g] += step;
      left.human -= step * h; left.android -= step * a; left.drone -= step * d;
      if (ratio[open[0]] > 1 - 1e-9) break;
      const e = 1e-9;
      open = left.drone <= e ? [] : left.android <= e ? open.filter((g) => g === 'drone') : left.human <= e ? open.filter((g) => g !== 'human') : [];
    }
    for (const f of list) if (f.stage === stage) amount.set(f.id, ratio[f.grade as 'human' | 'android' | 'drone']);
  }
  const fill = new Map(list.map((f) => [f.id, { ...noCrew(), total: amount.get(f.id)!, need: f.need }]));
  const spare = { ...supply };
  // 할 수 있는 사람이 적은 등급부터 채워야 뒤에 오는 일손이 남은 자리를 모두 맡을 수 있다
  const grades = { ai: ['android', 'drone'], human: ['human', 'android', 'drone'], android: ['android', 'drone'], drone: ['drone'] };
  for (const who of orderOf(state, colony.id)) for (const grade of grades[who]) for (const primary of who === 'human' ? [false, true] : [true, false]) {
    for (const f of list) {
      if (f.grade !== grade || f.primary !== primary) continue;
      const c = fill.get(f.id)!, x = Math.min(spare[who], c.total * c.need - crewSize(c));
      if (x > 0) { c[who] += x; spare[who] -= x; }
    }
  }
  const used = { ai: supply.ai - spare.ai, drone: supply.drone - spare.drone, android: supply.android - spare.android, human: supply.human - spare.human };
  return { fill, used, spare, need: list.reduce((a, f) => a + f.need, 0) };
}
export const aiLabor = (state: GameState, c: Colony) => factor(state, 'labor.ai') * c.facilities.reduce((a, f) => a + (running(f) ? defOf(f).ai ?? 0 : 0), 0);
/** 가동과 보관을 합친, 거점이 낼 수 있는 관리력 */
export const fullSupply = (state: GameState, c: Colony): Crew => { const k = mightOf(state); return { ai: aiLabor(state, c), drone: (c.drones.active + c.drones.stored) * k.drone, android: (c.androids.active + c.androids.stored) * k.android, human: c.people * factor(state, 'labor.human', c.id) }; };
/**
 * 등급별로 남는 관리력. 시설과 공사를 모두 채우고 남는 양이며, 음수면 그만큼 모자란다.
 * 사람 전용 자리는 사람만 맡을 수 있어 값이 등급마다 다르다. balance는 가장 빠듯한 값(모자랄 때) 또는 전체 남는 양이다.
 */
export function laborRoom(state: GameState, colony: Colony) {
  const n = { human: 0, android: 0, drone: 0 }, s = fullSupply(state, colony), crew = crewOf(state.missions, colony.id);
  for (const f of colony.facilities) { const g = facilityDef(f.type).grade; if (running(f) && g !== 'auto') n[g] += laborNeed(state, colony, f.type); }
  const drone = crewSize(s) - n.human - n.android - n.drone - crewSize(crew);
  const android = Math.min(drone, s.human + s.ai + s.android - n.human - n.android), human = Math.min(android, s.human - n.human);
  return { human, android, drone, auto: Infinity, balance: human < 0 ? human : drone };
}
