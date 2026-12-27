import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from pipeline import MODEL
from review import (
    PROTOCOL,
    ROOT,
    _decision,
    _validate,
    audit_batch,
    parse_stream,
    resolve,
)


def finding(**kw):
    f = {
        "id": 0,
        "before": "智象时代",
        "after": "志向时代",
        "status": "fix",
        "basis": "screen",
        "quote": "只有在志向时代",
        "reason": "与画面核对",
        "frame": "F001",
    }
    f.update(kw)
    return f


class ReviewTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name).resolve()
        self.out = self.folder / "review/evidence/abc"
        self.out.mkdir(parents=True)
        self.file = self.out / "batch-001-F-01.jpg"
        Image.new("RGB", (50, 50)).save(self.file)
        self.pages = [
            {
                "name": self.file.name,
                "frames": {"F001": {"time": 1.5, "box": [0, 0, 50, 50]}},
                "receipt": "12345",
            }
        ]
        self.record = {
            "model": MODEL,
            "opened": [self.file.name],
            "response": {
                "protocol": PROTOCOL,
                "receipts": ["12345"],
                "findings": [finding()],
            },
        }
        self.rows = [[0, 3, "说话人1：智象时代。"]]
        self.analysis = [{"lines": [[0, self.rows[0][2]]]}]

    def run_resolve(self, edits=None):
        return resolve(
            self.rows, self.analysis, [([0], self.pages, self.record)], edits or {}
        )

    def test_evidence_guards_and_manual_overrides(self):
        self.assertEqual(self.run_resolve()[0][0], "说话人1：志向时代。")
        fixed, log = self.run_resolve({"0": [self.rows[0][2], "说话人1：手工修订。"]})
        self.assertIn("手工", fixed[0])
        self.assertEqual(log[0]["decision"], "protected")
        with self.assertRaises(ValueError):
            self.run_resolve({"0": ["另一个视频", "覆盖"]})
        for f in (
            finding(frame="F999"),
            finding(quote="完全无关"),
            finding(basis="knowledge"),
            finding(status="check"),
            finding(before="说话人1", after="新名字", quote="新名字"),
            finding(before="智象时代", after="不是志向时代", quote="不是志向时代"),
        ):
            with self.subTest(f=f):
                self.record["response"]["findings"] = [f]
                fixed, log = self.run_resolve()
                self.assertEqual(fixed[0], self.rows[0][2])
                self.assertEqual(log[0]["decision"], "check")

    def test_conflict_and_timing(self):
        self.record["response"]["findings"] = [
            finding(),
            finding(before="智象", after="志向"),
        ]
        self.assertEqual(self.run_resolve()[0][0], self.rows[0][2])
        self.pages[0]["frames"]["F001"]["time"] = 30
        self.record["response"]["findings"] = [finding()]
        self.assertEqual(self.run_resolve()[1][0]["decision"], "check")
        self.assertEqual(
            _decision(
                finding(before="20", after="30", quote="30"), "今年20", (0, 3), 1, False
            )[0],
            "check",
        )

    def test_numeric_safeguard_uses_the_surrounding_text(self):
        for original, before, after, expected in [
            ("展示排行榜单", "排行榜单", "盘点榜单", "applied"),
            ("关键内容", "关键内容", "重点内容", "applied"),
            ("时长为30秒", "秒", "分钟", "check"),
            ("三点五倍", "点", "十", "check"),
            ("增长3.5%", "3.5", "35", "check"),
            ("人不死", "不死", "死", "check"),
        ]:
            with self.subTest(original=original):
                f = finding(before=before, after=after, quote=after)
                self.assertEqual(_decision(f, original, (0, 2), 1, False)[0], expected)

    def test_requires_real_skill_image_open_and_receipt(self):
        _validate(self.record, MODEL, self.pages)
        with self.assertRaises(ValueError):
            _validate(self.record, MODEL, self.pages, allowed_ids={1})
        for change in (
            {"model": "other"},
            {"opened": []},
            {"response": {**self.record["response"], "receipts": ["99999"]}},
            {"response": {**self.record["response"], "protocol": "other"}},
        ):
            with self.assertRaises(ValueError):
                _validate({**self.record, **change}, MODEL, self.pages)

    def test_native_agy_skill_invocation_and_cache(self):
        stream = [
            {"event": "init", "init": {"model": MODEL}},
            {
                "event": "step_update",
                "step_update": {
                    "state": "DONE",
                    "tool_name": "read_file",
                    "tool_info": {"parameters": {"Path": str(self.file)}},
                },
            },
            {
                "event": "result",
                "result": {
                    "status": "SUCCESS",
                    "response": json.dumps(self.record["response"]),
                },
            },
        ]
        data = "\n".join(json.dumps(event) for event in stream)
        self.assertEqual(parse_stream(data, MODEL, self.out), self.record)
        with patch("review.subprocess.run") as run:
            run.return_value.stdout = data
            first = audit_batch(MODEL, self.out, self.pages, {"本批": [[0, "内容"]]})
            self.assertEqual(
                first, audit_batch(MODEL, self.out, self.pages, {"本批": [[0, "内容"]]})
            )
            run.assert_called_once()
            args = run.call_args.args[0]
            self.assertNotIn("--disable-slash-commands", args)
            self.assertEqual(run.call_args.kwargs["cwd"], ROOT)
            self.assertTrue(args[-1].startswith("/video-subtitle-review "))
            self.assertNotIn("12345", args[-1])
            audit_batch(MODEL, self.out, self.pages, {"本批": [[0, "内容变更"]]})
            self.assertEqual(run.call_count, 2)

    def test_report_contains_every_cue_and_escapes_untrusted_metadata(self):
        from review import proofread

        lines = [*self.rows, [3, 6, "说话人1：保持原句。"]]
        analysis = [{"type": "播客", "lines": [[i, r[2]] for i, r in enumerate(lines)]}]
        self.record.update(skill_sha256="digest", cache_key="one")
        batch = ([0, 1], self.pages, self.record)
        info = {
            "title": "讲座",
            "author": "作者",
            "description": "<script>bad()</script>",
            "context_source": "yt-dlp",
            "manual_inputs": {"notes": False, "corrections": 0, "speaker_names": 0},
        }
        with patch("review.run_batches", return_value=(self.out, [batch])):
            selected, report = proofread(
                self.file,
                self.folder,
                6,
                lines,
                analysis,
                [(0, "frame.jpg")],
                info,
                MODEL,
                {},
            )
        self.assertEqual(report["counts"]["applied"], 1)
        self.assertIn("志向时代", selected[0])
        self.assertEqual(report["other_rows"][0]["source"], lines[-1][2])
        html = (self.folder / "review/index.html").read_text()
        self.assertIn("保持原句", html)
        self.assertIn("&lt;script&gt;bad()", html)
        self.assertNotIn("<script>bad()", html)
        self.assertIn("data:image/jpeg;base64,", html)
        self.assertIn("手写备注　无", html)
        self.assertIn("逐条对照", html)

    def test_invalid_id_is_retried_before_saving(self):
        wrong = {
            **self.record,
            "response": {**self.record["response"], "findings": [finding(id=3)]},
        }
        with patch("review._call", side_effect=[wrong, self.record]) as model:
            data = {"本批": [[0, "内容"]]}
            saved = audit_batch(MODEL, self.out, self.pages, data)
            self.assertEqual(model.call_count, 2)
            self.assertEqual(saved["response"]["findings"][0]["id"], 0)
            self.assertEqual(saved, audit_batch(MODEL, self.out, self.pages, data))
            self.assertEqual(model.call_count, 2)

    def test_joined_cues_keep_their_screen_evidence_across_a_batch_limit(self):
        from evidence import batches
        from review import _attention, _payload

        rows = [
            [0, 144, "说话人1：欢迎。"],
            [144, 145, "说话人1：这里是"],
            [145, 152, "说话人1：智象时代。"],
            [152, 155, "说话人1：接下来。"],
        ]
        draft = {0: rows[0][2], 1: "说话人1：这里是智象时代。", 2: "", 3: rows[3][2]}
        first, second = batches(rows, draft)
        self.assertEqual((first, second), ([0, 1, 2], [3]))
        payload = _payload({"title": "课件"}, rows, draft, first, [])
        self.assertIn([[1, 2, 152]], payload.values())
        self.pages[0]["frames"]["F001"]["time"] = 150
        self.record["response"]["findings"] = [finding(id=1)]
        output, _ = resolve(
            rows,
            [{"lines": list(draft.items())}],
            [(first, self.pages, self.record)],
            {},
        )
        self.assertIn("志向时代", output[1])
        self.assertEqual(
            set(_attention("说话人1：不是30%", "说话人2：是20%")),
            {"数字变化", "讲者变化", "否定表达变化"},
        )
        self.assertEqual(_attention("说话人1：1,000", "说话人1：1000"), [])

    def test_joined_speaker_switch_remains_visible_without_renaming(self):
        rows = [[0, 3, "说话人1：要不"], [3, 3.2, "说话人2：现在？"]]
        lines = [[0, "说话人1：要不现在？"], [1, ""]]
        record = {"response": {"findings": []}}
        out, findings = resolve(rows, [{"lines": lines}], [([0, 1], [], record)], {})
        self.assertEqual(out, dict(lines))
        self.assertEqual(len(findings), 1)
        self.assertEqual(findings[0]["origin"], "cli")
        self.assertEqual(findings[0]["decision"], "check")
        self.assertEqual(findings[0]["before"], "跨讲者合并")
