"""Local document ingestion. Only raster pages require the MLX environment."""
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

from book import md, render
from deliverables import _pdf_pages

IMAGES = {".png", ".jpg", ".jpeg", ".webp", ".tiff", ".tif"}
DOCUMENTS = IMAGES | {".pdf", ".md", ".markdown"}
MODEL = "mlx-community/PaddleOCR-VL-1.8-8bit"


def pdf_text(path):
    text = subprocess.check_output(["pdftotext", path, "-"], text=True)
    pages = text.split("\f")
    if pages and not pages[-1].strip():
        pages.pop()
    if not pages:
        raise ValueError("PDF 没有可读页面")
    return [s.strip() for s in pages]


def usable(text):
    return len(re.findall(r"[^\W_]", text)) >= 40 and "\ufffd" not in text


def recognize(path, pages, folder):
    env = Path(__file__).resolve().parent / ".venv-ocr"
    python = env / "bin/python"
    if not python.exists() or not (env / "vl18/model.safetensors").is_file():
        raise RuntimeError("缺少 PaddleOCR-VL-1.8，请先按 README 安装本地模型")
    cache = folder / ".ocr"
    cache.mkdir(exist_ok=True)
    pending = [n for n in pages if not (cache / f"{n}.json").exists()]
    if pending:
        subprocess.run(
            [python, Path(__file__).with_name("ocr_worker.py"), path, cache,
             *map(str, pending)],
            env=dict(os.environ, HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1"),
            check=True,
        )
    return {n: json.loads((cache / f"{n}.json").read_text()) for n in pages}


def page_overlap(previous, current):
    """Exact overlap only, never discard a whole page or short recurring labels."""
    for size in range(min(500, len(previous), len(current) - 1), 15, -1):
        if previous.endswith(current[:size]) and current[size:].strip():
            return size
    return 0


def literal_text(text, preserve_lines=False):
    # Avoid turning list numbers or code-like lines into structural Markdown.
    lines = []
    for line in text.splitlines():
        line = md(line.strip())
        line = re.sub(r"^(\d+)([.)])(?=\s|$)", r"\1\\\2", line)
        line = re.sub(r"^([+-])(?=\s|$)", r"\\\1", line)
        lines.append(line)
    if preserve_lines:
        # OCR returns semantic lines as well as blank paragraph separators.
        return "\n".join(s + "  " if s and i + 1 < len(lines) and lines[i+1] else s
                         for i, s in enumerate(lines))
    return "\n".join(lines)


def publish_document(path, folder, name, force_ocr=False):
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / (name + ".md")
    suffix = path.suffix.lower()
    meta = {"source": str(path), "output": {e: name + "." + e for e in ("md", "html", "pdf")}}
    if suffix in (".md", ".markdown"):
        text = path.read_text(encoding="utf-8-sig")
        for src in set(re.findall(r"\]\((screenshots/[0-9]+\.jpg)\)", text)):
            image = path.parent / src
            if not image.resolve().is_relative_to(path.parent.resolve()):
                raise ValueError("截图路径超出 Markdown 目录")
            (folder / "screenshots").mkdir(exist_ok=True)
            shutil.copyfile(image, folder / src)
        meta["method"] = "markdown"
    else:
        pages = pdf_text(path) if suffix == ".pdf" else [""]
        ids = [i for i, page in enumerate(pages, 1) if force_ocr or not usable(page)]
        results = recognize(path, ids, folder) if ids else {}
        if results:
            meta["model"] = MODEL
        meta["ocr_pages"] = ids
        meta["method"] = "document"
        parts = ["# " + md(path.stem)]
        for n, page in enumerate(pages, 1):
            if n in results:
                page = results[n]["text"] or page
            if n in results and n - 1 in results:
                overlap = page_overlap(results[n - 1]["text"], page)
                if overlap:
                    meta.setdefault("overlap_removed", {})[str(n)] = overlap
                    page = page[overlap:].lstrip()
            if not page.strip():
                raise ValueError(f"第 {n} 页未识别到文字，请检查原件")
            # Keep extracted text literal, including punctuation that looks like markup.
            if len(pages) > 1:
                parts.append(f"## 第 {n} 页")
            parts.append(literal_text(page, preserve_lines=n in results))
        text = "\n\n".join(parts) + "\n"
    if not text.strip():
        raise ValueError("输入文档为空")
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        stage = Path(tmp)
        if (folder / "screenshots").is_dir():
            (stage / "screenshots").symlink_to(folder / "screenshots")
        draft = stage / target.name
        draft.write_text(text)
        render(draft)
        meta["pages"] = _pdf_pages(draft.with_suffix(".pdf"), [])
        for ext in (".md", ".html", ".pdf"):
            draft.with_suffix(ext).replace(target.with_suffix(ext))
    (folder / "metadata.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2))
    print(folder)
