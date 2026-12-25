import { SAVE_VERSION } from '../sim/state';
import type { GameState } from '../sim/types';

/** 브라우저 저장(IndexedDB)과 파일 내보내기·가져오기. 저장소를 못 쓰는 환경이면 조용히 실패를 돌려준다. */
const open = () => new Promise<IDBDatabase>((ok, fail) => {
  const q = indexedDB.open('colonyship', 1);
  q.onupgradeneeded = () => q.result.createObjectStore('saves');
  q.onsuccess = () => ok(q.result);
  q.onerror = () => fail(q.error);
});
async function run<T>(mode: IDBTransactionMode, job: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((ok, fail) => {
      const q = job(db.transaction('saves', mode).objectStore('saves'));
      q.onsuccess = () => ok(q.result);
      q.onerror = () => fail(q.error);
    });
  } finally { db.close(); }
}
export async function saveAuto(state: GameState): Promise<boolean> {
  try { await run('readwrite', (s) => s.put(JSON.stringify(state), 'auto')); return true; } catch { return false; }
}
export async function loadAuto(): Promise<GameState | null> {
  try { const text = await run<string | undefined>('readonly', (s) => s.get('auto')); return text ? parse(text) : null; } catch { return null; }
}
function parse(text: string): GameState {
  const state = JSON.parse(text) as GameState;
  if (!state || !Array.isArray(state.colonies)) throw new Error('이 게임의 저장 파일이 아님');
  if (state.version !== SAVE_VERSION) throw new Error(`저장 파일의 버전(${state.version})이 지금 게임(${SAVE_VERSION})과 다름`);
  return state;
}
export async function exportFile(state: GameState, name: string) {
  const stream = new Blob([JSON.stringify(state)]).stream().pipeThrough(new CompressionStream('gzip'));
  const data = await new Response(stream).blob();
  // claude.ai에 올린 시험판에서는 브라우저 내려받기가 막혀 있어 제공되는 저장 기능을 쓴다
  const host = (window as { claude?: { use(name: string): Promise<{ save(f: { filename: string; data: Blob }): Promise<unknown> } | null> } }).claude;
  if (host) {
    const downloads = await host.use('downloads');
    if (!downloads) throw new Error('여기서는 파일을 내보낼 수 없음');
    await downloads.save({ filename: `${name}.json.gz`, data });
    return;
  }
  const url = URL.createObjectURL(data);
  const a = document.createElement('a');
  a.href = url; a.download = `${name}.json.gz`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
export async function importFile(file: File): Promise<GameState> {
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  const zipped = head[0] === 0x1f && head[1] === 0x8b;
  return parse(await (zipped ? new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))) : new Response(file)).text());
}
