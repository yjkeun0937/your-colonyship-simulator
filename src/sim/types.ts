export type ResourceId =
  | 'energy' | 'food' | 'water' | 'ore' | 'rareOre' | 'volatiles' | 'carbon'
  | 'metal' | 'polymer' | 'goods' | 'parts' | 'precision' | 'propellant' | 'fissionFuel' | 'fusionFuel'
  | 'alloy' | 'composite' | 'frame';
export type Amounts = Partial<Record<ResourceId, number>>;
export type StorageGroup = 'energy' | 'gas' | 'liquid' | 'solid';
export type Grade = 'auto' | 'drone' | 'android' | 'human';
export type Category = '서비스' | '에너지' | '식량' | '채취' | '생산' | '연구' | '특수';
/** 지을 수 있는 곳: 육지 / 물 타일 / 둘 다 / 호흡 가능·마스크 대기 / 사람이 살 수 있는 중력 / 대기 없음 / 개척선 전용(새로 짓지 못함) */
export type Place = 'land' | 'water' | 'any' | 'breath' | 'human' | 'vacuum' | 'ship';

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
  /** 개척선에 지을 때의 이름. 없으면 지표에만 짓는다 */
  space?: string;
  /** 동면 포드가 들어갈 자리 */
  podRoom?: number; shuttles?: number; ai?: number;
  /** 유지비에 환경 보정을 곱하지 않음 */
  fixed?: boolean;
  /** 묶음 자원이 함께 쓰는 저장 공간 (개척선 화물 구획) */
  pool?: { group: StorageGroup; amount: number };
}

export interface Crew { ai: number; human: number; drone: number; android: number }
export interface Facility { id: number; type: string; tile: number; idle: boolean; demolishing: boolean; paid: Amounts; broken?: boolean; pods?: { full: number; empty: number } }
export interface Machines { active: number; stored: number; growth: number }
export interface Colony {
  id: number; kind: 'surface' | 'ship'; name: string; bodyId: string; facilities: Facility[]; stock: Record<ResourceId, number>;
  people: number; peopleGrowth: number; drones: Machines; androids: Machines;
  /** 미션이 가져가지 못하는 양. 값이 없으면 기본 규칙(소비 3개월분) */
  reserve: Amounts;
  /** 지난달 시설과 기계가 내보낸 회수 가능한 폐열 */
  wasteHeat: number;
  /** 지난 1일의 유지비 충족률 */
  upkeep: { drone: number; android: number };
  shortages: Partial<Record<ResourceId, number>>;
  /** 부족 예보 (6.6). leaveBy = 보충이 제때 닿으려면 늦어도 떠나야 하는 날 */
  alerts: Partial<Record<ResourceId, Alert>>;
  /** 매달 1일에 깨울 최대 단위. 0이면 끔 */
  autoThaw: number;
  /** 버린 날과 해마다 오르는 시설 파손 확률 */
  abandoned?: { day: number; rate: number } | null;
  /** 개척선: 끝낸 해체 단계 수와 없앤 칸 */
  hull?: { steps: number; removed: number[] };
  forecast: ResourceId[];
  history: { day: number; stock: Record<ResourceId, number>; people: number }[];
}
export interface Alert { day: number; amount: number; leaveBy: number; state: 'new' | 'later' | 'ignored' }
/** 옮기는 것. 사람과 기계는 단위, 포드는 개수 */
export interface Cargo { goods: Amounts; people: number; drones: number; androids: number; full: number; empty: number }
/** 셔틀 한 번. left = 돌아올 때까지 남은 날 */
export interface Flight { left: number; slots: number; cargo: Cargo | null }
interface MissionBase {
  id: number; colonyId: number; status: 'waiting' | 'active' | 'paused'; progress: number;
  invest: number; paid: Amounts; paidUp: boolean; crew: Crew; missing: string[];
}
export interface BuildMission extends MissionBase { kind: 'build'; type: string; tile: number }
export interface DemolishMission extends MissionBase { kind: 'demolish'; facilityId: number; type: string; tile: number }
export interface ThawMission extends MissionBase { kind: 'thaw'; people: number }
/** 옮겨 짓기: from에 있던 시설을 tile로 */
export interface MoveMission extends MissionBase { kind: 'move'; facilityId: number; type: string; from: number; tile: number }
export interface RepairMission extends MissionBase { kind: 'repair'; facilityId: number; type: string; tile: number }
/** 개척선 해체 단계. step이 0이면 둘레 방어벽 한 칸 떼기 */
export interface DismantleMission extends MissionBase { kind: 'dismantle'; step: number; tiles: number[] }
/** 수송. colonyId에서 to로 */
export interface TransportMission extends MissionBase { kind: 'transport'; to: number; cargo: Cargo; left: Cargo; propellant: number; shuttles: number; flights: Flight[] }
export interface SiteItem { type: string; tile: number; cost: Amounts; progress: number; done: boolean; repair?: boolean }
/** 다른 거점에서 자재와 인원을 싣고 가는 건설. to가 null이면 새 거점 */
export interface ExpeditionMission extends MissionBase {
  kind: 'expedition'; to: number | null; /** 새 거점을 여는 미션. 인원은 실어 온 물자로 지낸다 */ fresh: boolean; items: SiteItem[]; party: { people: number; drones: number; androids: number };
  ration: number; supplies: Amounts; propellant: number; shuttles: number; flights: Flight[];
  /** 떠난 칸과 도착한 칸. 인원과 물자, 그다음 시설 순서대로 싣는다 */
  total: number; head: number; sent: number; landed: number; partyBack: boolean; goodsBack: boolean;
}
export type LocalMission = BuildMission | DemolishMission | MoveMission | RepairMission | DismantleMission;
export type Mission = LocalMission | ThawMission | TransportMission | ExpeditionMission;

export type LogKind = 'info' | 'good' | 'warn' | 'bad';
export interface LogEntry { id: number; day: number; kind: LogKind; text: string; colonyId?: number; tile?: number; stop?: boolean }
export interface WorldOptions { preset?: string; seed?: number }
export interface GameState {
  version: number; world: WorldOptions; bodyId: string; departure: string; shipName: string; startYear: number; day: number; colonies: Colony[]; missions: Mission[];
  /** 천체마다 쌓인 폐열 */
  heat: Record<string, number>;
  deaths: number; accident: number; log: LogEntry[]; nextId: number; rng: number; over: boolean;
}
