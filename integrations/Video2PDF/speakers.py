"""Global speaker evidence and independent verification of local proposals."""

import re

from source_context import source_clues

TAG = re.compile(r"^说话人\s*(\d+)[：:]")


def key(text):
    m = TAG.match(text)
    return "说话人" + m[1] if m else ""


def profile(rows, info, groups_pages, out, model):
    from review import audit_batch

    keys = sorted({key(r[2]) for r in rows} - {""})
    if len(keys) < 2:
        return None
    frames = [
        p
        for group in groups_pages
        for p in group
        if any(k.startswith("F") for k in p["frames"])
    ]
    pages = [
        frames[i]
        for i in sorted(
            set(range(min(3, len(frames))))
            | {int((len(frames) - 1) * j / 5) for j in range(1, 6) if frames}
        )
    ]
    print("Neon 全片人物建档", len(keys), "个声音编号", flush=True)
    data = {
        "标题": info.get("title", ""),
        **source_clues(info),
        "人工指定": info.get("speakers_map", {}),
        "keys": keys,
        "原文": [[i, round(a, 1), s] for i, (a, b, s) in enumerate(rows)],
    }
    rec = audit_batch(model, out, pages, data, "profile")
    return dict(
        rec["response"],
        cache_key=rec["cache_key"],
        opened=rec["opened"],
        manual=data["人工指定"],
    )


def validate_stage(x, stage, data):
    if stage == "profile":
        if (
            not isinstance(x.get("glossary"), dict)
            or type(x.get("intro_end")) is not int
            or not 0 <= x["intro_end"] < len(data["原文"])
            or sorted(p["key"] for p in x["profiles"]) != data["keys"]
        ):
            raise ValueError("人物档案不完整")
        for p in x["profiles"]:
            if (
                p["kind"] not in ("name", "role", "unknown")
                or not isinstance(p["label"], str)
                or not isinstance(p["reason"], str)
                or not isinstance(p["ids"], list)
            ):
                raise ValueError("人物证据格式错误")
    if stage == "local":
        if not isinstance(x.get("assignments"), list):
            raise ValueError("缺少归属数组")
        for a in x["assignments"]:
            if (
                type(a["id"]) is not int
                or a["id"] not in {l[0] for l in data["本批"]}
                or not isinstance(a["target"], str)
                or not isinstance(a["reason"], str)
                or not isinstance(a["ids"], list)
                or a["confidence"] not in ("high", "check")
            ):
                raise ValueError("归属字段错误")
    if stage == "reconcile":
        if not isinstance(x.get("aliases", {}), dict):
            raise TypeError("缺少中文姓名映射")
        for k in ("approve", "reject_keys", "concerns"):
            if not isinstance(x.get(k), list):
                raise TypeError("缺少复核结果")
        if (
            not all(type(i) is int for i in x["approve"])
            or not all(isinstance(k, str) for k in x["reject_keys"])
            or not all(
                type(c["id"]) is int and isinstance(c["reason"], str)
                for c in x["concerns"]
            )
        ):
            raise ValueError("复核字段错误")
