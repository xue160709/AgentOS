"""Choose completed builds in animated presentations instead of transition frames."""

import itertools

import numpy as np
from PIL import Image, ImageFilter


def overview(path):
    with Image.open(path) as img:
        # Ignore the lower caption band, which changes even on a static slide.
        return np.array(
            img.convert("L").resize((256, 144), Image.Resampling.BOX), dtype=np.uint8
        )[:118].copy()


def _movement(a, b):
    return float(np.mean(np.abs(a.astype(np.int16) - b) > 14))


def _edges(a):
    return np.abs(np.diff(a.astype(np.int16), axis=1)) > 18


def _covers(earlier, later):
    """How much of the earlier lettering is still present after a slide builds?"""
    edges = _edges(earlier)
    expanded = Image.fromarray(_edges(later).astype(np.uint8)).filter(
        ImageFilter.MaxFilter(5)
    )
    return float(np.sum(edges & np.asarray(expanded)) / max(1, np.sum(edges)))


def settled_indices(frames, highlights):
    """For a sequence sampled once per second, select completed states by edge density and stability."""
    if not frames:
        return []
    movement = [1.0] + [_movement(a, b) for a, b in itertools.pairwise(frames)] + [1.0]
    detail = [float(np.mean(_edges(a))) for a in frames]
    # Find cuts, including text-only changes to otherwise static screens.
    cuts = [0]
    for i in range(1, len(frames)):
        if (
            (detail[i] < 0.0015) != (detail[i - 1] < 0.0015)
            or movement[i] > 0.19
            or (movement[i] > 0.04 and detail[i] < 0.38 * detail[i - 1])
            or movement[i] > 0.022
            and min(movement[i - 1], movement[i + 1]) < 0.005
        ):
            cuts.append(i)
    cuts.append(len(frames))
    chosen = []
    for a, b in itertools.pairwise(cuts):
        if max(detail[a:b]) < 0.0015:
            continue
        if (
            b - a == 1
            and b < len(frames)
            and a > 0
            and not any(abs(h - a) < 1 for h in highlights)
        ):
            continue
        # In a long take preserve changes, but avoid cutting one slide at a fixed time.
        windows = [a]
        for i in range(a + 10, b - 2):
            if (
                i - windows[-1] >= 10
                and _movement(frames[windows[-1]], frames[i]) > 0.045
                and (movement[i] < 0.012 or i - windows[-1] >= 17 or i in highlights)
            ):
                windows.append(i)
        windows.append(b)
        for lo, hi in itertools.pairwise(windows):
            # Prefer a sharp complete build, allowing an earlier stable instant for a long hold.
            def score(i, lo=lo, hi=hi):
                return detail[i] * (
                    1
                    + 0.24 * (i - lo + 1) / (hi - lo)
                    + 0.14 * (movement[i] < 0.012)
                    + 0.1 * (movement[i + 1] < 0.012)
                    + 0.04 * (i in highlights)
                )

            idx = max(range(lo, hi), key=score)
            # Place a long static slide at its first complete appearance, so
            # readers see the material before the discussion of its details.
            best = idx
            while (
                idx > lo
                and detail[idx - 1] >= 0.975 * detail[best]
                and _movement(frames[idx - 1], frames[best]) < 0.009
            ):
                idx -= 1
            if chosen:
                prev = chosen[-1]
                change = _movement(frames[idx], frames[prev])
                edges = _edges(frames[prev])
                overlap = np.sum(edges & _edges(frames[idx])) / max(1, np.sum(edges))
                if (
                    idx - prev <= 24
                    and change < 0.45
                    and detail[idx] > 1.06 * detail[prev]
                    and _covers(frames[prev], frames[idx]) > 0.915
                ):
                    chosen[-1] = idx
                    continue
                if (
                    change < 0.015
                    or (overlap > 0.72 and change < 0.14)
                    or (lo != a and detail[idx] > 1.4 * detail[prev] and change < 0.16)
                ):
                    if detail[idx] >= 0.97 * detail[prev]:
                        chosen[-1] = idx
                    continue
                if idx - prev < 3 and change < 0.35:
                    if detail[idx] >= detail[prev]:
                        chosen[-1] = idx
                    continue
            chosen.append(idx)
    return chosen


def lecture(analysis, duration):
    kind = analysis[0]["type"].lower()
    return duration >= 45 and any(
        word in kind
        for word in ("课件", "教程", "课程", "演示", "ppt", "幻灯片", "录屏", "教学")
    )


def select(video, folder, analysis, duration):
    """Sample each second once and store only the fully composed frames."""
    import json
    import shutil
    import subprocess
    import tempfile
    from pathlib import Path

    from evidence import digest, fingerprint
    from pipeline import save

    dest = folder / "screenshots"
    dest.mkdir(exist_ok=True)
    highlights = {int(t) for a in analysis for t in a["shots"] if 0 <= t < duration}
    stat = video.stat()
    token = fingerprint(
        [
            digest(Path(__file__).read_bytes()),
            str(video),
            stat.st_size,
            stat.st_mtime_ns,
            sorted(highlights),
        ]
    )
    cache = folder / ".slide-selection.json"
    if cache.is_file():
        stored = json.loads(cache.read_text())
        if stored.get("key") == token and all(
            (dest / name).is_file() and digest((dest / name).read_bytes()) == expected
            for name, expected in stored["files"].items()
        ):
            save(folder / "frames.json", stored["samples"])
            return [
                (t, f"screenshots/{int(t * 1000):010}.jpg")
                for t, _, _, keep in stored["samples"]
                if keep
            ]
    print("课件逐秒取样，筛选动画稳定帧", flush=True)
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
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
                "fps=1:round=near,scale='min(iw,1600)':-2",
                "-q:v",
                "2",
                "-threads",
                "2",
                "%09d.jpg",
            ],
            cwd=tmp,
            check=True,
        )
        paths = sorted(Path(tmp).glob("*.jpg"))
        if not paths:
            raise ValueError("课件没有可用视频帧")
        thumbs = [overview(p) for p in paths]
        selected = set(settled_indices(thumbs, highlights))
        if not selected:
            selected.add(0)
        samples = []
        images = []
        files = {}
        for i, p in enumerate(paths):
            t = i + 0.5
            reason = (
                "重点" if i in highlights else "稳定帧" if i in selected else "逐秒"
            )
            diff = round(_movement(thumbs[i - 1], thumbs[i]) * 100, 3) if i else None
            samples.append([t, reason, diff, i in selected])
            if i in selected:
                name = f"{int(t * 1000):010}.jpg"
                shutil.copyfile(p, dest / name)
                files[name] = digest((dest / name).read_bytes())
                images.append((t, "screenshots/" + name))
        save(folder / "frames.json", samples)
        save(cache, {"key": token, "samples": samples, "files": files})
        print(f"课件取样 {len(samples)} 帧，保留 {len(images)} 张", flush=True)
        return images
