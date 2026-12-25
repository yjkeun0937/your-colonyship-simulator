export type ResourceId =
  | 'energy' | 'food' | 'water' | 'ore' | 'rareOre' | 'volatiles' | 'carbon'
  | 'metal' | 'polymer' | 'goods' | 'parts' | 'precision' | 'propellant' | 'fissionFuel' | 'fusionFuel'
  | 'alloy' | 'composite' | 'frame';
export type Amounts = Partial<Record<ResourceId, number>>;
export type StorageGroup = 'energy' | 'gas' | 'liquid' | 'solid';
export type Grade = 'auto' | 'drone' | 'android' | 'human';
export type Category = '서비스' | '에너지' | '식량' | '채취' | '생산' | '연구' | '특수';
/** 지을 수 있는 곳: 육지 / 물 타일 / 둘 다 / 호흡 가능·마스크 대기 / 사람이 살 수 있는 중력 / 대기 없음 */
export type Place = 'land' | 'water' | 'any' | 'breath' | 'human' | 'vacuum';

export interface ResourceDef { id: ResourceId; name: string; icon: string; group: string; level: number; storage: StorageGroup }
export interface FacilityDef {
  id: string; name: string; icon: string; category: Category; grade: Grade; tech: string; desc: string;
  cost: Amounts; days: number; crew: number;
  /** 매달 입력. raw에 든 것은 원료, 나머지는 유지비 */
  inputs: Amounts; raw: ResourceId[]; outputs: Amounts;
  /** 산출에 곱하는 타일 효율 항목 */
  tile: string | null; outputTiles?: Partial<Record<ResourceId, string>>;
  place: Place; provisional: string[];
  housing?: number; comfort?: number; heat?: number; heatInput?: number; natural?: boolean; radiates?: number;
  storage?: { group: StorageGroup; amount: number }; baseCap?: number; unique?: boolean; lowG?: boolean;
  grows?: 'people' | 'drones' | 'androids';
}

export interface Crew { drone: number; android: number; human: number }
export interface Facility { id: number; type: string; tile: number; idle: boolean; demolishing: boolean; paid: Amounts }
export interface Machines { active: number; stored: number; growth: number }
export interface Colony {
  id: number; name: string; bodyId: string; facilities: Facility[]; stock: Record<ResourceId, number>;
  people: number; peopleGrowth: number; drones: Machines; androids: Machines;
  /** 미션이 가져가지 못하는 양. 값이 없으면 기본 규칙(소비 3개월분) */
  reserve: Amounts;
  /** 지난달 시설과 기계가 내보낸 회수 가능한 폐열 */
  wasteHeat: number;
  /** 지난 1일의 유지비 충족률 */
  upkeep: { drone: number; android: number };
  shortages: Partial<Record<ResourceId, number>>;
  forecast: ResourceId[];
  history: { day: number; stock: Record<ResourceId, number>; people: number }[];
}
interface MissionBase {
  id: number; colonyId: number; status: 'waiting' | 'active' | 'paused'; progress: number;
  invest: number; paid: Amounts; paidUp: boolean; crew: Crew; missing: string[];
}
export interface BuildMission extends MissionBase { kind: 'build'; type: string; tile: number }
export interface DemolishMission extends MissionBase { kind: 'demolish'; facilityId: number; type: string; tile: number }
export interface ThawMission extends MissionBase { kind: 'thaw'; people: number }
export type Mission = BuildMission | DemolishMission | ThawMission;

export type LogKind = 'info' | 'good' | 'warn' | 'bad';
export interface LogEntry { id: number; day: number; kind: LogKind; text: string; colonyId?: number; tile?: number }
export interface WorldOptions { preset?: string; seed?: number }
export interface GameState {
  version: number; world: WorldOptions; startYear: number; day: number; colonies: Colony[]; missions: Mission[];
  /** 천체마다 쌓인 폐열 */
  heat: Record<string, number>;
  sleepers: number; deaths: number; log: LogEntry[]; nextId: number; rng: number; over: boolean;
}
