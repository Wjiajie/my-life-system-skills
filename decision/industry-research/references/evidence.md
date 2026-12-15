# 可复查底稿协议 v2

在新目录以 UTF-8 写文件，脚本相对 skill 根目录运行，研究目录建议用绝对路径。不要在旧版研究目录原地发布。迁移旧研究时保留原目录，在新版本逐条核对原文、补全数字输入并重新绑定正文。旧版段落末尾的单一标记无法证明整段。

## 最小可运行示例

下列全部为合成测试值。另写非空的 `plan.md` 和 `notes/search-log.md`，记录研究计划与实际查证过程。正式报告要换成真实材料。

`brief.json`

```json
{"question":"试点值得扩大吗？","decision":"业务进入","geography":"甲区","as_of":"2026-01-01","horizon":"未来一年","depth":"标准","formats":["markdown"],"style":"备忘录"}
```

`sources.json`

```json
{"sources":[
  {"id":"s1","title":"试点台账","publisher":"甲团队","reliability":"company","obtained":"合成样例，表一","accessed":"2026-01-01","excerpt":"收入120万元，服务10家。"},
  {"id":"s2","title":"客户回访","publisher":"乙团队","reliability":"interview","obtained":"匿名记录，问题二","accessed":"2026-01-01","excerpt":"多数客户仍在验收，续签未定。"}
]}
```

`claims.json`

```json
{"claims":[
  {"id":"c1","kind":"fact","text":"试点收入120万元。","source_ids":["s1"]},
  {"id":"c2","kind":"inference","text":"按服务客户计算，户均收入12万元。","source_ids":["s1"],"calculation":{"expression":"revenue / accounts","inputs":{"revenue":{"value":"120万元","source_id":"s1"},"accounts":{"value":"10家","source_id":"s1"}},"result":"12万元"}},
  {"id":"c3","kind":"judgment","text":"暂缓扩张，等待客户验收和续签证据。","source_ids":["s1","s2"],"challenge":"若同批客户完成验收并续签，重新评价。"}
]}
```

`report.md`

```markdown
# 甲区试点

## 核心判断

暂缓扩张，等待客户验收和续签证据。{{c:c3}}

## 经营证据

试点收入120万元。{{c:c1}}

按服务客户计算，户均收入12万元。{{c:c2}}
```

## 编写规则

多步计算或在结论中引用推算值时，将被依赖的计算放在 claims 数组前面，后续论断加 `"basis_ids":["c2"]` 并保留其来源。再次运算可用 `{"value":"12万元","claim_id":"c2"}` 作为输入。用到的计算都要在正文出现，叙述顺序不限。避免中间值过早舍入。

- 来源与论断 id 各自唯一，只用 ASCII 字母、数字、下划线、短横线。来源写可打开的 http(s) `url` 或可复核的 `obtained`，附定位、访问日、实际摘录，有发布日期写 `published`。日期用 YYYY-MM-DD。accessed 填实际查阅日。回溯研究若查阅日晚于截止日，另填 available_on 记录材料当时已可取得的日期（如可核实的发布或收到日），注明版本依据；无法确认当时可得就排除。摘录只保留必要片段，不拼造原话。可靠性标签可用 official、association、company、research、press、expert、database、interview、observation、method、glossary。方法与术语资料不能单独支持业务判断。
- 每个正文段落或列表项独占一行，末尾紧贴一个 `{{c:id}}`，标记前的文字与 text 相同（不含列表前缀）。一个论断可有多个来源。可用 Markdown 表格，每行最后一格末尾放标记，text 是去掉首尾竖线和标记的整行内容。标题、表头和图名只用主题，不藏数据或判断。无需术语或图片配额。
- fact 用于原始事实，inference 用于推导，judgment 需 `challenge` 写明反证或推翻条件。每个论断绑定实际依据，缺失信息可引用说明覆盖范围的原始资料。明确写出假设、证据缺口和不确定性，不能凭空生成证据。
- 数字使用普通十进制阿拉伯数字。同一指标的数值、正负号、单位、百分号与摘录保持一致。脚本比对常用单位和数字，其他单位与分母由研究者核查。数值推导用 inference 加 calculation，每条复算一个结果。输入和结果都是带可选单位的字符串。表达式限变量、括号、正负号、加减乘除，输入必须全部用到。百分数按百分点代入，单位转换与百分比缩放要显式写出。常量或压力假设用 `{"value":"100","assumption":"百分比换算系数"}`，不可把缺少来源的事实改标为假设。结果按所写小数位四舍五入。复杂建模附独立可复算底稿，摘要中的派生数仍需提供可追溯计算，不能当成原始摘录。
- 可选 `charts.json` 的格式见下。每个数据点绑定已核验的事实或复算结果，单系列共用单位，按给定顺序分类展示。正文独立一行 `![试点收入](charts/sales.png)`，由发布脚本生成。额外要求视频时在 brief 写 `"video_claims":["c3","c2"]` 选择已引用的短句，保留原句和出处。

```json
{"charts":[{"file":"sales.png","title":"试点收入","unit":"万元","points":[{"x":"甲区","value":"120万元","claim_id":"c1"}]}]}
```

深度研究默认按[图文报告](deep-report.md)组织。上述为条形图，标签中的数字须能从对应论断核对。流程图用 `type: flow` 和 `nodes`，见报告规范。共用同一 charts 数组。深度报告未指定 formats 时发布 Markdown、HTML 与 PDF，普通研究默认只发布 Markdown。

## 校验和导出

Python 3.10+，校验与纯 Markdown 无第三方依赖。格式可选 markdown、html、pdf、mp4。在运行前按需检查依赖，图表用 matplotlib，PDF 与视频用 playwright 和 Chromium（也可用本机 Edge / Chrome），MP4 另需 PATH 中的 ffmpeg。缺依赖时报告具体缺项，保留已完成的格式。

```sh
python scripts/validate_citations.py "<研究目录>"
python scripts/publish.py "<研究目录>"
```

发布前会重新校验。交付 `out/report.md` 和用户要求的文件，带图时连同 `out/charts/`。研究底稿保留在上层。仅分发已获准披露的摘录与链接，尤其注意非公开访谈。

校验通过仍需对照原始证据。逐项复核主体、单位和币值、日期与基期、范围和分母、指标定义、结论方向及独立性。数字在摘录中出现不代表它属于该指标。复算通过不代表选对模型。判断证据不足时修改或撤回论断，并说明哪些变化会推翻当前结论。
