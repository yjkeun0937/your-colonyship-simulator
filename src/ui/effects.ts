import { batchOf } from '../sim/beam';
import { RULES } from '../sim/data';
import type { FacilityDef } from '../sim/types';
import { exact, num, pct } from './format';

const GROWS = { people: '사람', drones: '드론', androids: '안드로이드' } as const;
/** 자원 말고 그 시설이 그 티어에서 하는 일. 툴팁, 건설 정보, 티어 올리기에 같은 글을 쓴다 (13.17). 자리를 모르면 지표와 우주의 값을 함께 적는다 */
export function effectsOf(d: FacilityDef, tier = 1, space?: boolean): [string, string][] {
  const T = RULES.tiers, E = RULES.events, M = RULES.society.medical, i = tier - 1, out: [string, string][] = [];
  if (d.shuttles) out.push(['거점의 셔틀', `+${d.shuttles}대`]);
  if (d.radiates) { const far = exact(d.radiates * (d.mega ? 1 : RULES.heat.radiatorInSpace)); out.push(['매달 내보내는 열', space ?? d.mega ? far : space === false ? exact(d.radiates) : `지표 ${exact(d.radiates)} / 우주 ${far}`]); }
  if (d.cools) out.push(['늘리는 고유 방열량', `+${num(d.cools)}`]);
  if (d.beam) out.push(['월 전송 용량', num(d.beam)]);
  if (d.launches) out.push(['월 발사 용량', `${num(d.launches)}칸`], ...(i ? [['발사 에너지', `−${pct(1 - T.launchEnergy[i])}`] as [string, string]] : []));
  if (d.research) out.push(['연구', `+${num(d.research)} / 월`]);
  if (d.grows) out.push([`${GROWS[d.grows]}의 차오름`, `+${exact(RULES.factoryGrowth * (d.growsBy ?? 1))} / 월`]);
  if (d.storage) out.push(['저장 상한', `+${num(d.storage.amount)}`]);
  if (d.id === 'spaceControl') out.push(['떠날 때의 추진제', `−${pct(T.control[i])}`], ['우주 쓰레기·운항 사고 확률', `−${pct(E.debris.cut[i])}`]);
  if (d.id === 'observatory') out.push(['소천체를 미리 아는 때', `${E.observatory.months[i]}개월 전`], ['소천체·플레어의 인명 피해', `−${pct(1 - E.observatory.harm[i])}`]);
  if (d.id === 'defense') out.push(['충돌을 막을 확률', `${pct(E.defense.with[i])} (관측소가 없으면 ${pct(E.defense.without[i])})`]);
  if (d.id === 'disaster') out.push(['재해의 확률과 피해', `−${pct(E.disaster.cut[i])}`], ['지키는 범위', `이웃 ${E.disaster.range[i]}칸`]);
  if (d.id === 'shipyard') out.push(['만들 수 있는 화물선', RULES.cargoShip.tiers.slice(0, tier).map((x) => x.name).join(', ')], ['건조 속도', `×${T.yardSpeed[i]}`]);
  if (d.id === 'swarmLauncher') out.push(['한 번에 올리는 구획', `${batchOf({ tier })}개`]);
  if (d.id === 'earthComm') out.push(['지구 링크 대역', `+${E.link.tier[i]}`]);
  if (d.medical) out.push(['질병 확률', `−${pct(M.disease[i])}`], ['사건의 인명 피해', `−${pct(1 - M.harm[i])}`], ['인구 증가', `×${M.birth[i]}`]);
  return out;
}
