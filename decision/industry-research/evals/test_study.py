"""Run from the skill directory with python -B -m unittest discover -s evals."""

import json
import importlib.util
import re
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from numbers_check import evaluate
from publish import publish
from validate_citations import validate


class StudyTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        (self.folder / "notes").mkdir()
        self.write("plan.md", "先查能否证明续签")
        self.write("notes/search-log.md", "只核对提供的两份合成材料")
        doc = (ROOT / "references/evidence.md").read_text(encoding="utf-8")
        examples = re.findall(r"```(?:json|markdown)\n(.*?)\n```", doc, re.S)
        self.brief, self.sources, self.claims, self.report, self.charts = examples
        self.brief = json.loads(self.brief)
        self.sources = json.loads(self.sources)
        self.claims = json.loads(self.claims)
        self.calc = self.claims["claims"][1]["calculation"]

    def write(self, name, text):
        (self.folder / name).write_text(text, encoding="utf-8")

    def check(self):
        for name in ("brief", "sources", "claims"):
            self.write(name + ".json", json.dumps(getattr(self, name)))
        self.write("report.md", self.report)
        return validate(self.folder)

    def test_published_example(self):
        self.brief["formats"].append("html")
        self.sources["sources"][0]["available_on"] = "2025-12-28"
        publish(self.folder, *self.check())
        for file in ("report.md", "index.html"):
            text = (self.folder / "out" / file).read_text(encoding="utf-8")
            self.assertNotIn("{{c:", text)
            self.assertIn("#src-s1", text)
            self.assertIn("#src-s2", text)
            self.assertIn("revenue / accounts", text)
            self.assertIn("可得于 2025-12-28", text)

    def test_numeric_tampering(self):
        self.report = self.report.replace("12万元", "9999万元")
        with self.assertRaisesRegex(ValueError, "文本不一致"):
            self.check()

    def test_swapped_valid_id(self):
        self.report = self.report.replace("{{c:c2}}", "{{c:c1}}")
        with self.assertRaisesRegex(ValueError, "文本不一致"):
            self.check()

    def test_unbound_prose(self):
        self.report += "\n\n全部客户已续签。"
        with self.assertRaisesRegex(ValueError, "标记"):
            self.check()

    def test_bad_source(self):
        self.claims["claims"][0]["source_ids"] = ["unknown"]
        with self.assertRaisesRegex(ValueError, "有效来源"):
            self.check()

    def test_duplicate_id(self):
        self.sources["sources"].append(self.sources["sources"][0])
        with self.assertRaisesRegex(ValueError, "重复"):
            self.check()

    def test_source_unit_mismatch(self):
        self.sources["sources"][0]["excerpt"] = "收入120元，服务10家。"
        with self.assertRaisesRegex(ValueError, "摘录"):
            self.check()

    def test_future_data(self):
        source = self.sources["sources"][0]
        source["accessed"] = "2026-01-15"
        with self.assertRaisesRegex(ValueError, "截止日"):
            self.check()
        source["available_on"] = "2025-12-30"
        self.check()

    def test_formula_tampering(self):
        self.calc["expression"] = "revenue + accounts"
        with self.assertRaisesRegex(ValueError, "复算"):
            self.check()

    def test_input_bound_to_specific_source(self):
        self.claims["claims"][1]["source_ids"].append("s2")
        self.calc["inputs"]["accounts"]["source_id"] = "s2"
        with self.assertRaisesRegex(ValueError, "指定摘录"):
            self.check()

    def test_restricted_arithmetic(self):
        for expression in ("x ** x", "abs(x)", "x.real", "x + 1"):
            with self.subTest(expression=expression), self.assertRaises(ValueError):
                evaluate(expression, {"x": 4})

    def test_zero_denominator(self):
        self.calc["expression"] = "revenue / (accounts - accounts)"
        with self.assertRaisesRegex(ValueError, "c2"):
            self.check()

    def test_reuse_calculated_result(self):
        new = {"id": "c4", "kind": "inference", "source_ids": ["s1"],
               "basis_ids": ["c2"], "text": "半数情景下户均6万元。",
               "calculation": {"expression": "avg / divisor", "result": "6万元",
                               "inputs": {"avg": {"value": "12万元", "claim_id": "c2"},
                                          "divisor": {"value": "2", "assumption": "压力情景折半"}}}}
        self.claims["claims"].append(new)
        self.report += "\n\n半数情景下户均6万元。{{c:c4}}"
        self.check()
        new["calculation"]["inputs"]["avg"]["value"] = "13万元"
        with self.assertRaisesRegex(ValueError, "前序结果"):
            self.check()

    def test_unsupported_ledger_change(self):
        self.claims["claims"][0]["text"] = "试点收入9999万元。"
        self.report = self.report.replace("120万元", "9999万元")
        with self.assertRaisesRegex(ValueError, "找不到对应摘录"):
            self.check()

    def test_chart_drift(self):
        self.report += "\n\n![试点收入](charts/sales.png)"
        self.write("charts.json", self.charts)
        self.check()
        self.write("charts.json", self.charts.replace("120万元", "121万元"))
        with self.assertRaisesRegex(ValueError, "数据不一致"):
            self.check()

    def test_unsupported_claim_in_video(self):
        self.brief.update(formats=["mp4"], video_claims=["not-in-report"])
        with self.assertRaisesRegex(ValueError, "video_claims"):
            self.check()

    def use_report(self):
        self.brief.update(depth="深度", style="研究报告")
        self.brief.pop("formats")
        self.report = self.report.replace("按服务客户", "## 单位测算\n\n按服务客户")

    def test_deep_report_defaults_and_text_only(self):
        self.use_report()
        with self.assertRaisesRegex(ValueError, "visuals_omitted_reason"):
            self.check()
        self.brief["visuals_omitted_reason"] = "用户只要文字"
        brief, *_ = self.check()
        self.assertEqual(brief["formats"], ["markdown", "html", "pdf"])
        self.report = self.report.replace("## 单位测算", "")
        with self.assertRaisesRegex(ValueError, "二级章节"):
            self.check()
        self.brief["layout"] = "compact"
        self.check()

    def test_flow_node_binding(self):
        self.use_report()
        self.report += "\n\n![核算过程](charts/process.png)"
        chart = dict(file="process.png", type="flow", title="核算过程",
                     nodes=[dict(label="试点收入", claim_id="c1"),
                            dict(label="户均", detail="按服务客户计算", claim_id="c2")])
        self.write("charts.json", json.dumps({"charts": [chart]}))
        self.check()
        for key, value in [("claim_id", "unknown"), ("detail", "已经续签")]:
            with self.subTest(key=key):
                changed = dict(chart, nodes=[chart["nodes"][0], dict(chart["nodes"][1], **{key: value})])
                self.write("charts.json", json.dumps({"charts": [changed]}))
                with self.assertRaisesRegex(ValueError, "节点"):
                    self.check()

    def test_chart_label_drift(self):
        self.report += "\n\n![试点收入](charts/sales.png)"
        self.write("charts.json", self.charts.replace("甲区", "甲区99%"))
        with self.assertRaisesRegex(ValueError, "标签数值"):
            self.check()

    @unittest.skipUnless(importlib.util.find_spec("matplotlib"), "绘图需要 matplotlib")
    def test_report_embeds_both_visuals(self):
        self.use_report()
        self.brief.update(formats=["html"])
        charts = json.loads(self.charts)
        charts["charts"].append(dict(type="flow", title="核算过程", file="flow.png",
                                     nodes=[dict(label="试点收入", claim_id="c1"),
                                            dict(label="户均", claim_id="c2")]))
        self.write("charts.json", json.dumps(charts))
        self.report += "\n\n![试点收入](charts/sales.png)\n\n![核算过程](charts/flow.png)"
        publish(self.folder, *self.check())
        page = (self.folder / "out/index.html").read_text(encoding="utf-8")
        self.assertEqual(page.count("data:image/png;base64,"), 2)
        self.assertIn('alt="试点收入 → 户均"', page)
        self.assertIn("甲区 120万元", page)

    def test_report_navigation(self):
        self.use_report()
        self.brief.update(formats=["html"], visuals_omitted_reason="纯文字")
        publish(self.folder, *self.check())
        page = (self.folder / "out/index.html").read_text(encoding="utf-8")
        self.assertIn('href="#ch3"', page)
        self.assertIn('id="note-c2"', page)
        for fragment in re.findall('href="#([^"]+)"', page):
            self.assertIn(f'id="{fragment}"', page)
