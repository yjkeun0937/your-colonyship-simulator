/** A/S/D/W로 화면 이동 (13.8). 누르는 동안 빨라지다가 최대 속도에 이르고, 떼면 곧 멈춘다 */
export type Mover = (dx: number, dy: number) => void;
/** 최대 속도(픽셀/초), 거기에 이르는 시간과 멈추는 시간(초) */
export const GLIDE = { max: 1500, rise: 0.8, stop: 0.18 };
const WAY: Record<string, [number, number]> = { KeyA: [-1, 0], KeyD: [1, 0], KeyW: [0, -1], KeyS: [0, 1] };
const held = new Set<string>(), movers: Mover[] = [];
let vx = 0, vy = 0, last = 0, handle = 0;

/** 지금 속도에서 dt초 뒤의 속도. 두 방향을 함께 눌러도 최대 속도는 같다 */
export function speedUp([x, y]: [number, number], [wx, wy]: [number, number], dt: number): [number, number] {
  const size = Math.hypot(wx, wy) || 1, near = (v: number, to: number) => { const step = GLIDE.max * dt / (to && v * to >= 0 ? GLIDE.rise : GLIDE.stop); return v < to ? Math.min(to, v + step) : Math.max(to, v - step); };
  return [near(x, wx / size * GLIDE.max), near(y, wy / size * GLIDE.max)];
}
function run(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000), way: [number, number] = [0, 0];
  last = now;
  for (const k of held) { way[0] += WAY[k][0]; way[1] += WAY[k][1]; }
  [vx, vy] = speedUp([vx, vy], way, dt);
  const move = movers[movers.length - 1];
  if (!move || !held.size && !vx && !vy) { vx = vy = 0; handle = 0; return; }
  if (vx || vy) move(vx * dt, vy * dt);
  handle = requestAnimationFrame(run);
}
/** 이동 키를 눌렀으면 true */
export function glideKey(code: string) {
  if (!WAY[code]) return false;
  if (movers.length) { held.add(code); if (!handle) { last = performance.now(); handle = requestAnimationFrame(run); } }
  return true;
}
export const glideUp = (code: string) => { held.delete(code); };
export const glideStop = () => { held.clear(); vx = vy = 0; };
/** 움직일 화면을 맡긴다. 돌려준 함수를 부르면 그만둔다. dx, dy는 보는 자리가 옮겨 갈 픽셀이다 */
export function glides(move: Mover) {
  movers.push(move);
  return () => { movers.splice(movers.indexOf(move), 1); glideStop(); };
}
