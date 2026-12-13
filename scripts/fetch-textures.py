#!/usr/bin/env python3
"""
Fetch and optimize authentic NASA / Solar System Scope planetary textures
into WebGL-ready .webp assets under public/textures/.
"""

from __future__ import annotations

import math
import os
import subprocess
import sys
from pathlib import Path
from PIL import Image

Image.MAX_IMAGE_PIXELS = 300_000_000

ROOT = Path(__file__).resolve().parent.parent
TMP_DIR = ROOT / ".tmp-textures"
OUT_DIR = ROOT / "public" / "textures"

SSS_REFERER = "https://www.solarsystemscope.com/textures/"
USER_AGENT = "TERRA-3D-Earth-Builder/1.0 (https://github.com/aandrestran/playground)"


def download(url: str, dest: Path, referer: str | None = None) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 10_000:
        print(f"  [cache] {dest.name} ({dest.stat().st_size / 1e6:.2f} MB)")
        return dest

    cmd = [
        "curl",
        "-fSL",
        "--retry",
        "3",
        "--retry-delay",
        "2",
        "--max-time",
        "120",
        "-A",
        USER_AGENT,
    ]
    if referer:
        cmd.extend(["-e", referer])
    cmd.extend(["-o", str(dest), url])

    print(f"  [fetch] {url} -> {dest.name}")
    subprocess.run(cmd, check=True)
    print(f"  [ok]    {dest.name} ({dest.stat().st_size / 1e6:.2f} MB)")
    return dest


def save_webp(img: Image.Image, out_path: Path, size: tuple[int, int] | None = None, quality: int = 86, mode: str = "RGB") -> None:
    if img.mode != mode:
        img = img.convert(mode)
    if size and img.size != size:
        img = img.resize(size, Image.Resampling.LANCZOS)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, format="WEBP", quality=quality, method=5)
    print(f"  [write] {out_path.name}: {img.size[0]}x{img.size[1]} ({out_path.stat().st_size / 1e6:.2f} MB)")


def height_to_normal_map(height_img: Image.Image, strength: float = 2.6) -> Image.Image:
    """Convert grayscale equirectangular heightmap into tangent-space RGB normal map."""
    gray = height_img.convert("L")
    w, h = gray.size
    pixels = gray.load()
    normal = Image.new("RGB", (w, h))
    out = normal.load()

    for y in range(h):
        ym1 = max(0, y - 1)
        yp1 = min(h - 1, y + 1)
        for x in range(w):
            xm1 = (x - 1) % w
            xp1 = (x + 1) % w

            tl = pixels[xm1, ym1] / 255.0
            t = pixels[x, ym1] / 255.0
            tr = pixels[xp1, ym1] / 255.0
            l = pixels[xm1, y] / 255.0
            r = pixels[xp1, y] / 255.0
            bl = pixels[xm1, yp1] / 255.0
            b = pixels[x, yp1] / 255.0
            br = pixels[xp1, yp1] / 255.0

            dx = (tr + 2.0 * r + br) - (tl + 2.0 * l + bl)
            dy = (bl + 2.0 * b + br) - (tl + 2.0 * t + tr)

            nx = -dx * strength
            ny = -dy * strength
            nz = 1.0
            inv_len = 1.0 / math.sqrt(nx * nx + ny * ny + nz * nz)
            nx *= inv_len
            ny *= inv_len
            nz *= inv_len

            out[x, y] = (
                int(max(0, min(255, round((nx * 0.5 + 0.5) * 255.0)))),
                int(max(0, min(255, round((ny * 0.5 + 0.5) * 255.0)))),
                int(max(0, min(255, round((nz * 0.5 + 0.5) * 255.0)))),
            )
    return normal


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    TMP_DIR.mkdir(parents=True, exist_ok=True)

    print("1/9 Earth Day Map (8K)...")
    day_src = download(
        "https://www.solarsystemscope.com/textures/download/8k_earth_daymap.jpg",
        TMP_DIR / "8k_earth_daymap.jpg",
        referer=SSS_REFERER,
    )
    with Image.open(day_src) as im:
        save_webp(im, OUT_DIR / "earth_day_8k.webp", size=(8192, 4096), quality=86, mode="RGB")

    print("2/9 Earth Night Lights (8K)...")
    night_src = download(
        "https://www.solarsystemscope.com/textures/download/8k_earth_nightmap.jpg",
        TMP_DIR / "8k_earth_nightmap.jpg",
        referer=SSS_REFERER,
    )
    with Image.open(night_src) as im:
        save_webp(im, OUT_DIR / "earth_night_8k.webp", size=(8192, 4096), quality=86, mode="RGB")

    print("3/9 Earth Clouds (8K)...")
    clouds_src = download(
        "https://www.solarsystemscope.com/textures/download/8k_earth_clouds.jpg",
        TMP_DIR / "8k_earth_clouds.jpg",
        referer=SSS_REFERER,
    )
    with Image.open(clouds_src) as im:
        save_webp(im, OUT_DIR / "earth_clouds_8k.webp", size=(8192, 4096), quality=78, mode="L")

    print("4/9 Earth Normal Map (4K from 8K TIFF)...")
    normal_src = download(
        "https://www.solarsystemscope.com/textures/download/8k_earth_normal_map.tif",
        TMP_DIR / "8k_earth_normal_map.tif",
        referer=SSS_REFERER,
    )
    with Image.open(normal_src) as im:
        save_webp(im, OUT_DIR / "earth_normal_4k.webp", size=(4096, 2048), quality=96, mode="RGB")

    print("5/9 Earth Ocean Specular Mask (4K from 8K TIFF)...")
    spec_src = download(
        "https://www.solarsystemscope.com/textures/download/8k_earth_specular_map.tif",
        TMP_DIR / "8k_earth_specular_map.tif",
        referer=SSS_REFERER,
    )
    with Image.open(spec_src) as im:
        save_webp(im, OUT_DIR / "earth_specular_4k.webp", size=(4096, 2048), quality=88, mode="L")

    print("6/9 Earth GEBCO Elevation & Bathymetry Map (4K)...")
    elev_src = download(
        "https://thumb.wikimedia.org/wikipedia/commons/thumb/2/2b/World_elevation_map.png/3840px-World_elevation_map.png",
        TMP_DIR / "world_elevation_3840.png",
    )
    with Image.open(elev_src) as im:
        save_webp(im, OUT_DIR / "earth_elevation_4k.webp", size=(4096, 2048), quality=90, mode="L")

    print("7/9 Deep Milky Way Starfield (4K from 8K)...")
    stars_src = download(
        "https://www.solarsystemscope.com/textures/download/8k_stars_milky_way.jpg",
        TMP_DIR / "8k_stars_milky_way.jpg",
        referer=SSS_REFERER,
    )
    with Image.open(stars_src) as im:
        save_webp(im, OUT_DIR / "stars_milky_way_4k.webp", size=(4096, 2048), quality=84, mode="RGB")

    print("8/9 NASA LRO Moon Albedo (2K)...")
    moon_src = download(
        "https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/lroc_color_2k.jpg",
        TMP_DIR / "lroc_color_2k.jpg",
    )
    with Image.open(moon_src) as im:
        save_webp(im, OUT_DIR / "moon_albedo_2k.webp", size=(2048, 1024), quality=86, mode="RGB")

    print("9/9 NASA LRO LOLA Moon DEM -> Normal Map (1440x720)...")
    moon_dem_src = download(
        "https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/ldem_3_8bit.jpg",
        TMP_DIR / "ldem_3_8bit.jpg",
    )
    with Image.open(moon_dem_src) as im:
        moon_normal = height_to_normal_map(im, strength=3.0)
        save_webp(moon_normal, OUT_DIR / "moon_normal_2k.webp", size=(1024, 512), quality=86, mode="RGB")

    total_bytes = sum(p.stat().st_size for p in OUT_DIR.glob("*.webp"))
    print(f"\nAll 9 textures ready in {OUT_DIR} — total size: {total_bytes / 1e6:.2f} MB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
