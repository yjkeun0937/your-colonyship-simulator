import resourcesJson from '../data/resources.json';
import facilitiesJson from '../data/facilities.json';
import rulesJson from '../data/rules.json';
import startJson from '../data/start.json';
import techsJson from '../data/techs.json';
import megaJson from '../data/mega.json';
import scoreJson from '../data/score.json';
import type { Amounts, AxisName, FacilityDef, Field, MegaId, ResourceDef, ResourceId } from './types';

export const RESOURCES = resourcesJson as ResourceDef[];
export const RESOURCE_IDS = RESOURCES.map((r) => r.id);
export const resource = Object.fromEntries(RESOURCES.map((r) => [r.id, r])) as Record<ResourceId, ResourceDef>;
const round = (v: number, unit: number) => Math.round(v / unit) * unit;
/** 배율이 있는 시설은 모든 티어의 비용에 곱하고 25 단위로 맞춘다 (7.4) */
const rated = (cost: Amounts, rate: number): Amounts => Object.fromEntries((Object.entries(cost) as [ResourceId, number][]).map(([r, v]) => [r, Math.max(25, round(v * rate, 25))])) as Amounts;
/** 1티어의 비용. 초반 시설은 금속이 싸고, 시설마다 따로 정한 값이 있으면 그 값을 쓴다. 개척선 전용 시설은 짓지 않으므로 그대로 둔다 */
function priced(def: FacilityDef): FacilityDef {
  const off = def.place === 'ship' ? undefined : (rulesJson.tiers.first as Record<string, Amounts>)[def.tech];
  if (!off && !def.first && !def.rate) return def;
  const list = (Object.entries(def.cost) as [ResourceId, number][]).map(([r, v]) => [r, v * (off?.[r] ?? 1)] as const);
  const cost = def.rate ? rated(Object.fromEntries(list) as Amounts, def.rate) : Object.fromEntries(list.map(([r, v]) => [r, def.first?.[r] ?? round(v, 50)]).filter(([, v]) => v)) as Amounts;
  return { ...def, cost, full: def.cost };
}
export const FACILITIES = (facilitiesJson as unknown as FacilityDef[]).map(priced);
/** 기술 (10.10). 배열의 순서가 분야마다의 기본 줄 순서다 */
export interface TechDef { id: string; field: Field; stage: number; name: string; text: string; /** 이 출발 연도부터 가지고 시작 */ have?: number; unlock?: [string, number][]; effects?: [string, number][]; mega?: string[]; rings?: number; ship?: number; needs?: string[]; order?: 'energy' | 'all'; policy?: string[] }
/** 아직 만들지 않은 시설을 여는 줄은 뺀다 */
export const TECHS = (techsJson as unknown as TechDef[]).map((t) => (t.unlock ? { ...t, unlock: t.unlock.filter(([id]) => FACILITIES.some((f) => f.id === id)) } : t));
export const RULES = rulesJson;
export const SCORE = scoreJson;
export interface MegaStage { name: string; months: number; cost: Amounts; crew: number; star?: [string, string] }
export interface MegaDef { id: MegaId; name: string; icon: string; where: 'orbit' | 'megayard' | 'tile'; needs?: MegaId; size: 'big' | 'small'; axes: Partial<Record<AxisName, number>>; many?: boolean; text: string; stages: MegaStage[] }
export const MEGA = megaJson as unknown as { prep: MegaStage; ark: { cargo: Amounts; sizes: { name: string; units: number; k: number }[] }; share: number[]; list: MegaDef[] };
export const megaDef = (id: MegaId) => MEGA.list.find((x) => x.id === id)!;
/** 소수 계산의 찌꺼기를 없앤다: 4.050000000000001 → 4.05 */
const tidy = (v: number) => Math.round(v * 1e6) / 1e6;
const byId = new Map(FACILITIES.map((f) => [f.id, f])), tiered = new Map<string, FacilityDef>();
/** 시설의 값. 티어를 주면 그 티어의 비용과 입출력이다 (7.4, 10.2) */
export function facilityDef(id: string, tier = 1): FacilityDef {
  const def = byId.get(id);
  if (!def) throw new Error(`없는 시설: ${id}`);
  if (tier <= 1 || !def.up && !def.spaceUp) return def;
  const key = `${id}|${tier}`, old = tiered.get(key);
  if (old) return old;
  const T = RULES.tiers, i = tier - 1, center = !!def.unique, times = (a: Amounts, k: number) => Object.fromEntries((Object.entries(a) as [ResourceId, number][]).map(([r, v]) => [r, tidy(v * k)])) as Amounts;
  const cost: Amounts = Object.fromEntries((Object.entries(def.full ?? def.cost) as [ResourceId, number][]).map(([r, v]) => [r, round(v * (center ? T.baseCost : T.cost)[i], 50)]));
  for (const [r, v] of Object.entries((T.extra as unknown as Record<string, Amounts[]>)[def.tech][i]) as [ResourceId, number][]) cost[r] = (cost[r] ?? 0) + v;
  const inputs: Amounts = {};
  for (const [r, v] of Object.entries(def.inputs) as [ResourceId, number][]) { const next = def.later?.[r]; inputs[next?.[0] ?? r] = tidy(v * (next?.[1] ?? 1) * T.input[i]); }
  const living = (center ? T.base : T.living)[i], out: FacilityDef = {
    ...def, name: def.up?.[i - 1] ?? def.spaceUp?.[i - 1] ?? def.name, space: def.space && (def.spaceUp?.[i - 1] ?? def.space), cost: def.rate ? rated(cost, def.rate) : cost, days: tidy(def.days * T.days[i]), inputs, outputs: times(def.outputs, (center ? T.base : T.output)[i]),
    ...(def.raw.length ? { raw: def.raw.map((r) => def.later?.[r]?.[0] ?? r) } : {}), ...(def.heat ? { heat: tidy(def.heat * T.input[i]) } : {}), ...(def.heatInput ? { heatInput: tidy(def.heatInput * T.input[i]) } : {}),
    ...(def.housing ? { housing: tidy(def.housing * living) } : {}), ...(def.comfort ? { comfort: tidy(def.comfort * living) } : {}), ...(def.baseCap ? { baseCap: def.baseCap * T.base[i] } : {}), ...(def.storage ? { storage: { ...def.storage, amount: def.storage.amount * T.storage[i] } } : {}),
    ...(def.research ? { research: def.research * T.research[i] } : {}), ...(def.grows ? { growsBy: T.output[i] } : {}), ...(def.radiates ? { radiates: tidy(def.radiates * T.output[i]) } : {}), ...(def.capture ? { capture: tidy(def.capture * T.output[i]) } : {}), ...(def.launches ? { launches: def.launches * T.launches[i] } : {}), ...(def.beam ? { beam: def.beam * T.beam[i] } : {}), ...(def.shuttles && !center ? { shuttles: T.shuttles[i] } : {}),
  };
  tiered.set(key, out);
  return out;
}
/** 지은 시설이나 지을 시설의 값 */
export const defOf = (x: { type: string; tier?: number }) => facilityDef(x.type, x.tier);
/** 그 시설의 가장 높은 티어. 우주에는 없는 티어가 있다 */
export const topTier = (id: string, space = false) => { const d = facilityDef(id), names = space ? d.spaceUp : d.up; return 1 + (names?.filter((x) => x).length ?? 0); };
const unlockedBy = new Map<string, TechDef>();
for (const t of TECHS) for (const [f, tier] of t.unlock ?? []) unlockedBy.set(`${f}|${tier}`, t);
/** 그 시설의 그 티어를 여는 기술. 개척선 전용 시설에는 없다 */
export const techFor = (type: string, tier = 1) => unlockedBy.get(`${type}|${tier}`);
export const techById = new Map(TECHS.map((t) => [t.id, t]));
export interface Departure { speed: number; accident: number; reactor: string; survival: number; sleep: [number, number]; spare: number; grade: number; basic: Amounts; holds: Amounts[]; machines: string[] }
export const START = startJson as unknown as Omit<typeof startJson, 'years' | 'grade' | 'luck'> & { grade: { weights: Record<string, number>; cuts: number[]; flare: Record<string, number>; normal: number; air: Record<string, number>; resource: Record<string, number[]> }; luck: Record<string, [number, number]>; years: Record<string, Departure>; distance: { keiron: number; min: number; max: number } };

export const entries = (a: Amounts) => Object.entries(a) as [ResourceId, number][];
export const scale = (a: Amounts, k: number): Amounts => Object.fromEntries(entries(a).map(([r, v]) => [r, v * k]));
export const emptyStock = () => Object.fromEntries(RESOURCE_IDS.map((r) => [r, 0])) as Record<ResourceId, number>;
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
