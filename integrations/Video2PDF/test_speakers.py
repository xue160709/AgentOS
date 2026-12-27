import unittest

from speaker_final import decide, names_for
from speakers import validate_stage


class SpeakerTests(unittest.TestCase):
    def setUp(self):
        self.rows = [
            (0, 1, "说话人2：欢迎小林"),
            (1, 2, "说话人1：谢谢"),
            (2, 3, "说话人2：我之前"),
            (3, 4, "说话人1：在开发"),
        ]
        self.people = {
            "intro_end": 1,
            "manual": {},
            "profiles": [
                {"key": "说话人1", "label": "小林", "kind": "name", "ids": [1, 3]}
            ],
        }
        self.a = {
            "id": 2,
            "ids": [1, 3],
            "target": "说话人1",
            "reason": "句子连续",
            "confidence": "high",
        }
        self.verdict = {"approve": [2], "concerns": []}
        self.text = {i: r[2] for i, r in enumerate(self.rows)}

    def test_names(self):
        self.assertEqual(names_for(self.people, self.rows, {}, []), {"说话人1": "小林"})
        self.assertFalse(names_for(self.people, self.rows, {}, ["说话人1"]))
        self.people["profiles"][0]["ids"] = [0, 2, 3, 500]
        self.assertFalse(names_for(self.people, self.rows, {}, []))
        self.people["manual"] = {"说话人1": "人工"}
        self.assertEqual(
            names_for(self.people, self.rows, {}, ["说话人1"]), self.people["manual"]
        )

    def test_unsubstantiated(self):
        for label in ("路人", "小林：你好", "<img>"):
            self.people["profiles"][0]["label"] = label
            self.assertFalse(names_for(self.people, self.rows, {}, []))

    def test_approved(self):
        decisions = decide(
            self.rows, self.text, self.people, [self.a], self.verdict, {}
        )
        self.assertEqual(decisions[0]["decision"], "applied")
        self.assertEqual(self.text[2], "说话人1：我之前")
        self.assertEqual(self.rows[2][2], "说话人2：我之前")

    def test_ambiguous(self):
        for changes in [
            {"ids": [0, 2]},
            {"confidence": "check"},
            {"target": "说话人8"},
            {"id": 0},
        ]:
            decide(
                self.rows,
                self.text,
                self.people,
                [dict(self.a, **changes)],
                self.verdict,
                {},
            )
        for verdict, edits in [
            ({"approve": [], "concerns": []}, {}),
            (self.verdict, {"2": True}),
            ({"approve": [2], "concerns": [{"id": 2}]}, {}),
        ]:
            decide(self.rows, self.text, self.people, [self.a], verdict, edits)
        decide(self.rows, self.text, self.people, [self.a] * 2, self.verdict, {})
        self.assertEqual(self.text, {i: r[2] for i, r in enumerate(self.rows)})

    def test_outside(self):
        with self.assertRaises(ValueError):
            validate_stage({"assignments": [self.a]}, "local", {"本批": [[0]]})

    def test_alias_must_match_source_and_reason(self):
        self.people["profiles"][0]["reason"] = "嘉宾小林同学"
        info = {"title": "小林同学专访"}
        for alias, expected in [
            ("小林同学", "小林同学"),
            ("小李", "小林"),
            ("专访", "小林"),
        ]:
            self.assertEqual(
                names_for(self.people, self.rows, info, [], {"说话人1": alias})[
                    "说话人1"
                ],
                expected,
            )

    def test_full_transcript_transport(self):
        import json
        from unittest.mock import patch

        from review import ROOT, _call

        prompt = "/video-subtitle-review " + "原文\n" * 20000
        with patch("review.subprocess.run") as run, patch("review.parse_stream"):
            _call("model", prompt, ROOT)
        self.assertNotIn(prompt, run.call_args.args[0])
        self.assertEqual(
            json.loads(run.call_args.kwargs["input"])["message"]["content"], prompt
        )
