import { signal } from '@preact/signals';
import { act, autosave, colony, dialog, notice, playing, screen, setGame, state } from '../app/store';
import { exportFile, importFile } from '../app/save';
import { finish, scoreOf } from '../sim/score';
import { dateText } from './format';
import { settingsOpen } from './Settings';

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
  const quit = () => { close(); dialog.value = { title: '여기서 끝내기', ok: '끝내기', lines: [`지금 끝내면 ${scoreOf(state()).total.toLocaleString()}점입니다.`, '점수를 매기고 게임을 끝냅니다. 끝낸 뒤에는 둘러볼 수만 있습니다.'], action: () => { act((s) => { finish(s, 'quit'); }); void autosave(); } }; };
  return <div class="shade" onClick={close}><div class="dialog" role="dialog" aria-label="메뉴" onClick={(e) => e.stopPropagation()}>
    <h2>메뉴 <small class="muted">v{__VERSION__}</small></h2>
    <div class="stack">
      <button onClick={() => exportFile(state(), `${colony().name} ${dateText(state())}`).catch((e: Error) => { notice.value = { id: Date.now(), text: `내보내지 못함: ${e.message}` }; })}>파일로 내보내기</button>
      <button onClick={() => void pickImport()}>파일에서 가져오기</button>
      <button onClick={() => { settingsOpen.value = true; }}>설정과 단축키</button>
      {state().end ? <button onClick={() => { close(); act((s) => { s.end!.seen = false; }); }}>결말 다시 보기</button> : null}
      {!state().over && !state().arriving && <button onClick={quit}>여기서 끝내기</button>}
      <button onClick={() => { void autosave(); close(); screen.value = 'title'; }}>처음 화면으로</button>
      <button class="main" onClick={close}>계속하기</button>
    </div>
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
