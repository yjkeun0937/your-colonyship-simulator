import type { Result } from './score';
import type { SystemOptions } from '../world';

export type ResourceId =
  | 'energy' | 'food' | 'water' | 'ore' | 'rareOre' | 'volatiles' | 'carbon'
  | 'metal' | 'polymer' | 'goods' | 'parts' | 'precision' | 'propellant' | 'fissionFuel' | 'fusionFuel'
  | 'alloy' | 'composite' | 'frame' | 'antimatter' | 'swarm';
export type Amounts = Partial<Record<ResourceId, number>>;
export type StorageGroup = 'energy' | 'gas' | 'liquid' | 'solid';
export type Grade = 'auto' | 'drone' | 'android' | 'human';
export type Category = '서비스' | '에너지' | '식량' | '채취' | '생산' | '연구' | '특수';
export type Field = 'life' | 'energy' | 'industry' | 'space';
/** 지을 수 있는 곳: 육지 / 물 타일 / 둘 다 / 호흡 가능·마스크 대기 / 사람이 살 수 있는 중력 / 대기 없음 / 개척선 전용(새로 짓지 못함) / 가스 행성 궤도 / 저중력 천체와 우주 / 우주만 / 소행성 표면 */
export type Place = 'land' | 'water' | 'any' | 'breath' | 'human' | 'vacuum' | 'ship' | 'gas' | 'lowg' | 'space' | 'asteroid' | 'mega';

export interface ResourceDef { id: ResourceId; name: string; icon: string; group: string; level: number; storage: StorageGroup }
export interface FacilityDef {
  id: string; name: string; icon: string; category: Category; grade: Grade; tech: string; desc: string;
  /** 1티어 비용 */ cost: Amounts; /** 할인 전의 비용. 높은 티어는 이 값에서 셈한다 */ full?: Amounts; /** 1티어에서만 따로 정한 비용 */ first?: Amounts; /** 모든 티어의 비용에 곱하는 배율 */ rate?: number; days: number; crew: number;
  /** 매달 입력. raw에 든 것은 원료, 나머지는 유지비 */
  inputs: Amounts; raw: ResourceId[]; outputs: Amounts;
  /** 산출에 곱하는 타일 효율 항목 */
  tile: string | null; outputTiles?: Partial<Record<ResourceId, string>>;
  place: Place; provisional: string[];
  housing?: number; comfort?: number; heat?: number; heatInput?: number; natural?: boolean; radiates?: number;
  storage?: { group: StorageGroup; amount: number }; baseCap?: number; unique?: boolean; lowG?: boolean;
  grows?: 'people' | 'drones' | 'androids'; growsBy?: number;
  /** 개척선에 지을 때의 이름. 없으면 지표에만 짓는다 */
  space?: string;
  /** 매달 만드는 연구 */ research?: number;
  /** 티어 2·3의 이름 (지표 / 우주). 우주의 셔틀 격납처럼 없는 티어는 null */ up?: string[]; spaceUp?: (string | null)[];
  /** T2부터 달라지는 입력: [새 자원, 양의 배율] */ later?: Partial<Record<ResourceId, [ResourceId, number]>>;
  /** 동면 포드가 들어갈 자리 */
  podRoom?: number; shuttles?: number; ai?: number; /** 의료 시설 */ medical?: boolean; /** 미행성에서 매달 얻는 양. 자원은 그 소행성이 정한다 */ capture?: number; /** 질량 발사대가 매달 쏘아 올리는 칸 */ launches?: number;
  /** 에너지 전송소가 매달 보내거나 받는 양 */ beam?: number; /** 엘리베이터 열 배출 모듈이 늘리는 고유 방열량 */ cools?: number;
  /** 거대 구조물. 거대 미션으로만 생기고 부서지거나 철거되지 않는다 */ mega?: boolean; /** 바라는 관리력의 배수 */ staff?: number;
  /** 유지비에 환경 보정을 곱하지 않음 */
  fixed?: boolean;
  /** 묶음 자원이 함께 쓰는 저장 공간 (개척선 화물 구획) */
  pool?: { group: StorageGroup; amount: number };
}

export interface Crew { ai: number; human: number; drone: number; android: number }
/** 티어는 없으면 1 */
export interface Facility { id: number; type: string; tier?: number; tile: number; idle: boolean; demolishing: boolean; paid: Amounts; broken?: boolean; /** 지구에서 실어 온 설치 시설 */ brought?: boolean; /** 아직 다 짓지 않은 거대 구조물이 내는 몫 */ share?: number; pods?: { full: number; empty: number } }
export interface Machines { active: number; stored: number; growth: number }
export interface Colony {
  id: number; kind: 'surface' | 'ship' | 'orbit'; name: string; bodyId: string; facilities: Facility[]; stock: Record<ResourceId, number>;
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
  abandoned?: { day: number; rate: number; /** 버린 우주 거점이 추락하는 날 (숨은 값) */ fall?: number } | null;
  /** 개척선: 끝낸 해체 단계 수와 없앤 칸, 새로 붙인 골조 */
  hull?: { steps: number; removed: number[]; added: [number, number][]; /** 항해 중에 상해 기능을 잃은 칸 */ broken?: number[]; /** 동력로의 크기 (기본 적재 = 1) */ power?: number; /** 덧붙인 거주 */ room?: number };
  /** 우주 거대 거주구 */ habitat?: boolean; /** 이번 달에 전송으로 받는 에너지 */ beamIn?: number;
  /** 우주 거점: 가운데를 뺀 고리 수. 칸은 가운데부터 바깥으로 번호를 매긴다 (4.5) */
  rings?: number;
  /** 이번 달에 질량 발사대로 쏘아 올린 칸 */
  launched?: number;
  /** 사기 (12.1) */ morale: number; /** 사고, 재해, 전염병으로 떠난 사람: [날, 단위] */ losses: [number, number][];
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
export interface BuildMission extends MissionBase { kind: 'build'; type: string; tier?: number; tile: number; late?: Late }
export interface DemolishMission extends MissionBase { kind: 'demolish'; facilityId: number; type: string; tier?: number; tile: number }
export interface ThawMission extends MissionBase { kind: 'thaw'; people: number; /** 깨어나면 바로 보낼 거점 */ to?: number }
/** 옮겨 짓기: from에 있던 시설을 tile로 */
export interface MoveMission extends MissionBase { kind: 'move'; facilityId: number; type: string; tier?: number; from: number; tile: number; late?: Late }
export interface RepairMission extends MissionBase { kind: 'repair'; facilityId: number; type: string; tier?: number; tile: number }
/** 상위 티어로 올리기. from = 지금 티어 (10.2) */
export interface UpgradeMission extends MissionBase { kind: 'upgrade'; facilityId: number; type: string; from: number; tier: number; tile: number }
/** 개척선 해체 단계. step이 0이면 둘레 방어벽 한 칸 떼기 */
export interface DismantleMission extends MissionBase { kind: 'dismantle'; step: number; tiles: number[] }
/** 화물선 (4.3). 정박한 거점이 at, 운항 중이면 null이고 body는 마지막으로 머문 천체 */
export interface Ship { id: number; no: number; name: string; tier: number; body: string; at: number | null; mission: number | null; /** 떠나지 못하는 이유 */ stuck?: string; /** 정박하면 미션에서 뺀다 */ leaving?: boolean; /** 운항 중에 파손된 정도 */ damage?: number; /** 남은 수리 날 */ repair?: number; /** 포획하러 다녀오는 중 */ errand?: { event: number; home: number; go: number; left: number; days: number } }
/** 화면의 '왜?'에 보여 줄 근거 (13.14) */
export interface Why { title: string; rows: [string, string][] }
/** 다가오는 사건 (11.2, 13.9): 경보가 뜬 충돌과 플레어, 기한이 있는 포획 기회 */
export interface Coming { id: number; kind: 'impact' | 'capture' | 'flare'; name: string; /** 천체계 */ hub: string; found: number; day: number; size?: number; what?: ResourceId; amount?: number; /** 보낸 포획선 */ ship?: number; why: Why }
/** 배 한 척의 지금 구간: 출발 거점으로 합류 / 셔틀로 올려 싣기 / 이동 / 셔틀로 내리기 / 돌아오기 / 도착지에서 기다리기 */
export type Stage = 'join' | 'lift' | 'go' | 'drop' | 'back' | 'stay';
export interface Run { ship: number; stage: Stage; left: number; days: number; slots: number; cargo: Cargo | null; /** 이 구간에 묶인 셔틀 */ shuttles: number; /** 합류할 때 떠난 천체 */ from?: string; /** 건설 미션: 실은 짐이 시작하는 칸 */ first?: number; /** 가던 길에서 틀었을 때의 앞길과 튼 날 (13.7) */ bent?: { from: string; to: string; depart: number; arrive: number; day: number } }
/** 거점 사이를 오가는 미션이 함께 쓰는 값 */
interface HaulBase extends MissionBase {
  via: 'shuttle' | 'ship'; /** 셔틀이 오가는 천체 (화물선이면 도착 천체) */ body: string;
  shuttles: number; flights: Flight[];
  /** 고른 배. 비어 있으면 시작할 때 want척을 고른다 */ picked: number[]; want: number; ships: number[]; runs: Run[];
  /** 미리 낸 추진제에서 남은 몫 */ fuel: number; /** 돌아오는 추진제까지 냄 */ round: boolean; /** 질량 발사대가 맡을 칸 */ driven: number; /** 이번에 낸 추진제와 발사 에너지 */ propellant: number; launchEnergy: number; /** 가는 동안 먹는 몫. 내릴 때 뺀다 */ eat: Amounts;
}
/** 조건식: [거점][자원][이상·이하][양 또는 상한의 %] 또는 날짜 (4.2) */
export type Cond = { kind: 'stock'; colony: number; resource: ResourceId; op: 'ge' | 'le'; value: number; pct: boolean } | { kind: 'date'; day: number };
/** 복수 자원 반복 보급의 자원 하나 (4.2): 출발지에 above 이상, 도착지에 가는 중인 것까지 below 이하면 한 대를 가득 채워 보낸다 */
export interface Lane { resource: ResourceId; above: number; below: number; /** 떠난 횟수 */ sent?: number }
/** 화물의 양과 반복 (4.2). fixed = 정한 만큼, fill = 도착지 채우기, drain = 출발지 덜어 내기, multi = 복수 자원 반복 보급 */
export interface Order { mode: 'fixed' | 'fill' | 'drain' | 'multi'; lanes?: Lane[]; /** 다음에 먼저 살필 자원의 자리 */ turn?: number; levels: Amounts; /** 이룬 뒤에도 계속 유지 */ keep: boolean; /** 보낼 횟수. 0이면 계속 */ times: number; every: 'back' | 'months'; months: number; when: Cond[]; until: Cond | null; /** 도착지의 건설 사이트가 찰 때까지 보냄 */ site?: number }
/** 수송. colonyId에서 to로 */
export interface TransportMission extends HaulBase { kind: 'transport'; to: number; /** 회차마다 실을 화물 */ base: Cargo; cargo: Cargo; left: Cargo; order: Order; rounds: number; nextDay: number; /** 다음 회차 보류 */ hold: boolean; ending: boolean; told: boolean; /** 아직 떠나지 않은 빈 배 이동 */ move?: boolean }
export interface SiteItem { type: string; tier?: number; tile: number; cost: Amounts; progress: number; done: boolean; repair?: boolean; late?: Late; /** 지반이 드러난 뒤 실제로 든 자재 */ used?: Amounts; /** 배와 함께 자재를 잃음 */ lost?: boolean }
/** 다른 거점에서 자재와 인원을 싣고 가는 건설. to가 null이면 새 거점 */
export interface ExpeditionMission extends HaulBase {
  kind: 'expedition'; to: number | null; where: 'surface' | 'orbit'; /** 새 거점을 여는 미션. 인원은 실어 온 물자로 지낸다 */ fresh: boolean; items: SiteItem[]; party: { people: number; drones: number; androids: number };
  ration: number; supplies: Amounts;
  /** 떠난 칸과 도착한 칸. 인원과 물자, 그다음 시설 순서대로 싣는다 */
  total: number; head: number; sent: number; landed: number; /** 정산하고 남은 지반 여유분 */ spare: Amounts; partyBack: boolean; goodsBack: boolean; /** 돌아가기 전에 확인을 기다림 */ ask?: boolean; asked?: boolean;
}
/** 우주 거점의 고리 하나 또는 개척선의 골조 두 칸을 더한다 (4.5) */
export interface FrameMission extends MissionBase { kind: 'frame'; cells: number; days: number; cost: Amounts; /** 개척선의 상한 칸과 방어벽을 고친다 */ mend?: boolean }
export interface ShipBuildMission extends MissionBase { kind: 'shipbuild'; tier: number }
export interface ScrapMission extends MissionBase { kind: 'scrap'; ship: number; tier: number }
/** 화물선 개조 (4.3). back = 끝나면 돌아갈 반복 수송 */
export interface RefitMission extends MissionBase { kind: 'refit'; ship: number; from: number; tier: number; back: number | null }
export type SurveyHow = 'scan' | 'orbiter' | 'lander' | 'field';
/** 탐사 (5.15). scan = 궤도에 머무는 거점이 저절로 하는 궤도 탐사, orbiter·lander = 탐사선, field = 지표 거점의 현지 조사 */
export interface SurveyMission extends MissionBase {
  kind: 'survey'; how: SurveyHow; target: string; tile: number | null; radius: number; /** 시작할 때의 기본 폭 */ width: number;
  /** 구간과 날수, 지금 구간, 그 구간에서 지난 날 */ legs: [string, number][]; at: number; days: number;
}
/** 스웜 발사 (9.7). batch개를 한 번에 올리고 left번 되풀이한다. 0이면 계속 */
export interface SwarmMission extends MissionBase { kind: 'swarm'; facilityId: number; tile: number; batch: number; times: number }
/** 거대 미션의 한 단계 (3.5). 자재는 건설 사이트가 낸다 */
export interface MegaMission extends MissionBase { kind: 'mega'; mega: number; step: number; /** 기준 관리력 */ hands: number }
export type LocalMission = SwarmMission | MegaMission | BuildMission | DemolishMission | MoveMission | RepairMission | DismantleMission | FrameMission | ShipBuildMission | ScrapMission | UpgradeMission | RefitMission;
export type Mission = LocalMission | ThawMission | TransportMission | ExpeditionMission | SurveyMission;

export type LogKind = 'info' | 'good' | 'warn' | 'bad';
export interface LogEntry { id: number; day: number; kind: LogKind; text: string; colonyId?: number; tile?: number; stop?: Topic; why?: Why; /** 소식의 소리(cues.ts)를 따로 정할 때 */ sound?: 'land' | 'alarm' | 'breakdown' | 'impact' | 'flare' | 'none' }
/** 자동 정지 조건의 갈래 (13.11) */
export type Topic = 'event' | 'lack' | 'work' | 'research';
export type WorldOptions = SystemOptions;
/** 탐사로 찾은 것 (5.13 발견 레이어). 타일 값 가운데 저장하는 것은 이것뿐이다 */
export interface Found { kind: 'rich' | 'aquifer' | 'vein' | 'cavern' | 'unstable' | 'stable' | 'life'; metric?: string; tiles?: number[]; bonus?: number[] }
/** 천체의 공개 상태. tiles = 3단계까지 공개된 칸, width = 효율 범위의 기본 폭 */
export interface Explored { stage: 0 | 1 | 2; width: number; tiles: number[]; found: Found[]; judged?: boolean }
/** 연구 (10.5~10.7). progress는 기술마다 쌓인 연구, repeat은 반복 연구를 마친 횟수 */
export interface Research {
  done: string[]; /** 가지고 시작한 기술 */ start: string[]; progress: Record<string, number>; queue: Record<Field, string[]>; repeat: Record<string, number>; /** 반복 연구를 이어서 함 */ again: Record<Field, boolean>;
  /** 누적 연구. 점수와 통계에만 쓴다 */ total: number; /** 대상이 없으면 자동으로 고름 */ auto: boolean; /** 자원을 먼저 받는 시설 종류 (전력망 부하 관리, 에너지 배분 체계) */ first: string[]; /** 지난 1일에 분야마다 쌓이거나 버려진 양 */ last: Record<Field, number>;
}
/** 모디파이어 (12.3). mul이면 곱, add면 더하기. days가 null이면 영구 */
export interface Modifier { id: number; source: string; name: string; target: string; op: 'mul' | 'add'; value: number; from: number; days: number | null; decay: 'flat' | 'linear' | 'exp'; colonyId?: number; /** 이어지는 기억을 갈아 끼울 때 쓰는 묶음 */ group?: string }
/** 정책 (12.4). here = 거점마다 다르게 정한 것, next = 시행을 기다리는 것, last = 마지막으로 바꾼 날 */
export interface PolicyState { all: Record<string, string>; here: Record<number, Record<string, string>>; next: { id: string; option: string | null; colony: number | null; day: number }[]; last: Record<string, number>; since: Record<string, number> }
export type AxisName = 'expand' | 'venture' | 'consensus' | 'ai';
/** 정착지 전체의 사회 지표 (12.1) */
export interface Society {
  cohesion: number; legit: number; polar: number;
  /** 성향 4축: 출발할 때의 성향, 정책과 사건의 흔적, 해마다의 경험, 해마다의 값 */ born: Record<AxisName, number>; marks: Record<AxisName, number>; past: Record<AxisName, number[]>; track: number[][];
  /** 이어진 개월: 위기, 식량·물 부족, 정전 */ crisis: number; short: number; dark: number; /** 마지막 위기나 큰 재해 */ calm: number;
  /** 현지에서 태어난 단위 */ natives: number; firstBirth: number | null;
  year: { months: number; crisis: number; legit: number; machine: number; people: number; disasters: number; finds: number }; /** 해마다의 깨어 있는 인구 */ peoples: number[];
  /** 잇따라 막은 재해와 당한 재해 */ good: number; bad: number; seen: string[]; tier: number; /** 이달에 떠난 단위 */ dead: number; mourned: number; /** 출발 인구 */ base: number;
  history: { day: number; people: number; asleep: number; morale: number; cohesion: number; legit: number; polar: number; research: number }[];
}
/** 새 게임에서 고르는 규칙 (3.1). fatal = 되돌릴 수 없는 손상 허용, shuffle = 단계 안에서 기술 순서 섞기 */
export interface GameOptions { fatal: boolean; shuffle: boolean; /** 사건이 일어나지 않음 (시험용) */ calm?: boolean; /** 건설 묶음이 끝나 돌아올 때 확인 창을 띄움 (4.2) */ confirm?: boolean; /** 점수가 나오는 해 (도착 뒤 몇 년). 0이면 없음 */ goal?: number }
export type EndId = 'wiped' | 'machines' | 'asleep' | 'year' | 'quit'
/** 항해의 한 줄 (3.3). asleep = 잃은 동면 인원 */
export interface VoyageLine { at: number; year: number; icon: string; name: string; text: string; effect: string; tone: 'good' | 'bad' | 'none' | 'unknown'; asleep: number; cells?: number[]; /** 선행 탐사 자료 */ good?: boolean }
export interface Voyage { lines: VoyageLine[]; before: { stock: Record<ResourceId, number>; asleep: number; drones: number; androids: number }; /** 추가 탐사선 수 */ probes: number; sent: string[] | null; extra?: string; at: number; done: boolean; /** 항성계를 숨긴 채 떠남 */ veil: boolean; rate: number; weakLoad: Record<number, { type: string; goods?: Amounts }> }
export type MegaId = 'elevator' | 'megayard' | 'probe' | 'ark' | 'habitat' | 'telescope' | 'compute' | 'supercomputer';
/** 거대 미션과 그 건설 사이트 (3.5). step = 끝낸 단계 수 (0이면 사이트 준비 중) */
export interface Mega {
  id: number; kind: MegaId; host: number; body: string; step: number; stock: Amounts; /** 거점 비축에서 저절로 채움 */ fill: boolean; begun: number; support: number; finished?: number;
  /** 지표 타일 (앵커, 슈퍼컴퓨터) */ tile?: number; /** 시설 번호 */ facility?: number; /** 거주구의 거점 */ colony?: number; /** 탐사선과 개척선의 목적지. 지구는 earth */ star?: string;
  /** 새 개척선에 실을 것 */ load?: { size: number; asleep: boolean }; /** 배에 탄 단위 */ crowd?: number;
}
/** 에너지 전송 (9.5). from이 null이면 다이슨 스웜 */
export interface Beam { id: number; from: number | null; to: number; amount: number; eff: number; /** 지난달에 보낸 양과 받은 양 */ sent: number; got: number }
/** 이웃 항성계 (3.5) */
export interface StarFacts { habitable: boolean; stable: boolean; planets: number; giant: boolean; belt: boolean; fit: number }
export interface Star { id: string; name: string; ly: number; cls: string; light: number; truth: StarFacts; guess?: { look: 'seen' | 'trace' | 'none'; stable: boolean; planets: number; giant: boolean; belt: boolean; fit: [number, number]; fine: boolean }; known?: boolean }
export interface FarProbe { id: number; star: string; sent: number; /** 별에 닿는 날과 자료가 오는 날 */ arrive: number; due: number; lost: boolean }
export interface GameState {
  megas: Mega[]; beams: Beam[]; swarm: number; stars: Star[]; /** 망원경이 볼 순서. 맨 앞이 지금 보는 별 */ watch: { star: string; left: number }[]; farProbes: FarProbe[]; arks: { day: number; star: string; size: number; asleep: boolean }[]; /** 화면에 띄울 거대 미션 사건 */ scene?: { title: string; text: string; icon: string } | null;
  options: GameOptions;
  policy: PolicyState; society: Society; /** 지구 링크. 통신 모듈이 없으면 null */ link: { silent: boolean; until: number; /** 자료를 요청한 분야 */ ask: Field | null } | null;
  coming: Coming[]; /** 후속 이벤트가 마지막으로 나온 날 */ cards: Record<string, number>; /** 이정표 (11.8) */ milestones: { id: string; name: string; day: number }[]; /** 항해 중에 방어벽이 상함 */ weakShield?: boolean;
  research: Research; modifiers: Modifier[]; /** 효과를 다시 셈할 때가 되면 오르는 수 */ rev: number;
  /** 실제로 실은 동면 인원(명) */ boarded: number; voyage: Voyage | null; /** 도착 뒤에 드러날 이상 */ hidden: { kind: 'defect' | 'drift'; day: number; value: number }[]; rush: number; grade: number;
  version: number; world: WorldOptions; bodyId: string; departure: string; shipName: string; startYear: number; day: number; colonies: Colony[]; missions: Mission[]; ships: Ship[]; /** 지금까지 만든 화물선 수 */ shipCount: number; /** 추락한 우주 거점의 잔해가 막은 칸 */ debris: Record<string, number[]>;
  /** 머무를 궤도를 고르기 전. 날짜가 흐르지 않는다 */
  arriving: boolean;
  explored: Record<string, Explored>;
  /** 천체마다 쌓인 폐열 */
  heat: Record<string, number>;
  deaths: number; accident: number; log: LogEntry[]; nextId: number; rng: number; over: boolean; /** 화물이 닿은 횟수. 소리를 낼 때 쓴다 */ landed?: number;
  /** 처음 세운 거점의 천체 */ home?: string; /** 항해 이벤트 총점 */ luck: number; /** 최고 기록. alone = 깨어 있는 사람이 없어진 날 */ record: { people: number; energy: number; colonies: number; disasters: number; ships: number; alone?: number };
  /** 결말 (1.2) */ end?: { kind: EndId; day: number; seen: boolean; result: Result };
}
