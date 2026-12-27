import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import numpy as np
from PIL import Image, ImageDraw

from book import _cover_heading, publish
from deliverables import _verify_text, check_review, package
from evidence import _group_tiles, _sheets
from stable_slides import settled_indices


class OutputTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        for d in ["subtitles", "screenshots", "review"]:
            (self.root / d).mkdir()
        self.img = self.root / "screenshots/0000000000.jpg"
        Image.new("RGB", (320, 180), "white").save(self.img)
        self.images = [(0, self.img.relative_to(self.root).as_posix())]
        for name in [
            "subtitles/original.srt",
            "subtitles/zh.srt",
            "review/index.html",
            "review/report.json",
            "notes.txt",
            "video.mp4",
        ]:
            (self.root / name).write_text(name)
        self.report = {
            "rows": 3,
            "counts": {"sheets": 1},
            "batches": [
                {"ids": [0, 2], "opened": ["proof.jpg"], "receipts": ["12345"]}
            ],
            "changes": [],
            "other_rows": [{"id": i} for i in range(3)],
        }
        (self.root / "review/report.json").write_text(json.dumps(self.report))

    def test_reject_partial_review(self):
        check_review(self.report)
        self.report["batches"][0]["ids"] = [1, 2]
        with self.assertRaises(ValueError):
            check_review(self.report)
        self.report["batches"][0]["ids"] = [0, 2]
        self.report["batches"][0]["opened"] = []
        with self.assertRaises(ValueError):
            check_review(self.report)

    def test_text_validation_checks_order_repetition_and_page_breaks(self):
        _verify_text("内容一，继续。\f内容二。", ["内容一继续。", "内容二。"], "PDF")
        for text in ("内容一", "内容二。内容一", "内容一。内容二"):
            with self.assertRaises(ValueError):
                _verify_text(text, ["内容一", "内容二", "内容二"], "PDF")
        with self.assertRaises(ValueError):
            _verify_text("内容二。内容一", ["内容一", "内容二"], "PDF")

    def test_cover_escapes_and_separates_long_subtitle(self):
        title = "系统入门（更新版）｜学习如何理解和校对一整段很长的字幕 <script>"
        heading = _cover_heading(title)
        self.assertIn('class="subtitle"', heading)
        self.assertIn("&lt;script&gt;", heading)
        self.assertNotIn("<script>", heading)

    def test_source_outline_and_portable_package(self):
        info = {
            "title": "课程",
            "display_title": "中文/English 课程",
            "chapters": [
                {"start": 0, "title": "第一节"},
                {"start": 10.5, "title": "第二节"},
            ],
            "review_completed": True,
        }
        analysis = [{"summary": "本节内容。", "type": "教程"}] * 6
        lines = [
            (0, 4, "说话人1：你好，"),
            (5, 7, "说话人1:世界。"),
            (11, 16, "说话人1：后半段。"),
        ]
        output = publish(
            self.root,
            info,
            "https://www.bilibili.com/video/BV-test/",
            20,
            analysis,
            {0: "开场", 11: "后半段"},
            lines,
            self.images,
        )
        md = (self.root / output["markdown"]).read_text()
        self.assertIn("中文/English 课程", md)
        self.assertIn("来源章节", md)
        self.assertIn("你好，世界。", md)
        self.assertNotIn("说话人1", md)
        self.assertIn("#source2", md)
        self.assertIn('id="source2"', md)
        self.assertIn("?t=11", md)
        page = (self.root / output["html"]).read_text()
        self.assertIn('id="source2"', page)
        self.assertIn('src="screenshots/0000000000.jpg"', page)
        self.assertIn("你好，世界。", page)
        with zipfile.ZipFile(self.root / output["zip"]) as z:
            self.assertEqual(z.testzip(), None)
            self.assertEqual(
                set(z.namelist()),
                {
                    "课程.pdf",
                    "课程.md",
                    "课程.html",
                    "subtitles/original.srt",
                    "subtitles/zh.srt",
                    "review/index.html",
                    "review/report.json",
                    self.images[0][1],
                },
            )
        package(self.root, "课程", self.images, lines, False)
        with zipfile.ZipFile(self.root / output["zip"]) as z:
            self.assertNotIn("review/index.html", z.namelist())
        with self.assertRaises(ValueError):
            package(self.root, "课程", [], lines, True)
        (self.root / "课程.pdf").write_bytes(b"invalid")
        with self.assertRaises(ValueError):
            package(self.root, "课程", self.images, lines, True)

    def test_slide_build_and_stable_hold(self):
        # Distinct pages are retained, an earlier incomplete state is replaced.
        partial = np.full((118, 256), 250, dtype=np.uint8)
        partial[10:60, 10:126:4] = 0
        complete = partial.copy()
        complete[5:111, 142:235:2] = 0
        other = np.full_like(partial, 200)
        other[63:100, 20:102:4] = 0
        self.assertEqual(
            settled_indices([partial] * 5 + [complete] * 8 + [other] * 8, set()),
            [5, 13],
        )
        self.assertEqual(settled_indices([complete] * 32, set()), [0])

    def test_portrait_evidence_includes_middle_subtitle(self):
        portrait = self.root / "portrait.jpg"
        image = Image.new("RGB", (360, 640), "black")
        pen = ImageDraw.Draw(image)
        pen.rectangle((0, 330, 359, 360), "white")
        image.save(portrait)
        full, bands = _group_tiles([(0.5, portrait), (1.5, portrait)], [], 0, 2)
        self.assertEqual(len(full), 1)
        self.assertEqual(len(bands), 1)
        for kind in ("F", "S"):
            row = _sheets(self.root, 1, bands, kind)[0]
            self.assertEqual(len(row["receipt"]), 5)
            self.assertNotIn(row["receipt"], json.dumps([row["name"]]))
            with Image.open(self.root / row["name"]) as photo:
                tile = photo.crop(row["frames"][kind + "001"]["box"])
                gray = tile.crop((0, 32, tile.width, tile.height)).convert("L")
                self.assertGreater(sum(gray.histogram()[220:]), 1000)
