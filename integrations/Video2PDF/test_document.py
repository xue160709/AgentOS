import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from document import page_overlap, publish_document
from ocr_worker import tiles


class DocumentTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.out = self.root / "带 空格的目录"

    def test_exact_overlap(self):
        shared = "者。比如，和科技企业协同研发的大企业，"
        self.assertEqual(page_overlap("前文" + shared, shared + "后文"), len(shared))
        self.assertEqual(page_overlap(shared, shared), 0)
        self.assertEqual(page_overlap("讲义", "讲义标题"), 0)

    def test_long_image_coverage(self):
        image = Image.new("RGB", (720, 12000), "white")
        pieces = list(tiles(image))
        self.assertGreater(len(pieces), 5)
        self.assertEqual(sum(p.height for p in pieces), image.height)
        self.assertTrue(all(p.width == image.width for p in pieces))

    def test_mixed_pdf(self):
        src = self.root / "原件.pdf"
        with patch("document.pdf_text", return_value=["第一段原文。" * 10, "2"]), patch(
            "document.recognize", return_value={2: {"text": "第二段识别文字。"}}
        ) as ocr:
            publish_document(src, self.out, "混合")
            ocr.assert_called_once_with(src, [2], self.out)
        for ext in ("md", "html"):
            text = (self.out / ("混合." + ext)).read_text()
            self.assertLess(text.index("第一段原文"), text.index("第二段识别文字"))
        self.assertEqual(json.loads((self.out / "metadata.json").read_text())["ocr_pages"], [2])

    def test_rerender_markdown(self):
        src = self.root / "讲义.md"
        shots = self.root / "screenshots"
        shots.mkdir()
        Image.new("RGB", (240, 120), "teal").save(shots / "01.jpg")
        src.write_text('# 修改后的标题\n\n**保留正文**\n\n![画面](screenshots/01.jpg)\n\n'
                       '<script>alert(1)</script>\n\n![远程](https://example.invalid/no.png)')
        with patch("document.recognize", side_effect=AssertionError):
            publish_document(src, self.out, "讲义")
        html = (self.out / "讲义.html").read_text()
        self.assertNotIn("<script>", html)
        self.assertNotIn("example.invalid", html)
        self.assertIn("<strong>保留正文</strong>", html)
        self.assertEqual(src.read_text(), (self.out / src.name).read_text())
        pdf = self.out / "讲义.pdf"
        self.assertIn("保留正文", subprocess.check_output(["pdftotext", pdf, "-"], text=True))
        self.assertIn("image", subprocess.check_output(["pdfimages", "-list", pdf], text=True).splitlines()[-1].split())

    def test_failed_ocr(self):
        with patch("document.recognize", return_value={1: {"text": ""}}):
            with self.assertRaisesRegex(ValueError, "未识别到文字"):
                publish_document(self.root / "空.png", self.out, "空")
        self.assertFalse((self.out / "空.pdf").exists())
