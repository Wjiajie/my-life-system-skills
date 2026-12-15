"""Render report.md plus the citation ledger into one HTML file."""

from __future__ import annotations

import base64
import html
import re
from pathlib import Path

from validate_citations import KINDS, MARK

CSS = Path(__file__).with_name("report.css").read_text(encoding="utf-8")


def esc(text: str) -> str:
    return html.escape(text, quote=True)


def inline(text: str, claims: dict) -> str:
    # Citations first so HTML we insert is not escaped later.
    pieces: list[str] = []
    cursor = 0
    for match in MARK.finditer(text):
        pieces.append(esc(text[cursor:match.start()]))
        cid = match.group(1)
        claim = claims[cid]
        kind = claim["kind"]
        tag = f'{KINDS[kind]} {cid}'
        if kind != "fact" and ("calculation" in claim or "challenge" in claim):
            tag = f'<a href="#note-{cid}">{tag}</a>'
        pieces.append(f'<small class="cite kind-{kind}">{tag}</small>')
        for sid in claim["source_ids"]:
            pieces.append(f'<a class="cite" href="#src-{sid}">[{sid}]</a>')
        cursor = match.end()
    pieces.append(esc(text[cursor:]))
    rendered = "".join(pieces)
    rendered = re.sub(r"\*\*(.+?)\*\*", lambda m: f"<strong>{m.group(1)}</strong>", rendered)
    return rendered


def markdown_to_html(report, claims, directory, charts):
    lines = [line.strip() for line in report.splitlines()]
    out: list[str] = []
    i = 0
    while i < len(lines):
        line = lines[i]
        if line.startswith("|") and i + 1 < len(lines) and re.match(r"^\|\s*:?-+", lines[i + 1]):
            rows = []
            while i < len(lines) and lines[i].startswith("|"):
                rows.append([cell.strip() for cell in lines[i].strip().strip("|").split("|")])
                i += 1
            head, body = rows[0], rows[2:]
            out.append('<div class="matrix"><table><thead><tr>' + "".join(f"<th>{inline(cell, claims)}</th>" for cell in head) + "</tr></thead><tbody>")
            for row in body:
                out.append("<tr>" + "".join(f"<td>{inline(cell, claims)}</td>" for cell in row) + "</tr>")
            out.append("</tbody></table></div>")
            continue
        if line.startswith("### "):
            out.append(f"<h3>{inline(line[4:], claims)}</h3>")
        elif line.startswith("## "):
            out.append(f"<h2>{inline(line[3:], claims)}</h2>")
        elif line.startswith("# "):
            out.append(f"<h1>{inline(line[2:], claims)}</h1>")
        elif line.startswith("!["):
            image = re.match(r"!\[([^\]]*)\]\(([^)]+)\)", line.strip())
            if image:
                alt, src = image.group(1), image.group(2)
                data = base64.b64encode((directory / src).read_bytes()).decode("ascii")
                chart = charts[src]
                items = chart["nodes"] if chart.get("type") == "flow" else chart["points"]
                ids = dict.fromkeys(item["claim_id"] for item in items)
                if all("calculation" in claims[cid] for cid in ids):
                    links = "".join(f'<a class="cite" href="#note-{cid}">[算式 {i}]</a>'
                                    for i, cid in enumerate(ids, 1))
                else:
                    refs = dict.fromkeys(sid for cid in ids for sid in claims[cid]["source_ids"])
                    links = "".join(f'<a class="cite" href="#src-{sid}">[{sid}]</a>' for sid in refs)
                if chart.get("type") == "flow":
                    description = " → ".join(
                        " ".join(filter(None, (item["label"], item.get("detail")))) for item in items)
                else:
                    description = "，".join(f'{item["x"]} {item["value"]}' for item in items)
                out.append(
                    f'<figure><figcaption>{esc(alt)} {links}</figcaption>'
                    f'<img src="data:image/png;base64,{data}" alt="{esc(description)}"></figure>'
                )
            else:
                out.append(f"<p>{inline(line, claims)}</p>")
        elif line.startswith("- "):
            out.append("<ul>")
            while i < len(lines) and lines[i].startswith("- "):
                out.append(f"<li>{inline(lines[i][2:], claims)}</li>")
                i += 1
            out.append("</ul>")
            continue
        elif line.strip() == "":
            pass
        else:
            out.append(f"<p>{inline(line, claims)}</p>")
            i += 1
            continue
        i += 1
    return "\n".join(out)


def source_meta(source):
    fields = [source["publisher"]]
    for key, label in (("published", "发布"), ("available_on", "可得"), ("accessed", "查阅")):
        if source.get(key):
            fields.append(f"{label}于 {source[key]}")
    fields.append(source["reliability"])
    return " · ".join(fields)


def sources_html(sources: list[dict]) -> str:
    blocks = ['<section class="sources" id="sources"><h2>资料来源</h2>']
    for source in sources:
        sid = esc(str(source.get("id", "")))
        title = esc(str(source.get("title", "")))
        excerpt = esc(str(source.get("excerpt", "")))
        url = str(source.get("url", "")).strip()
        if url:
            title = f'<a href="{esc(url)}">{title} ↗</a>'
        obtained = esc(str(source.get("obtained", "")))
        obtained_html = f"<div class=\"meta\">取得方式：{obtained}</div>" if obtained else ""
        blocks.append(
            f'<article class="source" id="src-{sid}"><h3>{sid} {title}</h3>'
            f'<div class="meta">{esc(source_meta(source))}</div>'
            f"{obtained_html}<p class=\"excerpt\">{excerpt}</p></article>"
        )
    blocks.append("</section>")
    return "\n".join(blocks)


def chapters(body, notes, companions):
    parts = re.split(r"<h2>(.*?)</h2>", body)
    contents, sections = [], []
    for n, (title, content) in enumerate(zip(parts[1::2], parts[2::2]), 1):
        contents.append(f'<a href="#ch{n}"><b>{n:02}</b>{title}</a>')
        sections.append(f'<section id="ch{n}"><h2><b>{n:02}</b>{title}</h2>{content}</section>')
    if notes:
        contents.append('<a href="#notes"><b>A</b>计算与反证</a>')
    contents.append('<a href="#sources"><b>B</b>资料来源</a>')
    links = []
    for file, title in companions.items():
        links.append(f'<a href="{esc(file)}">{esc(title)} ↗</a>')
    tools = '<aside>' + ''.join(links) + '</aside>' if links else ''
    nav = '<nav aria-label="目录"><h3>阅读导航</h3><div>' + ''.join(contents) + '</div></nav>'
    return parts[0] + sections[0] + nav + tools + ''.join(sections[1:])


def render(out, brief, sources, claims, report, notes, charts):
    body = markdown_to_html(report, claims, out, {"charts/" + c["file"]: c for c in charts})
    layout = brief.get("layout", "compact")
    if layout == "report":
        body = chapters(body, notes, brief.get("companions", {}))
    evidence = ""
    if notes:
        grouped = {}
        for line in notes:
            cid, _, detail = line.partition("　")
            grouped.setdefault(cid, []).append(esc(detail))
        evidence = '<section id="notes"><h2>计算与反证</h2>'
        for cid, items in grouped.items():
            evidence += f'<p id="note-{esc(cid)}"><b>{esc(cid)}</b>{"<br>".join(items)}</p>'
        evidence += "</section>"
    page = f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(brief['question'])}</title><style>{CSS}</style></head>
<body class="{layout}"><div class="mast" id="top"><span>行业研究　/　{esc(brief['decision'])}</span>
<span>{esc(brief['geography'])} · 截至 {esc(brief['as_of'])}</span></div>
{body}
{evidence}
{sources_html(sources)}
<a class="top" href="#top">↑ 顶部</a>
</body></html>"""
    path = out / "index.html"
    path.write_text(page, encoding="utf-8")
    return path
