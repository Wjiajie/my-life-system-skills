"""Render report.md plus the citation ledger into one HTML file."""

from __future__ import annotations

import base64
import html
import re

from validate_citations import KINDS, MARK


CSS = """
:root {
  --paper: #f4f0e6;
  --ink: #1c1915;
  --muted: #5e574e;
  --rule: #d9d0c1;
  --card: #fffdf8;
  --accent: #8c2f2f;
  --fact: #1e4d3a;
  --inference: #6a4b12;
  --judgment: #6d2a3c;
}
* { box-sizing: border-box; }
html { background: var(--paper); color: var(--ink); }
body {
  margin: 0 auto;
  max-width: 760px;
  padding: 48px 24px 96px;
  font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif;
  font-size: 17px;
  line-height: 1.7;
}
.mast {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  border-top: 3px solid var(--ink);
  padding-top: 10px;
  color: var(--muted);
  font-size: 12px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}
h1, h2, h3 {
  font-family: "Iowan Old Style", "Palatino Linotype", "Songti SC", "Noto Serif SC", "Source Han Serif SC", PMingLiU, serif;
  font-weight: 600;
  line-height: 1.25;
}
h1 { font-size: 40px; margin: 18px 0 8px; }
h2 { font-size: 26px; margin: 40px 0 12px; }
h3 { font-size: 20px; margin: 28px 0 8px; }
p { margin: 0 0 12px; }
ul, ol { margin: 0 0 12px; padding-left: 1.2em; }
li { margin: 4px 0; }
table { width: 100%; border-collapse: collapse; margin: 12px 0 20px; font-size: 15px; }
th, td { border-bottom: 1px solid var(--rule); text-align: left; vertical-align: top; padding: 8px 6px; }
a { color: var(--accent); text-decoration-thickness: 1px; }
.cite {
  font-size: 11px;
  margin-left: 2px;
  text-decoration: none;
  color: var(--accent);
}
.sources { margin-top: 48px; }
body { overflow-wrap: anywhere; }
figure, tr { break-inside: avoid; }
h1, h2, h3 { break-after: avoid; }
.source {
  background: var(--card);
  border: 1px solid var(--rule);
  padding: 12px 14px;
  margin: 10px 0;
}
.source h3 { margin: 0 0 4px; font-size: 16px; }
.meta { color: var(--muted); font-size: 13px; }
.excerpt { margin: 8px 0 0; }
.kind-fact { color: var(--fact); }
.kind-inference { color: var(--inference); }
.kind-judgment { color: var(--judgment); }
figure { margin: 16px 0 22px; }
figure img { width: 100%; height: auto; background: #fffdf8; }
figcaption { color: var(--muted); font-size: 13px; margin-top: 6px; }
@media print {
  body { max-width: none; padding: 0; }
  a { color: inherit; }
  .source { break-inside: avoid; }
}
"""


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
        pieces.append(f'<small class="cite kind-{kind}">{KINDS[kind]} {cid}</small>')
        for sid in claim["source_ids"]:
            pieces.append(f'<a class="cite" href="#src-{sid}">[{sid}]</a>')
        cursor = match.end()
    pieces.append(esc(text[cursor:]))
    rendered = "".join(pieces)
    rendered = re.sub(r"\*\*(.+?)\*\*", lambda m: f"<strong>{m.group(1)}</strong>", rendered)
    return rendered


def markdown_to_html(report, claims, directory):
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
            out.append("<table><thead><tr>" + "".join(f"<th>{inline(cell, claims)}</th>" for cell in head) + "</tr></thead><tbody>")
            for row in body:
                out.append("<tr>" + "".join(f"<td>{inline(cell, claims)}</td>" for cell in row) + "</tr>")
            out.append("</tbody></table>")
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
                out.append(
                    f'<figure><img src="data:image/png;base64,{data}" alt="{esc(alt)}"><figcaption>{esc(alt)}</figcaption></figure>'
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
    blocks = ['<section class="sources"><h2>资料来源</h2>']
    for source in sources:
        sid = esc(str(source.get("id", "")))
        title = esc(str(source.get("title", "")))
        excerpt = esc(str(source.get("excerpt", "")))
        url = str(source.get("url", "")).strip()
        link = f'<div><a href="{esc(url)}">{esc(url)}</a></div>' if url else ""
        obtained = esc(str(source.get("obtained", "")))
        obtained_html = f"<div class=\"meta\">取得方式：{obtained}</div>" if obtained else ""
        blocks.append(
            f'<article class="source" id="src-{sid}"><h3>{sid} {title}</h3>'
            f'<div class="meta">{esc(source_meta(source))}</div>'
            f"{link}{obtained_html}<p class=\"excerpt\">{excerpt}</p></article>"
        )
    blocks.append("</section>")
    return "\n".join(blocks)


def render(out, brief, sources, claims, report, notes):
    body = markdown_to_html(report, claims, out)
    evidence = "<h2>核对记录</h2>" if notes else ""
    evidence += "".join(f"<p>{esc(line)}</p>" for line in notes)
    page = f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(brief['question'])}</title><style>{CSS}</style></head>
<body><div class="mast"><span>行业研究 · {esc(brief['decision'])}</span>
<span>{esc(brief['geography'])} · {esc(brief['as_of'])}</span></div>
{body}
{evidence}
{sources_html(sources)}
</body></html>"""
    path = out / "index.html"
    path.write_text(page, encoding="utf-8")
    return path
