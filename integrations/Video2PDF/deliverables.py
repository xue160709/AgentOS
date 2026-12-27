"""Check the published document and make a portable, content-only archive."""

import json
import re
import shutil
import subprocess
import tempfile
import unicodedata
import zipfile
from pathlib import Path


def _verify_text(text, body, label):
    """Check every spoken line in order, ignoring layout, punctuation and spacing."""

    def compact(s):
        return re.sub(r"[^\w]+", "", unicodedata.normalize("NFKC", s)).casefold()

    document = compact(text)
    pos = 0
    for i, s in enumerate(body, 1):
        part = compact(s)
        if not part:
            continue
        where = document.find(part, pos)
        if where < 0:
            raise ValueError(
                f"{label} 未按顺序找到第 {i} 条中文定稿，请检查排版或字体。"
            )
        pos = where + len(part)


def _pdf_pages(pdf, body):
    with pdf.open("rb") as f:
        if f.read(5) != b"%PDF-" or pdf.stat().st_size < 256:
            raise ValueError("Pandoc 未生成有效的 PDF")
        f.seek(-128, 2)
        if b"%%EOF" not in f.read():
            raise ValueError("生成的 PDF 不完整")
    if shutil.which("pdftotext"):
        # Read Pandoc's drawing order inside the A4 body. Exclude running
        # footers so a paragraph split across pages is still searchable.
        text = subprocess.check_output(
            [
                "pdftotext",
                "-raw",
                "-x",
                "0",
                "-y",
                "0",
                "-W",
                "596",
                "-H",
                "802",
                pdf,
                "-",
            ],
            text=True,
            timeout=120,
        )
        pages = text.rstrip("\n\r\f").split("\f")
        if not pages or not all(p.strip() for p in pages):
            raise ValueError("PDF 没有可读取的正文或含空白页")
        _verify_text(text, body, "PDF")
        return len(pages)
    return None


def check_review(report):
    """Reject a partially reviewed transcript or an unverifiable publication."""
    position = 0
    sheets = 0
    for batch in report["batches"]:
        start, end = batch["ids"]
        count = len(batch["receipts"])
        if (
            start != position
            or end < start
            or not count
            or len(set(batch["opened"])) < count
        ):
            raise ValueError("图文校对缺批、编号重叠或缺少读图记录")
        position = end + 1
        sheets += count
    entries = report["changes"] + report["other_rows"]
    ids = sorted(row["id"] for row in entries)
    if (
        position != report["rows"]
        or ids != list(range(position))
        or sheets != report["counts"]["sheets"]
    ):
        raise ValueError("校对记录未覆盖全部原字幕或读图数量不一致")
    for row in report["changes"]:
        for item in row["findings"]:
            if item["decision"] == "applied" and item.get("origin") == "speaker":
                label = report["speakers"].get(item["after"], item["after"])
                if not row["final"].startswith(label + "：") or not any(
                    a["id"] == row["id"]
                    and a["decision"] == "applied"
                    and a["target"] == item["after"]
                    and a["ids"]
                    and a["confidence"] == "high"
                    for a in report["identity"]["assignments"]
                ):
                    raise ValueError("归属变更缺少复核记录或未进入定稿")
                continue
            if item["decision"] == "applied" and (
                not item.get("image")
                or item.get("basis") != "screen"
                or item["after"] not in row["final"]
            ):
                raise ValueError("自动改词缺少画面证据或未进入定稿")


def package(folder, name, images, lines, reviewed, body=()):
    pdf, md, html = [folder / (name + ext) for ext in (".pdf", ".md", ".html")]
    pages = _pdf_pages(pdf, body)
    _verify_text(md.read_text(), body, "Markdown")
    paths = [path for _, path in images]
    linked = re.findall(
        r"^!\[画面 [^\]]+\]\((screenshots/[0-9]+\.jpg)\)", md.read_text(), re.MULTILINE
    )
    if linked != paths or len(set(paths)) != len(paths):
        raise ValueError("Markdown 图片清单与去重结果不一致")
    contents = [pdf, md, html, *(folder / p for p in paths)]
    contents.extend(folder / "subtitles" / f for f in ("original.srt", "zh.srt"))
    if reviewed:
        contents.extend(folder / "review" / f for f in ("index.html", "report.json"))
        report = json.loads((folder / "review/report.json").read_text())
        check_review(report)
        if report.get("identity"):
            contents.extend(
                folder / "review" / (k + ".json")
                for k in ("speakers", "assignments", "glossary", "corrections")
            )
    for p in contents:
        if p.is_symlink() or not p.is_file() or not p.stat().st_size:
            raise ValueError("缺少有效的成品文件 " + p.name)
    archive = folder / "图文资料.zip"
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        target = Path(tmp) / archive.name
        with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED) as z:
            for p in contents:
                z.write(p, p.relative_to(folder).as_posix())
        with zipfile.ZipFile(target) as z:
            if z.testzip() is not None:
                raise ValueError("资料包完整性检查未通过")
        target.replace(archive)
    print(
        f"成品校验通过 · {len(lines)} 条中文字幕 · {len(paths)} 张截图"
        + (f" · {pages} 页 PDF" if pages else "")
        + " · "
        + archive.name,
        flush=True,
    )
    return {
        "pdf": pdf.name,
        "markdown": md.name,
        "html": html.name,
        "zip": archive.name,
        "pages": pages,
        "images": len(paths),
        "subtitle_lines": len(lines),
        "text_checked": {"markdown": len(body), "pdf": len(body) if pages else None},
    }
