"""Draws the desk and paper textures from scratch. Run: python scripts/make_textures.py
Every tile repeats without a seam (noise is filtered with an FFT, which wraps around)."""
from pathlib import Path
import numpy as np
from PIL import Image

OUT = Path(__file__).parent.parent / "src" / "textures"


def noise(rng, h, w, sy, sx):
    """Smooth noise, about sy x sx pixels per blob, scaled to mean 0 and spread 1."""
    f = np.fft.rfft2(rng.standard_normal((h, w)))
    fy = np.fft.fftfreq(h)[:, None]
    fx = np.fft.rfftfreq(w)[None, :]
    n = np.fft.irfft2(f * np.exp(-2 * np.pi**2 * ((fy * sy) ** 2 + (fx * sx) ** 2)), s=(h, w))
    return (n - n.mean()) / n.std()


def ramp(t, stops):
    t = np.clip(t, 0, 1)
    at = np.linspace(0, 1, len(stops))
    return np.stack([np.interp(t, at, [int(s[i:i + 2], 16) for s in stops]) for i in (1, 3, 5)], -1)


def wood(name, seed, stops, contrast, joint, plank=240, count=5, w=1800):
    rng = np.random.default_rng(seed)
    rows = []
    for _ in range(count):
        y = np.arange(plank)[:, None]
        # Growth rings, stretched along the plank and bent by slow noise
        center = rng.uniform(-0.3, 1.3) * plank
        bend = noise(rng, plank, w, 60, 420) * 26 + noise(rng, plank, w, 14, 160) * 3.5
        d = np.abs(y - center + bend)
        rings = (d / rng.uniform(15, 24) + 0.25 * noise(rng, plank, w, 30, 300)) % 1
        rings = np.where(rings < 0.82, rings / 0.82, (1 - rings) / 0.18) ** 1.8
        fibre = noise(rng, plank, w, 0.7, 45)
        streak = noise(rng, plank, w, 5, 260)
        pores = np.clip(noise(rng, plank, w, 0.6, 9) - 1.7, 0, None)
        tone = 0.5 + rng.uniform(-0.09, 0.09) + contrast * (0.2 - 0.42 * rings * (0.7 + 0.3 * streak.clip(-1, 1)) + 0.075 * fibre + 0.10 * streak) - 0.16 * pores
        rgb = ramp(tone, stops)
        # Rounded plank edges with a dark joint, and one cross joint
        e = np.minimum(y, plank - 1 - y).astype(float)
        shade = 1 - joint * np.exp(-e / 1.1) - 0.10 * np.exp(-e / 7)
        jx = rng.integers(100, w - 100)
        jd = np.abs(np.arange(w)[None, :] - jx).astype(float)
        rgb *= (shade * (1 - 0.5 * np.exp(-jd / 0.9)))[..., None]
        rows.append(rgb)
    save(name, np.concatenate(rows))


def linen(name, seed, stops, size=720, pitch=6):
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:size, 0:size].astype(float)
    wob = noise(rng, size, size, 9, 60) * 0.55
    wob2 = noise(rng, size, size, 60, 9) * 0.55
    a = np.sin((yy + wob) * 2 * np.pi / pitch)  # weft
    b = np.sin((xx + wob2) * 2 * np.pi / pitch)  # warp
    over = np.sin(xx * np.pi / pitch) * np.sin(yy * np.pi / pitch) > 0
    weave = np.where(over, a, b)
    slub = noise(rng, size, size, 1.6, 70) * 0.6 + noise(rng, size, size, 70, 1.6) * 0.6
    t = 0.52 + 0.13 * weave + 0.10 * slub + 0.05 * noise(rng, size, size, 0.7, 0.7) + 0.04 * noise(rng, size, size, 90, 90)
    save(name, ramp(t, stops))


def paper(name, seed, fibres, grain, strength=1.0, size=600):
    """See-through tile laid over the page color: soft mottling, tooth and stray fibres."""
    rng = np.random.default_rng(seed)
    n = grain * (3.4 * noise(rng, size, size, 1.0, 1.0) + 2.6 * noise(rng, size, size, 7, 7) + 3.0 * noise(rng, size, size, 55, 55))
    ink = np.zeros((size, size))
    for _ in range(fibres):
        x, y, a = rng.uniform(0, size), rng.uniform(0, size), rng.uniform(0, 2 * np.pi)
        turn, dark = rng.normal(0, 0.06), rng.uniform(8, 34) * strength
        for _ in range(rng.integers(5, 26)):
            ink[int(y) % size, int(x) % size] += dark
            x, y, a = x + np.cos(a), y + np.sin(a), a + turn
    v = n - ink
    alpha = np.clip(np.abs(v), 0, 70)
    tone = np.where(v[..., None] > 0, [255, 255, 250], [88, 62, 34])
    save(name, np.dstack([tone, alpha]), quality=70)


def save(name, arr, quality=74):
    im = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))
    path = OUT / f"{name}.webp"
    im.save(path, quality=quality, method=6, alpha_quality=60)
    print(path.name, im.size, path.stat().st_size // 1024, "KB")


wood("oak", 11, ["#7d5731", "#a87a48", "#c79a63", "#d9b27c", "#e6c794"], 0.62, 0.4)
wood("walnut", 29, ["#1d110b", "#35211a", "#4d3225", "#654433", "#7d5941"], 0.8, 0.55)
linen("linen", 5, ["#5d6353", "#7b806d", "#959984", "#adb09b", "#c3c4b0"])
paper("paper-smooth", 3, 0, 0.75)
paper("paper-aged", 8, 110, 1.3, 0.6)
paper("paper-fibre", 21, 260, 0.6, 0.7)
linen("cloth", 17, ["#3a3a3a", "#606060", "#808080", "#a0a0a0", "#c8c8c8"], size=480, pitch=4)
