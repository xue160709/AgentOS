import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from book import link
from pipeline import (
    analyze,
    download,
    fallback,
    lang,
    stamp,
    subtitles,
    write_srt,
)


class PipelineTests(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.root = Path(d.name)

    def test_subtitles(self):
        video = self.root / "talk.mp4"
        write_srt(self.root / "talk.en.srt", [[0, 1.4, "Test"]])
        write_srt(self.root / "talk.zh-Hans.srt", [[0, 1.4, "测试"]])
        self.assertEqual(
            subtitles(video, self.root, self.root, [], False, None), [[0, 1.4, "测试"]]
        )
        self.assertLess(lang("zh-Hans"), lang("en"))

    def test_podcast(self):
        video = self.root / "video.mp4"
        video.touch()
        write_srt(self.root / "captions.srt", [[0, 1.4, "不可用"]])
        with patch(
            "pipeline.neon", return_value={"podcast": True, "title": "对谈"}
        ) as agent:
            info, path = fallback("https://example.com/", self.root)
            self.assertIn("禁止请求", agent.call_args.args[0])
        with (
            patch("pipeline.transcribe") as asr,
            patch("pipeline.aligned_rows", return_value=["离线转写"]),
        ):
            self.assertEqual(
                subtitles(path, self.root, self.root, [], info["podcast"], None),
                ["离线转写"],
            )
            asr.assert_called_once()

    def test_no_missing_cues(self):
        with (
            patch(
                "pipeline.neon",
                return_value={
                    "lines": [[0, "甲"]],
                    "chapters": [],
                    "type": "其他",
                    "shots": [],
                    "summary": "甲",
                },
            ),
            self.assertRaises(ValueError),
        ):
            analyze([[0, 1, "甲"], [1, 2, "乙"]], self.root)

    def test_timestamps(self):
        self.assertEqual(stamp(3661.9), "01:01:01")
        self.assertEqual(
            link("https://www.bilibili.com/video/BV1/?p=2", 7.6),
            "https://www.bilibili.com/video/BV1/?p=2&t=7",
        )

    def test_logged_retry_only_youtube(self):
        for host, expected in [
            ("www.youtube.com", 2),
            ("x.com", 1),
            ("www.douyin.com", 1),
            ("www.bilibili.com", 1),
        ]:
            with (
                patch("pipeline.run", side_effect=OSError("offline")) as run,
                patch("pipeline.fallback", side_effect=RuntimeError("stop")),
            ):
                with self.assertRaises(RuntimeError):
                    download("https://" + host + "/abc", self.root, False, "chrome")
                self.assertEqual(run.call_count, expected)
                self.assertNotIn("--cookies-from-browser", run.call_args_list[0].args)
                if expected == 2:
                    self.assertIn("--cookies-from-browser", run.call_args.args)

    def test_real_frame_dedup(self):
        import json
        import subprocess

        from pipeline import frames

        v = self.root / "slides.mp4"
        subprocess.run(
            [
                "ffmpeg",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=blue:size=320x180:rate=5:duration=14",
                "-f",
                "lavfi",
                "-i",
                "color=green:size=320x180:rate=5:duration=9",
                "-filter_complex",
                "[0:v][1:v]concat=n=2:v=1:a=0",
                "-c:v",
                "libx264",
                v,
            ],
            check=True,
        )
        pics = frames(v, self.root, 23, [{"type": "课件", "shots": [5, 16]}], 10)
        self.assertEqual([t for t, _ in pics], [0, 14])
        samples = json.loads((self.root / "frames.json").read_text())
        self.assertTrue({0, 5, 10, 14, 16, 20}.issubset({row[0] for row in samples}))
        self.assertTrue(all((self.root / name).is_file() for _, name in pics))
        with patch(
            "pipeline.subprocess.Popen", side_effect=AssertionError("不应重解码")
        ):
            self.assertEqual(
                pics, frames(v, self.root, 23, [{"type": "课件", "shots": [5, 16]}], 10)
            )
        damaged = self.root / pics[0][1]
        original = damaged.read_bytes()
        damaged.write_bytes(b"broken")
        self.assertEqual(
            pics, frames(v, self.root, 23, [{"type": "课件", "shots": [5, 16]}], 10)
        )
        self.assertEqual(damaged.read_bytes(), original)

    def test_output_paths_from_another_directory(self):
        import sys
        from contextlib import chdir

        import pipeline

        project = Path(pipeline.__file__).resolve().parent
        with chdir(self.root), patch("pipeline.download", side_effect=RuntimeError("stop")) as fetch:
            for args, expected in [
                ([], project / "downloads"),
                (["-o", "out"], Path.cwd() / "out"),
                (["--output", str(project / "custom")], project / "custom"),
            ]:
                with patch.object(sys, "argv", ["video2pdf", "https://example.com/v", *args]):
                    with self.assertRaisesRegex(RuntimeError, "stop"):
                        pipeline.main()
                self.assertEqual(fetch.call_args.args[1], expected)

    def test_local_video_skips_download(self):
        import sys

        import pipeline

        v = self.root / "local.mp4"
        v.touch()
        write_srt(v.with_suffix(".srt"), [[0, 1.4, "自带字幕"]])
        with (
            patch.object(sys, "argv", ["video2pdf", str(v), "-o", str(self.root)]),
            patch("pipeline.download") as download_mock,
            patch("pipeline.probe", return_value=(2, [])),
            patch("pipeline.transcribe") as asr_mock,
            patch(
                "pipeline.analyze",
                return_value=[
                    {
                        "type": "课件",
                        "lines": [[0, "自带字幕"]],
                        "chapters": [[0, "章节"]],
                    }
                ],
            ),
            patch("pipeline.frames"),
            patch(
                "review.proofread",
                return_value=(
                    {0: "校正后的字幕"},
                    {"skill": "video-subtitle-review", "counts": {}},
                ),
            ) as proofread,
            patch("book.publish", return_value={}) as publish,
        ):
            pipeline.main()
            download_mock.assert_not_called()
            asr_mock.assert_not_called()
            publish.assert_called_once()
            proofread.assert_called_once()
            self.assertEqual(publish.call_args.args[-2][0][2], "校正后的字幕")
            folder = publish.call_args.args[0]
            self.assertIn("校正后的字幕", (folder / "subtitles/zh.srt").read_text())
            self.assertIn("自带字幕", (folder / "subtitles/original.srt").read_text())
