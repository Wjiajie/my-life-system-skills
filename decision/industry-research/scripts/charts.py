"""Offline chart assets shared by Markdown, HTML and print."""

from numbers_check import quantity

INK, JADE, CLAY = "#103446", "#087b74", "#bf542f"


def flow(ax, nodes):
    from matplotlib.patches import FancyBboxPatch

    ax.set(xlim=(0, len(nodes)), ylim=(0, 1))
    ax.set_axis_off()
    for i, node in enumerate(nodes):
        end = i == len(nodes) - 1
        ax.add_patch(FancyBboxPatch(
            (i + .065, .06), .87, .88, boxstyle="round,pad=0.005,rounding_size=0.045",
            ec="none", fc=INK if end else "#e1f1ee"))
        if not end:
            ax.annotate("", (i + 1.07, .5), (i + .93, .5),
                        arrowprops=dict(arrowstyle="-|>", color=JADE, lw=1.6))
        center = .64 if "detail" in node else .5
        for key, y, size in (("label", center, 14), ("detail", .34, 12)):
            if key not in node:
                continue
            color = ("white" if end else INK) if key == "label" else ("#b2e8de" if end else JADE)
            text = ax.text(i + .5, y, node[key], color=color, ha="center", va="center",
                           size=size, weight="bold" if key == "label" else "normal")
            if text.get_window_extent().width > .83 * ax.bbox.width / len(nodes):
                raise ValueError(f"流程图文字过长，请缩短 {node[key]}")


def bars(ax, points):
    values = [float(quantity(p["value"])[0]) for p in points]
    labels = [p["x"] for p in points]
    colors = [JADE if v >= 0 else CLAY for v in values]
    rects = ax.barh(range(len(values)), values, height=.54, color=colors)
    ax.set_yticks(range(len(values)), labels, fontsize=11, color=INK)
    ax.invert_yaxis()
    ax.margins(x=.21, y=.10)
    ax.axvline(0, color=INK, linewidth=.8)
    ax.bar_label(rects, labels=[p["value"] for p in points], padding=6,
                 color=INK, size=12, weight="bold")
    ax.tick_params(left=False, bottom=False, labelbottom=False)
    for spine in ax.spines.values():
        spine.set_visible(False)


def draw_charts(out, charts):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    target = out / "charts"
    target.mkdir(exist_ok=True)
    fonts = ["Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "DejaVu Sans"]
    with plt.rc_context({"font.sans-serif": fonts, "axes.unicode_minus": False}):
        for chart in charts:
            diagram = chart.get("type") == "flow"
            height = 1.35 if diagram else max(1.2, .5 * len(chart["points"]) + .35)
            fig, ax = plt.subplots(figsize=(9.6, height), dpi=180)
            try:
                if diagram:
                    fig.subplots_adjust(left=0, right=1, top=1, bottom=0)
                    flow(ax, chart["nodes"])
                else:
                    bars(ax, chart["points"])
                    fig.tight_layout(pad=.25)
                fig.savefig(target / chart["file"], bbox_inches="tight", pad_inches=.06)
            finally:
                plt.close(fig)
