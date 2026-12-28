import { signal } from '@preact/signals';
import { RULES } from '../sim/data';
import { DEFAULTS, prefs, setPrefs } from '../app/prefs';
import { act, hasGame, rev, saveFailed, screen, state } from '../app/store';
import { StepRow } from './bits';
import type { Topic } from '../sim/types';

/** 설정 화면 (13.11) */
export const settingsOpen = signal(false);
const STOPS: [Topic, string][] = [['event', '사건이 일어남 (이벤트, 발견, 관측 결과)'], ['lack', '식량, 물, 에너지, 소비재의 부족과 부족 예고'], ['work', '미션 완료 (공사, 수송, 탐사, 해동)'], ['research', '연구 완료와 연구 대상 없음']];
const KEYS: [string, string][] = [['스페이스', '정지와 재생'], ['1 ~ 5', '속도'], ['A S D W', '지도, 항성계, 연구 화면 이동'], ['M / J', '지도 / 미션'], ['R / V', '연구 / 우주선'], ['P / G', '정책 / 거대 미션'], ['Tab', '다음 거점. 큰 창에서는 다음 창 (Shift는 거꾸로)'], ['Z / X', '우주선 창에서 화물선 / 셔틀'], ['O / 0', '항성계에서 공전 켜고 끄기 / 시점 초기화'], ['F', '항성계에서 고른 천체나 거점으로 시점 옮기기'], ['M', '항성계에서 고른 천체나 거점의 지도 열기'], ['Shift+F', '전체 화면'], ['Esc', '닫기. 계속 누르면 항성계 화면'], ['단추 클릭', '1, Shift 10, Ctrl 100, Shift+Ctrl 1,000']];
function Choice<T extends number>({ name, list, value, onPick }: { name: string; list: [T, string][]; value: T; onPick: (v: T) => void }) {
  return <div class="row"><span>{name}</span><span class="choices">{list.map(([v, n]) => <button key={v} class={v === value ? 'on' : ''} onClick={() => onPick(v)}>{n}</button>)}</span></div>;
}
const Check = ({ on, set, name }: { on: boolean; set: (v: boolean) => void; name: string }) => <label class="check"><input type="checkbox" checked={on} onChange={(e) => set(e.currentTarget.checked)} /> {name}</label>;
export function Settings() {
  if (!settingsOpen.value) return null;
  rev.value;
  const p = prefs.value, close = () => { settingsOpen.value = false; }, g = hasGame() && screen.value === 'game' ? state() : null;
  return <div class="shade" onClick={close}><div class="dialog settings" role="dialog" aria-label="설정" onClick={(e) => e.stopPropagation()}><h2>설정</h2>
    <div class="cols"><div>
      <Choice name="기본 재생 속도" value={p.speed} list={RULES.time.speeds.map((x, i) => [i, `${x}배`])} onPick={(v) => setPrefs({ speed: v })} />
      <Choice name="글자 크기" value={p.text} list={[[0.9, '작게'], [1, '보통'], [1.1, '크게'], [1.2, '아주 크게']]} onPick={(v) => setPrefs({ text: v })} />
      <Choice name="자동 저장" value={p.save} list={[[3, '3개월'], [12, '1년'], [60, '5년'], [0, '끔']]} onPick={(v) => setPrefs({ save: v })} />
      <p class="muted">창을 떠날 때는 늘 저장합니다.{saveFailed.value ? ' 이 브라우저에서는 저장할 수 없으니 메뉴에서 파일로 내보내세요.' : ''}</p>
      <h4>자동으로 정지할 때</h4>{STOPS.map(([k, n]) => <Check key={k} name={n} on={p.stop[k]} set={(v) => setPrefs({ stop: { ...p.stop, [k]: v } })} />)}
      <Check name="미션 설계 창을 열 때" on={p.design} set={(v) => setPrefs({ design: v })} />
      <h4>소리</h4><Check name="효과음" on={p.sound} set={(v) => setPrefs({ sound: v })} />
      {p.sound && <><StepRow name="효과음 음량" value={p.volume} max={100} note="0 ~ 100" onChange={(v) => setPrefs({ volume: v })} />
        <Check name="단추, 창, 타일, 재생의 소리도 내기" on={p.hand} set={(v) => setPrefs({ hand: v })} /></>}
      {g && <><h4>이 게임</h4><Check name="연구 대상이 없으면 자동으로 고르기" on={g.research.auto} set={(v) => act((s) => { s.research.auto = v; })} />
        <Check name="건설 묶음이 끝나 돌아올 때 확인" on={!!g.options.confirm} set={(v) => act((s) => { s.options.confirm = v; })} /></>}
    </div><div><h4>단축키</h4>{KEYS.map(([k, n]) => <div class="row" key={k}><b>{k}</b><span>{n}</span></div>)}</div></div>
    <div class="buttons"><button onClick={() => setPrefs(DEFAULTS)}>처음 값으로</button><button class="main" onClick={close}>닫기</button></div></div></div>;
}
