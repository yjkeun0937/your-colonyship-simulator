import { RESOURCES, RESOURCE_IDS, RULES, clamp, defOf, emptyStock, entries, resource } from './data';
import { beamLoss, beamPlan } from './beam';
import { bonus, bonusRows, factor, factorRows, fieldOf, medicalOf, outputTargets } from './effects';
import { canOrder } from './research';
import { aiLabor, assignLabor, crewOf, mightOf, running, stageOf, type LaborPlan } from './labor';
import { defAt, inSpace, isShip, nameIn, shipLeft, siteOf } from './site';
import type { TraceRow } from '../world';
import type { Amounts, Colony, Facility, FacilityDef, GameState, ResourceId } from './types';

/** 거점 한 달 계산 (기획 문서 6.6, 7.3, 8장, 9.4). 상태를 바꾸지 않는다. */
export interface FacilityResult {
  id: number; rate: number; limit: string | null; labor: number; humanShare: number;
  inputs: Amounts; outputs: Amounts; need: Amounts; factors: TraceRow[]; tiles: Partial<Record<ResourceId, number>>; research: number;
  /** 산출이 모두 상한에 닿아 필요한 만큼만 도는 중 */
  capped: boolean; housing: number; comfort: number; grows: number;
}
export interface MonthReport {
  results: Map<number, FacilityResult>; labor: LaborPlan;
  produced: Record<ResourceId, number>; consumed: Record<ResourceId, number>; discarded: Record<ResourceId, number>; /** 저장 상한에 걸려 줄어든 가동률을 되돌렸을 때의 증감 */ free: Record<ResourceId, number>;
  after: Record<ResourceId, number>; caps: Record<ResourceId, number>;
  lines: { label: string; resource: ResourceId; amount: number; count: number }[];
  /** 자원별 부족률 (필요량 대비) */
  shortage: Partial<Record<ResourceId, number>>;
  /** 자원별로 받지 못한 양 */
  missing: Amounts;
  life: { food: number; water: number; goods: number }; blackout: number;
  upkeep: { drone: number; android: number };
  housing: number; comfort: number; housingRatio: number | null; comfortRatio: number | null; idlePeople: number;
  lifeFactor: number; growth: { people: number; drones: number; androids: number }; growthRows: TraceRow[];
  /** 현지에서 태어난 단위 */ born: number; /** 굶주림과 갈증으로 떠난 단위 */ starved: number; /** 전염병으로 떠난 단위 */ sick: number;
  /** 포드가 받지 못한 에너지 비율 */
  podShort: number;
  /** 연구소가 만든 연구 */ research: number; /** 전송으로 보낸 에너지 */ beamOut: number;
  wasteHeat: number; heatIn: number; heatRows: TraceRow[]; radiated: number; overheat: number; heatLoss: number;
}
interface Consumer { stage: number; level: number; res: ResourceId; need: number; ratio: number }
interface Unit {
  f: Facility; def: FacilityDef; stage: number; level: number; full: Amounts; tiles: Partial<Record<ResourceId, number>>;
  consumers: Consumer[]; fixed: TraceRow[]; fixedFactor: number; people: boolean; rate: number; limit: string | null; throttle: number;
}

const doubled = (r: ResourceId) => (RULES.ship.doubled.includes(r) ? 2 : 1);
/** 자원마다 따로 있는 상한과, 화물 구획처럼 묶음 자원이 함께 쓰는 자리 */
function storage(state: GameState, colony: Colony) {
  const caps = emptyStock(), pool = { energy: 0, gas: 0, liquid: 0, solid: 0 };
  for (const f of colony.facilities) {
    if (f.demolishing || f.broken) continue;
    const d = defOf(f);
    for (const r of RESOURCES) {
      if (d.baseCap) caps[r.id] += d.baseCap;
      if (d.storage && !f.idle && d.storage.group === r.storage) caps[r.id] += d.storage.amount * (r.id === 'energy' ? factor(state, 'storage.energy') : 1);
    }
    if (d.pool && !f.idle) pool[d.pool.group] += d.pool.amount;
  }
  if (isShip(colony)) caps.propellant += shipLeft(state, colony, 'tank') * RULES.ship.tank;
  return { caps, pool };
}
/** 자원마다의 저장 상한. 함께 쓰는 자리는 다른 자원이 쓰고 남은 몫만 센다 */
export function storageCaps(state: GameState, colony: Colony): Record<ResourceId, number> {
  const { caps, pool } = storage(state, colony), out = { ...caps };
  for (const r of RESOURCES) {
    if (!pool[r.storage]) continue;
    const others = RESOURCES.reduce((a, x) => a + (x.storage === r.storage && x.id !== r.id ? Math.max(0, colony.stock[x.id] - caps[x.id]) * doubled(x.id) : 0), 0);
    out[r.id] += Math.max(0, pool[r.storage] - others) / doubled(r.id);
  }
  return out;
}
/** 비축을 상한에 맞춘다. 버린 양을 돌려준다 */
export function clampStock(state: GameState, colony: Colony, stock: Record<ResourceId, number>): Amounts {
  const { caps, pool } = storage(state, colony), lost: Amounts = {};
  for (const r of RESOURCES) {
    const over = stock[r.id] - caps[r.id];
    if (over <= 0) continue;
    const put = Math.min(over, pool[r.storage] / doubled(r.id));
    pool[r.storage] -= put * doubled(r.id);
    if (over - put > 1e-6) { lost[r.id] = over - put; stock[r.id] = caps[r.id] + put; }
  }
  return lost;
}
const ratioBonus = (ratio: number | null) => {
  if (ratio === null) return 1;
  const p = RULES.people;
  return ratio < 1 ? 1 - p.ratioLow * (1 - ratio) : 1 + p.ratioHigh * (Math.min(ratio, p.ratioCap) - 1) / (p.ratioCap - 1);
};
/** 비축과 그달 생산을 배분 순서대로 나눈다. 앞 단계 생산물만 그달에 쓸 수 있다. */
function allocate(consumers: Consumer[], stock: number, made: number, level: number) {
  for (const stage of [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6]) {
    let early = 0, late = 0;
    for (const c of consumers) if (c.stage === stage) { if (c.level > level) late += c.need; else early += c.need; }
    if (early + late === 0) continue;
    const same = Math.min(1, (stock + made) / (early + late));
    const re = early ? Math.min(same, stock / early) : 0;
    const rl = late ? Math.min(1, (made + stock - re * early) / late) : 0;
    for (const c of consumers) if (c.stage === stage) c.ratio = c.level > level ? rl : re;
    const fromMade = Math.min(made, rl * late);
    made -= fromMade;
    stock = Math.max(0, stock - re * early - (rl * late - fromMade));
  }
}

/** 정박해 있는 화물선이 거점에 대 주는 에너지 (4.3) */
export const dockPower = (state: GameState, c: Colony) => state.ships.filter((x) => x.at === c.id).map((ship) => ({ ship, amount: RULES.cargoShip.tiers[ship.tier - 1].power }));

export function computeMonth(state: GameState, colony: Colony): MonthReport {
  const site = siteOf(state, colony), env = site.env, P = RULES.people;
  const caps = storageCaps(state, colony), crew = crewOf(state.missions, colony.id);
  const overheat = (state.heat[site.heatKey] ?? 0) / (site.cooling * RULES.heat.overheatMonths);
  const heatLoss = RULES.heat.stages.reduce((v, x) => (overheat >= x.at ? x.loss : v), 0);
  const heatPlants = colony.facilities.filter((f) => running(f) && defOf(f).heatInput).length;

  const first = new Set(state.research.first), orderEnergy = canOrder(state, 'energy'), orderAll = canOrder(state, 'all'), might = mightOf(state);
  const support = factor(state, 'need.support'), wants = { food: factor(state, 'need.food', colony.id), water: factor(state, 'need.water', colony.id), goods: factor(state, 'need.goods', colony.id) * support };
  const gravityLeft = 1 - bonus(state, 'gravity'), lifeEnv = env / site.gravity * (1 + (site.gravity - 1) * gravityLeft), machines = factor(state, 'machine.upkeep');
  const units: Unit[] = colony.facilities.filter(running).map((f) => {
    const def = defAt(defOf(f), site.body, colony), stage = stageOf(f.type), field = fieldOf(f.type), outs = entries(def.outputs);
    const level = outs.length && !def.unique ? Math.max(...outs.map(([r]) => resource[r].level)) : 9;
    const fixed: TraceRow[] = [];
    if (heatLoss) fixed.push(['과열', '×', 1 - heatLoss]);
    if (f.share !== undefined) fixed.push(['완성도', '×', f.share]);
    const light = def.lowG ? site.lowG(f.tile) : 1;
    if (light !== 1) fixed.push([inSpace(colony) ? '무중력' : `저중력 ${site.body.gravity} G`, '×', light]);
    for (const target of outputTargets(def)) fixed.push(...factorRows(state, target, colony.id));
    if (def.research && site.surface) { const extra = site.value(f.tile, 'research'); if (extra) fixed.push(['타일의 연구 보너스', '×', 1 + extra]); }
    const made = def.grows ? factor(state, `make.${def.grows}`, colony.id) : 1, site2 = def.research ? 1 : factor(state, 'use.site', colony.id), reuse = def.inputs.water ? factor(state, 'recycle.energy', colony.id) : 1;
    if (made !== 1) fixed.push(['생산 정책', '×', made]);
    if (!def.research) fixed.push(...factorRows(state, 'out.site', colony.id));
    const saving = factor(state, `upkeep.${field}`, colony.id) * (colony.kind === 'orbit' ? factor(state, 'upkeep.orbit') : 1), power = factor(state, 'energy.use', colony.id), fuel = def.category === '에너지' ? factor(state, 'reactor.fuel') : 1;
    const tiles: Partial<Record<ResourceId, number>> = {}, full: Amounts = {};
    for (const [r, v] of outs) {
      const metric = def.outputTiles?.[r] ?? def.tile;
      tiles[r] = metric ? site.value(f.tile, metric) : 1;
      full[r] = v * tiles[r]!;
    }
    const consumers = entries(def.inputs).map(([res, v]): Consumer => {
      let need = v;
      if (!def.raw.includes(res)) need *= (def.fixed ? 1 : env) * saving; else need *= fuel;
      if (res === 'energy') need *= power * reuse;
      need *= made * site2;
      need *= factor(state, `use.${res}`, colony.id);
      if (res === 'energy' && def.category === '채취') need *= site.extraction;
      if (res === 'energy' && def.id === 'hydroponics') need *= site.hydro(f.tile);
      return { stage: first.has(f.type) && (res === 'energy' ? orderEnergy : orderAll) ? stage - 0.5 : stage, level, res, need, ratio: 1 };
    });
    return {
      f, def, stage, level, full, tiles, consumers, fixed, fixedFactor: fixed.reduce((a, x) => a * x[2], 1),
      people: ['식량', '채취', '생산', '연구'].includes(def.category) && !def.grows, rate: 1, limit: null, throttle: 1,
    };
  });
  const units4 = (count: number, consume: Amounts): Consumer[] => entries(consume).map(([res, v]) => ({ stage: 4, level: 1, res, need: v * count, ratio: 1 }));
  // 다른 거점에서 와서 공사하는 사람과 기계도 이 거점의 비축을 쓴다
  const guests = { people: 0, drones: 0, androids: 0 };
  for (const m of state.missions) if (m.kind === 'expedition' && m.to === colony.id && !m.fresh && m.landed > 0) {
    for (const k of ['people', 'drones', 'androids'] as const) guests[k] += m.party[k];
  }
  const droneUse = units4((colony.drones.active + guests.drones) * machines, RULES.drones.consume), androidUse = units4((colony.androids.active + guests.androids) * machines, RULES.androids.consume);
  const pods = colony.facilities.reduce((a, f) => a + (f.pods?.full ?? 0), 0);
  const podUse: Consumer[] = pods ? [{ stage: 0, level: 9, res: 'energy', need: pods / 100 * site.podEnergy * factor(state, 'pods.energy'), ratio: 1 }] : [];
  const lifeUse = entries(P.consume).map(([res, v]): Consumer => ({ stage: 1, level: 9, res, need: v * (colony.people + guests.people) * (res === 'goods' ? lifeEnv : 1) * (wants[res as 'food'] ?? 1), ratio: 1 }));
  const byRes = new Map<ResourceId, Consumer[]>();
  for (const c of [...units.flatMap((u) => u.consumers), ...droneUse, ...androidUse, ...lifeUse, ...podUse]) {
    if (!byRes.has(c.res)) byRes.set(c.res, []);
    byRes.get(c.res)!.push(c);
  }
  const lifeRatio = (r: ResourceId) => lifeUse.find((c) => c.res === r)!.ratio;
  const lowest = (list: Consumer[]) => list.reduce((v, c) => Math.min(v, c.need > 0 ? c.ratio : 1), 1);

  const docked = dockPower(state, colony), beamIn = (colony.beamIn ?? 0) + docked.reduce((a, x) => a + x.amount, 0), plan = beamPlan(state, colony), keepEnergy = colony.reserve.energy ?? 0;
  let upkeep = { drone: 1, android: 1 }, lifeFactor = 1, labor!: LaborPlan;
  let housing = 0, comfort = 0, housingRatio: number | null = null, comfortRatio: number | null = null, idlePeople = 0;
  const peopleFactor = (u: Unit) => {
    if (!u.people) return 1;
    const c = labor.fill.get(u.f.id);
    return c && c.total * c.need > 0 ? 1 + c.human / (c.total * c.need) * (lifeFactor - 1) : 1;
  };
  const measureLife = () => {
    housing = comfort = 0;
    for (const u of units) {
      const k = (u.def.unique ? 1 : u.rate) * (u.f.share ?? 1);
      housing += (u.def.housing ?? 0) * k; comfort += (u.def.comfort ?? 0) * k * (u.def.housing && !u.def.unique && !u.def.mega ? site.comfort(u.f.tile) : 1);
    }
    idlePeople = Math.max(0, labor.spare.human);
    comfort = (comfort + idlePeople * P.idleComfort) * (1 - heatLoss) * factor(state, 'comfort', colony.id);
    housingRatio = colony.people ? housing / colony.people : null;
    comfortRatio = colony.people ? comfort / (colony.people * lifeEnv * support) : null;
    const goods = 1 - lifeRatio('goods'), L = RULES.labor;
    const morale = 1 + L.moraleFactor * (colony.morale - 50);
    lifeFactor = morale * (1 - L.lifeComfort * (1 - Math.min(1, comfortRatio ?? 1)) - L.lifeGoods * (goods < RULES.economy.shortageNotice ? 0 : goods));
  };
  // 가동률 100%에서 시작해 모자란 만큼 내려 가며 앞뒤가 맞을 때까지 되풀이한다 (값은 늘 내려가기만 함)
  for (let round = 0; round < 60; round++) {
    labor = assignLabor(state, colony, {
      ai: Math.max(0, aiLabor(state, colony) - crew.ai),
      drone: Math.max(0, colony.drones.active * might.drone - crew.drone) * upkeep.drone,
      android: Math.max(0, colony.androids.active * might.android - crew.android) * upkeep.android,
      human: Math.max(0, colony.people * factor(state, 'labor.human', colony.id) - crew.human),
    });
    const made = emptyStock();
    made.energy = beamIn;
    for (const u of units) for (const [r, v] of entries(u.full)) made[r] += v * u.fixedFactor * peopleFactor(u) * u.rate;
    for (const [r, list] of byRes) allocate(list, colony.stock[r], made[r], resource[r].level);
    let change = 0;
    for (const u of units) {
      let rate = u.def.grade === 'auto' ? 1 : labor.fill.get(u.f.id)!.total, limit = rate < 1 ? (colony.drones.active && upkeep.drone < 1 || colony.androids.active && upkeep.android < 1 ? '기계 유지비 부족' : '관리력 부족') : null;
      let up = 1, upName = '';
      for (const c of u.consumers) {
        if (u.def.raw.includes(c.res)) { if (c.ratio < rate) { rate = c.ratio; limit = `${resource[c.res].name} 부족`; } }
        else if (c.ratio < up) { up = c.ratio; upName = resource[c.res].name; }
      }
      if (u.def.heatInput) {
        const h = Math.min(1, colony.wasteHeat / (u.def.heatInput * heatPlants));
        if (h < rate) { rate = h; limit = '폐열 부족'; }
      }
      const floor = Math.max(up, RULES.economy.minimumRun);
      if (floor < rate) { rate = floor; limit = up < RULES.economy.minimumRun ? `최저 가동 중 (${upName} 부족)` : `${upName} 부족`; }
      change = Math.max(change, Math.abs(rate - u.rate));
      u.rate = rate; u.limit = limit;
    }
    const next = { drone: lowest(droneUse), android: lowest(androidUse) };
    change = Math.max(change, Math.abs(next.drone - upkeep.drone), Math.abs(next.android - upkeep.android));
    upkeep = next;
    const before = lifeFactor;
    measureLife();
    change = Math.max(change, Math.abs(before - lifeFactor));
    if (change < 1e-6) break;
  }

  // 저장 상한에 닿은 산출은 필요한 만큼만 만든다
  const outOf = (u: Unit, v: number) => v * u.fixedFactor * peopleFactor(u) * u.rate * u.throttle;
  const usedBy = (u: Unit, c: Consumer) => c.need * Math.min(c.ratio, u.rate * u.throttle);
  const flows = () => {
    const made = emptyStock(), used = emptyStock();
    made.energy = beamIn;
    for (const u of units) {
      for (const [r, v] of entries(u.full)) made[r] += outOf(u, v);
      for (const c of u.consumers) used[c.res] += usedBy(u, c);
    }
    for (const c of droneUse) used[c.res] += c.need * upkeep.drone;
    for (const c of androidUse) used[c.res] += c.need * upkeep.android;
    for (const c of [...lifeUse, ...podUse]) used[c.res] += c.need * c.ratio;
    const out = plan ? Math.min(plan, Math.max(0, colony.stock.energy + made.energy - used.energy - keepEnergy)) : 0;
    used.energy += out;
    return { made, used, out };
  };
  let flow = flows();
  // 상한에 걸리지 않고 모두 돌렸을 때의 증감
  const free = emptyStock();
  for (const r of RESOURCE_IDS) free[r] = flow.made[r] - flow.used[r];
  for (let round = 0; round < 40; round++) {
    const keep = {} as Record<ResourceId, number>;
    for (const r of RESOURCE_IDS) {
      const over = colony.stock[r] + flow.made[r] - flow.used[r] - caps[r];
      keep[r] = over > 1e-6 && flow.made[r] > 0 ? clamp(1 - over / flow.made[r], 0, 1) : 1;
    }
    let change = 0;
    for (const u of units) {
      const outs = entries(u.full).filter(([, v]) => v > 0);
      if (!outs.length || u.def.unique) continue;
      const k = Math.max(...outs.map(([r]) => keep[r]));
      if (k < 1) { change = Math.max(change, u.throttle * (1 - k)); u.throttle *= k; }
    }
    if (change < 1e-6) break;
    flow = flows();
  }

  const results = new Map<number, FacilityResult>(), after = emptyStock(), discarded = emptyStock();
  const lineMap = new Map<string, { label: string; resource: ResourceId; amount: number; count: number }>();
  const line = (label: string, r: ResourceId, amount: number) => {
    if (Math.abs(amount) < 1e-9) return;
    const key = `${label}|${r}`, x = lineMap.get(key);
    if (x) { x.amount += amount; x.count++; } else lineMap.set(key, { label, resource: r, amount, count: 1 });
  };
  let energyUsed = 0, natural = 0, generated = 0, wasteHeat = 0, research = 0, plantHeat = 0, recovered = 0, radiated = 0;
  const growth = { people: 0, drones: 0, androids: 0 }, growthRows: TraceRow[] = [];
  for (const u of units) {
    const rate = u.rate * u.throttle, pf = peopleFactor(u), inputs: Amounts = {}, outputs: Amounts = {}, need: Amounts = {};
    for (const c of u.consumers) { inputs[c.res] = usedBy(u, c); need[c.res] = c.need; line(nameIn(colony, u.f), c.res, -inputs[c.res]!); }
    for (const [r, v] of entries(u.full)) { outputs[r] = outOf(u, v); line(nameIn(colony, u.f), r, outputs[r]!); }
    const c = labor.fill.get(u.f.id), k = (u.def.unique ? 1 : u.rate) * (u.f.share ?? 1);
    energyUsed += inputs.energy ?? 0; generated += outputs.energy ?? 0;
    if (u.def.natural && !inSpace(colony)) natural += outputs.energy ?? 0;
    const study = (u.def.research ?? 0) * u.fixedFactor * pf * rate, heat = (u.def.heat ?? 0) * rate * (u.def.category === '에너지' ? factor(state, 'heat.energy') : 1);
    research += study;
    wasteHeat += heat;
    if (u.def.category === '에너지') plantHeat += heat;
    if (u.def.heatInput) recovered += outputs.energy ?? 0;
    if (u.def.radiates) radiated += u.def.radiates * rate * (u.def.mega ? 1 : site.radiator(u.f.tile));
    const grows = u.def.grows ? RULES.factoryGrowth * (u.def.growsBy ?? 1) * rate * u.fixedFactor : 0;
    if (u.def.grows) growth[u.def.grows] += grows;
    const factors: TraceRow[] = [...u.fixed];
    if (pf !== 1) factors.push(['지형 외 요인', '×', pf]);
    factors.push(['가동률', '×', rate]);
    results.set(u.f.id, {
      id: u.f.id, rate, limit: u.throttle < 0.999 ? '저장 상한 대기' : u.limit, labor: c?.total ?? 1, humanShare: c && c.total * c.need ? c.human / (c.total * c.need) : 0, research: study,
      inputs, outputs, need, factors, tiles: u.tiles, capped: u.throttle < 0.999, housing: (u.def.housing ?? 0) * k, comfort: (u.def.comfort ?? 0) * k * (u.def.housing && !u.def.unique && !u.def.mega ? site.comfort(u.f.tile) : 1), grows,
    });
  }
  for (const c of droneUse) line('드론 유지', c.res, -c.need * upkeep.drone);
  for (const c of androidUse) line('안드로이드 유지', c.res, -c.need * upkeep.android);
  for (const c of lifeUse) line('주민 소비', c.res, -c.need * c.ratio);
  for (const c of podUse) {
    line('동면 포드 유지', c.res, -c.need * c.ratio);
    if (!inSpace(colony)) energyUsed += c.need * c.ratio; // 우주의 포드는 열을 직접 내보낸다 (9.4)
  }
  if (isShip(colony)) radiated += shipLeft(state, colony, 'radiator') * RULES.ship.radiator;
  if (colony.beamIn) line('에너지 전송 받음', 'energy', colony.beamIn);
  for (const x of docked) line('정박한 화물선', 'energy', x.amount);
  if (flow.out) line('에너지 전송 보냄', 'energy', -flow.out);
  generated += beamIn;
  const D = RULES.drones, A = RULES.androids;
  wasteHeat += colony.drones.active * upkeep.drone * D.heat * D.heatRecoverable + colony.androids.active * upkeep.android * A.heat * A.heatRecoverable;
  energyUsed += colony.drones.active * upkeep.drone * D.consume.energy + colony.androids.active * upkeep.android * A.consume.energy;
  // 지표 자연 발전 몫은 천체의 열을 늘리지 않는다
  const clean = generated ? natural / generated : 0, lost = flow.out ? beamLoss(state, colony, flow.out) : 0;
  const heatIn = Math.max(0, energyUsed * (1 - clean) + plantHeat - recovered + lost) * factor(state, 'heat.body');
  const heatRows: TraceRow[] = [['쓴 에너지', '+', energyUsed]];
  if (clean) heatRows.push([`그중 자연 발전 몫 (${Math.round(clean * 100)}%)`, '+', -energyUsed * clean]);
  if (plantHeat) heatRows.push(['발전소의 폐열', '+', plantHeat]);
  if (recovered) heatRows.push(['폐열로 만든 에너지', '+', -recovered]);
  if (lost) heatRows.push(['에너지 전송 손실', '+', lost]);
  heatRows.push(...factorRows(state, 'heat.body'));

  const shortage: Partial<Record<ResourceId, number>> = {};
  const missing: Amounts = {};
  for (const [r, list] of byRes) {
    const need = list.reduce((a, c) => a + c.need, 0), got = list.reduce((a, c) => a + c.need * c.ratio, 0);
    if (need > 0 && got / need < 1 - RULES.economy.shortageNotice) { shortage[r] = 1 - got / need; missing[r] = need - got; }
  }
  for (const r of RESOURCE_IDS) {
    const v = colony.stock[r] + flow.made[r] - flow.used[r];
    after[r] = Math.max(0, v);
  }
  for (const [r, v] of entries(clampStock(state, colony, after))) discarded[r] = v;
  const short = (r: ResourceId) => { const v = lifeUse.some((c) => c.need > 0) ? 1 - lifeRatio(r) : 0; return v < RULES.economy.shortageNotice ? 0 : v; };
  let bornHere = 0, starved = 0, sick = 0;
  const life = { food: short('food'), water: short('water'), goods: short('goods') };
  if (colony.people) {
    const medical = medicalOf(state, colony), heal = medical ? RULES.society.medical.birth[medical - 1] : 1, born = colony.people * P.growth * ratioBonus(comfortRatio) * ratioBonus(housingRatio) * factor(state, 'birth', colony.id) * heal;
    growthRows.push([`주민 ${colony.people}단위`, '', colony.people * P.growth], ['편의', '×', ratioBonus(comfortRatio)], ['거주', '×', ratioBonus(housingRatio)], ...factorRows(state, 'birth', colony.id), ...(medical ? [['의료 시설', '×', heal] as TraceRow] : []));
    bornHere = Math.max(0, born) + growth.people;
    if (growth.people) growthRows.push(['인공자궁', '+', growth.people]);
    const loss = colony.people * (P.foodLoss * life.food + P.waterLoss * life.water);
    if (loss) growthRows.push(['식량·물 부족', '+', -loss]);
    growth.people += born - loss; starved = loss;
    sick = -Math.min(0, bonus(state, 'sick', colony.id)) * colony.people;
    if (sick) { growth.people -= sick; growthRows.push(...bonusRows(state, 'sick', colony.id).map(([n, , v]): TraceRow => [n, '+', v * colony.people])); }
  }
  if (!colony.people) bornHere = growth.people;
  const lifeEnergy = byRes.get('energy')?.filter((c) => c.stage === 1) ?? [];
  return {
    results, labor, produced: flow.made, consumed: flow.used, discarded, free, after, caps, lines: [...lineMap.values()], shortage, missing, life,
    blackout: lifeEnergy.length ? 1 - lowest(lifeEnergy) : 0, upkeep, housing, comfort, housingRatio, comfortRatio, idlePeople, lifeFactor,
    born: bornHere, starved, sick, growth, growthRows, research, beamOut: flow.out, podShort: podUse.length ? 1 - podUse[0].ratio : 0, wasteHeat, heatIn, heatRows, radiated, overheat, heatLoss,
  };
}
