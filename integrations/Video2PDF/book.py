import os
import re
import subprocess
import tempfile
from html import escape as e
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit


def link(source, t):
    u = urlsplit(source)
    h = u.hostname or ""
    if h in ("youtu.be", "b23.tv", "youtube.com", "bilibili.com") or h.endswith(
        (".youtube.com", ".bilibili.com")
    ):
        q = dict(parse_qsl(u.query, keep_blank_values=True))
        q["t"] = int(t)
        return urlunsplit(u._replace(query=urlencode(q)))
    return source if u.scheme else ""


def md(s):
    return re.sub(r"([\\*_`\[\]<>#])", r"\\\1", s)


def _cover_heading(title):
    # Long titles often combine a course name and a description.
    # Keep the source string intact, including the separator, for search/copy.
    parts = re.split(r"(｜|\s+\|\s+)", title, maxsplit=1)
    if len(title) >= 30 and len(parts) == 3 and 4 <= len(parts[0]) <= 26:
        return (
            e(parts[0]) + '<span class="subtitle">' + e(parts[1] + parts[2]) + "</span>"
        )
    return e(title)


def publish(folder, info, source, duration, analysis, chapters, lines, images):
    from pipeline import clean, stamp

    audio_only = info.get("audio_only", False)
    local = "本地音频" if info.get("media_type") == "audio" else "本地视频"
    title = info.get("display_title") or info["title"]
    name = clean(info["title"]).rstrip()
    meta = "   ·   ".join(
        filter(
            None,
            [
                info.get("author"),
                urlsplit(source).hostname or local,
                analysis[0]["type"],
                stamp(duration),
            ],
        )
    )
    summary = "\n\n".join(a["summary"] for a in analysis)
    markdown = ["# " + md(title), md(meta)]
    if origin := link(source, 0):
        markdown.append(origin)
    events = []
    short = len(summary) <= 360 and len(analysis) <= 5 and len(title) <= 45
    brief = duration <= 90 and len(images) <= 3 and len(chapters) <= 3 and short
    if info.get("speakers"):
        markdown.append("对谈　 /　" + md("　·　".join(info["speakers"])))
    # Put a compact source outline on longer lessons. Keep it distinct from
    # model-generated headings, which can have different start times.
    source_sections = sorted(
        (c["start"], c["title"])
        for c in info.get("chapters", [])
        if 0 <= c["start"] < duration and c["title"].strip()
    )
    if (
        not short
        and 2 <= len(source_sections) <= 6
        and sum(len(s) for _, s in source_sections) <= 135
    ):
        markdown.append("## 来源章节")
        for n, (start, label) in enumerate(source_sections, 1):
            markdown.append(f"{n}. [{stamp(start)}　{md(label)}](#source{n})")
            events.append((start, -1, n))
    markdown.extend(["## 内容概要", md(summary)])
    if not brief:
        markdown.append("## 目录")
    for n, (t, label) in enumerate(sorted(chapters.items()), 1):
        if not brief:
            markdown.append(f"{n}. [{stamp(t)}　{md(label)}](#c{n})")
        events.append((t, 0, (n, label)))
    events.extend((t, 1, img) for t, img in images)
    # Group consecutive short captions for reading, always keeping speaker and scene boundaries.
    boundaries = sorted(
        [*chapters, *(t for t, _ in images), *(t for t, _ in source_sections)]
    )
    paragraphs = []
    spoken = []
    labels = {m[0] for _, _, line in lines if (m := re.match(r"说话人\s*\d+", line))}
    solo = len(labels) == 1 and not info.get("speakers")
    for t, end, text in lines:
        parts = re.split(r"[：:]", text, maxsplit=1)
        label, content = parts if len(parts) == 2 else ("", text)
        if (
            label not in info.get("speakers", [])
            and not re.fullmatch(r"说话人\s*\d+|讲者\s*\w+", label)
        ) or not content:
            label, content = "", text
        elif solo and label in labels:
            label = ""
        spoken.append(content)
        if (
            paragraphs
            and paragraphs[-1][2] == label
            and t - paragraphs[-1][1] < 2
            and t - paragraphs[-1][0] < 20
            and len(paragraphs[-1][3]) + len(content) < 155
            and not any(paragraphs[-1][0] < b <= t for b in boundaries)
        ):
            paragraphs[-1][1] = end
            paragraphs[-1][3] += content
        else:
            paragraphs.append([t, end, label, content])
    events.extend((t, 2, (label, content)) for t, _, label, content in paragraphs)
    for t, kind, item in sorted(events, key=lambda x: x[:2]):
        url = link(source, t)
        ts = stamp(t)
        mark = f"[{ts}](<{url}>)" if url else ts
        if kind == -1:
            markdown.append(f'<a id="source{item}"></a>')
        elif kind == 0:
            n, label = item
            markdown.append(f'<a id="c{n}"></a>\n\n## {n:02}　{md(label)}')
        elif kind == 1:
            markdown.append(f"![画面 {ts}]({item})\n\n{mark}")
        else:
            label, content = item
            markdown.append(
                mark + "　" + (f"**{md(label)}**　" if label else "") + md(content)
            )
    path = folder / (name + ".md")
    path.write_text("\n\n".join(markdown) + "\n")
    render(path, "audio" if audio_only else "video", brief)
    from deliverables import package

    return package(
        folder, name, images, lines, info.get("review_completed", False), spoken
    )


def render(path, mode="document", brief=False):
    """Pandoc uses the same Markdown, template and CSS for both outputs."""
    base = Path(__file__).resolve().parent
    engine = base / ".venv-pdf/bin/weasyprint"
    brand = {"audio": "AUDIO NOTES", "video": "VIDEO NOTES"}.get(mode, "DOCUMENT")
    env = os.environ.copy()
    env.setdefault("DYLD_FALLBACK_LIBRARY_PATH", "/opt/homebrew/lib:/usr/local/lib")
    with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
        tmp = Path(tmp)
        style = tmp / "style.html"
        style.write_text("<style>" + (base / "book.css").read_text() + "</style>")
        args = [
            "pandoc", "--from=commonmark+pipe_tables+strikeout+autolink_bare_uris",
            "--to=html5", "--standalone", "--wrap=none",
            "--template", base / "book.html", "--lua-filter", base / "book.lua",
            "--include-in-header", style, "-V", "brand=" + brand,
            "-V", "kind=" + ("中文逐字稿" if mode != "document" else "文档"),
            "-V", "layout=" + ("brief" if brief else "standard"),
            "-V", "pagetitle=" + e(path.stem),
        ]
        for ext in (".html", ".pdf"):
            cmd = list(args)
            if ext == ".pdf":
                cmd.append("--pdf-engine=" + (str(engine) if engine.exists() else "weasyprint"))
            proc = subprocess.run(
                [*cmd, "-o", tmp / ("book" + ext), "--", path.name],
                cwd=path.parent, env=env, capture_output=True, text=True, timeout=300,
            )
            if proc.returncode:
                raise RuntimeError("Pandoc 导出失败：" + proc.stderr[-450:])
        for ext in (".html", ".pdf"):
            (tmp / ("book" + ext)).replace(path.with_suffix(ext))
