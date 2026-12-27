import os
import subprocess
from pathlib import Path

home = Path(os.getenv("V2P_ASR_HOME", "/Volumes/macOS/小红书"))


def transcribe(video, root):
    cache = root / ".asr-cache"
    cache.mkdir(exist_ok=True, parents=True)
    for name in (
        "Qwen3-ASR-1.7B-mlx-mixed4bit",
        "Qwen3-ForcedAligner-0.6B",
        "pyannote-community-1",
    ):
        if not (cache / name).exists():
            (cache / name).symlink_to((home / ".asr-cache" / name).resolve(strict=True))
    cmd = [
        home / ".asr-venv/bin/python",
        home / ".agents/skills/podcast-transcribe-translate/scripts/podcast.py",
        "run",
        video,
        "--workspace",
        root,
    ]
    job = None
    with subprocess.Popen(cmd, stdout=subprocess.PIPE, text=True) as p:
        for line in p.stdout:
            print(line, end="", flush=True)
            if line.startswith("任务目录："):
                job = Path(line.split("：", 1)[1].strip())
        if p.wait() or not job:
            raise RuntimeError("Qwen 转写未完成，请检查 V2P_ASR_HOME 和 Metal 权限")
    return job / "多人原文.srt"


def aligned_rows(srt):
    """Break long turns at punctuation using Qwen's aligned word times."""
    import difflib
    import json
    import re

    job = srt.parent
    transcript = json.loads((job / "transcript.json").read_text())
    words = [
        w
        for p in sorted((job / "alignment").glob("*.json"))
        for w in json.loads(p.read_text())["data"]
    ]
    result = []
    pos = 0
    for seg in transcript["segments"]:
        text = seg["text"]
        start, end = seg["start"], seg["end"]
        while pos < len(words) and words[pos]["end"] <= start:
            pos += 1
        refs = []
        chars = []
        for i in range(pos, len(words)):
            w = words[i]
            if w["start"] >= end:
                break
            refs.extend([w["start"]] * len(w["text"]))
            chars.append(w["text"])
        times = {}
        for a, b, n in difflib.SequenceMatcher(
            None, text, "".join(chars), autojunk=False
        ).get_matching_blocks():
            for j in range(n):
                times[a + j] = refs[b + j]
        label = transcript["labels"][seg["speaker"]] + "："
        left = 0
        for match in re.finditer(r"[。！？；.!?，,]\s*", text):
            cut = match.end()
            if cut >= len(text):
                break
            time = next(
                (times[k] for k in range(cut, min(cut + 6, len(text))) if k in times),
                None,
            )
            if (
                time
                and time - start >= (9 if match[0][0] in "，," else 4)
                and end - time > 1
            ):
                result.append([start, time, label + text[left:cut].strip()])
                start, left = time, cut
        if text[left:].strip():
            result.append([start, max(start + 0.01, end), label + text[left:].strip()])
    return result
