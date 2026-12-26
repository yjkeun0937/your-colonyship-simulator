/** 난수: seed·용도·번호마다 독립된 난수열. 같은 인자는 늘 같은 열을 만든다 */
export type Rng = () => number;
export function hash32(...parts: (string | number)[]): number {
  const s = parts.join('\u0001');
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (a ^ b) >>> 0;
}
export function rng(...parts: (string | number)[]): Rng {
  let a = hash32(...parts);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const between = (r: Rng, a: number, b: number) => a + (b - a) * r();
export const intBetween = (r: Rng, a: number, b: number) => a + Math.floor(r() * (b - a + 1));
export const pick = <T>(r: Rng, arr: readonly T[]): T => arr[Math.floor(r() * arr.length)];
export const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
/** 무게를 준 목록에서 하나 */
export function weighted<T>(r: Rng, list: readonly (readonly [T, number])[]): T {
  let x = r() * list.reduce((a, [, w]) => a + w, 0);
  for (const [v, w] of list) if ((x -= w) < 0) return v;
  return list[list.length - 1][0];
}
export function normal(r: Rng) {
  return Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
}
export interface BonusRange { m: number; s: number; lo: number; hi: number }
/** 로그정규 보너스(5.8): 상한을 넘으면 다시 뽑고, 하한 미만이면 null(특이 지형을 만들지 않음) */
export function drawBonus(r: Rng, d: BonusRange): number | null {
  let x;
  do x = d.m * Math.exp(d.s * normal(r)); while (x > d.hi);
  return x < d.lo ? null : x;
}
/** 육지 뭉침 정도(5.4): 자유도 5인 t 분포를 −3~3으로 자름. 0 = 기본 모습 */
export function drawClump(r: Rng): number {
  let chi = 0;
  for (let k = 0; k < 5; k++) chi += normal(r) ** 2;
  return clamp(normal(r) / Math.sqrt(chi / 5), -3, 3);
}
