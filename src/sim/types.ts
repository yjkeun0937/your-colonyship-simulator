import type { SystemOptions } from '../world';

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
/** 숨은 공사 지연 (5.15): 일반 기간이 다 찬 뒤에 드러난다 */
export interface Late { days: number; left: number; why: string }
export interface BuildMission extends MissionBase { kind: 'build'; type: string; tile: number; late?: Late }
export interface DemolishMission extends MissionBase { kind: 'demolish'; facilityId: number; type: string; tile: number }
export interface ThawMission extends MissionBase { kind: 'thaw'; people: number }
/** 옮겨 짓기: from에 있던 시설을 tile로 */
export interface MoveMission extends MissionBase { kind: 'move'; facilityId: number; type: string; from: number; tile: number; late?: Late }
export interface RepairMission extends MissionBase { kind: 'repair'; facilityId: number; type: string; tile: number }
/** 개척선 해체 단계. step이 0이면 둘레 방어벽 한 칸 떼기 */
export interface DismantleMission extends MissionBase { kind: 'dismantle'; step: number; tiles: number[] }
/** 수송. colonyId에서 to로 */
export interface TransportMission extends MissionBase { kind: 'transport'; to: number; cargo: Cargo; left: Cargo; propellant: number; shuttles: number; flights: Flight[] }
export interface SiteItem { type: string; tile: number; cost: Amounts; progress: number; done: boolean; repair?: boolean; late?: Late; /** 지반이 드러난 뒤 실제로 든 자재 */ used?: Amounts }
/** 다른 거점에서 자재와 인원을 싣고 가는 건설. to가 null이면 새 거점 */
export interface ExpeditionMission extends MissionBase {
  kind: 'expedition'; to: number | null; /** 새 거점을 여는 미션. 인원은 실어 온 물자로 지낸다 */ fresh: boolean; items: SiteItem[]; party: { people: number; drones: number; androids: number };
  ration: number; supplies: Amounts; propellant: number; shuttles: number; flights: Flight[];
  /** 떠난 칸과 도착한 칸. 인원과 물자, 그다음 시설 순서대로 싣는다 */
  total: number; head: number; sent: number; landed: number; /** 정산하고 남은 지반 여유분 */ spare: Amounts; partyBack: boolean; goodsBack: boolean;
}
export type SurveyHow = 'scan' | 'orbiter' | 'lander' | 'field';
/** 탐사 (5.15). scan = 궤도에 머무는 거점이 저절로 하는 궤도 탐사, orbiter·lander = 탐사선, field = 지표 거점의 현지 조사 */
export interface SurveyMission extends MissionBase {
  kind: 'survey'; how: SurveyHow; target: string; tile: number | null; radius: number; /** 시작할 때의 기본 폭 */ width: number;
  /** 구간과 날수, 지금 구간, 그 구간에서 지난 날 */ legs: [string, number][]; at: number; days: number;
}
export type LocalMission = BuildMission | DemolishMission | MoveMission | RepairMission | DismantleMission;
export type Mission = LocalMission | ThawMission | TransportMission | ExpeditionMission | SurveyMission;

export type LogKind = 'info' | 'good' | 'warn' | 'bad';
export interface LogEntry { id: number; day: number; kind: LogKind; text: string; colonyId?: number; tile?: number; stop?: boolean }
export type WorldOptions = SystemOptions;
/** 탐사로 찾은 것 (5.13 발견 레이어). 타일 값 가운데 저장하는 것은 이것뿐이다 */
export interface Found { kind: 'rich' | 'aquifer' | 'vein' | 'cavern' | 'unstable' | 'stable' | 'life'; metric?: string; tiles?: number[]; bonus?: number[] }
/** 천체의 공개 상태. tiles = 3단계까지 공개된 칸, width = 효율 범위의 기본 폭 */
export interface Explored { stage: 0 | 1 | 2; width: number; tiles: number[]; found: Found[]; judged?: boolean }
export interface GameState {
  version: number; world: WorldOptions; bodyId: string; departure: string; shipName: string; startYear: number; day: number; colonies: Colony[]; missions: Mission[];
  /** 머무를 궤도를 고르기 전. 날짜가 흐르지 않는다 */
  arriving: boolean;
  explored: Record<string, Explored>;
  /** 천체마다 쌓인 폐열 */
  heat: Record<string, number>;
  deaths: number; accident: number; log: LogEntry[]; nextId: number; rng: number; over: boolean;
}
