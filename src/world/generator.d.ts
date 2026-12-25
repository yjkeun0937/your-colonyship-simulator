export interface Star { name: string; type: string; cls: string; lum: number; mass: number; flare: string; metal: number }
export type Atmosphere = 'breathable' | 'mask' | 'suit' | 'hostile' | 'none';
export interface Body {
  id: string; kind: 'planet' | 'moon' | 'asteroid' | 'belt'; name: string; type: string; au: number; atm: Atmosphere;
  gravity: number; temp: number; cols: number; rows: number; area: number; heat: number; flux: number; water: number; seed: number; inHz?: boolean;
}
export interface StarSystem { star: Star; bodies: Body[]; seed: number | string }
export interface Surface {
  body: Body; star: Star; w: number; h: number; N: number; ring: Int32Array; land: number[]; lat: Float32Array;
  water: Uint8Array; waterKind: (string | null)[]; frozen: Uint8Array; elev: Int8Array; relief: Int8Array; rain: Int8Array;
  temp: Float32Array; cover: (string | null)[]; feature: (string | null)[];
}
/** 계산 과정 한 줄: [이름, 기호('' = 기준값), 값] */
export type TraceRow = [string, '' | '×' | '+', number];
export const TERRAIN: string[][];
export const ELEV: string[];
export const RELIEF: string[];
export const RAIN: string[];
export const ATM: Record<Atmosphere, { name: string; build: number; wind: number; heat: number }>;
export const TYPES: Record<string, { name: string }>;
export const COVER: Record<string, { name: string }>;
export const FEATURES: Record<string, { name: string; note: string }>;
export const METRICS: Record<string, { name: string; group: string; unit: string; bad?: boolean; desc?: string }>;
export function generateSystem(options: { seed?: number; preset?: string; hab?: string }): StarSystem;
export function generateSurface(body: Body, star: Star): Surface;
export function calc(s: Surface, tile: number, metric: string, trace?: TraceRow[]): number | null;
export function layer(s: Surface, metric: string): Float32Array;
export function tileName(s: Surface, tile: number): string;
export function featureName(s: Surface, tile: number): string;
export function isHabitable(b: Body): boolean;
export function gravityBuild(g: number): number;
export function hash32(...parts: (string | number)[]): number;
