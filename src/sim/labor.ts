import { facilityDef } from './data';
import type { Colony, Crew, Facility, Mission } from './types';

/** 배분 순서 (6.6): 1 생명유지, 2 식량·물, 3 에너지, 4 일손, 5 그 밖, 6 연구 */
export function stageOf(type: string): number {
  const d = facilityDef(type);
  if (d.housing) return 1;
  if (d.category === '식량' || type === 'waterPump') return 2;
  if (d.category === '에너지') return 3;
  return d.category === '연구' ? 6 : 5;
}
export const running = (f: Facility) => !f.idle && !f.demolishing;

export function crewOf(missions: Mission[], colonyId: number): Crew {
  const sum = { drone: 0, android: 0, human: 0 };
  for (const m of missions) if (m.colonyId === colonyId && m.status === 'active') {
    sum.drone += m.crew.drone; sum.android += m.crew.android; sum.human += m.crew.human;
  }
  return sum;
}
export interface LaborPlan { fill: Map<number, Crew & { total: number }>; used: Crew; spare: Crew; need: number }

/**
 * 관리력 배치 (8.2). 먼저 배분 순서대로 시설마다 채울 양을 정하고,
 * 그 양을 드론 → 안드로이드 → 사람 순으로 채운다. 기계는 1차 시설(식량·채취)부터 맡는다.
 */
export function assignLabor(colony: Colony, supply: Crew): LaborPlan {
  const list = colony.facilities.filter((f) => running(f) && facilityDef(f.type).grade !== 'auto').map((f) => {
    const def = facilityDef(f.type);
    return { id: f.id, grade: def.grade, stage: stageOf(f.type), primary: def.category === '식량' || def.category === '채취' };
  });
  // 등급별로 쓸 수 있는 일손: 사람 / 사람+안드로이드 / 모두
  const left = { human: supply.human, android: supply.human + supply.android, drone: supply.human + supply.android + supply.drone };
  const amount = new Map<number, number>();
  for (const stage of [1, 2, 3, 5, 6]) {
    const n = { human: 0, android: 0, drone: 0 };
    for (const f of list) if (f.stage === stage) n[f.grade as 'human' | 'android' | 'drone']++;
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
  const fill = new Map(list.map((f) => [f.id, { drone: 0, android: 0, human: 0, total: amount.get(f.id)! }]));
  const spare = { ...supply };
  const put = (who: keyof Crew, ok: (g: string) => boolean) => {
    for (const primary of [true, false]) for (const f of list) {
      if (f.primary !== primary || !ok(f.grade)) continue;
      const c = fill.get(f.id)!, x = Math.min(spare[who], c.total - c.drone - c.android - c.human);
      if (x > 0) { c[who] += x; spare[who] -= x; }
    }
  };
  put('drone', (g) => g === 'drone');
  put('android', (g) => g !== 'human');
  put('human', () => true);
  const used = { drone: supply.drone - spare.drone, android: supply.android - spare.android, human: supply.human - spare.human };
  return { fill, used, spare, need: list.length };
}
