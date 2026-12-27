import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import pipeline
from review import _payload
from source_context import embedded_info, source_info


class SourceTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.url = "https://www.bilibili.com/video/BV-test/?p=2"
        self.site = self.root / "www.bilibili.com"
        self.video = self.site / "测试 [id]/video.mp4"
        self.video.parent.mkdir(parents=True)
        self.video.write_bytes(b"cached")
        self.index = self.site / (pipeline.key(self.url) + ".json")
        self.legacy = {
            "title": "旧名",
            "path": "测试 [id]/video.mp4",
            "method": "yt-dlp",
        }
        self.data = {
            "title": "讲座 / 中文与 English",
            "uploader": "青禾工作室",
            "description": "首讲 视频简介\nhttps://example.com/?token=do_not_keep\n专有名词",
            "chapters": [
                {"start_time": 0, "title": "第一段"},
                {"start_time": 1.5, "title": "续讲"},
            ],
            "http_headers": {"Cookie": "do_not_keep"},
            "formats": [{"url": "https://example.com/secret"}],
        }

    def test_legacy_retrieval_both_neon_passes_and_restart(self):
        pipeline.save(self.index, self.legacy)
        rows = [[0, 2, "大家好"]]
        draft = {
            "type": "其他",
            "summary": "演讲",
            "shots": [0],
            "chapters": [[0, "开场"]],
            "lines": [[0, "大家好。"]],
        }
        with (
            patch.object(
                sys,
                "argv",
                ["video2pdf", self.url + "&spm_id_from=123", "-o", str(self.root)],
            ),
            patch("pipeline.run", return_value=json.dumps(self.data)) as fetch,
            patch("pipeline.probe", return_value=(2, [])),
            patch("pipeline.subtitles", return_value=rows),
            patch("pipeline.frames", return_value=[(0, "screenshots/0.jpg")]),
            patch("pipeline.neon", return_value=draft) as edit,
            patch(
                "review.proofread",
                return_value=(
                    {0: "大家好。"},
                    {"skill": "video-subtitle-review", "counts": {}},
                ),
            ) as proof,
            patch("book.publish", return_value={}),
        ):
            pipeline.main()
            pipeline.main()
            fetch.assert_called_once()
            self.assertIn("--skip-download", fetch.call_args.args)
            self.assertIn("--dump-json", fetch.call_args.args)
            self.assertNotIn("--cookies-from-browser", fetch.call_args.args)
            self.assertEqual(fetch.call_args.args[-1], self.url)
            edit.assert_called_once()
            prompt = edit.call_args.args[0]
            info = proof.call_args.args[6]
            payload = _payload(info, rows, {0: "大家好。"}, [0], ["开场"])
            for value in [
                self.data["title"],
                self.data["uploader"],
                "专有名词",
                "续讲",
            ]:
                self.assertIn(value, prompt)
                self.assertIn(value, pipeline.dump(payload))
            self.assertEqual(self.video.read_bytes(), b"cached")
            text = self.index.read_text()
            self.assertNotIn("do_not_keep", text)
            self.assertNotIn("secret", text)
            self.assertEqual(
                info["manual_inputs"],
                {"notes": False, "corrections": 0, "speaker_names": 0},
            )
            self.assertEqual(info["context_source"], "yt-dlp")

    def test_offline_cache_is_usable_and_retried(self):
        pipeline.save(self.index, self.legacy)
        with patch(
            "pipeline.run",
            side_effect=[
                subprocess.TimeoutExpired("yt-dlp", 90),
                json.dumps(self.data),
            ],
        ) as fetch:
            v, info = pipeline.download(self.url, self.root, False)
            self.assertEqual(v, self.video)
            self.assertEqual(info["title"], "旧名")
            self.assertNotIn("context_version", json.loads(self.index.read_text()))
            _, renewed = pipeline.download(self.url, self.root, False)
            self.assertEqual(renewed["author"], self.data["uploader"])
            self.assertEqual(fetch.call_count, 2)

    def test_new_download_saves_context_only_once(self):
        def receive(*args, **kw):
            (kw["cwd"] / "video.mp4").write_bytes(b"new")
            return json.dumps(self.data)

        with (
            patch("pipeline.run", side_effect=receive) as fetch,
            patch("pipeline.probe"),
        ):
            path, info = pipeline.download(self.url, self.root, False)
            self.assertEqual(info["display_title"], self.data["title"])
            self.assertEqual(info["author"], self.data["uploader"])
            self.assertNotIn("/", info["title"])
            self.assertEqual(info["chapters"][1]["start"], 1.5)
            self.assertEqual(
                pipeline.download(self.url, self.root, False), (path, info)
            )
            fetch.assert_called_once()

    def test_embedded_context_and_malformed_data(self):
        info = embedded_info(
            {
                "format": {
                    "tags": {
                        "TITLE": "本地课",
                        "ARTIST": "李老师",
                        "description": "字典",
                    }
                },
                "chapters": [
                    {"start_time": "12.5", "tags": {"title": "实战"}},
                    {"start_time": "nan"},
                    {},
                ],
            }
        )
        self.assertEqual(info["display_title"], "本地课")
        self.assertEqual(info["author"], "李老师")
        self.assertEqual(info["chapters"], [{"start": 12.5, "title": "实战"}])
        self.assertEqual(info["context_source"], "ffprobe")
        self.assertNotIn("author", source_info({"uploader": ["bad"]}))
        self.assertEqual(
            source_info({"chapters": [None, {"start_time": -1, "title": "无效"}]})[
                "chapters"
            ],
            [],
        )

    def test_fallback_browser_receives_explicit_skill(self):
        with patch("pipeline.run", return_value="{}") as caller:
            pipeline.neon("只访问此链接", self.root, browser=True)
            self.assertNotIn("--disable-slash-commands", caller.call_args.args)
            self.assertTrue(caller.call_args.args[-1].startswith("/ego-browser "))
            pipeline.neon("字幕资料", self.root)
            self.assertIn("--disable-slash-commands", caller.call_args.args)

    def test_corrupt_analysis_cache_is_rebuilt(self):
        rows = [[0, 1, "大家好"]]
        good = {
            "type": "课件",
            "summary": "开场",
            "lines": [[0, "大家好"]],
            "chapters": [],
            "shots": [],
        }
        with patch("pipeline.neon", side_effect=[ValueError(), good, good]) as model:
            self.assertEqual(pipeline.analyze(rows, self.root), [good])
            next(self.root.glob("*.json")).write_text("incomplete")
            self.assertEqual(pipeline.analyze(rows, self.root), [good])
            self.assertEqual(model.call_count, 3)
