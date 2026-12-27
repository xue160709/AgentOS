"""Portable, offline evidence viewer. It embeds just the referenced image cells."""

import base64
from html import escape
from io import BytesIO
from pathlib import Path

from PIL import Image

LABELS = {
    "applied": "自动采用",
    "check": "待核",
    "confirmed": "初稿已改对",
    "protected": "人工优先",
    "manual": "人工修订",
}
SOURCES = {"screen": "画面", "context": "上下文", "knowledge": "领域知识"}


def _time(t):
    mins, seconds = divmod(t, 60)
    return f"{int(mins):02}:{seconds:04.1f}"


def _cell(out, picture):
    if not picture:
        return ""
    with Image.open(out / picture["sheet"]) as im:
        b = BytesIO()
        im.crop(picture["box"]).save(b, "JPEG", quality=94)
    data = base64.b64encode(b.getvalue()).decode("ascii")
    return f'<img loading="lazy" alt="证据截图 {_time(picture["time"])}" src="data:image/jpeg;base64,{data}">'


def _card(entry, out):
    reason = []
    tags = set()
    if entry["manual"]:
        tags.add("manual")
    pictures = {}
    for f in entry["findings"]:
        decision = f["decision"]
        if decision != "protected":
            tags.add(decision)
        pic = f["image"]
        source = SOURCES[f["basis"]]
        if pic:
            pictures[f["frame"]] = pic
            source += f" · {escape(f['frame'])} · {_time(pic['time'])}"
        quote = "「" + escape(f["quote"]) + "」" if f["quote"] else ""
        change = escape(f["before"])
        if f["after"] != f["before"]:
            change += " → " + escape(f["after"])
        reason.append(f"""<section>
        <span class="{decision}">{LABELS[decision]}</span> <b>{change}</b>
        <p>{escape(f["reason"])}</p>
        <small>{source} {quote} · {escape(f["explanation"])}</small></section>""")
    images = "".join(_cell(out, p) for p in pictures.values())
    if tags:
        tags.add("notes")
    manual = '<span class="manual">人工修订</span>' if entry["manual"] else ""
    lines = "".join(
        f"<dt>{text}</dt><dd>{escape(entry[key]) or '已并入邻句或留空'}</dd>"
        for key, text in [("source", "原字幕"), ("draft", "初稿"), ("final", "采用")]
    )
    return f"""<article id="line-{entry["id"]}" data-tags="{" ".join(sorted(tags))}" {"" if tags else "hidden"}>
    <header><a href="#line-{entry["id"]}">{_time(entry["start"])} – {_time(entry["end"])}</a>
    <small>原字幕 {entry["id"] + 1}</small>{manual}</header>
    <dl>{lines}</dl>{"".join(reason)}{images}</article>"""


def render(path, report, out):
    c = report["counts"]
    title = escape(report["title"])
    context = report.get("context", {})
    author = escape(context.get("author") or "来源未提供")
    details = escape(context.get("description") or "来源未提供简介。")
    input_info = context.get("manual_inputs", {})
    chapters = "".join(
        f"<li>{_time(c['start'])}　{escape(c['title'])}</li>"
        for c in context.get("chapters", [])[:80]
    )
    provenance = f"""<details>
        <summary>来源资料　·　{escape(context.get("source", "cache"))}　·　{author}　·　{len(context.get("chapters", []))} 个来源章节</summary>
        <p class="description">{details}</p><ol>{chapters}</ol>
        <p>手写备注　{"有" if input_info.get("notes") else "无"}　·　人工改稿 {input_info.get("corrections", 0)} 条　·　讲者映射 {input_info.get("speaker_names", 0)} 个</p>
        <small>以上资料用于辨别专名和上下文。发布人不一定是发言人，来源章节与整理后的目录可能不同。</small>
    </details>"""
    labels = "　".join(
        f"{escape(k)} · {escape(v)}" for k, v in report["speakers"].items()
    )
    if people := report.get("identity"):
        evidence = "".join(
            f"<li>{escape(p['key'])} → {escape(report['speakers'].get(p['key'], '保留编号'))}　{escape(p['reason'])}（原字幕 {', '.join(str(i + 1) for i in p['ids'] if type(i) is int)}）</li>"
            for p in people["profiles"]
        )
        labels += f"</p><details><summary>人物判断依据与局限</summary><ol>{evidence}</ol><p>混剪预告不套用自动姓名。原始声道与语义判断均可能出错。</p></details><p>"
    initial = "notes" if report["changes"] else "all"
    buttons = "".join(
        f'<button data-tag="{tag}" aria-pressed="{str(tag == initial).lower()}">{name}</button>'
        for tag, name in [
            ("notes", "校对记录"),
            ("check", "待核"),
            ("applied", "自动采用"),
            ("confirmed", "初稿已改对"),
            ("manual", "人工修订"),
            ("all", "逐条对照"),
        ]
    )
    entries = sorted(
        report["changes"] + report.get("other_rows", []), key=lambda x: x["id"]
    )
    cards = "".join(_card(entry, out) for entry in entries)
    style = Path(__file__).with_name("review.css").read_text()
    html = f"""<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>字幕校对记录 · {title}</title><style>{style}</style><main>
    <div class="intro"><small>视频转讲义　／　字幕校对记录</small><h1>{title}</h1>
    <p>{report["rows"]} 条原字幕　·　{len(report["batches"])} 批　·　{c["sheets"]} 张图版　·　{report["book_images"]} 张正文截图</p>
    <b>自动采用 {c["applied"]} 项　·　待核 {c["check"]} 项　·　初稿已改对 {c["confirmed"]} 项　·　人工修订 {c["manual_rows"]} 条</b>
    {provenance}
    <p>{labels}</p>
    <small>初稿调整了 {c.get("draft_changed_rows", 0)} 条，包含标点、翻译和合并。下方可按词搜索全部原句与定稿。画面引文由模型辨读，未比对原声。待核项保留初稿，人工修订优先。</small></div>
    <nav>{buttons}<input type="search" aria-label="搜索全部原文和定稿" placeholder="搜索全部原文和定稿"></nav>{cards}<p id="empty" {"hidden" if report["changes"] else ""}>没有匹配的记录。</p>
    <footer>/{report["skill"]}　·　{report["model"]}</footer></main>
    <script>
    const cards=[...document.querySelectorAll("article")], buttons=document.querySelectorAll("button");
    const search=document.querySelector("input");
    function show(tag){{
      const query=search.value.trim().toLowerCase();
      buttons.forEach(b=>b.setAttribute("aria-pressed",b.dataset.tag===tag));
      cards.forEach(c=>c.hidden=(tag!=="all"&&!c.dataset.tags.split(" ").includes(tag))||(query&&!c.textContent.toLowerCase().includes(query)));
      document.getElementById("empty").hidden=cards.some(c=>!c.hidden);
    }}
    buttons.forEach(button=>button.onclick=()=>{{
      show(button.dataset.tag);
      document.querySelector("nav").scrollIntoView();
    }});
    search.oninput=()=>{{show(search.value?"all":"{initial}"); document.querySelector("nav").scrollIntoView();}};
    show("{initial}");
    const target=document.getElementById(location.hash.slice(1));
    if(target?.tagName==="ARTICLE" && target.hidden){{show("all");target.scrollIntoView();}}
    </script></html>"""
    temp = path.with_suffix(".tmp")
    temp.write_text(html)
    temp.replace(path)
