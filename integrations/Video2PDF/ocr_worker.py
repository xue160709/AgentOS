"""Isolated Apple Silicon worker. Load PaddleOCR-VL once per document."""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageOps


def tiles(image, step=None):
    # Cut at the quietest horizontal gap near each boundary, never downscale
    # an entire phone screenshot into the model's single-image pixel budget.
    width, height = image.size
    step = step or max(1000, min(1800, int(width * 1.65)))
    y = 0
    while height - y > step * 1.25:
        stop = y + step
        band = image.crop((0, stop - 120, width, stop + 120)).convert("L")
        profile = band.resize((1, band.height), Image.Resampling.BOX)
        gap = max(range(3, 237), key=lambda i: (
            min(profile.getpixel((0, j)) for j in range(i-3, i+4)), -abs(i-120)
        ))
        stop += gap - 120
        yield image.crop((0, y, width, stop))
        y = stop
    yield image.crop((0, y, width, height))


def read_block(tile, model, processor, prompt, split=True):
    from mlx_vlm import generate

    for scale in (1, 0.8, 1.15):
        view = tile if scale == 1 else tile.resize(
            (round(tile.width * scale), round(tile.height * scale)),
            Image.Resampling.LANCZOS,
        )
        result = generate(model, processor, prompt, image=[view],
                          max_tokens=3072, temperature=0, verbose=False)
        text = result.text.strip()
        if text and result.generation_tokens < 3072:
            return text
        print(f"  分块识别未完成，生成 {result.generation_tokens} tokens", flush=True)
    if split and tile.height >= 900:
        print("  按行间空隙细分后重试", flush=True)
        parts = [read_block(part, model, processor, prompt, False)
                 for part in tiles(tile, step=tile.height // 2)]
        if all(parts):
            return "\n".join(parts)
    return ""


def main(source, cache, pages):
    from mlx_vlm import apply_chat_template, load

    model, processor = load(str(Path(sys.prefix) / "vl18"))
    prompt = apply_chat_template(processor, model.config, "OCR:", num_images=1)
    for n in pages:
        print(f"PaddleOCR-VL-1.8 · 第 {n} 页", flush=True)
        with tempfile.TemporaryDirectory() as tmp:
            file = source
            if source.suffix.lower() == ".pdf":
                prefix = Path(tmp) / "page"
                subprocess.run(["pdftoppm", "-png", "-singlefile", "-r", "120",
                                "-f", str(n), "-l", str(n), source, prefix], check=True)
                file = prefix.with_suffix(".png")
            with Image.open(file) as raw:
                img = ImageOps.exif_transpose(raw).convert("RGB")
            blocks = []
            for index, tile in enumerate(tiles(img), 1):
                print(f"  分块 {index} · {tile.width} × {tile.height}", flush=True)
                text = read_block(tile, model, processor, prompt)
                if not text:
                    raise ValueError(f"第 {n} 页第 {index} 块识别未完成，未写入截断结果")
                blocks.append(text)
            value = {"text": "\n".join(blocks).strip(), "tiles": len(blocks)}
            dest = cache / f"{n}.json"
            temp = dest.with_suffix(".tmp")
            temp.write_text(json.dumps(value, ensure_ascii=False))
            temp.replace(dest)


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]), list(map(int, sys.argv[3:])))
