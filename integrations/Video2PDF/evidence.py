"""Build timestamped contact sheets for subtitle review, separate from book images."""

import hashlib
import json
import subprocess
import tempfile
from itertools import pairwise
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFont, ImageOps, ImageStat

VERSION = 2
TILE_WIDTH = 724


def digest(data):
    return hashlib.sha256(data).hexdigest()


def fingerprint(obj):
    return digest(json.dumps(obj, ensure_ascii=False, sort_keys=True).encode())


def batches(rows, draft):
    groups = []
    size = 0
    for i, (start, _, text) in enumerate(rows):
        cost = len(text) + len(draft[i])
        # A blank draft usually means its words belong to the preceding cue.
        # Keep that cue and its evidence together when crossing a soft limit.
        joined = i and not draft[i].strip() and start - rows[i - 1][1] < 1
        if (
            not groups
            or (
                not joined
                and (
                    len(groups[-1]) >= 32
                    or size + cost > 4000
                    or start - rows[groups[-1][0]][0] >= 145
                )
            )
            or size + cost > 6000
            or start - rows[groups[-1][0]][0] >= 180
        ):
            groups.append([])
            size = 0
        groups[-1].append(i)
        size += cost
    return groups


def _font(size):
    for path in ("/System/Library/Fonts/Menlo.ttc", "DejaVuSansMono.ttf", "Arial.ttf"):
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            pass
    return ImageFont.load_default(size=size)


def _band(image):
    # Vertical shorts often put subtitles around the middle, above platform chrome.
    top = (
        0.37
        if image.width < image.height
        else 0.59
        if image.width == image.height
        else 0.74
    )
    return image.crop((0, int(image.height * top), image.width, image.height))


def _sheets(out, group, tiles, kind):
    # Each sheet has a visual-only checksum. Returned CHECK values complement
    # agy's tool events: attaching the names alone cannot pass the read check.
    if not tiles:
        return []
    with Image.open(tiles[0][1]) as first:
        tall = first.width <= first.height
    if tall:
        cell_width, height, count, columns = (
            (468, 812, 6, 3) if kind == "F" else (356, 364, 16, 4)
        )
    else:
        cell_width, columns = TILE_WIDTH, 2
        height, count = (412, 6) if kind == "F" else (102, 24)
    result = []
    for start in range(0, len(tiles), count):
        chunk = tiles[start : start + count]
        cols = min(columns, len(chunk))
        width = cols * cell_width
        canvas = Image.new(
            "RGB",
            (width, 60 + ((len(chunk) + cols - 1) // cols) * (height + 28)),
            "#101e29",
        )
        pen = ImageDraw.Draw(canvas)
        font = _font(21)
        frames = {}
        for j, (t, path) in enumerate(chunk):
            fid = f"{kind}{start + j + 1:03}"
            x = (j % cols) * cell_width
            y = 60 + (j // cols) * (height + 28)
            pen.text(
                (x + 6, y),
                f"{fid}   {int(t) // 60:02}:{t % 60:04.1f}",
                font=font,
                fill="#ecf9fc",
            )
            with Image.open(path) as image:
                if kind == "S":
                    image = _band(image)
                thumb = ImageOps.contain(
                    image, (cell_width - 4, height), Image.Resampling.LANCZOS
                )
                canvas.paste(
                    thumb,
                    (
                        x + (cell_width - thumb.width) // 2,
                        y + 28 + (height - thumb.height) // 2,
                    ),
                )
            frames[fid] = {"time": t, "box": [x, y, x + cell_width, y + 28 + height]}
        receipt = str(int(digest(canvas.tobytes())[:10], 16) % 90000 + 10000)
        pen.rectangle((0, 0, width, 55), fill="#fff")
        pen.text((20, 3), "CHECK " + receipt, font=_font(38), fill="#111")
        name = f"batch-{group:03}-{kind}-{start // count + 1:02}.jpg"
        canvas.save(out / name, quality=94, subsampling=0)
        result.append(
            {
                "name": name,
                "sha256": digest((out / name).read_bytes()),
                "receipt": receipt,
                "frames": frames,
            }
        )
    return result


def _group_tiles(samples, kept, start, end):
    # Extra full frames cover short introductory title cards and long static
    # stretches where a key term never made the final deduplicated selection.
    full = list(kept)
    strips = []
    prev = None
    for t, path in samples:
        if not start <= t < end:
            continue
        if not full or min(abs(t - x) for x, _ in full) > (1.4 if t < 6 else 8):
            full.append((t, path))
        with Image.open(path) as image:
            band = (
                _band(image)
                .convert("L")
                .resize((144, 144) if image.width <= image.height else (256, 36))
            )
        if (
            prev is not None
            and ImageStat.Stat(ImageChops.difference(prev, band)).mean[0] < 1.4
        ):
            continue
        prev = band
        strips.append((t, path))
    return sorted(full), strips


def make_sheets(video, folder, duration, rows, groups, images):
    """Return a cached page manifest. Only contact sheets survive the temporary scan."""
    book = [(t, folder / name) for t, name in images]
    stat = video.stat()
    starts = [0.0] + [rows[g[0]][0] for g in groups[1:]] + [duration]
    windows = [
        (
            max(start, rows[g[0]][0] - 6),
            min(end, max(rows[i][1] for i in g) + 6),
        )
        for (start, end), g in zip(pairwise(starts), groups)
    ]
    source = fingerprint(
        [
            VERSION,
            str(video),
            stat.st_size,
            stat.st_mtime_ns,
            windows,
            [(t, digest(p.read_bytes())) for t, p in book],
        ]
    )[:20]
    out = folder / "review" / "evidence" / source
    out.mkdir(parents=True, exist_ok=True)
    index = out / "pages.json"
    if index.is_file():
        try:
            pages = json.loads(index.read_text())
            if (
                len(pages) == len(groups)
                and all(pages)
                and all(
                    (out / p["name"]).is_file()
                    and digest((out / p["name"]).read_bytes()) == p["sha256"]
                    and p["frames"]
                    and p["receipt"]
                    for group in pages
                    for p in group
                )
            ):
                return out, pages
        except (ValueError, KeyError, TypeError):
            pass
    print("生成复核图版，保留正文截图并补采逐秒字幕区", flush=True)
    pages = []
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        subprocess.run(
            [
                "ffmpeg",
                "-v",
                "error",
                "-i",
                video,
                "-an",
                "-sn",
                "-vf",
                "fps=1:round=near,scale='min(iw,960)':-2",
                "-q:v",
                "2",
                "-threads",
                "2",
                "%09d.jpg",
            ],
            check=True,
            cwd=tmp,
        )
        samples = [(int(p.stem) - 0.5, p) for p in sorted(Path(tmp).glob("*.jpg"))]
        for n, (start, end) in enumerate(windows, 1):
            kept = [(t, p) for t, p in book if start <= t < end]
            full, strips = _group_tiles(
                samples, kept, max(0, start - 1.5), min(duration, end + 1.5)
            )
            if not full:
                full = [min(book, key=lambda item: abs(item[0] - start))]
            pages.append(_sheets(out, n, full, "F") + _sheets(out, n, strips, "S"))
    temp = index.with_suffix(".tmp")
    temp.write_text(json.dumps(pages, ensure_ascii=False))
    temp.replace(index)
    return out, pages
