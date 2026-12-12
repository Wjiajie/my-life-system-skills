"""Compare quoted quantities and replay a small, non-executable arithmetic language."""

import ast
import operator
import re
from decimal import Decimal, ROUND_HALF_UP, localcontext

UNIT = (r"万亿元|万亿|亿元|万元|千元|亿美元|万美元|美元|元|人民币|个百分点|%|倍|"
        r"(?:亿|万|千)?(?:家|台|辆|人|次|件|套|户|个|吨|单|席|笔|店)|"
        r"亿|万|千|小时|分钟|秒|天|年|月|日")
NUMBER = re.compile(rf"([+-]?(?:\d{{1,3}}(?:,\d{{3}})+|\d+)(?:\.\d+)?)\s*({UNIT})?")
OPS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv}


def quantities(text):
    return {(Decimal(n.replace(",", "")), unit) for n, unit in NUMBER.findall(text.replace("％", "%"))}


def quantity(value):
    if not isinstance(value, str):
        raise ValueError("数值须为字符串")
    match = NUMBER.fullmatch(value.strip().replace("％", "%"))
    if not match:
        raise ValueError(f"无法识别数值或单位 {value!r}")
    return Decimal(match[1].replace(",", "")), match[2] or ""


def evaluate(expression, values):
    if not isinstance(expression, str) or not 0 < len(expression) <= 300:
        raise ValueError("表达式为空或过长")
    used = set()

    def walk(node):
        if isinstance(node, ast.Name) and node.id in values:
            used.add(node.id)
            return values[node.id]
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.UAdd)):
            return (-1 if isinstance(node.op, ast.USub) else 1) * walk(node.operand)
        if isinstance(node, ast.BinOp) and type(node.op) in OPS:
            return OPS[type(node.op)](walk(node.left), walk(node.right))
        raise ValueError("公式仅可使用已声明变量、括号和四则运算")

    result = walk(ast.parse(expression, mode="eval").body)
    if used != set(values):
        raise ValueError("公式有未使用的输入")
    return result


def verify_numbers(claim, sources, prior):
    evidence = {sid: quantities(s["excerpt"]) for sid, s in sources.items()
                if s["reliability"] not in ("method", "glossary")}
    available = set().union(*evidence.values())
    available.update(prior.values())
    reported = quantities(claim["text"])
    if "calculation" in claim:
        calc = claim["calculation"]
        if claim["kind"] != "inference" or not isinstance(calc, dict):
            raise ValueError("计算应为 inference 的 calculation 对象")
        inputs = calc.get("inputs")
        if not isinstance(inputs, dict) or not inputs:
            raise ValueError("缺少计算输入")
        values = {}
        for name, item in inputs.items():
            if not isinstance(item, dict):
                raise ValueError(f"{name} 输入格式有误")
            pair = quantity(item.get("value"))
            if len(set(item) & {"source_id", "claim_id", "assumption"}) != 1:
                raise ValueError(f"{name} 须且只能指定一项来源、前序结果或假设")
            if "claim_id" in item:
                if prior.get(item["claim_id"]) != pair:
                    raise ValueError(f"{name} 与引用的前序结果不一致")
            elif "source_id" in item:
                if pair not in evidence.get(item["source_id"], set()):
                    raise ValueError(f"{name} 的数值或单位与指定摘录不符")
            elif isinstance(item.get("assumption"), str) and item["assumption"].strip():
                available.add(pair)
            else:
                raise ValueError(f"{name} 需要出处或假设理由")
            values[name] = pair[0]
        expected = quantity(calc.get("result"))
        with localcontext() as ctx:
            ctx.prec = 50
            result = evaluate(calc.get("expression"), values)
            if result.quantize(expected[0], rounding=ROUND_HALF_UP) != expected[0]:
                raise ValueError(f"复算得 {result}，与 {calc['result']} 不一致")
        if expected not in reported:
            raise ValueError("正文未出现复算结果或单位不同")
        available.add(expected)
    missing = reported - available
    if missing:
        raise ValueError("找不到对应摘录或公式 " + ", ".join(f"{n}{u}" for n, u in sorted(missing)))
