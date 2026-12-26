import { signal } from '@preact/signals';
import { act, autosave, colony, dialog, notice, pauseOnWarning, playing, saveFailed, screen, setGame, state } from '../app/store';
import { exportFile, importFile } from '../app/save';
import { dateText } from './format';

export const menuOpen = signal(false);
export function openMenu() { playing.value = false; menuOpen.value = true; }
export async function pickImport() {
  const input = document.createElement('input');
  input.type = 'file'; input.accept = '.gz,.json';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    try { setGame(await importFile(file)); menuOpen.value = false; } catch (e) { notice.value = { id: Date.now(), text: `불러오지 못함: ${e instanceof Error ? e.message : e}` }; }
  };
  input.click();
}
export function Menu() {
  if (!menuOpen.value) return null;
  const close = () => { menuOpen.value = false; };
  return <div class="shade" onClick={close}><div class="dialog" role="dialog" aria-label="메뉴" onClick={(e) => e.stopPropagation()}>
    <h2>메뉴 <small class="muted">v{__VERSION__}</small></h2>
    <label class="check"><input type="checkbox" checked={pauseOnWarning.value} onChange={(e) => { pauseOnWarning.value = e.currentTarget.checked; }} /> 부족이 생기거나 예고되면 자동으로 정지</label>
    <label class="check"><input type="checkbox" checked={!!state().options.confirm} onChange={(e) => act((s) => { s.options.confirm = e.currentTarget.checked; })} /> 건설 묶음이 끝나 돌아올 때 확인</label>
    <p class="muted">1년마다, 그리고 창을 떠날 때 브라우저에 자동으로 저장합니다.{saveFailed.value ? ' 이 브라우저에서는 저장할 수 없으니 파일로 내보내세요.' : ''}</p>
    <div class="stack">
      <button onClick={() => exportFile(state(), `${colony().name} ${dateText(state())}`).catch((e: Error) => { notice.value = { id: Date.now(), text: `내보내지 못함: ${e.message}` }; })}>파일로 내보내기</button>
      <button onClick={() => void pickImport()}>파일에서 가져오기</button>
      <button onClick={() => { void autosave(); close(); screen.value = 'title'; }}>처음 화면으로</button>
      <button class="main" onClick={close}>계속하기</button>
    </div>
    <p class="muted keys">스페이스 정지·재생 · 1~5 속도 · M 미션 · V 우주선 (Z 화물선, X 셔틀) · Esc 닫기 · F 전체 화면</p>
    <p class="muted keys">항성계: O 공전 켜기·끄기 · 0 시점 초기화 · Shift 누르는 동안 천체 간략 정보</p>
  </div></div>;
}
export function Dialog() {
  const d = dialog.value;
  if (!d) return null;
  const close = () => { dialog.value = null; };
  return <div class="shade" onClick={close}><div class="dialog" role="dialog" aria-label={d.title} onClick={(e) => e.stopPropagation()}>
    <h2>{d.title}</h2>{d.lines.map((l) => <p key={l}>{l}</p>)}
    <div class="buttons">{!d.info && <button onClick={close}>그만두기</button>}<button class={d.info || d.good ? 'main' : 'danger'} onClick={() => { close(); d.action(); }}>{d.ok}</button></div>
  </div></div>;
}
