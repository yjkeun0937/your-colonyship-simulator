import resourcesJson from '../data/resources.json';
import facilitiesJson from '../data/facilities.json';
import rulesJson from '../data/rules.json';
import startJson from '../data/start.json';
import type { Amounts, FacilityDef, ResourceDef, ResourceId } from './types';

export const RESOURCES = resourcesJson as ResourceDef[];
export const RESOURCE_IDS = RESOURCES.map((r) => r.id);
export const resource = Object.fromEntries(RESOURCES.map((r) => [r.id, r])) as Record<ResourceId, ResourceDef>;
export const FACILITIES = facilitiesJson as unknown as FacilityDef[];
const byId = new Map(FACILITIES.map((f) => [f.id, f]));
export function facilityDef(id: string): FacilityDef {
  const def = byId.get(id);
  if (!def) throw new Error(`없는 시설: ${id}`);
  return def;
}
export const RULES = rulesJson;
export interface Departure { speed: number; accident: number; reactor: string; drones: number; androids: number; stock: Amounts }
export const START = startJson as unknown as { years: Record<string, Departure>; distance: { keiron: number; min: number; max: number } };

export const entries = (a: Amounts) => Object.entries(a) as [ResourceId, number][];
export const scale = (a: Amounts, k: number): Amounts => Object.fromEntries(entries(a).map(([r, v]) => [r, v * k]));
export const emptyStock = () => Object.fromEntries(RESOURCE_IDS.map((r) => [r, 0])) as Record<ResourceId, number>;
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
