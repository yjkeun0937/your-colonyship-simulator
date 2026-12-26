"""지형 타일 그림을 만든다. 결과: src/data/tiles.json, src/assets/terrain.webp(그림), src/assets/pattern.png(선 무늬)
실행: python3 tools/tiles/make.py   (numpy, Pillow 필요). 난수가 고정되어 있어 다시 만들어도 같은 그림이 나온다."""
import json, math, os, sys
from multiprocessing import Pool
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

W, H = 160, 184                 # 타일 한 장 (꼭짓점이 위로 간 육각형)
S = 2; w, h = W * S, H * S      # 두 배로 그려서 줄인다
COLS = 16
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.join(HERE, '..', '..')
ALL = '012345678'
# 지표마다 나올 수 있는 지형. 지형 번호 = 고도(0~2) × 3 + 기복(0~2)
COVERS = {'grass': '012', 'jungle': '012', 'desert': '012', 'steppe': '012345', 'forest': '012345', 'cloud': '012345', 'barrenHigh': ALL, 'tundra': ALL, 'ice': ALL,
          'drySand': '012', 'dryRock': '345', 'dryHigh': '678', 'frostSoil': '012345', 'regolith': '013467', 'rock': '124578', 'shadeIce': '124578',
          'icefield': '013467', 'icecliff': '258', 'icecrack': '013467', 'lava': ALL, 'basalt': ALL, 'ash': ALL, 'lavaSea': '0'}
WATERS = ['lake', 'near', 'deep', 'open', 'seaice']
FORMS = ['평원', '구릉', '협곡', '고원', '산지', '단애', '고산 대지', '능선', '산맥']
Y, X = np.mgrid[0:h, 0:w].astype(np.float32)

# ───────────────────────── 도구
def col(s): return np.array([int(s[i:i + 2], 16) for i in (1, 3, 5)], np.float32)
def mix(a, b, t): t = np.clip(t, 0, 1); t = t[..., None] if np.ndim(t) == 2 and np.ndim(a) + np.ndim(b) else t; return a * (1 - t) + b * t
def step(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def noise(r, size, sy=None, octaves=4):
    out, amp, total = np.zeros((h, w), np.float32), 1.0, 0
    sy = sy or size
    for _ in range(octaves):
        gw, gh = max(2, int(w / size) + 3), max(2, int(h / sy) + 3)
        im = Image.fromarray(r.random((gh, gw)).astype(np.float32), 'F')
        out += amp * np.asarray(im.resize((w, h), Image.BICUBIC, box=(0.5, 0.5, 0.5 + w / size, 0.5 + h / sy) if gw > w / size + 1 and gh > h / sy + 1 else None))
        total += amp; amp *= 0.5; size = max(1.5, size / 2); sy = max(1.5, sy / 2)
    out = out / total
    return np.clip((out - 0.5) * 1.7 + 0.5, 0, 1)
def light(z, k=1.0):
    """높이 그림에 왼쪽 위에서 오는 빛을 비춘 밝기 (평지 = 1)"""
    gy, gx = np.gradient(z)
    nx, ny = -gx * k, -gy * k
    return np.clip((nx * -0.55 + ny * -0.6 + 0.58) / np.sqrt(nx * nx + ny * ny + 1) / 0.58, 0.25, 1.9)
def lit(rgb, z, k=1.0): return rgb * light(z, k)[..., None]
def cells(r, n, warp=0.0, jitter=0.45):
    """둥지 모양으로 나눈 칸: 가장 가까운 점까지, 경계까지의 거리와 칸 번호"""
    step_ = math.sqrt(w * h / n); pts = []
    for i in range(-1, int(h / step_) + 2):
        for j in range(-1, int(w / step_) + 2): pts.append(((j + (0.5 if i % 2 else 0) + 0.25 + r.uniform(-jitter, jitter)) * step_, (i + 0.5 + r.uniform(-jitter, jitter)) * step_))
    px, py = X, Y
    if warp: px = X + (noise(r, 30) - 0.5) * warp; py = Y + (noise(r, 30) - 0.5) * warp
    a = np.full((h, w), 1e9, np.float32); b = a.copy(); idx = np.zeros((h, w), int)
    for i, (x, y) in enumerate(pts):
        d = np.hypot(px - x, py - y).astype(np.float32); near = d < a
        b = np.where(near, a, np.minimum(b, d)); idx = np.where(near, i, idx); a = np.where(near, d, a)
    return a, b - a, idx, len(pts)
def spots(r, gap, sort=True):
    pts = [((j + (0.5 if i % 2 else 0) + r.uniform(-.3, .3)) * gap, (i + r.uniform(-.3, .3)) * gap * 0.8) for i in range(-1, int(h / gap / 0.8) + 2) for j in range(-1, int(w / gap) + 2)]
    return sorted(pts, key=lambda p: p[1]) if sort else pts
def layer(draw):
    im = Image.new('RGBA', (w, h), (0, 0, 0, 0)); draw(ImageDraw.Draw(im)); return im
def over(rgb, im, blur=0):
    if blur: im = im.filter(ImageFilter.GaussianBlur(blur))
    a = np.asarray(im).astype(np.float32); t = a[..., 3:] / 255
    return rgb * (1 - t) + a[..., :3] * t
def rgba(c, a=255): return tuple(int(max(0, min(255, v))) for v in c) + (int(a),)

# ───────────────────────── 지표의 결
def blades(r, rgb, n, length, colors, lean=0.25):
    def draw(d):
        for _ in range(n):
            x, y, k = r.uniform(0, w), r.uniform(0, h), r.uniform(.6, 1.3) * length
            d.line([(x, y), (x + r.uniform(-lean, lean) * k, y - k)], fill=rgba(colors[r.integers(len(colors))], 150), width=2)
    return over(rgb, layer(draw))
def stones(r, rgb, n, size, c):
    def draw(d):
        for _ in range(n):
            x, y, k = r.uniform(0, w), r.uniform(0, h), r.uniform(.5, 1.4) * size
            pts = [(x + math.cos(t) * k * r.uniform(.8, 1.15), y + math.sin(t) * k * .7 * r.uniform(.8, 1.15)) for t in np.linspace(0, 6.28, 8)[:-1]]
            d.polygon([(a + k * .35, b + k * .4) for a, b in pts], fill=(0, 0, 0, 110)); d.polygon(pts, fill=rgba(c * r.uniform(.85, 1.1)))
            d.line(pts[3:6], fill=rgba(c * 1.45, 200), width=2)
    return over(rgb, layer(draw))
def tree(d, r, x, y, k, c, kind):
    if kind == 'cone':
        d.ellipse([x - k * .5, y - k * .12, x + k * .75, y + k * .3], fill=(0, 0, 0, 90))
        for i in range(3):
            top, bot, half = y - k * (1.75 - i * .45), y - k * (.85 - i * .42), k * (.32 + i * .13)
            d.polygon([(x, top), (x - half, bot), (x, bot + k * .08)], fill=rgba(c * 1.35)); d.polygon([(x, top), (x + half, bot), (x, bot + k * .08)], fill=rgba(c * .68))
    else:
        d.ellipse([x - k * .7, y - k * .5, x + k * 1.0, y + k * .75], fill=(0, 0, 0, 95))
        for i, (q, m) in enumerate([(1, .62), (.78, .95), (.5, 1.3), (.25, 1.6)]): d.ellipse([x - k * q - i * k * .1, y - k * q * .92 - i * k * .1, x + k * q - i * k * .1, y + k * q * .92 - i * k * .1], fill=rgba(c * m))
        for _ in range(7):
            t, q = r.uniform(0, 6.28), r.uniform(.2, .85) * k; e = k * .13
            d.ellipse([x + math.cos(t) * q - e, y + math.sin(t) * q - e, x + math.cos(t) * q + e, y + math.sin(t) * q + e], fill=rgba(c * r.uniform(.6, 1.5), 170))
WOOD = {'forest': (col('#2f6335'), 'cone', 25, 34), 'jungle': (col('#1d6a2c'), 'round', 17, 27), 'cloud': (col('#3c7468'), 'round', 16, 27)}
def dunes(r, c, size):
    n = noise(r, 90) * 2.6; p = Y / size + n + X / w * .8; f = p % 1; z = np.where(f < .72, f / .72, (1 - f) / .28)
    rgb = mix(c * .92, c * 1.12, noise(r, 40)); return rgb * (0.80 + .34 * z)[..., None] * np.where((f > .72) & (f < .98), .82, 1)[..., None]
def cracked(r, c, n, line, warp=14):
    a, e, idx, k = cells(r, n, warp); tone = r.uniform(.84, 1.12, k)[idx]
    rgb = c * tone[..., None] * mix(np.float32(1), np.float32(1.12), noise(r, 12))[..., None] * (0.84 + .22 * step(0, 14, e))[..., None]
    return mix(np.broadcast_to(line, (h, w, 3)), rgb, step(1.5, 4.5, e))
def facets(r, c, n, rough=.35):
    a, e, idx, k = cells(r, n, 18); gx, gy = r.uniform(-1, 1, k)[idx], r.uniform(-1, 1, k)[idx]
    shade = 1 + (-gx * .55 - gy * .6) * rough; return c * (shade * (.86 + .28 * noise(r, 9)))[..., None] * mix(np.float32(.62), np.float32(1), step(0, 5, e))[..., None]
def rubble(r, c):
    z = noise(r, 34, octaves=5); return stones(r, lit(mix(c * .8, c * 1.12, noise(r, 60)), z * 21), 46, 9, c * 1.15)
def snow(r, c):
    z = noise(r, 80, 40, 3); return lit(mix(c * .97, c * 1.03, noise(r, 50)), z * 13)
def ground(name, r):
    if name == 'grass': return blades(r, mix(col('#557f38'), col('#7a9f49'), noise(r, 80)) * (.88 + .24 * noise(r, 6))[..., None], 900, 11, [col('#8fc257'), col('#3f7a2c'), col('#a6cf66')])
    if name == 'jungle': return mix(col('#14431d'), col('#1f5a28'), noise(r, 40))
    if name == 'forest': return mix(col('#3a5f33'), col('#55793f'), noise(r, 40)) * (.86 + .28 * noise(r, 6))[..., None]
    if name == 'cloud': return mix(col('#28564b'), col('#3f6f62'), noise(r, 40))
    if name == 'steppe': return blades(r, mix(col('#9a8a4a'), col('#b3a35d'), noise(r, 70)) * (.88 + .24 * noise(r, 7))[..., None], 240, 15, [col('#d6c67c'), col('#6f6a32'), col('#8a8a3e')], .7)
    if name == 'desert': return dunes(r, col('#d3b06a'), 62)
    if name == 'drySand': return dunes(r, col('#cf9058'), 50)
    if name == 'dryRock': return cracked(r, col('#a4754f'), 34, col('#4b3222'))
    if name == 'dryHigh': return rubble(r, col('#8d5a45'))
    if name == 'barrenHigh': return rubble(r, col('#8b8072'))
    if name == 'tundra':
        rgb = mix(col('#8a8c69'), col('#6d7a50'), step(.4, .6, noise(r, 34))) * (.86 + .28 * noise(r, 6))[..., None]
        return stones(r, mix(rgb, col('#b7a372'), step(.66, .78, noise(r, 26)) * .7), 26, 6, col('#a8a596'))
    if name == 'frostSoil':
        rgb = cracked(r, col('#85827e'), 30, col('#dfeaf0'), 10); return mix(rgb, col('#e3edf2'), step(.6, .8, noise(r, 40)) * .55)
    if name == 'ice': return snow(r, col('#eaf2f7'))
    if name == 'regolith':
        z = noise(r, 26, octaves=5) * 9
        for _ in range(9):
            x, y, k = r.uniform(0, w), r.uniform(0, h), r.choice([10, 13, 17, 26, 36]); d = np.hypot(X - x, (Y - y) * 1.12) / k
            z += np.where(d < 1, (d * d - 1) * k * .42 + k * .16, k * .16 * np.exp(-((d - 1) * 3.2) ** 2 * 1.2) * (d < 2.4))
        return lit(mix(col('#928d86'), col('#aca69d'), noise(r, 60)), z)
    if name == 'rock': return facets(r, col('#7d7873'), 26, .5)
    if name == 'shadeIce':
        rgb = facets(r, col('#5f646c'), 24, .4); t = step(.5, .6, noise(r, 44)); return mix(rgb, mix(col('#a9cfe4'), col('#e6f6ff'), noise(r, 14)), t * .92)
    if name == 'icefield':
        t = noise(r, 120, 9, 3); return mix(col('#a9ccdd'), col('#dcedf5'), t) * (.95 + .1 * noise(r, 60))[..., None]
    if name == 'icecliff': return facets(r, col('#a5cbdf'), 16, .42)
    if name == 'icecrack':
        a, e, idx, k = cells(r, 9, 46); rgb = mix(col('#b9d8e5'), col('#e2f1f7'), noise(r, 100, 14, 3)); rgb = mix(col('#1f6d99'), rgb, step(3, 9, e)); return rgb * mix(np.float32(1.1), np.float32(1), step(9, 15, e))[..., None]
    if name == 'lava':
        a, e, idx, k = cells(r, 20, 34); rgb = lit(mix(col('#3a2a28'), col('#5a413a'), noise(r, 26)), noise(r, 20) * 22); glow = 1 - step(1, 11, e * (.5 + noise(r, 50)))
        return mix(mix(rgb, col('#c23a12'), glow * .85), col('#ffc24a'), 1 - step(0, 3.2, e * (.5 + noise(r, 40))))
    if name == 'basalt':
        a, e, idx, k = cells(r, 62, 0, .12); tone = r.uniform(.78, 1.25, k)[idx]; return col('#555b67') * (tone * (.9 + .2 * noise(r, 8)))[..., None] * mix(np.float32(.42), np.float32(1), step(1, 6, e))[..., None]
    if name == 'ash':
        p = Y / 22 + noise(r, 70) * 2.2; return mix(col('#5e585a'), col('#7b7475'), noise(r, 60)) * (.92 + .13 * np.sin(p * 6.28))[..., None] * (.9 + .2 * noise(r, 4))[..., None]
    if name == 'lavaSea':
        a, e, idx, k = cells(r, 12, 60); rgb = mix(col('#e2480f'), col('#ffb02e'), noise(r, 40)); crust = lit(np.broadcast_to(col('#5a2517'), (h, w, 3)), noise(r, 18) * 16)
        big = r.random(k)[idx] < .55; t = step(10, 17, e) * big; return mix(mix(rgb, col('#ffe07a'), (1 - step(0, 7, e)) * .8), crust, t)
    raise KeyError(name)
def woods(name, r, rgb, keep=lambda x, y: True, scale=1.0):
    c, kind, k, gap = WOOD[name]
    im = layer(lambda d: [tree(d, r, x, y, k * scale * r.uniform(.85, 1.2), c * r.uniform(.82, 1.2), kind) for x, y in spots(r, gap * scale) if keep(x, y)])
    return over(rgb, im)
def mist(r, rgb): return mix(rgb, col('#d5e6e2'), step(.5, .85, noise(r, 130, 34, 3)) * .62)
def cover(name, r):
    rgb = ground(name, r)
    if name in WOOD: rgb = woods(name, r, rgb)
    return mist(r, rgb) if name == 'cloud' else rgb

# ───────────────────────── 솟은 지형
ROCK = {'grass': '#8d8064', 'jungle': '#6c6f55', 'desert': '#b98a52', 'steppe': '#9a8257', 'forest': '#7f7a69', 'cloud': '#6d7b74', 'barrenHigh': '#8f8375', 'tundra': '#87857a', 'ice': '#8fa3b1', 'drySand': '#b0693e',
        'dryRock': '#9a6544', 'dryHigh': '#8a4f3c', 'frostSoil': '#7d7b7b', 'regolith': '#99938b', 'rock': '#827c76', 'shadeIce': '#666c76', 'icefield': '#9fc6da', 'icecliff': '#8fbcd4', 'icecrack': '#9cc3d6', 'lava': '#5b3d35', 'basalt': '#5a616f', 'ash': '#746b6b'}
SNOWY = {'barrenHigh', 'tundra', 'ice', 'forest', 'cloud', 'steppe', 'frostSoil'}
def peak(rgb, r, ax, ay, half, tall, rock, cap=None, foot=None):
    """꼭대기 (ax, ay)에서 아래로 퍼지는 산 하나. 왼쪽은 밝고 오른쪽은 어둡다"""
    t = (Y - ay) / tall; jag = noise(r, 26, octaves=4) - .5; ridge = ax + (noise(r, 200, 34, 3)[:, :1] - .5) * half * .9 * np.clip(t, 0, 1)
    u = (X - ax) / (half * np.clip(t, .001, 2) ** .85 * (1 + jag * .5) + 1.5); bottom = 1 - .16 * u * u + jag * .22
    body = step(1.05, .97, np.abs(u)) * step(bottom + .015, bottom - .015, t) * (t > 0)
    fan = np.interp((u + 1.2) / 2.4 * 60 + jag * 5 + t * 3, np.arange(61), r.uniform(-1, 1, 61))
    side = step(-3, 3, X - ridge + jag * 16); shade = mix(np.float32(1.38), np.float32(.55), side) * (1 + fan * .24) * (.82 + .3 * noise(r, 8))
    c = np.broadcast_to(rock, (h, w, 3))
    if foot is not None: c = mix(c, foot, step(.45, 1.0, t + jag * .5) * .85)
    if cap is not None: c = mix(c, cap, step(.44, .30, t + jag * .35 + fan * .06))
    shadow = np.exp(-(((X - ax - half * .45) / half) ** 2 + ((Y - ay - tall * .97) / (tall * .16)) ** 2) * 1.6) * .5
    return mix(mix(rgb, np.zeros(3, np.float32), shadow), c * shade[..., None], body)
def dome(rgb, r, cx, cy, rx, ry, c):
    j = 1 + (noise(r, 40) - .5) * .28; u, v = (X - cx) / (rx * j), (Y - cy) / (ry * j); top = np.sqrt(np.clip(1 - u * u, 0, 1)); f = (v + top) / 1.0
    body = (np.abs(u) < 1) * step(0, .05, f) * step(.42 * top + .02, .36 * top, v); shadow = np.exp(-(((X - cx - rx * .3) / rx) ** 2 + ((Y - cy - ry * .35) / (ry * .4)) ** 2) * 2) * .5
    shade = 1.42 - .52 * (u + .5) - .34 * np.clip(f, 0, 1.4) + (noise(r, 14) - .5) * .3
    rgb = mix(rgb, np.zeros(3, np.float32), shadow); return mix(rgb, c * np.clip(shade, .42, 1.55)[..., None], body)
def curve(r, a, b, bend):
    """왼쪽 끝 높이 a에서 오른쪽 끝 높이 b로 가는 구불구불한 선"""
    q = X / w; return (a + (b - a) * q) * h + (np.sin(q * 5.2 + r.uniform(0, 6)) * bend + (noise(r, 60, 2000, 3) - .5) * bend * 1.3)
def face(rgb, r, top, depth, rock):
    """선 아래로 떨어지는 절벽면. 세로 골이 있다"""
    f = (Y - top) / depth; ribs = noise(r, 9, 90, 3); on = step(-.03, .03, f) * step(1.04, .96, f)
    shade = (.98 - .5 * f) * (.55 + .85 * ribs); shadow = np.where(f > 1, np.exp(-(f - 1) * 2.4), 0) * .5
    rgb = mix(rgb, np.zeros(3, np.float32), shadow); rgb = mix(rgb, rock * shade[..., None], on)
    return mix(rgb, np.minimum(rock * 1.75, 255), step(.09, .0, np.abs(f + .02)) * .85)
def terrain(name, form, r):
    rgb = cover(name, r); rock = col(ROCK.get(name, '#888888')); foot = ground(name, r); cap = col('#f2f7fb') if name in SNOWY else np.minimum(rock * 1.5, 250)
    wood = name in WOOD
    if form == 0: return rgb
    if form == 1:
        hill = mix(foot, rock, .18) if not wood else mix(foot, WOOD[name][0], .4)
        if wood: rgb = ground(name, r)
        for cx, cy, k in sorted([(.27, .33, .25), (.68, .29, .22), (.5, .52, .29), (.2, .66, .23), (.77, .66, .27), (.46, .86, .26)], key=lambda p: p[1]):
            cx, cy = (cx + r.uniform(-.04, .04)) * w, (cy + r.uniform(-.02, .02)) * h; rgb = dome(rgb, r, cx, cy, k * w, k * w * .62, hill)
            if wood:
                k *= w; rgb = woods(name, r, rgb, lambda x, y: ((x - cx) / k) ** 2 + ((y - cy + k * .12) / (k * .5)) ** 2 < .75 and r.random() < .8, .62)
        return mist(r, rgb) if name == 'cloud' else rgb
    if form == 2:   # 협곡: 굽은 틈. 왼쪽 위 벽은 그늘, 오른쪽 아래 벽은 볕
        mid = .5 * w + np.sin(Y / h * 6.5 + r.uniform(0, 6)) * w * .13 + (noise(r, 46) - .5) * w * .16 + (Y / h - .5) * w * .3; d = X - mid; half = w * .17
        strata = .8 + .4 * noise(r, 60, 7, 2); wall = np.where(d < 0, .42, 1.3) * strata; deep = np.abs(d) / half
        c = mix(np.broadcast_to(rock * .30, (h, w, 3)), rock * wall[..., None], step(.26, .42, deep)); rgb = mix(rgb, c, step(1.03, .97, deep))
        return mix(rgb, np.minimum(rock * 1.6, 255), step(.09, 0, np.abs(deep - 1.03)) * .7)
    if form in (3, 6):   # 고원, 고산 대지: 절벽으로 둘러싸인 높은 평지
        tall = .15 if form == 3 else .22; edge = .80 if form == 3 else .72
        low = rgb * .62; q = (X / w - .5) * 2; top = (edge - .30 * np.abs(q) ** 2.6) * h + (noise(r, 34, 2000, 3) - .5) * h * .10; back = (.15 + .26 * np.abs(q) ** 2.4) * h + (noise(r, 34, 2000, 3) - .5) * h * .06
        up = (Y > back) & (Y < top); deck = np.minimum(rgb * 1.13, 255) if form == 3 else mix(rgb * 1.1, np.minimum(rock * 1.35, 255), step(.5, .75, noise(r, 40)) * .5)
        out = np.where(up[..., None], deck, low); out = mix(out, np.minimum(rock * 1.7, 255), step(3.5, 0, np.abs(Y - back)) * .7)
        inside = (Y > top - 2) & (np.abs(q) < 1.2); cl = face(out, r, top, tall * h, rock); out = np.where(inside[..., None], cl, out)
        if form == 6:
            for x, y, k in [(.33, .20, .15), (.62, .15, .19)]: out = peak(out, r, x * w, y * h, k * w, k * w * 1.05, rock, cap, None)
        return out
    if form == 5:   # 단애: 층층이 떨어지는 절벽
        for y0, y1 in ((.20, .13), (.46, .38), (.73, .66)): rgb = face(rgb, r, curve(r, y0, y1, h * .035), h * .145, rock)
        return rgb
    if wood: rgb = woods(name, r, ground(name, r), scale=.62)
    if form == 4: list_ = [(.30, .12, .24, .30), (.70, .16, .25, .31), (.49, .30, .29, .36), (.21, .47, .24, .30), (.77, .49, .25, .32), (.50, .60, .27, .30)]
    elif form == 7:  # 능선: 비스듬히 이어지는 날카로운 등줄기
        list_ = [(.92 - .84 * i / 7, .10 + .46 * i / 7, .17, .30) for i in range(8)]
    else: list_ = [(.24, .10, .30, .44), (.78, .08, .31, .46), (.50, .03, .36, .62), (.20, .44, .29, .40), (.80, .42, .31, .44), (.50, .42, .38, .52)]
    for x, y, a, b in list_:
        j = .02; rgb = peak(rgb, r, (x + r.uniform(-j, j)) * w, (y + r.uniform(-j, j)) * h, a * w * r.uniform(.93, 1.07), b * h * r.uniform(.93, 1.07), rock, cap if form != 4 or name in ('ice', 'tundra', 'barrenHigh') else None, foot)
    if wood:
        c, kind, k, gap = WOOD[name]; rgb = over(rgb, layer(lambda d: [tree(d, r, x, y, k * .55, c * r.uniform(.85, 1.2), kind) for x, y in spots(r, 34) if r.random() < .34 and y > h * .3]))
    return mist(r, rgb) if name == 'cloud' else rgb

def water(name, r):
    if name == 'seaice':
        a, e, idx, k = cells(r, 11, 40); rgb = mix(col('#bcd3de'), col('#e8f2f6'), noise(r, 60)) * r.uniform(.93, 1.05, k)[idx][..., None]; rgb = lit(rgb, step(3, 13, e) * 5)
        return mix(col('#3f7f9f'), rgb, step(3, 7, e))
    if name == 'open':
        rgb = waves(r, col('#1f6b95'), col('#3f93b8'), 30, 8, 26, .7); a, e, idx, k = cells(r, 14, 24); keep = (r.random(k) < .42)[idx]; t = step(12, 16, e) * keep
        rgb = rgb * (1 - .4 * step(6, 14, np.roll(e, (5, 5), (0, 1))) * np.roll(keep, (5, 5), (0, 1)))[..., None]; return mix(rgb, mix(col('#cfe3ec'), col('#f4fafc'), noise(r, 30)), t)
    if name == 'lake':
        rgb = mix(col('#2f93a8'), col('#54b9c4'), noise(r, 90, 50, 3)); d = np.hypot(X - w * r.uniform(.4, .6), (Y - h * r.uniform(.42, .58)) * 1.5) + (noise(r, 80) - .5) * 40
        return rgb * (1 + .075 * np.sin(d / 9.5))[..., None] + (step(.86, 1, np.sin(d / 9.5)) * step(.5, .7, noise(r, 40, 20)) * 46)[..., None]
    if name == 'near': return waves(r, col('#2f7fa6'), col('#5aabc6'), 23, 9, 30, .85)
    return swell(r)
def waves(r, dark, bright, gap, thick, long, amount):
    """잔물결: 짧은 물마루가 줄지어 있다"""
    p = Y / gap + np.sin(X / long + noise(r, 60) * 5) * .30 + noise(r, 90) * 1.1; f = p % 1; z = .5 + .5 * np.sin(f * 6.283)
    rgb = mix(dark, bright, z * .55 + noise(r, 80) * .35); crest = step(.80, .97, z) * step(.42, .62, noise(r, 40, 14, 2)) * amount; return mix(rgb, col('#dff3f8'), crest)
def swell(r):
    """높은 파도: 크게 말린 물마루와 흰 거품"""
    rgb = mix(col('#0f3a5e'), col('#1b5480'), noise(r, 90)); gap = 74
    for i in range(-1, int(h / gap) + 2):
        for j in range(-1, 3):
            cx, cy = (j + (.5 if i % 2 else 0) + r.uniform(-.08, .08)) * w * .58, (i + .3 + r.uniform(-.1, .1)) * gap; half = w * .27
            u = (X - cx) / half; crest = cy - (1 - np.abs(u) ** 1.7) * gap * .52 + (noise(r, 24) - .5) * 7; f = (Y - crest) / (gap * .74); on = step(1.0, .8, np.abs(u))
            body = on * step(-.03, .04, f) * step(1.0, .35, f); rgb = mix(rgb, mix(col('#4d9cc2'), col('#123f66'), f * 1.5), body)
            rgb = mix(rgb, col('#eef8fb'), on * step(.13, .03, np.abs(f - .03 + (noise(r, 12) - .5) * .12)) * .95); rgb = mix(rgb, col('#d4ebf3'), on * step(.62, .8, noise(r, 14, 9)) * step(.05, .12, f) * step(.5, .25, f) * .7)
    return rgb

# ───────────────────────── 히트맵용 선 무늬 (흰 선, 검은 바탕)
B = 4; bw, bh = W * B, H * B
class Pen:
    """small = 지도를 축소했을 때 쓰는 무늬. 선이 더 굵고, 가는 결은 그리지 않는다"""
    def __init__(s, r, small=False): s.im = Image.new('L', (bw, bh), 0); s.d = ImageDraw.Draw(s.im); s.r = r; s.small = small; s.fine = True; s.at = (0, 0, 1)
    def line(s, pts, t=1.0, v=255):
        if s.small and not s.fine and t < .95: return
        ox, oy, k = s.at; s.d.line([((ox + x * k) * bw, (oy + y * k) * bw) for x, y in pts], fill=v, width=round(24 if s.small else t * 13), joint='curve')
    def arc(s, x, y, rx, ry, a, b, t=1.0): s.line([(x + math.cos(q) * rx, y + math.sin(q) * ry) for q in np.linspace(a, b, 22)], t)
    def dot(s, x, y, k): s.d.ellipse([(x - k) * bw, (y - k) * bw, (x + k) * bw, (y + k) * bw], fill=255)
    def shape(s, pts, t=1.0):
        s.d.polygon([(x * bw, y * bw) for x, y in pts], fill=0); s.line(pts, t)
RT = H / W   # 세로 길이 (가로 = 1)
def grid(r, nx, ny, j=.0): return [((x + (.75 if y % 2 else .25)) / nx + r.uniform(-j, j), (y + .5) / ny * RT + r.uniform(-j, j)) for y in range(ny) for x in range(-1, nx + 1)]
def zig(r, x0, y0, x1, y1, n, amp): return [(x0 + (x1 - x0) * i / n + (r.uniform(-amp, amp) if 0 < i < n else 0), y0 + (y1 - y0) * i / n + (r.uniform(-amp, amp) if 0 < i < n else 0)) for i in range(n + 1)]
def poly(p, r, x, y, k, n=6): a = r.uniform(0, 6); pts = [(x + math.cos(a + i * 6.283 / n) * k * r.uniform(.75, 1.15), y + math.sin(a + i * 6.283 / n) * k * r.uniform(.75, 1.15)) for i in range(n)]; p.shape(pts + pts[:2], .8)
def glyph(p, name, x, y, k):
    r = p.r
    if name == 'grass':
        for a in (-.5, 0, .5): p.line([(x, y), (x + a * k, y - k * (1.1 - abs(a) * .5))], .9)
    elif name == 'steppe': p.line([(x - k * .9, y), (x + k * .9, y)], .8); p.line([(x - k * .2, y), (x - k * .5, y - k * .6)], .8); p.line([(x + k * .2, y), (x + k * .5, y - k * .6)], .8)
    elif name == 'forest': p.shape([(x - k * .62, y), (x, y - k * 1.7), (x + k * .62, y), (x - k * .62, y)], .9); p.line([(x, y), (x, y + k * .35)], .9)
    elif name in ('jungle', 'cloud'):
        pts = [(x + math.cos(q) * k * (1 + .13 * math.cos(q * 5)), y - k * .6 + math.sin(q) * k * .85 * (1 + .13 * math.cos(q * 5))) for q in np.linspace(0, 6.283, 36)]; p.shape(pts, .9); p.line([(x, y + k * .25), (x, y + k * .75)], 1.0)
    elif name in ('barrenHigh', 'dryHigh'): poly(p, r, x, y, k * .6, 5 if name == 'dryHigh' else 6)
    elif name == 'tundra': p.dot(x, y, k * .16); p.dot(x + k * .5, y - k * .1, k * .16); p.dot(x + k * .22, y - k * .45, k * .16)
    elif name in ('ice', 'icefield'): p.line([(x - k * .55, y + k * .4), (x + k * .35, y - k * .6)], .8); p.line([(x + k * .05, y + k * .4), (x + k * .6, y - k * .2)], .8)
    elif name in ('desert', 'drySand', 'ash'): p.dot(x, y, k * (.12 if name != 'ash' else .17))
    elif name in ('frostSoil', 'shadeIce'):
        for q in (0, 1.047, 2.094): p.line([(x - math.cos(q) * k * .6, y - math.sin(q) * k * .6), (x + math.cos(q) * k * .6, y + math.sin(q) * k * .6)], .7)
    elif name == 'regolith': p.arc(x, y, k * .75, k * .5, 0, 6.3, .9); p.arc(x + k * .1, y + k * .12, k * .45, k * .22, .3, 2.8, .7)
    elif name == 'basalt': p.line([(x + math.cos(i * 1.0472 + .5236) * k * .7, y + math.sin(i * 1.0472 + .5236) * k * .7) for i in range(7)], .8)
    elif name == 'lava': p.line(zig(r, x - k * .9, y + k * .3, x + k * .9, y - k * .3, 4, k * .3), 1.2)
    elif name in ('rock', 'dryRock', 'icecliff', 'icecrack'): p.line(zig(r, x - k * .8, y + k * .5, x + k * .7, y - k * .5, 3, k * .25), .8); p.line([(x, y), (x + k * .5, y + k * .55)], .8)
def carpet(p, name):
    r = p.r
    if p.small: return carpet_small(p, name)
    if name in ('desert', 'drySand'):
        n = 5 if name == 'desert' else 7
        for i in range(n):
            y = (i + .6) / n * RT; a = r.uniform(0, 6); p.line([(x, y + math.sin(x * 9 + a) * .035) for x in np.linspace(0, 1, 40)], .9)
        for x, y in grid(r, 7, 8, .03): glyph(p, name, x, y, .075)
    elif name == 'ash':
        for x, y in grid(r, 9, 11, .02): glyph(p, name, x, y, .06)
        for i in range(3): p.line([(x, (i + .55) / 3 * RT + math.sin(x * 11 + i) * .02) for x in np.linspace(.1, .9, 30)], .7)
    elif name == 'basalt':
        k = .125
        for row in range(-1, 9):
            for q in range(-1, 6): glyph(p, name, (q + (.5 if row % 2 else 0)) * k * 1.732 * .98, row * k * 1.5, k * 1.4)
    elif name in ('dryRock', 'frostSoil', 'icecrack', 'rock', 'icecliff'):
        n = {'dryRock': 26, 'frostSoil': 20, 'icecrack': 8, 'rock': 16, 'icecliff': 11}[name]; a, e, idx, k = cells(r, n, 8 if name != 'icecrack' else 30)
        im = Image.fromarray(np.uint8(255 * step(3.4, 1.4, e * (1 if name != 'icecrack' else .62)))).resize((bw, bh), Image.BICUBIC); p.im.paste(im); p.d = ImageDraw.Draw(p.im)
        if name == 'frostSoil': [glyph(p, name, x, y, .06) for x, y in grid(r, 3, 4, .04)]
        if name in ('rock', 'icecliff'): [p.line([(x + i * .035, y), (x + i * .035 - .05, y + .09)], .6) for x, y in grid(r, 3, 4, .05) for i in range(3)]
    elif name == 'lava':
        a, e, idx, k = cells(r, 12, 34); im = Image.fromarray(np.uint8(255 * step(6, 3, e))).resize((bw, bh), Image.BICUBIC); p.im.paste(im); p.d = ImageDraw.Draw(p.im)
    elif name == 'lavaSea':
        for i in range(6):
            y = (i + .5) / 6 * RT; p.line([(x, y + math.sin(x * 14 + i * 2) * .045) for x in np.linspace(0, 1, 50)], 1.5)
        for x, y in grid(r, 3, 4, .05): p.arc(x, y, .05, .05, 0, 6.3, 1.0)
    else:
        nx, ny, k = {'grass': (6, 7, .085), 'steppe': (4, 6, .10), 'forest': (5, 6, .105), 'jungle': (4, 6, .115), 'cloud': (4, 5, .115), 'barrenHigh': (5, 6, .10), 'dryHigh': (5, 6, .10), 'tundra': (5, 6, .10), 'ice': (3, 4, .16), 'icefield': (5, 7, .12), 'regolith': (3, 4, .15), 'shadeIce': (4, 5, .11)}[name]
        for x, y in grid(r, nx, ny, .02): glyph(p, name, x, y + k * .5, k * (r.uniform(.6, 1.3) if name == 'regolith' else 1))
        if name == 'cloud':
            for y in (.3, .72, 1.02): q = [(x, y + math.sin(x * 16) * .022) for x in np.linspace(.08, .92, 40)]; p.d.line([(a * bw, b * bw) for a, b in q], fill=0, width=44); p.line(q, 1.0)
def web(p, r, n, warp, line):
    a, e, idx, k = cells(r, n, warp); p.im.paste(Image.fromarray(np.uint8(255 * step(line, line * .6, e))).resize((bw, bh), Image.BICUBIC)); p.d = ImageDraw.Draw(p.im)
def carpet_small(p, name):
    r = p.r
    if name in ('desert', 'drySand', 'ash', 'lavaSea'):
        n, amp = {'desert': (3, .05), 'drySand': (4, .05), 'ash': (4, .02), 'lavaSea': (4, .075)}[name]
        for i in range(n): p.line([(x, (i + .5) / n * RT + math.sin(x * (9 if name != 'lavaSea' else 14) + i * 2) * amp) for x in np.linspace(0, 1, 40)])
        if name == 'ash': [p.dot(x, y, .028) for x, y in grid(r, 4, 3)]
    elif name == 'basalt':
        for row in range(-1, 6):
            for q in range(-1, 4): glyph(p, name, (q + (.5 if row % 2 else 0)) * .37, row * .32, .305)
    elif name in ('dryRock', 'frostSoil', 'icecrack', 'rock', 'icecliff', 'lava'): web(p, r, {'dryRock': 9, 'frostSoil': 7, 'icecrack': 4, 'rock': 6, 'icecliff': 5, 'lava': 6}[name], 24, 13)
    else:
        nx, ny, k = {'grass': (3, 4, .16), 'steppe': (2, 4, .19), 'forest': (3, 3, .19), 'jungle': (2, 3, .21), 'cloud': (2, 3, .20), 'barrenHigh': (3, 3, .20), 'dryHigh': (3, 3, .20), 'tundra': (3, 4, .24), 'ice': (2, 3, .26), 'icefield': (3, 4, .20), 'regolith': (2, 3, .22), 'shadeIce': (2, 3, .22)}[name]
        for x, y in grid(r, nx, ny): glyph(p, name, x, y + k * .4, k)
def mount(p, x, y, a, b, snow_=False):
    r = p.r; left = zig(r, x - a, y + b, x, y, 4, a * .07); right = zig(r, x, y, x + a, y + b, 4, a * .07); p.shape(left + right[1:], 1.35)
    p.line(zig(r, x, y, x + a * .12, y + b * .8, 4, a * .08), .9)
    for i in range(1, 5): t = i / 5 + .1; p.line([(x + a * t * .92, y + b * t), (x + a * t * .55, y + b * min(1, t + .24))], .8)
    if snow_: p.line([(x - a * .34, y + b * .34), (x - a * .15, y + b * .27), (x - a * .02, y + b * .42), (x + a * .14, y + b * .28), (x + a * .34, y + b * .34)], .9)
def pattern(name, form, r, small=False):
    p = Pen(r, small); p.fine = form == 0
    if form == 0: carpet(p, name); return p.im
    def sprinkle(pts, k=.085):
        if not small: [glyph(p, name, x, y, k) for x, y in pts]
        elif form in (3, 6): p.fine = True; glyph(p, name, .5, .62, .17)   # 축소용은 고원 위에 지표 무늬 하나만
    if form == 1:
        for x, y, a in ((.28, .34, .21), (.72, .36, .2), (.5, .62, .25), (.2, .84, .2), (.78, .86, .2)): p.shape([(x + math.cos(q) * a, y + math.sin(q) * a * .75) for q in np.linspace(math.pi, 2 * math.pi, 24)], 1.35); p.arc(x + a * .1, y, a * .62, a * .45, -1.2, -.25, .8); sprinkle([(x - a * .3, y - a * .12), (x + a * .25, y - a * .06)], .06)
        sprinkle([(.5, .24), (.5, 1.0), (.5, .78)])
    elif form == 2:
        q = np.linspace(-.02, RT + .02, 40); c = lambda y: .5 + math.sin(y * 5.6 + .4) * .13 + (y / RT - .5) * .22
        sprinkle([(.18, .45), (.16, .75), (.3, .95), (.82, .4), (.86, .7), (.74, .22), (.34, .25)])
        for s_ in (-1, 1): p.line([(c(y) + s_ * .15, y) for y in q], 1.4); p.line([(c(y) + s_ * .05, y) for y in q], .8)
        for y in np.arange(.04, RT, .085): p.line([(c(y) - .15, y), (c(y + .03) - .06, y + .03)], .8); p.line([(c(y) + .15, y), (c(y + .03) + .06, y + .03)], .8)
    elif form in (3, 6):
        tall = .15 if form == 3 else .22; edge = .86 if form == 3 else .78; top = [(x, edge - abs(x - .5) ** 2.4 * 1.6 + r.uniform(-.012, .012)) for x in np.linspace(.08, .92, 15)]
        p.line(top, 1.5); p.line([(x, y + tall) for x, y in top], 1.0)
        for x, y in top: p.line([(x, y), (x, y + tall * r.uniform(.55, .95))], .8)
        p.line([(x, .22 + abs(x - .5) ** 2.4 * 1.5) for x in np.linspace(.08, .92, 15)], 1.0)
        if form == 6: mount(p, .36, .22, .13, .17); mount(p, .62, .16, .16, .23, True)
        sprinkle([(.28, .55), (.5, .62), (.72, .55), (.5, .44)] if form == 3 else [(.3, .52), (.5, .58), (.72, .52)])
    elif form == 5:
        for y0 in (.26, .56, .87):
            top = [(x, y0 + math.sin(x * 6 + y0 * 9) * .03 - x * .06 + .03) for x in np.linspace(0, 1, 24)]; p.line(top, 1.5)
            for x, y in top: p.line([(x, y), (x + r.uniform(-.01, .01), y + r.uniform(.07, .15))], .8)
            if small: [p.line([(x, y), (x, y + .13)]) for x, y in top[2::5]]
        sprinkle([(.3, .2), (.6, .48), (.35, .8), (.7, .8), (.5, 1.08)], .07)
    elif form == 4: [mount(p, *m) for m in ((.32, .16, .19, .28), (.70, .22, .19, .28), (.5, .46, .22, .32), (.2, .62, .17, .25), (.8, .64, .18, .26))]; sprinkle([(.5, .95), (.34, 1.0), (.66, 1.0), (.5, .32)], .075)
    elif form == 7: [mount(p, .88 - .78 * i / n, .14 + .42 * i / n, .17 if n == 6 else .22, .30 if n == 6 else .36) for n in [3 if small else 6] for i in range(n + 1)]; sprinkle([(.62, .86), (.8, .72), (.5, 1.02), (.2, .3), (.34, .22)], .08)
    else: [mount(p, *m, True) for m in ((.24, .18, .24, .44), (.77, .15, .25, .46), (.5, .06, .28, .60), (.5, .50, .36, .52))]
    return p.im
def sea(name, r, small=False):
    p = Pen(r, small)
    if small and name in ('near', 'open'):
        for x, y in grid(r, 2, 5): p.line([(x + q, y + math.sin(q * 22) * .035) for q in np.linspace(-.17, .17, 24)])
        if name == 'open': poly(p, r, .36, .42, .19, 6); poly(p, r, .68, .8, .19, 6)
    elif small and name == 'seaice': web(p, r, 5, 30, 13)
    elif name == 'near':
        for x, y in grid(r, 3, 9, .012): p.line([(x + q, y + math.sin(q * 36) * .017) for q in np.linspace(-.105, .105, 24)], 1.0)
    elif name == 'deep':
        for x, y in [(0, 0)] * 2 if small else grid(r, 2, 4, .0):
            if small: p.at = (.50, .33 if p.at[2] == 1 else .87, 1.75)
            k = .235; back = [(x - k + q * k * 1.45, y + .13 - .235 * math.sin(q * 1.5708) ** 1.7) for q in np.linspace(0, 1, 16)]; ex, ey = back[-1]
            curl = [(ex + math.sin(q) * .075 * (1 - q * .10), ey + .075 - math.cos(q) * .075 * (1 - q * .10)) for q in np.linspace(0, 4.3, 22)]
            p.line(back + curl, 1.6); p.line([(ex + .02, ey + .165), (ex + .07, ey + .20), (ex + .14, ey + .21)], 1.3)
            for g in () if small else (.045, .09): p.line([(x - k * .55 + g + q * k * .75, y + .13 - .15 * math.sin(q * 1.5708) ** 1.7 + g * .35) for q in np.linspace(.1, 1, 12)], .8)
    elif name == 'lake':
        for i, k in enumerate((.16, .38) if small else (.12, .22, .32, .42)): p.arc(.5, RT / 2, k, k * .62, .2 + i, 2.7 + i, 1.0); p.arc(.5, RT / 2, k, k * .62, 3.3 + i, 5.7 + i, 1.0)
    elif name == 'open':
        for x, y in grid(r, 3, 8, .012): p.line([(x + q, y + math.sin(q * 36) * .017) for q in np.linspace(-.09, .09, 24)], .9)
        for x, y, k in ((.3, .35, .13), (.7, .55, .15), (.36, .85, .14)): poly(p, r, x, y, k, 6)
    else:
        a, e, idx, k = cells(r, 11, 40); p.im.paste(Image.fromarray(np.uint8(255 * step(5, 2.5, e))).resize((bw, bh), Image.BICUBIC)); p.d = ImageDraw.Draw(p.im); [p.line([(x, y), (x + .05, y - .05)], .7) for x, y in grid(r, 3, 4, .05)]
    return p.im

# ───────────────────────── 육각형으로 자르고 모으기
def inset():
    """육각형의 변까지의 거리 (안쪽이 양수)와 가장 가까운 변의 방향"""
    cx, cy = w / 2, h / 2; R = w / math.sqrt(3); best = np.full((h, w), 1e9, np.float32); shine = np.zeros((h, w), np.float32)
    for i in range(6):
        a = i * math.pi / 3; d = w / 2 - ((X + .5 - cx) * math.cos(a) + (Y + .5 - cy) * math.sin(a)); t = d < best; best = np.where(t, d, best); shine = np.where(t, -(math.cos(a) * .5 + math.sin(a) * .87), shine)
    return best, shine
EDGE, SHINE = inset()
def seed(*k): return np.random.default_rng([sum(ord(c) * (i + 7) for i, c in enumerate(str(x))) for x in k])
def bake(job):
    kind, name, form, v = job
    if kind == 'pattern':
        im = (sea(name, seed(name, v), v == 1) if name in WATERS else pattern(name, form, seed(name, form, 0), v == 1)).resize((W, H), Image.LANCZOS); a = np.asarray(im).astype(np.float32); m = np.asarray(Image.fromarray(np.uint8(step(2, 5, EDGE) * 255)).resize((W, H), Image.BOX)) / 255
        return np.uint8(np.clip(a * m, 0, 255))
    rgb = water(name, seed(name, v)) if name in WATERS else terrain(name, form, seed(name, form, v)); rgb = np.clip(rgb, 0, 255)
    rgb = np.clip(rgb * (1 + SHINE * .30 * step(7, 1, EDGE))[..., None], 0, 255); alpha = step(-.5, 1.5, EDGE) * 255
    return np.asarray(Image.fromarray(np.uint8(np.dstack([rgb, alpha]))).resize((W, H), Image.LANCZOS))
def ink_png(gray):
    """흰색 한 가지에 투명도만 16단계인 그림"""
    im = Image.fromarray(np.uint8(np.round(np.asarray(gray) / 17)), 'P'); im.putpalette([255] * 48); return im
def main():
    only = sys.argv[1:]; keys = [(n, int(f)) for n, fs in COVERS.items() if not only or n in only for f in fs] + [(n, 0) for n in WATERS if not only or n in only]
    art = [('art', n, f, v) for n, f in keys for v in range(3 if f == 0 else 2)]; ink = [('pattern', n, f, v) for v in (0, 1) for n, f in keys]
    with Pool() as pool: tiles = pool.map(bake, art, 4); lines = pool.map(bake, ink, 4)
    sheet = Image.new('RGBA', (COLS * W, -(-len(art) // COLS) * H)); lined = Image.new('L', (COLS * W, -(-len(ink) // COLS) * H)); index = {}
    for i, (_, n, f, v) in enumerate(art):
        sheet.paste(Image.fromarray(tiles[i]), (i % COLS * W, i // COLS * H)); q = index.setdefault(n, {}).setdefault(str(f), {'art': i, 'variants': 0, 'ink': 0, 'small': 0, 'color': ''}); q['variants'] += 1
        t = tiles[i].astype(np.float32); m = t[..., 3] > 200
        if not v: q['color'] = '#%02x%02x%02x' % tuple(int(x) for x in t[m][:, :3].mean(0))
    for i, (_, n, f, v) in enumerate(ink): lined.paste(Image.fromarray(lines[i]), (i % COLS * W, i // COLS * H)); index[n][str(f)][('ink', 'small')[v]] = i
    if only: sheet.save('preview-art.png'); lined.save('preview-ink.png'); return   # 지표 이름을 주면 그것만 그려 본다
    os.makedirs(os.path.join(ROOT, 'src/assets'), exist_ok=True)
    sheet.save(os.path.join(ROOT, 'src/assets/terrain.webp'), quality=82, method=6); ink_png(lined).save(os.path.join(ROOT, 'src/assets/pattern.png'), optimize=True, transparency=bytes(i * 17 for i in range(16)))
    json.dump({'width': W, 'height': H, 'columns': COLS, 'tiles': index}, open(os.path.join(ROOT, 'src/data/tiles.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
    print(len(art), len(ink), sheet.size)
if __name__ == '__main__': main()
