import { hubOf } from './site';
import type { Colony, GameState, SiteItem } from './types';

/** 여럿이어도 가장 높은 티어 하나의 효과만 나는 시설과 그 범위: 천체계, 항성계, 거점 */
export const ONCE: Record<string, 'hub' | 'system' | 'colony'> = { spaceControl: 'hub', defense: 'hub', observatory: 'system', medical: 'colony' };
/** 묶음에 담은 것 */
export type Planned = Pick<SiteItem, 'type' | 'tier' | 'repair'>;
export interface Twin { colony: Colony | null; tier: number; now: '가동 중' | '쉬는 중' | '파손됨' | '공사 중' | '지을 예정' }
/** 지으려는 자리와 같은 범위에 이미 있거나 지을 예정인 같은 시설. 높은 티어부터 (13.17) */
export function twinsOf(state: GameState, type: string, bodyId: string, colony: Colony | null, draft: Planned[] = []): Twin[] {
  const scope = ONCE[type], out: Twin[] = [];
  if (!scope) return out;
  const near = (body: string, c: Colony | null) => scope === 'system' || (scope === 'hub' ? hubOf(state, body) === hubOf(state, bodyId) : !!c && c === colony);
  for (const c of state.colonies) if (!c.abandoned && near(c.bodyId, c)) for (const f of c.facilities) if (f.type === type) out.push({ colony: c, tier: f.tier ?? 1, now: f.broken ? '파손됨' : f.demolishing ? '공사 중' : f.idle ? '쉬는 중' : '가동 중' });
  for (const m of state.missions) {
    const c = state.colonies.find((x) => x.id === (m.kind === 'expedition' ? m.to : m.colonyId)) ?? null;
    if (m.kind === 'build' && m.type === type && c && near(c.bodyId, c)) out.push({ colony: c, tier: m.tier ?? 1, now: '지을 예정' });
    if (m.kind === 'expedition' && near(m.body, c)) for (const x of m.items) if (x.type === type && !x.repair) out.push({ colony: c, tier: x.tier ?? 1, now: '지을 예정' });
  }
  for (const x of draft) if (x.type === type && !x.repair) out.push({ colony, tier: x.tier ?? 1, now: '지을 예정' });
  return out.sort((a, b) => b.tier - a.tier);
}
