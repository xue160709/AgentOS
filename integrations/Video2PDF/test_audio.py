import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import pipeline


class AudioTests(unittest.TestCase):
    def test_no_duration(self):
        data = {"streams": [{"codec_type": "audio"}], "format": {}}
        with patch("pipeline.run", return_value=json.dumps(data)):
            with self.assertRaisesRegex(ValueError, "时长无效"):
                pipeline.probe("broken.mp3", {})
            with self.assertRaisesRegex(ValueError, "缺少视频轨"):
                pipeline.probe("download.mp4")

    def test_audio_publication(self):
        for ext, cover, option in [
            ("MP3", True, "--output-dir"),
            ("m4a", False, "-o"),
            ("mp4", False, "--output"),
        ]:
            with self.subTest(ext=ext), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                source = root / ("课程." + ext)
                source.touch()
                out = root / "课 程"
                argv = ["video2pdf", str(source), option, str(out)]
                streams = [{"codec_type": "audio"}]
                if cover or ext == "mp4":
                    streams.append({"codec_type": "video", "disposition": {"attached_pic": int(cover)}})
                if ext == "mp4":
                    argv.append("--audio-only")
                data = {"streams": streams, "format": {"duration": "5400"}}
                draft = dict(lines=[[0, "你好。"]], summary="测试", type="课件", chapters=[[0, "开篇"]])

                with (
                    patch("sys.argv", argv),
                    patch("pipeline.run", return_value=json.dumps(data)),
                    patch("pipeline.transcribe"),
                    patch("pipeline.aligned_rows", return_value=[[0, 2, "你好。"]]),
                    patch("pipeline.neon", return_value=draft) as edit,
                    patch("pipeline.frames", side_effect=AssertionError),
                    patch("stable_slides.select", side_effect=AssertionError),
                    patch("review.proofread", side_effect=AssertionError),
                ):
                    pipeline.main()
                self.assertNotIn("截图", edit.call_args.args[0])
                folder = next(out.rglob("metadata.json")).parent
                self.assertEqual(folder.name == "audio-only", ext == "mp4")
                meta = json.loads((folder / "metadata.json").read_text())
                self.assertEqual(meta["output"]["images"], 0)
                self.assertEqual(meta["review"]["reason"], "audio_only")
                self.assertFalse((folder / "screenshots").exists())
                page = (folder / "课程.html").read_text()
                self.assertNotIn("<img", page)
                self.assertIn("本地视频" if ext == "mp4" else "本地音频", page)
                self.assertNotIn("screenshots/", (folder / "课程.md").read_text())
                with zipfile.ZipFile(folder / meta["output"]["zip"]) as z:
                    self.assertEqual(set(z.namelist()), {
                        "课程.md", "课程.pdf", "课程.html",
                        "subtitles/zh.srt", "subtitles/original.srt",
                    })
