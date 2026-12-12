"""Build verified study outputs in the study's out/ directory."""

import html
import shutil
import subprocess
import tempfile
from pathlib import Path

from numbers_check import quantity
from render_html import render, source_meta
from validate_citations import KINDS, MARK, cli, require


def notes_for(claims):
    for cid, claim in claims.items():
        if claim.get("basis_ids"):
            yield f"{cid}　依据计算　{', '.join(claim['basis_ids'])}"
        if "calculation" in claim:
            calc = claim["calculation"]
            args = "，".join(
                f"{key} = {v['value']}（{v.get('source_id') or v.get('claim_id') or v['assumption']}）"
                for key, v in calc["inputs"].items()
            )
            yield f"{cid}　{calc['expression']} ≈ {calc['result']}。{args}"
        if "challenge" in claim:
            yield f"{cid}　反证与修订条件　{claim['challenge']}"


def markdown(brief, sources, claims, report, notes):
    def link(match):
        cid = match[1]
        c = claims[cid]
        refs = " ".join(f"[{sid}](#src-{sid})" for sid in c["source_ids"])
        return f" 〔{KINDS[c['kind']]} {cid} · {refs}〕"

    sections = [f"{brief['decision']} · {brief['geography']} · 截至 {brief['as_of']}",
                MARK.sub(link, report).strip()]
    if notes:
        sections += ["## 核对记录", *notes]
    sections.append("## 资料来源")
    for s in sources:
        location = " · ".join(filter(None, [f"<{s['url']}>" if s.get("url") else "",
                                           s.get("obtained", "")]))
        sections.append(f'<a id="src-{s["id"]}"></a>\n\n'
                        f"**{s['id']} · {s['title']}**　{source_meta(s)}\n\n{location}\n\n> "
                        + html.escape(s["excerpt"]).replace("\n", "\n> "))
    return "\n\n".join(sections) + "\n"


def draw_charts(out, charts):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    plt.rcParams["font.sans-serif"] = ["Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "DejaVu Sans"]
    plt.rcParams["axes.unicode_minus"] = False
    target = out / "charts"
    target.mkdir(exist_ok=True)
    for chart in charts:
        points = chart["points"]
        fig, ax = plt.subplots(figsize=(9, max(3, 1.6 + 0.52 * len(points))), dpi=140)
        labels = [f"{p['x']} [{p['claim_id']}]" for p in points]
        values = [float(quantity(p["value"])[0]) for p in points]
        bars = ax.barh(labels, values, color="#20685d", height=0.56)
        ax.invert_yaxis()
        ax.margins(x=0.2)
        ax.bar_label(bars, labels=[p["value"] for p in points], padding=5)
        ax.set_title(chart["title"], pad=16)
        ax.set_xlabel(chart["unit"])
        ax.spines[["top", "right"]].set_visible(False)
        fig.tight_layout()
        fig.savefig(target / chart["file"], bbox_inches="tight")
        plt.close(fig)


def video(page, out, selected, claims):
    encoder = shutil.which("ffmpeg")
    if not encoder:
        raise RuntimeError("MP4 需要 PATH 中的 ffmpeg")
    page.set_viewport_size({"width": 1920, "height": 1080})
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        for i, cid in enumerate(selected):
            c = claims[cid]
            text = html.escape(c["text"])
            refs = " · ".join(c["source_ids"])
            page.set_content(f"""<!doctype html><meta charset="utf-8">
            <style>body{{margin:0;background:#102b2b;color:#fff9ec;font:56px/1.55
            "Microsoft YaHei",sans-serif;display:grid;align-content:center;height:100vh}}
            main{{margin:0 140px;overflow-wrap:anywhere}}small{{color:#bde8cd;font-size:30px}}
            p{{margin:32px 0}}</style>
            <main><small>行业研究　/　{KINDS[c['kind']]}　{cid}</small>
            <p>{text}</p><small>来源　{refs}　 · 　详见配套报告</small></main>""")
            require(page.locator("main").bounding_box()["height"] < 980,
                    f"{cid} 太长，请改选更短的视频论断")
            page.screenshot(path=str(Path(tmp) / f"{i:04}.png"))
        result = subprocess.run(
            [encoder, "-v", "error", "-framerate", "1/7", "-i", str(Path(tmp) / "%04d.png"),
             "-c:v", "libx264", "-r", "24", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
             str(Path(tmp) / "report.mp4")], check=False)
        if result.returncode:
            raise RuntimeError("ffmpeg 导出失败")
        (Path(tmp) / "report.mp4").replace(out / "report.mp4")
        print(out / "report.mp4")


def media(out, path, brief, claims):
    from playwright.sync_api import Error, sync_playwright

    with sync_playwright() as p:
        for channel in (None, "msedge", "chrome"):
            try:
                browser = p.chromium.launch(channel=channel)
                break
            except Error:
                continue
        else:
            raise RuntimeError("缺可启动的浏览器。运行 python -m playwright install chromium")
        try:
            page = browser.new_page()
            if "pdf" in brief["formats"]:
                page.goto(path.as_uri(), wait_until="load")
                page.pdf(path=str(out / "report.pdf"), format="A4", print_background=True,
                         margin=dict(top="16mm", bottom="16mm", left="14mm", right="14mm"))
                print(out / "report.pdf")
            if "mp4" in brief["formats"]:
                video(page, out, brief["video_claims"], claims)
        finally:
            browser.close()


def publish(folder, brief, sources, claims, report, charts):
    out = folder / "out"
    out.mkdir(exist_ok=True)
    if charts:
        draw_charts(out, charts)
    notes = list(notes_for(claims))
    used = {s for c in claims.values() for s in c["source_ids"]}
    entries = [s for k, s in sources.items() if k in used]
    md = out / "report.md"
    md.write_text(markdown(brief, entries, claims, report, notes), encoding="utf-8")
    print(md)
    formats = set(brief.get("formats", []))
    path = None
    if {"html", "pdf"} & formats:
        path = render(out, brief, entries, claims, report, notes)
        print(path)
    if {"pdf", "mp4"} & formats:
        media(out, path, brief, claims)


if __name__ == "__main__":
    cli(publish)
