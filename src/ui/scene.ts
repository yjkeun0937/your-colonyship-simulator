import * as THREE from 'three';
import { hash32, noise3, rng, type Body, type StarSystem, type Surface } from '../world';
import { Baker, airOf, airShell, baseOf, bodyMaterial, setTint, type Base } from './planet';

/** 3D 항성계 (13.7). 천체를 겹치지 않게 펼쳐 놓으므로 거리와 크기는 실제 비율이 아니다 */
export interface Placed { body: Body; radius: number; /** 별 또는 모행성에서의 거리 */ orbit: number }
const sizeOf = (b: Body) => Math.max(b.kind === 'asteroid' ? 0.9 : 1, 2.9 * b.radius ** 0.36);
export function layout(sys: StarSystem) {
  const out = new Map<string, Placed>(), belts: { body: Body; orbit: number }[] = [];
  let at = 10;
  const mains = sys.bodies.filter((b) => b.kind === 'planet' || b.kind === 'belt').sort((a, b) => a.au - b.au);
  for (const b of mains) {
    if (b.kind === 'belt') { at += 4; belts.push({ body: b, orbit: at }); at += 3; continue; }
    const radius = sizeOf(b), moons = sys.bodies.filter((m) => m.parent === b.id && m.kind === 'moon').sort((x, y) => x.dist! - y.dist!);
    let far = radius;
    for (const m of moons) { const r = sizeOf(m) * 0.85; far += 0.9 + r; out.set(m.id, { body: m, radius: r, orbit: far }); far += r; }
    at += far + 1;
    out.set(b.id, { body: b, radius, orbit: at });
    at += far + 1;
  }
  for (const b of sys.bodies) if (b.kind === 'asteroid') { const belt = [...belts].sort((x, y) => Math.abs(x.body.au - b.au) - Math.abs(y.body.au - b.au))[0]; out.set(b.id, { body: b, radius: sizeOf(b), orbit: belt?.orbit ?? at }); }
  return { placed: out, belts, size: at };
}
const BASE: Record<string, [string, string, string]> = {
  terra: ['#1f5877', '#5d7a4a', '#c9d3d2'], ocean: ['#1b4f73', '#2a7394', '#b9d2d8'], arid: ['#8f7347', '#b08d52', '#6f5644'], cold: ['#7f8b93', '#a9b9bf', '#5f6b70'],
  barren: ['#5b5753', '#77726c', '#46433f'], frozen: ['#8fa6b2', '#b4c6cd', '#6f8794'], volcanic: ['#3a3032', '#5a3a31', '#a8482a'],
  astC: ['#3e3b38', '#4c4844', '#2f2d2b'], astM: ['#6d6a66', '#8b8781', '#565350'], astS: ['#7a6853', '#93806a', '#5f5141'],
};
const GAS = [['#b89468', '#d9bf97', '#8d6a48'], ['#a8875f', '#e0cda6', '#75583c'], ['#6f93b8', '#a9c6dc', '#4a6a92']];
type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
function paint(w: number, h: number, dot: (lat: number, lon: number) => Rgb) {
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d')!, img = ctx.createImageData(w, h);
  canvas.width = w; canvas.height = h;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = dot(Math.PI / 2 - (y + 0.5) / h * Math.PI, x / w * Math.PI * 2), i = (y * w + x) * 4; img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; img.data[i + 3] = 255; }
  ctx.putImageData(img, 0, 0);
  return canvas;
}
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t) as Rgb;
/** 아직 지도가 없는 천체: 유형만 닮은 흐릿한 그림 */
function vagueSkin(b: Body) {
  const [c0, c1, c2] = BASE[b.type].map(rgb), seed = hash32(b.seed, 'skin');
  return paint(64, 32, (lat, lon) => { const n = noise3(Math.cos(lat) * Math.cos(lon) * 1.6 + 9, Math.sin(lat) * 1.6 + 9, Math.cos(lat) * Math.sin(lon) * 1.6 + 9, seed); return mix(mix(c0, c1, Math.min(1, n * 1.3)), c2, Math.max(0, Math.abs(lat) - 1) * 1.2); });
}
function gasSkin(b: Body) {
  const [c0, c1, c2] = GAS[b.giant === '얼음 거인' ? 2 : hash32(b.seed, 'gas') % 2].map(rgb), seed = hash32(b.seed, 'skin');
  return paint(256, 128, (lat, lon) => {
    const wave = noise3(Math.cos(lat) * Math.cos(lon) * 2 + 9, Math.sin(lat) * 5 + 9, Math.cos(lat) * Math.sin(lon) * 2 + 9, seed), band = Math.sin(lat * 13 + wave * 1.6 + seed % 7) * 0.5 + 0.5, fine = Math.sin(lat * 31 + wave * 2) * 0.5 + 0.5;
    return mix(mix(c0, c1, band), c2, fine * 0.35 + Math.max(0, Math.abs(lat) - 1.1));
  });
}
/** 타일을 섞은 밑그림. 만드는 데 시간이 걸려 화면을 다시 열어도 그대로 쓴다 */
const bases = new Map<string, Base>();
const skins = new Map<string, HTMLCanvasElement>();
export interface Look { stage: number; surface: Surface | null; /** 밤에 불을 밝힐 타일 */ lit?: number[] }
/** 탐사선과 화물선이 지나는 길. 반복 수송은 배가 없을 때도 화살표를 보여 준다 */
export interface Route { from: string; to: string; ships: { share: number; tier: number }[]; width: number; kind: 'probe' | 'ship'; repeat?: boolean }
/** 천체의 화면 좌표. 이름표와 테두리는 HTML로 그 위에 놓는다 */
export interface Spot { id: string; x: number; y: number; r: number; front: boolean }

/** 궤도에 떠 있는 개척선이나 우주 거점 */
export interface Craft { id: string; body: string; kind: 'ship' | 'orbit' | 'habitat'; faint: boolean }

const camera = { az: 0.5, el: 0.75, dist: 0, focus: null as string | null, pan: new THREE.Vector3() };
let shownWorld: StarSystem | null = null;
export class SystemScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private view = new THREE.PerspectiveCamera(38, 1, 0.5, 2000);
  private meshes = new Map<string, { mesh: THREE.Mesh; skin: string; at: THREE.Vector3; ring?: THREE.Object3D; item: Placed; air?: THREE.Mesh; lit: string; lamps?: THREE.WebGLRenderTarget; baked: { dispose(): void }[] }>();
  private rings: THREE.Object3D[] = [];
  private beltDots: { dots: THREE.Points; au: number }[] = [];
  private lines: { body: THREE.Mesh; arrows: THREE.Mesh[] }[] = [];
  private ships: THREE.Mesh[] = [];
  private crafts = new Map<string, { mesh: THREE.Group; path: THREE.Object3D; kind: Craft['kind']; size: number }>();
  /** 밤쪽도 알아볼 수 있게 보는 쪽에서 비추는 약한 빛 */
  private lamp = new THREE.DirectionalLight('#cfe0ff', 0.9);
  private plan: ReturnType<typeof layout>;
  /** 아직 굽지 않은 천체. 한 번에 하나씩 구워 화면이 멈추지 않게 한다 */
  private todo = new Map<string, Surface>();
  private baker: Baker;
  private glow: THREE.Texture;
  private w = 1; private h = 1;
  constructor(canvas: HTMLCanvasElement, private sys: StarSystem) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    this.baker = new Baker(this.renderer);
    this.scene.background = new THREE.Color('#070c13');
    this.plan = layout(sys);
    if (shownWorld !== sys) { shownWorld = sys; this.reset(); }
    this.glow = new THREE.CanvasTexture(paintGlow());
    this.build();
  }
  reset() { camera.az = 0.5; camera.el = 0.75; camera.dist = this.plan.size * 2.75; camera.focus = null; camera.pan.set(0, 0, 0); }
  focus(id: string | null) { camera.focus = id; camera.pan.set(0, 0, 0); if (id) camera.dist = this.crafts.has(id) ? 7 : Math.max(14, (this.plan.placed.get(id)?.radius ?? 2) * 14); }
  turn(dx: number, dy: number) { camera.az -= dx * 0.006; camera.el = Math.max(0.001 - Math.PI / 2, Math.min(Math.PI / 2 - 0.001, camera.el + dy * 0.006)); }
  pan(dx: number, dy: number) {
    const k = camera.dist * Math.tan(19 / 180 * Math.PI) * 2 / this.h, c = Math.cos(camera.az), s = Math.sin(camera.az);
    // 옆에서 볼 때는 세로로 끄는 만큼이 끝없이 커지지 않게 한다. 아래에서 올려다볼 때는 앞뒤가 뒤바뀐다
    const tilt = (camera.el < 0 ? -1 : 1) * Math.max(0.35, Math.abs(Math.sin(camera.el)));
    camera.pan.x += (-dx * c - dy * s / tilt) * k; camera.pan.z += (dx * s - dy * c / tilt) * k;
    // 항성계가 화면 밖으로 완전히 벗어나지 않게 한다
    camera.pan.clampLength(0, this.plan.size * 1.1);
  }
  zoom(delta: number) { camera.dist = Math.max(5, Math.min(this.plan.size * 5, camera.dist * Math.exp(delta * 0.0012))); }
  resize(w: number, h: number) { this.w = w; this.h = h; this.renderer.setSize(w, h, false); this.view.aspect = w / h; this.view.updateProjectionMatrix(); }
  private circle(r: number, color: string) {
    const pts = Array.from({ length: 129 }, (_, i) => new THREE.Vector3(Math.cos(i / 64 * Math.PI) * r, 0, Math.sin(i / 64 * Math.PI) * r));
    return new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color }));
  }
  private build() {
    const { star } = this.sys, r = 3 + Math.min(2.5, star.mass * 2), sun = new THREE.Mesh(new THREE.SphereGeometry(r, 48, 32), new THREE.MeshBasicMaterial({ color: star.color, transparent: true }));
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color: star.color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    halo.renderOrder = 1; sun.renderOrder = 2;
    halo.scale.setScalar(r * 4.5);
    this.scene.add(sun, halo, new THREE.AmbientLight('#a9bcd6', 1.5), new THREE.PointLight('#fff4e0', 2.8, 0, 0), this.lamp);
    const random = rng(hash32(this.sys.seed as number, 'sky'), 'sky'), sky: number[] = [];
    for (let i = 0; i < 900; i++) { const u = random() * 2 - 1, a = random() * Math.PI * 2, q = Math.sqrt(1 - u * u); sky.push(q * Math.cos(a) * 1500, u * 1500, q * Math.sin(a) * 1500); }
    this.scene.add(points(sky, '#9fb0c4', 1.6, false));
    for (const { body, orbit } of this.plan.belts) {
      const list: number[] = [], roll = rng(body.seed, 'dots');
      for (let i = 0; i < 700; i++) { const a = roll() * Math.PI * 2, d = orbit + (roll() + roll() - 1) * 3; list.push(Math.cos(a) * d, (roll() - 0.5) * 0.9, Math.sin(a) * d); }
      const dots = points(list, '#8f8576', 0.28, true);
      this.scene.add(dots); this.beltDots.push({ dots, au: body.au });
    }
    for (const item of this.plan.placed.values()) {
      const { body, radius, orbit } = item, geometry = body.kind === 'asteroid' ? rock(body, radius) : new THREE.SphereGeometry(radius, 96, 64);
      const mesh = new THREE.Mesh(geometry, bodyMaterial());
      this.scene.add(mesh);
      let ring: THREE.Object3D | undefined;
      if (body.kind !== 'asteroid') { ring = this.circle(orbit, body.kind === 'moon' ? '#22303f' : '#34485e'); this.scene.add(ring); this.rings.push(ring); }
      this.meshes.set(body.id, { mesh, skin: '', at: new THREE.Vector3(), ring, item, lit: '', baked: [] });
    }
  }
  /** 공개 단계에 따라 천체의 모습을 바꾼다 */
  look(id: string, l: Look) {
    const m = this.meshes.get(id)!, b = m.item.body, known = l.stage === 2 && (l.surface || b.type === 'gas'), skin = `${b.seed}|${b.id}|${known ? 'map' : 'vague'}`;
    const u = (m.mesh.material as THREE.ShaderMaterial).uniforms, lit = known && l.surface && l.lit?.length ? l.lit.join() : '';
    if (m.lit !== lit) { m.lit = lit; m.lamps?.dispose(); m.lamps = lit ? this.baker.lamps(l.surface!, l.lit!) : undefined; u.lamps.value = m.lamps?.texture ?? null; u.hasLamps.value = lit ? 1 : 0; }
    if (m.skin === skin) return;
    m.skin = skin;
    const rough = known && b.type === 'gas' ? skin : `${b.seed}|${b.id}|vague`;
    if (!skins.has(rough)) skins.set(rough, b.type === 'gas' ? gasSkin(b) : vagueSkin(b));
    const map = new THREE.CanvasTexture(skins.get(rough)!);
    map.wrapS = THREE.RepeatWrapping; map.anisotropy = 8;
    u.skin.value = map; u.dim.value = known ? 1 : 0.35; m.baked.push(map);
    if (!known) return;
    const air = airOf(b);
    if (air) { m.air = airShell(m.item.radius, air); this.scene.add(m.air); setTint(u.airTint.value, air.tint); setTint(u.cloudTint.value, air.cloud); u.haze.value = air.haze; u.rim.value = air.rim; }
    if (l.surface) this.todo.set(id, l.surface);
  }
  /** 기다리는 천체 하나의 고화질 표면과 구름을 굽는다. 더 남았으면 true */
  bake() {
    const next = [...this.todo].sort(([a], [b]) => Number(b === camera.focus) - Number(a === camera.focus) || this.meshes.get(b)!.item.radius - this.meshes.get(a)!.item.radius)[0];
    if (!next) return false;
    const [id, surface] = next, m = this.meshes.get(id)!, b = m.item.body, u = (m.mesh.material as THREE.ShaderMaterial).uniforms, air = airOf(b), big = m.item.radius > 2;
    this.todo.delete(id);
    if (!bases.has(m.skin)) bases.set(m.skin, baseOf(surface));
    const ground = this.baker.ground(b, bases.get(m.skin)!, big ? 4096 : 2048);
    for (const x of m.baked) x.dispose();
    m.baked = [ground]; u.skin.value = ground.textures[0]; u.bump.value = ground.textures[1]; u.hasBump.value = 1;
    if (air?.cover) { const cloud = this.baker.clouds(b, air, 2048); m.baked.push(cloud); u.cloud.value = cloud.texture; u.hasCloud.value = 1; }
    return true;
  }
  /** day = 공전 날짜, spin = 자전을 보여 줄 초 */
  render(day: number, routes: Route[], crafts: Craft[], spots: (list: Spot[]) => void) {
    const mass = this.sys.star.mass, angle = (b: Body) => b.phase + 2 * Math.PI * day / (360 * Math.sqrt(b.au ** 3 / mass));
    for (const m of this.meshes.values()) if (m.item.body.kind !== 'moon') { const a = angle(m.item.body); m.at.set(Math.cos(a) * m.item.orbit, 0, -Math.sin(a) * m.item.orbit); }
    for (const m of this.meshes.values()) {
      const { body, orbit } = m.item;
      // 위성의 실제 주기는 며칠이라 빠른 배속에서 눈으로 좇을 수 없다. 화면에서는 늦춰 돌린다
      if (body.kind === 'moon') { const home = this.meshes.get(body.parent!)!.at, a = body.phase + 2 * Math.PI * day / (40 * orbit ** 0.8); m.at.set(home.x + Math.cos(a) * orbit, 0, home.z - Math.sin(a) * orbit); m.ring?.position.copy(home); }
      m.mesh.position.copy(m.at); m.mesh.rotation.y = day * 0.012 + body.phase; m.air?.position.copy(m.at);
      // 구름은 땅과 다른 빠르기로 돈다
      (m.mesh.material as THREE.ShaderMaterial).uniforms.drift.value = day * 0.005;
    }
    for (const b of this.beltDots) b.dots.rotation.y = 2 * Math.PI * day / (360 * Math.sqrt(b.au ** 3 / mass));
    this.drawRoutes(routes); this.drawCrafts(day, crafts);
    const watched = camera.focus ? this.meshes.get(camera.focus)?.at ?? this.crafts.get(camera.focus)?.mesh.position : undefined;
    const target = (watched ? watched.clone() : new THREE.Vector3()).add(camera.pan), flat = Math.cos(camera.el) * camera.dist;
    this.view.position.set(target.x + Math.sin(camera.az) * flat, target.y + Math.sin(camera.el) * camera.dist, target.z + Math.cos(camera.az) * flat);
    this.view.lookAt(target); this.lamp.position.copy(this.view.position).sub(target);
    this.view.updateMatrixWorld();
    this.renderer.render(this.scene, this.view);
    const out: Spot[] = [], v = new THREE.Vector3(), scale = this.h / 2 / Math.tan(19 / 180 * Math.PI);
    for (const [id, m] of this.meshes) {
      const depth = v.copy(m.at).applyMatrix4(this.view.matrixWorldInverse).z; v.copy(m.at).project(this.view);
      out.push({ id, x: (v.x + 1) / 2 * this.w, y: (1 - v.y) / 2 * this.h, r: m.item.radius * scale / Math.max(1, -depth), front: depth < -1 });
    }
    for (const c of crafts) {
      const { mesh, size } = this.crafts.get(c.id)!, home = out.find((s) => s.id === c.body)!, back = v.copy(this.meshes.get(c.body)!.at).applyMatrix4(this.view.matrixWorldInverse).z;
      const depth = v.copy(mesh.position).applyMatrix4(this.view.matrixWorldInverse).z; v.copy(mesh.position).project(this.view);
      const x = (v.x + 1) / 2 * this.w, y = (1 - v.y) / 2 * this.h, hidden = depth < back && Math.hypot(x - home.x, y - home.y) < home.r;
      out.push({ id: c.id, x, y, r: size * scale / Math.max(1, -depth), front: depth < -1 && !hidden });
    }
    spots(out);
  }
  /** 개척선과 우주 거점은 천체 가까이를 천천히 돈다. 멀리서도 보이도록 축소할수록 실제보다 크게 그린다 */
  private drawCrafts(day: number, list: Craft[]) {
    for (const [id, c] of this.crafts) if (!list.some((x) => x.id === id && x.kind === c.kind)) { this.scene.remove(c.mesh, c.path); this.crafts.delete(id); if (camera.focus === id) camera.focus = null; }
    list.forEach((x) => {
      let c = this.crafts.get(x.id);
      if (!c) { this.crafts.set(x.id, c = { mesh: x.kind === 'ship' ? colonyShip() : station(x.kind === 'habitat'), path: this.circle(1, '#4a5d70'), kind: x.kind, size: 0 }); this.scene.add(c.mesh, c.path); }
      const home = this.meshes.get(x.body)!, mates = list.filter((y) => y.body === x.body), a = home.item.body.phase + 2 * Math.PI * (day / 240 + mates.indexOf(x) / mates.length), size = Math.max(0.24, camera.dist * 0.0075), orbit = home.item.radius + Math.max(0.5, size * 1.15);
      c.size = size;
      c.mesh.position.set(home.at.x + Math.cos(a) * orbit, 0, home.at.z - Math.sin(a) * orbit); c.mesh.scale.setScalar(size);
      if (x.kind === 'ship') c.mesh.rotation.y = a + Math.PI; else c.mesh.rotation.set(0.5, day * 0.05, 0);
      c.path.position.copy(home.at); c.path.scale.setScalar(orbit);
      c.mesh.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.MeshLambertMaterial | undefined; if (m) { m.transparent = x.faint; m.opacity = x.faint ? 0.45 : 1; } });
    });
  }
  /** 탐사선과 화물선이 지나는 길. 별 둘레를 돌아가는 나선 호를 띠로 그린다. 띠의 굵기는 나르는 양이다 */
  private drawRoutes(routes: Route[]) {
    const N = 60, flat = (color: string, opacity: number) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false });
    while (this.lines.length < routes.length) {
      const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array((N + 1) * 6), 3)), index: number[] = [];
      for (let k = 0; k < N; k++) index.push(k * 2, k * 2 + 1, k * 2 + 2, k * 2 + 1, k * 2 + 3, k * 2 + 2);
      g.setIndex(index);
      const body = new THREE.Mesh(g, flat('#6fe0ff', 0.5)), arrows = Array.from({ length: 3 }, () => new THREE.Mesh(new THREE.ConeGeometry(0.5, 1.4, 4).rotateX(Math.PI / 2), flat('#ffd27a', 0.9)));
      body.frustumCulled = false;
      this.scene.add(body, ...arrows); this.lines.push({ body, arrows });
    }
    let used = 0;
    this.lines.forEach(({ body, arrows }, i) => {
      const r = routes[i];
      body.visible = !!r; for (const a of arrows) a.visible = !!r?.repeat;
      if (!r) return;
      const a = this.meshes.get(r.from)!.at, b = this.meshes.get(r.to)!.at, da = Math.hypot(a.x, a.z), db = Math.hypot(b.x, b.z), ta = Math.atan2(a.z, a.x), near = Math.hypot(a.x - b.x, a.z - b.z) < 25;
      let turn = Math.atan2(b.z, b.x) - ta; turn -= Math.round(turn / Math.PI / 2) * Math.PI * 2; if (!near && turn > 0.6) turn -= Math.PI * 2;
      const at = (t: number, out: THREE.Vector3) => { const d = da + (db - da) * (t * t * (3 - 2 * t)), q = ta + turn * t; return near ? out.set(a.x + (b.x - a.x) * t, Math.sin(t * Math.PI) * 1.5, a.z + (b.z - a.z) * t) : out.set(Math.cos(q) * d, 0.1, Math.sin(q) * d); };
      const unit = Math.max(0.05, camera.dist * 0.0011), half = unit * Math.min(4, r.kind === 'ship' ? r.width + 0.4 : 0.8), pos = body.geometry.getAttribute('position') as THREE.BufferAttribute, v = new THREE.Vector3(), w = new THREE.Vector3();
      for (let k = 0; k <= N; k++) { at(k / N, v); at(Math.min(1, k / N + 0.01), w); if (k === N) { w.copy(v); at(0.99, v); w.sub(v); at(1, v); } else w.sub(v); const s = half / (Math.hypot(w.x, w.z) || 1); pos.setXYZ(k * 2, v.x - w.z * s, v.y, v.z + w.x * s); pos.setXYZ(k * 2 + 1, v.x + w.z * s, v.y, v.z - w.x * s); }
      pos.needsUpdate = true;
      (body.material as THREE.MeshBasicMaterial).color.set(r.kind === 'probe' ? '#6fe0ff' : r.repeat ? '#ffb35c' : '#9fd0a8');
      const put = (m: THREE.Object3D, t: number, size: number) => { at(t, m.position); at(Math.min(1, t + 0.02), w); if (w.distanceToSquared(m.position) < 1e-9) return; m.lookAt(w); m.scale.setScalar(size); };
      arrows.forEach((m, k) => put(m, 0.25 + k * 0.25, unit * (5 + r.width)));
      for (const s of r.ships) {
        let m = this.ships[used];
        if (!m) { this.scene.add(m = hullMesh()); this.ships.push(m); }
        used++; m.visible = true;
        put(m, s.share, Math.max(0.35, camera.dist * 0.007) * (s.tier ? 0.8 + s.tier * 0.25 : 0.55));
      }
    });
    for (let k = used; k < this.ships.length; k++) this.ships[k].visible = false;
  }
  dispose() {
    for (const m of this.meshes.values()) { for (const x of m.baked) x.dispose(); m.lamps?.dispose(); }
    this.baker.dispose();
    this.scene.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); const mat = m.material as THREE.MeshLambertMaterial | undefined; mat?.map?.dispose(); mat?.dispose?.(); });
    this.renderer.dispose();
  }
}
/** 화물선 모양: 뾰족한 앞머리, 화물 몸통, 뒤쪽 추진부. +z가 앞이다 */
function hullMesh() {
  const part = (g: THREE.BufferGeometry, z: number) => g.toNonIndexed().rotateX(Math.PI / 2).translate(0, 0, z), list = [part(new THREE.CylinderGeometry(0.42, 0.42, 1.7, 6), 0), part(new THREE.ConeGeometry(0.42, 0.8, 6), 1.25), part(new THREE.CylinderGeometry(0.3, 0.55, 0.5, 6), -1.1)];
  const pos = list.flatMap((g) => [...g.getAttribute('position').array]), out = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.computeVertexNormals();
  return new THREE.Mesh(out, new THREE.MeshLambertMaterial({ color: '#e8f2ff', emissive: '#5d7f9f' }));
}
const shell = (color: string, glow: string) => new THREE.MeshLambertMaterial({ color, emissive: glow });
/** 개척선: 앞의 방어벽, 줄지은 화물탑재부, 연료 탱크와 추진부. +z가 앞이고 전체 길이가 약 2다 */
function colonyShip() {
  const out = new THREE.Group(), pale = shell('#eef3f8', '#56616d'), dark = shell('#8794a3', '#343d48'), gold = shell('#e0b45c', '#5e4617'), fire = shell('#ff9a52', '#c2521a');
  const add = (g: THREE.BufferGeometry, m: THREE.Material, z: number, x = 0, y = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); out.add(o); };
  const tube = (front: number, back: number, length: number) => new THREE.CylinderGeometry(front, back, length, 12).rotateX(Math.PI / 2);
  add(tube(0.1, 0.1, 1.7), dark, 0);
  add(tube(0.2, 0.34, 0.14), dark, 0.93);
  for (const z of [0.66, 0.36, 0.06]) add(tube(0.3, 0.3, 0.25), pale, z);
  for (const [x, y] of [[0.2, 0], [-0.2, 0], [0, 0.2], [0, -0.2]]) add(new THREE.SphereGeometry(0.17, 12, 8), gold, -0.32, x, y);
  add(new THREE.BoxGeometry(1.3, 0.03, 0.26), dark, -0.12);
  add(tube(0.16, 0.26, 0.28), dark, -0.72);
  add(tube(0.2, 0.24, 0.05), fire, -0.89);
  return out;
}
/** 우주 거점: 가운데 모듈과 바퀴살, 바깥 고리, 태양광 판. 거대 거주구는 고리가 둘이다 */
function station(habitat: boolean) {
  const out = new THREE.Group(), pale = shell('#e6eef6', '#56616d'), dark = shell('#8794a3', '#343d48'), blue = shell('#4f86d8', '#1f3f78');
  const add = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); out.add(o); return o; };
  add(new THREE.CylinderGeometry(0.2, 0.2, 0.6, 12), pale);
  for (const y of habitat ? [-0.16, 0.16] : [0]) add(new THREE.TorusGeometry(0.72, habitat ? 0.13 : 0.09, 8, 36).rotateX(Math.PI / 2), pale, 0, y);
  for (const k of [0, 1]) add(new THREE.BoxGeometry(1.4, 0.05, 0.05), dark).rotation.y = k * Math.PI / 2;
  for (const y of [-0.5, 0.5]) add(new THREE.BoxGeometry(0.9, 0.02, 0.3), blue, 0, y);
  return out;
}
function points(list: number[], color: string, size: number, attenuate: boolean) {
  return new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(list, 3)), new THREE.PointsMaterial({ color, size, sizeAttenuation: attenuate }));
}
function rock(b: Body, radius: number) {
  const g = new THREE.IcosahedronGeometry(radius, 3), p = g.getAttribute('position'), seed = hash32(b.seed, 'rock'), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const n = v.clone().normalize(), k = 0.75 + 0.5 * noise3(n.x * 1.7 + 9, n.y * 1.7 + 9, n.z * 1.7 + 9, seed); p.setXYZ(i, v.x * k * 1.25, v.y * k * 0.85, v.z * k); }
  g.computeVertexNormals();
  return g;
}
function paintGlow() {
  const c = document.createElement('canvas'), x = c.getContext('2d')!;
  c.width = c.height = 128;
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, '#fff'); g.addColorStop(0.35, 'rgba(255,255,255,.55)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return c;
}
