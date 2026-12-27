import * as THREE from 'three';
import { hash32, latOfRow, rng, type Body, type Surface } from '../world';
import { tileColor } from './tiles';

/**
 * 3D 천체의 겉모습 (13.7). 타일의 색과 지형을 밑그림으로 삼고, 구면 위의 노이즈로 해안선·산줄기·얼룩을 채워
 * 고화질 그림을 그래픽 장치에서 굽는다. 노이즈가 3차원이라 극지방에서도 늘어나거나 모이지 않는다
 */
type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;

/** 대기에 따른 구름과 안개. cover = 구름의 양, haze = 천체 전체를 덮는 안개의 진하기, rim = 가장자리 빛 */
export interface Air { cloud: string; cover: number; haze: number; tint: string; rim: number }
const MASK_CLOUDS = ['#e9c48e', '#e2ab8c', '#cdd394', '#dcb2c0'], HOSTILE_CLOUDS = ['#b8a079', '#b08c7b', '#9da583', '#9a94ab'];
export function airOf(b: Body): Air | null {
  const pick = (list: string[]) => list[hash32(b.seed, 'cloud') % list.length];
  if (b.type === 'gas') return { cloud: '#ffffff', cover: 0, haze: 0, tint: b.giant === '얼음 거인' ? '#9cc4e6' : '#d8c19c', rim: 0.45 };
  if (b.atm === 'breathable') return { cloud: '#ffffff', cover: 0.5, haze: 0, tint: '#7db8ff', rim: 1 };
  if (b.atm === 'mask') { const c = pick(MASK_CLOUDS); return { cloud: c, cover: 0.5, haze: 0.04, tint: c, rim: 0.8 }; }
  if (b.atm === 'hostile') { const c = pick(HOSTILE_CLOUDS); return { cloud: c, cover: 0.8, haze: 0.42, tint: c, rim: 0.9 }; }
  return null;
}

const BW = 256, BH = 128;
export interface Base { land: Uint8Array; sea: Uint8Array; step: number }
/** 타일을 구면에서 부드럽게 섞은 밑그림. land = 땅의 색과 물의 비율, sea = 물의 색과 험한 정도 */
export function baseOf(s: Surface): Base {
  const { w, h, N } = s, step = Math.PI / h, reach = step * 1.7, dirs = new Float32Array(N * 3), colors = Array.from({ length: N }, (_, i) => rgb(tileColor(s, i)));
  for (let i = 0; i < N; i++) {
    const y = Math.floor(i / w), lat = s.lat[y], lon = 2 * Math.PI * (i % w + (y % 2 ? 1 : 0.5)) / w;
    dirs[i * 3] = Math.cos(lat) * Math.cos(lon); dirs[i * 3 + 1] = Math.sin(lat); dirs[i * 3 + 2] = Math.cos(lat) * Math.sin(lon);
  }
  const mean = (list: number[]): Rgb => [0, 1, 2].map((k) => list.reduce((a, i) => a + colors[i][k], 0) / (list.length || 1)) as Rgb;
  const all = Array.from({ length: N }, (_, i) => i), midLand = mean(s.land), midSea = mean(all.filter((i) => s.water[i]));
  const land = new Uint8Array(BW * BH * 4), sea = new Uint8Array(BW * BH * 4), sharp = 1 / (2 * (step * 0.42) ** 2);
  for (let v = 0; v < BH; v++) {
    const lat = ((v + 0.5) / BH - 0.5) * Math.PI, c = Math.cos(lat), rows = [];
    for (let y = 0; y < h; y++) if (Math.abs(s.lat[y] - lat) < reach) rows.push(y);
    if (!rows.length) rows.push(lat > 0 ? 0 : h - 1);
    for (let u = 0; u < BW; u++) {
      const lon = (u + 0.5) / BW * 2 * Math.PI, dx = c * Math.cos(lon), dy = Math.sin(lat), dz = c * Math.sin(lon), a = [0, 0, 0, 1e-6], b = [0, 0, 0, 1e-6];
      let rough = 0;
      for (const y of rows) {
        const at = lon / Math.PI / 2 * w - (y % 2 ? 1 : 0.5), span = Math.min(w / 2, Math.ceil(reach / Math.max(0.02, Math.cos(s.lat[y])) / (2 * Math.PI) * w)), x0 = Math.ceil(at - span), x1 = Math.min(x0 + w - 1, Math.floor(at + span));
        for (let x = x0; x <= x1; x++) {
          const i = y * w + ((x % w) + w) % w, d2 = (dirs[i * 3] - dx) ** 2 + (dirs[i * 3 + 1] - dy) ** 2 + (dirs[i * 3 + 2] - dz) ** 2, k = Math.exp(-d2 * sharp), t = s.water[i] ? b : a, q = colors[i];
          t[0] += q[0] * k; t[1] += q[1] * k; t[2] += q[2] * k; t[3] += k;
          if (!s.water[i]) rough += k * (Math.max(0, s.elev[i]) * 0.22 + Math.max(0, s.relief[i]) * 0.28);
        }
      }
      const o = (v * BW + u) * 4, put = (out: Uint8Array, t: number[], mid: Rgb) => { const g = Math.min(1, t[3] * 60); for (let k = 0; k < 3; k++) out[o + k] = t[k] / t[3] * g + mid[k] * (1 - g); };
      put(land, a, midLand); put(sea, b, midSea);
      land[o + 3] = 255 * b[3] / (a[3] + b[3]); sea[o + 3] = 255 * Math.min(1, rough / a[3]);
    }
  }
  return { land, sea, step };
}

const NOISE = `
uint mixUp(uvec3 p) { uint n = p.x * 374761393u + p.y * 668265263u + p.z * 1440662683u + uint(seed); n = (n ^ (n >> 13)) * 1274126177u; n = (n ^ (n >> 15)) * 2246822519u; return n ^ (n >> 16); }
float cell(ivec3 p) { return float(mixUp(uvec3(p + 4096))) / 4294967295.0; }
vec3 lean(ivec3 p) { uint n = mixUp(uvec3(p + 4096)); return vec3(float(n & 1023u), float((n >> 10) & 1023u), float((n >> 20) & 1023u)) / 511.5 - 1.0; }
float noise(vec3 x) {
  ivec3 i = ivec3(floor(x)); vec3 f = fract(x), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  #define AT(o) dot(lean(i + ivec3 o), f - vec3 o)
  float v = mix(mix(mix(AT((0,0,0)), AT((1,0,0)), u.x), mix(AT((0,1,0)), AT((1,1,0)), u.x), u.y), mix(mix(AT((0,0,1)), AT((1,0,1)), u.x), mix(AT((0,1,1)), AT((1,1,1)), u.x), u.y), u.z);
  return clamp(v * 0.85 + 0.5, 0.0, 1.0);
}
const mat3 TURN = mat3(0.0, 0.8, 0.6, -0.8, 0.36, -0.48, -0.6, -0.48, 0.64);
float fbm(vec3 p, int n) { float a = 0.5, v = 0.0, t = 0.0; for (int k = 0; k < n; k++) { v += a * noise(p); t += a; a *= 0.52; p = TURN * p * 2.03 + 7.1; } return v / t; }
float ridge(vec3 p, int n) { float a = 0.5, v = 0.0, t = 0.0, w = 1.0; for (int k = 0; k < n; k++) { float r = 1.0 - min(1.0, abs(noise(p) * 2.0 - 1.0) * 1.7); r *= r * w; w = clamp(r * 1.8, 0.0, 1.0); v += a * r; t += a; a *= 0.52; p = TURN * p * 2.07 + 3.7; } return v / t; }
vec3 facing(vec2 at) { float lat = (at.y - 0.5) * 3.14159265, lon = at.x * 6.2831853; return vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon)); }
vec2 place(vec3 d) { return vec2(atan(d.z, d.x) / 6.2831853, asin(clamp(d.y, -1.0, 1.0)) / 3.14159265 + 0.5); }
`;
const FLAT = `out vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
/** 표면 굽기: 첫 장 = 색, 둘째 장 = 표면의 기울기와 물 */
const GROUND = `precision highp float; precision highp int;
in vec2 at; layout(location = 0) out vec4 color; layout(location = 1) out vec4 slope;
uniform sampler2D land, sea; uniform float step1, pits; uniform int seed;
${NOISE}
vec3 bend(vec3 d, float k) { vec3 p = d * 0.9 / step1 + k; return normalize(d + step1 * 1.15 * (vec3(fbm(p, 6), fbm(p + 31.7, 6), fbm(p + 67.3, 6)) - 0.5) * 2.0); }
/** 충돌구: 가운데가 파이고 둘레가 솟는다 */
float crater(vec3 p, float rare) {
  ivec3 i = ivec3(floor(p)); vec3 f = fract(p); float v = 0.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
    ivec3 q = i + ivec3(x, y, z); if (cell(q + 91) > rare) continue;
    vec3 c = vec3(q - i) + vec3(cell(q), cell(q + 17), cell(q + 43)); float r = 0.18 + 0.42 * cell(q + 59) * cell(q + 77), t = length(f - c) / r;
    v += (smoothstep(0.55, 1.0, t) - 1.0) * step(t, 1.0) * r * 1.6 + exp(-pow((t - 1.05) * 5.0, 2.0)) * r * 0.9;
  }
  return v;
}
float wetness(vec3 d, float w) { float n = fbm(d * 2.2 / step1, 7) - 0.5; return w + n * 0.9 * smoothstep(0.02, 0.4, w) * smoothstep(0.98, 0.6, w); }
float height(vec3 d, float rough, float dry) {
  float h = (0.05 + rough * 1.1) * ridge(d * 1.5 / step1, 8) * 0.8 + 0.35 * fbm(d * 5.0 / step1, 5);
  if (pits > 0.0) h += pits * (crater(d * 3.0, 0.35) * 1.6 + crater(d * 8.0, 0.4) * 0.8 + crater(d * 21.0, 0.45) * 0.4);
  return h * dry;
}
void main() {
  vec3 d = facing(at), d1 = bend(d, 0.0), d2 = bend(d, 113.0);
  vec4 a = texture(land, place(d1)), b = texture(sea, place(d1)), a2 = texture(land, place(d2));
  float wet = wetness(d, a.a), dry = smoothstep(0.515, 0.485, wet), rough = b.a;
  // 같은 땅에서도 얼룩이 지도록 두 갈래로 비튼 색을 섞는다
  float patch1 = smoothstep(0.45, 0.55, fbm(d * 3.1 / step1 + 9.0, 6)), fine = fbm(d * 9.0 / step1, 6);
  vec3 soil = mix(a.rgb, a2.rgb, patch1 * 0.8);
  vec3 up = abs(d.y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0), t1 = normalize(cross(up, d)), t2 = cross(d, t1); float e = 0.0016;
  float h0 = height(d, rough, 1.0), h1 = height(normalize(d + t1 * e), rough, 1.0), h2 = height(normalize(d + t2 * e), rough, 1.0);
  soil *= 0.72 + 0.36 * fine + 0.42 * clamp(h0 - 0.15, 0.0, 0.9);
  float gray = dot(soil, vec3(0.3, 0.59, 0.11)); soil = mix(vec3(gray), soil, 0.72) * 0.86;
  soil = mix(soil, soil * 1.18 + vec3(0.05, 0.04, 0.02), smoothstep(0.38, 0.5, wet) * 0.5);
  float icy = smoothstep(0.6, 0.75, min(b.r, b.g)); vec3 water = b.rgb * mix(vec3(0.42, 0.56, 0.68), vec3(1.0), icy) * (0.86 + 0.2 * fbm(d * 1.3 / step1 + 5.0, 5)); water = mix(water, water * 1.2 + vec3(0.0, 0.06, 0.06), smoothstep(0.72, 0.5, wet) * 0.6);
  color = vec4(mix(water, soil, dry), 1.0);
  vec3 n = -(t1 * (h1 - h0) + t2 * (h2 - h0)) / e * step1 * 0.2 * dry;
  // 물이 얼어 밝으면 반짝이지 않는다
  slope = vec4(clamp(n * 0.5, -0.5, 0.5) + 0.5, (1.0 - dry) * (1.0 - icy));
}`;
/** 구름 굽기: 위도에 따른 띠, 소용돌이, 갈라진 결 */
const CLOUDS = `precision highp float; precision highp int;
in vec2 at; layout(location = 0) out vec4 color; uniform int seed; uniform float cover, thick;
${NOISE}
void main() {
  vec3 d = facing(at), p = d;
  for (int k = 0; k < 7; k++) {
    vec3 c = normalize(vec3(cell(ivec3(k, 1, 0)) - 0.5, (cell(ivec3(k, 2, 0)) - 0.5) * 1.3, cell(ivec3(k, 3, 0)) - 0.5)); float r = 0.16 + 0.2 * cell(ivec3(k, 4, 0)), q = distance(d, c) / r;
    float turn = 3.2 * exp(-q * q * 1.6) * sign(c.y), s = sin(turn), o = cos(turn); p = p * o + cross(c, p) * s + c * dot(c, p) * (1.0 - o);
  }
  vec3 w = vec3(fbm(p * 2.6, 5), fbm(p * 2.6 + 13.0, 5), fbm(p * 2.6 + 29.0, 5)) - 0.5;
  vec3 q = p * vec3(2.4, 4.4, 2.4) + w * 1.7; float lat = abs(d.y);
  float n = fbm(q, 9) * 0.88 + ridge(q * 2.6 + 3.0, 6) * 0.12 + 0.07 * cos(lat * 9.5) - 0.02;
  float edge = mix(0.6, 0.36, cover);
  color = vec4(vec3(smoothstep(edge, edge + mix(0.24, 0.3, thick), n) * mix(0.78, 1.0, fbm(d * 26.0, 4))), 1.0);
}`;
/** 밤 조명 굽기: 밑그림을 노이즈로 뜯어 시가지의 불규칙한 가장자리와 밀도 차이를 만들고, 그 밀도만큼 불빛을 뿌린다 */
const LAMPS = `precision highp float; precision highp int;
in vec2 at; layout(location = 0) out vec4 color; uniform sampler2D town; uniform float step1; uniform int seed;
${NOISE}
/** 칸마다 불빛 하나. 밀도 p가 높을수록 켜진 칸이 많다 */
float dots(vec3 d, float size, float p) {
  vec3 q = d / size; ivec3 i = ivec3(floor(q)); float v = 0.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
    ivec3 c = i + ivec3(x, y, z); if (cell(c) > p) continue;
    vec3 o = vec3(c) + 0.2 + 0.6 * vec3(cell(c + 211), cell(c + 503), cell(c + 807)); float t = length(q - o), k = cell(c + 1301);
    v += exp(-t * t * 9.0) * (0.25 + 1.5 * k * k * k);
  }
  return v;
}
void main() {
  vec3 d = facing(at); color = vec4(0.0, 0.0, 0.0, 1.0);
  if (texture(town, at).r + texture(town, at + vec2(0.012, 0.0)).r + texture(town, at - vec2(0.012, 0.0)).r + texture(town, at + vec2(0.0, 0.012)).r + texture(town, at - vec2(0.0, 0.012)).r < 0.002) return;
  vec3 p = d * 1.6 / step1, w = normalize(d + step1 * 0.95 * (vec3(fbm(p, 7), fbm(p + 21.3, 7), fbm(p + 47.9, 7)) - 0.5) * 2.0);
  float base = texture(town, place(w)).r, rough = fbm(d * 4.5 / step1 + 3.0, 7);
  float dense = clamp(base * 1.5 + (rough - 0.5) * 2.4 * smoothstep(0.0, 0.3, base) - 0.1, 0.0, 1.0);
  // 도심에서 뻗는 길: 노이즈의 능선을 따라 가는 줄이 이어진다
  float road = smoothstep(0.8, 0.97, 1.0 - abs(noise(d * 3.4 / step1 + 5.0) * 2.0 - 1.0) * 1.7) * smoothstep(0.03, 0.22, base), street = smoothstep(0.62, 0.95, 1.0 - abs(noise(d * 15.0 / step1) * 2.0 - 1.0) * 1.7);
  float fill = dense * dense, v = dots(d, 0.0034, 0.02 * step(0.02, base) + fill * 0.55 + road * 0.3) * 0.75 + dots(d, 0.0062, fill * 0.4) * 0.6 + dots(d, 0.0115, fill * fill * 0.45) * 0.55;
  v += fill * (0.1 + 0.3 * street) + pow(dense, 5.0) * 0.4 + road * 0.07;
  vec3 warm = mix(vec3(1.0, 0.56, 0.24), vec3(1.0, 0.84, 0.58), clamp(dense * 0.9 + v * 0.25, 0.0, 1.0));
  color = vec4(pow(clamp(warm * v, 0.0, 1.0), vec3(0.62)) , 1.0);
}`;
/** 굽는 동안에만 쓰는 화면 하나 */
export class Baker {
  private scene = new THREE.Scene(); private eye = new THREE.Camera(); private quad: THREE.Mesh;
  constructor(private renderer: THREE.WebGLRenderer) { this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.quad.frustumCulled = false; this.scene.add(this.quad); }
  private run(fragmentShader: string, uniforms: Record<string, THREE.IUniform>, w: number, count: number) {
    const target = new THREE.WebGLRenderTarget(w, w / 2, { count, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, depthBuffer: false, anisotropy: 8 });
    const material = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: FLAT, fragmentShader, uniforms, depthTest: false });
    this.quad.material = material;
    this.renderer.setRenderTarget(target); this.renderer.render(this.scene, this.eye); this.renderer.setRenderTarget(null);
    material.dispose();
    return target;
  }
  ground(b: Body, base: Base, w: number) {
    const tex = (data: Uint8Array) => { const t = new THREE.DataTexture(data, BW, BH); t.wrapS = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; };
    const land = tex(base.land), sea = tex(base.sea), pits = b.atm !== 'none' ? 0 : b.type === 'barren' || b.kind === 'asteroid' ? 1 : b.type === 'frozen' ? 0.35 : 0;
    const out = this.run(GROUND, { land: { value: land }, sea: { value: sea }, step1: { value: base.step }, pits: { value: pits }, seed: { value: hash32(b.seed, 'skin') | 0 } }, w, 2);
    land.dispose(); sea.dispose();
    return out;
  }
  clouds(b: Body, air: Air, w: number) { return this.run(CLOUDS, { seed: { value: hash32(b.seed, 'cloud') | 0 }, cover: { value: air.cover }, thick: { value: air.haze > 0.2 ? 1 : 0 } }, w, 1); }
  /** 시설이 있는 타일의 밤 조명 */
  lamps(s: Surface, tiles: number[]) {
    const town = townOf(s, tiles), out = this.run(LAMPS, { town: { value: town }, step1: { value: Math.PI / s.h }, seed: { value: hash32(s.body.seed, 'light') | 0 } }, 4096, 1);
    town.dispose();
    return out;
  }
  dispose() { this.quad.geometry.dispose(); }
}

/** 밤 조명의 밑그림: 시설마다 크기와 세기가 다른 번진 점. 시설이 모이면 겹쳐서 도심이 된다 */
function townOf(s: Surface, tiles: number[]) {
  const W = 2048, H = 1024, c = document.createElement('canvas'), x = c.getContext('2d')!, r = H / s.h / 2;
  c.width = W; c.height = H; x.fillStyle = '#000'; x.fillRect(0, 0, W, H); x.globalCompositeOperation = 'lighter';
  for (const i of tiles) {
    const y = Math.floor(i / s.w), lat = latOfRow(y, s.h), wide = 1 / Math.max(0.06, Math.cos(lat)), roll = rng(hash32(s.body.seed, `${i}`), 'light');
    // 작은 마을이 많고 큰 도시는 드물다
    const big = roll() ** 2, R = r * (0.75 + 1.35 * big), power = 0.38 + 0.4 * big, px = (i % s.w + (y % 2 ? 1 : 0.5)) / s.w * W + (roll() - 0.5) * r * 0.7 * wide, py = (0.5 - lat / Math.PI) * H + (roll() - 0.5) * r * 0.7;
    for (const turn of [-W, 0, W]) {
      if (px + turn < -R * wide || px + turn > W + R * wide) continue;
      x.save(); x.translate(px + turn, py); x.scale(wide, 1);
      const g = x.createRadialGradient(0, 0, 0, 0, 0, R);
      for (const [at, a] of [[0, 1], [0.25, 0.72], [0.5, 0.36], [0.75, 0.12], [1, 0]]) g.addColorStop(at, `rgba(255,255,255,${a * power})`);
      x.fillStyle = g; x.fillRect(-R, -R, R * 2, R * 2); x.restore();
    }
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter;
  return t;
}

const BODY_V = `varying vec3 spot, normal1, world; varying vec3 sun; void main() { spot = position; mat3 m = mat3(modelMatrix); normal1 = m * normal; vec4 p = modelMatrix * vec4(position, 1.0); world = p.xyz; sun = normalize(-modelMatrix[3].xyz); gl_Position = projectionMatrix * viewMatrix * p; }`;
const BODY_F = `precision highp float;
varying vec3 spot, normal1, world, sun;
uniform sampler2D skin, bump, cloud, lamps; uniform float hasBump, hasCloud, hasLamps, drift, haze, rim, dim; uniform vec3 cloudTint, airTint; uniform mat4 modelMatrix;
vec2 place(vec3 d) { return vec2(atan(d.z, -d.x) / 6.2831853, asin(clamp(d.y, -1.0, 1.0)) / 3.14159265 + 0.5); }
/** 동서가 만나는 줄에서 흐려지지 않도록 기울기를 따로 준다 */
vec4 look(sampler2D t, vec3 d) { vec2 a = place(d); float b = fract(a.x); vec2 dx = dFdx(a), dy = dFdy(a), ex = vec2(dFdx(b), dx.y), ey = vec2(dFdy(b), dy.y); if (abs(ex.x) + abs(ey.x) < abs(dx.x) + abs(dy.x)) { dx = ex; dy = ey; } return textureGrad(t, a, dx, dy); }
vec3 spun(vec3 d, float a) { float s = sin(a), c = cos(a); return vec3(d.x * c - d.z * s, d.y, d.x * s + d.z * c); }
vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }
float veil(vec3 d) { return clamp(max(look(cloud, spun(d, drift)).r, 0.75 * look(cloud, spun(vec3(-d.x, -d.y, d.z), drift * 0.55 + 2.0)).r), 0.0, 1.0); }
void main() {
  vec3 d = normalize(spot), n0 = normalize(normal1), n = n0, eye = normalize(cameraPosition - world); mat3 m = mat3(modelMatrix);
  vec3 base = lin(look(skin, d).rgb) * dim; float wet = 0.0;
  if (hasBump > 0.5) { vec4 b = look(bump, d); vec3 k = (b.rgb - 0.5) * 2.0; k.x = -k.x; n = normalize(n0 + m * k); wet = b.a; }
  float high = dot(n0, sun), day = smoothstep(-0.08, 0.22, high), light = max(0.0, dot(n, sun)) * day;
  vec3 c = base * (light * 1.75 + 0.012);
  c += wet * pow(max(0.0, dot(reflect(-sun, n0), eye)), 38.0) * day * 0.42 * vec3(1.0, 0.95, 0.85);
  float cover = 0.0;
  if (hasCloud > 0.5) {
    vec3 toSun = transpose(m) * sun; cover = veil(d);
    c *= 1.0 - 0.5 * veil(normalize(d + toSun * 0.018)) * day;
    c = mix(c, lin(cloudTint) * (max(0.0, high) * day * 1.45 + 0.01), cover * 0.94);
  }
  float edge = 1.0 - max(0.0, dot(n0, eye)), glow = smoothstep(-0.12, 0.5, high);
  c = mix(c, lin(airTint) * (glow * 0.95 + 0.008), clamp(haze + (rim * 0.55) * pow(edge, 3.0), 0.0, 0.92));
  if (hasLamps > 0.5) c += lin(look(lamps, d).rgb) * smoothstep(0.1, -0.1, high) * 2.6 * (1.0 - cover * 0.55) * (1.0 - haze * 0.6);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;
export function bodyMaterial() {
  const v = (value: unknown) => ({ value });
  return new THREE.ShaderMaterial({ vertexShader: BODY_V, fragmentShader: BODY_F, uniforms: { skin: v(null), bump: v(null), cloud: v(null), lamps: v(null), hasBump: v(0), hasCloud: v(0), hasLamps: v(0), drift: v(0), haze: v(0), rim: v(0), dim: v(1), cloudTint: v(new THREE.Color()), airTint: v(new THREE.Color()) } });
}
/** 천체 둘레의 옅은 대기 빛. 별을 향한 쪽만 빛난다 */
export function airShell(radius: number, air: Air) {
  const color = (hex: string) => { const [r, g, b] = rgb(hex); return new THREE.Color(r / 255, g / 255, b / 255); };
  return new THREE.Mesh(new THREE.SphereGeometry(radius * 1.055, 64, 40), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending, uniforms: { tint: { value: color(air.tint) }, r: { value: radius }, power: { value: air.rim } },
    vertexShader: `varying vec3 world, mid; void main() { mid = modelMatrix[3].xyz; vec4 p = modelMatrix * vec4(position, 1.0); world = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }`,
    fragmentShader: `precision highp float; varying vec3 world, mid; uniform vec3 tint; uniform float r, power;
void main() { vec3 ray = normalize(world - cameraPosition), o = mid - cameraPosition, near = cameraPosition + ray * dot(o, ray) - mid; float h = (length(near) / r - 1.0) / 0.055;
  float a = pow(clamp(1.0 - h, 0.0, 1.0), 3.0) * smoothstep(-0.25, 0.5, dot(normalize(near), normalize(-mid))) * power; gl_FragColor = vec4(pow(tint, vec3(2.2)) * a * 0.75, 1.0);
  #include <colorspace_fragment>
}`,
  }));
}
export const setTint = (c: THREE.Color, hex: string) => { const [r, g, b] = rgb(hex); c.setRGB(r / 255, g / 255, b / 255, THREE.LinearSRGBColorSpace); };
