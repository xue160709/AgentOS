"""Keep speaker edits separate from wording edits and require two passes."""

import re
from collections import Counter

from review import _write, audit_batch
from speakers import TAG, key


def names_for(profile, rows, info, rejected, aliases=None):
    names = {}
    first = profile["intro_end"]
    source = " ".join(
        [info.get("title", ""), info.get("description", ""), *(s for _, _, s in rows)]
    )
    for p in profile["profiles"]:
        k, label = p["key"], p["label"].strip()
        ids = {
            i
            for i in p["ids"]
            if type(i) is int and first <= i < len(rows) and key(rows[i][2]) == k
        }
        if (
            k in rejected
            or len(ids) < 2
            or not re.fullmatch(r"[\w ·.\-]{1,40}", label)
            or label in names.values()
        ):
            continue
        if (
            p["kind"] == "name"
            and label in source
            or p["kind"] == "role"
            and re.fullmatch(
                r"(?:主持人|采访者|访谈者|嘉宾|受访者|旁白|讲者|提问者|联合主持人|主播|记者|采访人|解说员|听众|嘉宾主持)(?: ?[A-Z0-9甲乙丙丁])?",
                label,
            )
        ):
            alias = (aliases or {}).get(k, "")
            if (
                p["kind"] == "name"
                and isinstance(alias, str)
                and re.fullmatch(r"[一-鿿·]{2,24}", alias)
                and alias in p.get("reason", "")
                and alias not in names.values()
                and (
                    alias in info.get("title", "")
                    or alias in info.get("description", "")
                )
            ):
                label = alias
            names[k] = label
    names.update(profile["manual"])
    return names


def decide(rows, updated, people, proposals, verdict, edits):
    counts = Counter(a["id"] for a in proposals)
    result = []
    for a in proposals:
        i = a["id"]
        before = key(updated[i])
        target = a["target"]
        refs = [
            j
            for j in a["ids"]
            if type(j) is int
            and 0 <= j < len(rows)
            and 0 < abs(i - j) <= 3
            and key(rows[j][2]) == target
        ]
        if str(i) in edits:
            status, why = "protected", "已有人工修订"
        elif (
            not before
            or before == target
            or counts[i] != 1
            or not target
            or not refs
            or not a["reason"].strip()
        ):
            status, why = "check", "缺少唯一可定位的标签或邻近目标声道佐证"
        elif (
            i < people["intro_end"]
            or a["confidence"] != "high"
            or i not in verdict["approve"]
            or any(c["id"] == i for c in verdict["concerns"])
        ):
            status, why = "check", "预告混剪或两轮判断未一致确认"
        else:
            status, why = (
                "applied",
                "分段与全片复核一致，邻近原文有对应声道，仅调整标签",
            )
            updated[i] = TAG.sub(target + "：", updated[i], count=1)
        result.append(dict(a, before=before, decision=status, explanation=why))
    for c in verdict["concerns"]:
        i = c["id"]
        if i in updated and i not in counts and updated[i]:
            result.append(
                dict(
                    c,
                    before=key(updated[i]),
                    target="",
                    decision="check",
                    explanation="全片复核新增疑点，保留原归属",
                )
            )
    return result


def finalize(rows, updated, info, out, records, model, edits, findings):
    people = info["people_review"]
    proposals = [a for _, _, r in records for a in r["response"]["assignments"]]
    print(f"Neon 全片复核 · {len(proposals)} 条归属建议", flush=True)
    data = {
        "标题": info.get("title", ""),
        "简介": info.get("description", ""),
        "档案": people,
        "候选": proposals,
        "原文与中文": [[i, r[2], updated[i]] for i, r in enumerate(rows)],
        "字幕疑点": [
            [f["id"], f["reason"]] for f in findings if f["decision"] == "check"
        ],
    }
    rec = audit_batch(model, out, [], data, "reconcile")
    verdict = rec["response"]
    names = names_for(
        people, rows, info, verdict["reject_keys"], verdict.get("aliases")
    )
    decisions = decide(rows, updated, people, proposals, verdict, edits)
    info["speakers_map"] = names
    info["speakers"] = list(dict.fromkeys(names.values()))
    people.update(
        verification=rec["cache_key"],
        rejected=verdict["reject_keys"],
        resolved=names,
        assignments=decisions,
    )
    for d in decisions:
        findings.append(
            {
                "id": d["id"],
                "decision": d["decision"],
                "origin": "speaker",
                "basis": "context",
                "before": d["before"],
                "after": d["target"] or d["before"],
                "reason": d["reason"],
                "explanation": d["explanation"],
                "image": None,
                "quote": "",
                "frame": None,
            }
        )
    for i, t in updated.items():
        k = key(t)
        if k in names and (i >= people["intro_end"] or k in people["manual"]):
            updated[i] = TAG.sub(lambda m, label=names[k]: label + "：", t, count=1)
    directory = out.parents[1]
    for filename, content in (
        ("speakers", people),
        ("assignments", decisions),
        ("glossary", people["glossary"]),
        ("corrections", [f for f in findings if f.get("origin") != "speaker"]),
    ):
        _write(directory / (filename + ".json"), content)
    print(
        "采用讲者",
        names,
        "归属修正",
        sum(d["decision"] == "applied" for d in decisions),
        flush=True,
    )
