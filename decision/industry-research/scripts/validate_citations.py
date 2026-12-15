"""Validate a v2 study without network access or changes to the study."""

import argparse
import json
import re
import sys
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit

from numbers_check import quantity, quantities, verify_numbers

IDENT = re.compile(r"[A-Za-z0-9_-]+")
MARK = re.compile(r"\{\{c:([A-Za-z0-9_-]+)\}\}")
IMAGE = re.compile(r"!\[([^\]]+)\]\(charts/([A-Za-z0-9_-]+\.png)\)")
SOURCE_TYPES = {"official", "association", "company", "research", "press", "expert",
                "database", "interview", "observation", "method", "glossary"}
KINDS = {"fact": "事实", "inference": "推断", "judgment": "判断"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def nonempty(item, *fields):
    for key in fields:
        require(isinstance(item.get(key), str) and item[key].strip(), f"缺少 {key}")


def read(folder, name):
    text = (folder / name).read_text(encoding="utf-8-sig")
    require(text.strip(), f"{name} 为空")
    return text


def unique_keys(pairs):
    obj = {}
    for key, value in pairs:
        require(key not in obj, f"JSON 重复字段 {key}")
        obj[key] = value
    return obj


def document(folder, name):
    data = json.loads(read(folder, name + ".json"), object_pairs_hook=unique_keys)
    require(isinstance(data, dict), f"{name}.json 应为对象")
    return data


def index(folder, name):
    items = document(folder, name).get(name)
    require(isinstance(items, list) and items, f"缺少 {name} 数组或内容")
    result = {}
    for item in items:
        require(isinstance(item, dict), f"{name} 条目须为对象")
        nonempty(item, "id")
        key = item["id"]
        require(IDENT.fullmatch(key) and key not in result, f"{name} 编号非法或重复 {key}")
        result[key] = item
    return result


def check_ledgers(sources, claims, cutoff):
    for sid, source in sources.items():
        nonempty(source, "title", "publisher", "excerpt", "reliability", "accessed")
        require(source["reliability"] in SOURCE_TYPES, f"{sid} 未知来源类型")
        accessed = date.fromisoformat(source["accessed"])
        available = date.fromisoformat(source.get("available_on", source["accessed"]))
        require(available <= min(cutoff, accessed), f"{sid} 在截止日或查阅日尚不可得")
        if source.get("published"):
            require(date.fromisoformat(source["published"]) <= available, f"{sid} 发布日晚于可得日")
        if source.get("url"):
            url = urlsplit(source["url"])
            require(url.scheme in {"http", "https"} and url.hostname, f"{sid} URL 无效")
        else:
            nonempty(source, "obtained")

    calculated = {}
    for cid, claim in claims.items():
        nonempty(claim, "kind", "text")
        require(claim["kind"] in KINDS, f"{cid} 未知论断类型")
        if claim["kind"] == "judgment":
            nonempty(claim, "challenge")
        ids = claim.get("source_ids")
        require(isinstance(ids, list) and ids and all(s in sources for s in ids),
                f"{cid} 未引用有效来源")
        require(len(set(ids)) == len(ids), f"{cid} 重复引用来源")
        selected = {s: sources[s] for s in ids}
        require(any(s["reliability"] not in {"glossary", "method"} for s in selected.values()),
                f"{cid} 缺业务证据")
        basis = claim.get("basis_ids", [])
        require(isinstance(basis, list) and all(k in calculated for k in basis),
                f"{cid} 只能引用前序已复算结果")
        if basis:
            require(claim["kind"] != "fact", f"{cid} 复算结果不能当原始事实")
            for k in basis:
                require(set(claims[k]["source_ids"]) <= set(ids), f"{cid} 未保留 {k} 的来源")
        try:
            verify_numbers(claim, selected, {k: calculated[k] for k in basis})
            if "calculation" in claim:
                calculated[cid] = quantity(claim["calculation"]["result"])
        except (ValueError, ArithmeticError, SyntaxError) as exc:
            raise ValueError(f"{cid} {exc}") from exc


def check_report(report, claims):
    cited, images = set(), {}
    lines = report.splitlines()
    divider = re.compile(r"\|(?:\s*:?-{3,}:?\s*\|)+")
    for i, raw in enumerate(lines):
        line = raw.strip()
        label = f"report.md 第 {i + 1} 行"
        if not line:
            continue
        table = line.startswith("|") and line.endswith("|")
        if table and divider.fullmatch(line):
            continue
        header = table and i + 1 < len(lines) and divider.fullmatch(lines[i + 1].strip())
        if re.match(r"^#{1,6}\s", line) or header:
            require("{{" not in line and not re.search(r"\d\s*(?:%|％|万|亿|元|倍)", line),
                    f"{label} 数据移到有证据的正文")
            continue
        image = IMAGE.fullmatch(line)
        if image:
            require(image[2] not in images, f"{label} 重复引用图文件")
            images[image[2]] = image[1]
            continue
        body = line.strip("|").strip() if table else line.removeprefix("- ").strip()
        markers = list(MARK.finditer(body))
        require(len(markers) == 1 and markers[0].end() == len(body) and body.count("{{") == 1,
                f"{label} 应以一个论断标记结尾")
        marker = markers[0]
        cid = marker[1]
        require(cid in claims, f"{label} 未知论断 {cid}")
        require(body[:marker.start()].strip() == claims[cid]["text"],
                f"{label} 与 {cid} 文本不一致")
        require("![" not in body, f"{label} 图表必须单独成行")
        cited.add(cid)
    require(cited, "缺少可核对的正文")
    return cited, images


def check_charts(folder, images, claims, cited):
    if not images and not (folder / "charts.json").exists():
        return []
    charts = document(folder, "charts").get("charts")
    require(isinstance(charts, list), "缺少 charts 数组")
    remaining = images.copy()
    for chart in charts:
        nonempty(chart, "file", "title")
        name = chart["file"]
        require(remaining.pop(name, None) == chart["title"], f"{name} 重复或正文图名不匹配")
        kind = chart.get("type", "bar")
        require(kind in ("bar", "flow"), f"{name} 未知图表类型")
        if kind == "flow":
            nodes = chart.get("nodes")
            require(isinstance(nodes, list) and 2 <= len(nodes) <= 5, f"{name} 需要二至五个节点")
            for node in nodes:
                nonempty(node, "label", "claim_id")
                cid = node["claim_id"]
                require(cid in cited, f"{name} 节点未引用正文论断")
                for key in ("label", "detail"):
                    if key in node:
                        nonempty(node, key)
                        require(node[key] in claims[cid]["text"] and "\n" not in node[key],
                                f"{name} 节点文字与 {cid} 不一致")
            continue
        nonempty(chart, "unit")
        points = chart.get("points")
        require(isinstance(points, list) and points, f"{name} 缺少数据点")
        labels = set()
        for point in points:
            nonempty(point, "x", "value", "claim_id")
            cid = point["claim_id"]
            require(cid in cited and point["x"] not in labels, f"{name} 未引用的论断或重复标签")
            labels.add(point["x"])
            claim = claims[cid]
            require(quantities(point["x"]) <= quantities(claim["text"]),
                    f"{name} 标签数值与 {cid} 不一致")
            pair = quantity(point["value"])
            require(pair[1] == chart["unit"], f"{name} 单位不一致")
            valid = (claim["kind"] == "fact" and pair in quantities(claim["text"])) or (
                "calculation" in claim and pair == quantity(claim["calculation"]["result"]))
            require(valid, f"{name} 与 {cid} 数据不一致")
    require(not remaining, f"未定义图表 {list(remaining)}")
    return charts


def check_layout(brief, report, images):
    # Preserve earlier briefs that explicitly requested a memo.
    deep = brief["depth"] in ("深度", "深度研究", "deep")
    memo = brief.get("style") in ("备忘录", "决策备忘录")
    layout = brief.setdefault("layout", "report" if deep and not memo else "compact")
    require(layout in ("compact", "report"), "layout 应为 compact 或 report")
    if layout != "report":
        return
    brief.setdefault("formats", ["markdown", "html", "pdf"])
    sections = re.split(r"(?m)^## +\S.*$", report)
    require(report.lstrip().startswith("# ") and len(re.findall(r"(?m)^# +\S.*$", report)) == 1
            and len(sections) >= 4 and all(MARK.search(part) for part in sections[1:]),
            "完整报告需有一个总标题和至少三个含论证的二级章节")
    if not images:
        nonempty(brief, "visuals_omitted_reason")


def validate(folder):
    brief = document(folder, "brief")
    nonempty(brief, "question", "decision", "geography", "horizon", "as_of", "depth")
    formats = brief.get("formats", ["markdown"])
    require(isinstance(formats, list) and set(formats) <= {"markdown", "html", "pdf", "mp4"},
            "formats 只支持 markdown/html/pdf/mp4")
    read(folder, "plan.md")
    read(folder, "notes/search-log.md")
    sources = index(folder, "sources")
    claims = index(folder, "claims")
    check_ledgers(sources, claims, date.fromisoformat(brief["as_of"]))
    report = read(folder, "report.md")
    cited, images = check_report(report, claims)
    check_layout(brief, report, images)
    for file, title in brief.get("companions", {}).items():
        require(re.fullmatch(r"[A-Za-z0-9_-]+\.html", file) and file.lower() != "index.html"
                and isinstance(title, str) and title.strip() and (folder / "out" / file).is_file(),
                f"需提供有效配套网页 out/{file} 及名称")
    for cid in cited:
        require(set(claims[cid].get("basis_ids", [])) <= cited, f"{cid} 前序计算未列入正文")
    charts = check_charts(folder, images, claims, cited)
    if "mp4" in formats:
        video = brief.get("video_claims")
        require(isinstance(video, list) and video and all(c in cited for c in video),
                "video_claims 需选择正文已有论断")
    return brief, sources, {k: c for k, c in claims.items() if k in cited}, report, charts


def cli(run):
    if sys.platform == "win32":
        for stream in (sys.stdout, sys.stderr):
            if not stream.isatty() and hasattr(stream, "reconfigure"):
                stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("study", type=Path)
    try:
        folder = parser.parse_args().study.resolve()
        data = validate(folder)
        print(f"底稿校验通过。已引用 {len(data[2])} 条论断，仍需人工复核原文语义与统计口径。")
        if run:
            run(folder, *data)
    except (ValueError, OSError, TypeError, KeyError, AttributeError, ImportError, RuntimeError) as exc:
        parser.exit(1, f"失败，{exc}\n")


if __name__ == "__main__":
    cli(None)
