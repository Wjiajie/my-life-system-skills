---
name: omn-plugin-author
description: 为 OMN 小说应用创建、修改或排查故事插件，包括 Agent 提示词、执行阶段、声明式组件、富文本回退、校验与打包。按目标宿主选择仓库 v3 或独立 v4 工具链。适用于 OMN 故事扩展，不用于安装 Codex 插件。
---

# OMN 插件作者

先识别目标协议。仓库内修改以目标应用的导入器、同类插件清单和打包脚本为准。现有项目先查 `plugin.source.json` 的 `schemaVersion` 和宿主支持的版本。只有目标明确为 v4 时才使用下方独立工具链。缺少仓库且目标不明时，先确认用户需要导入的应用版本或样例包。不要把不同协议的清单、Schema、工具和验证结果混用。

## 仓库工作流 · 插件 v3

- 在 OMN 项目根目录先读 `docs/plugin-documents.md`，对照 `apps/android-app/src-tauri/src/plugin_archive.rs` 和 `fixtures/plugins/` 中相同结果类型的插件。涉及脚本工具时再查 `docs/plugin-script-tools.md`。确认本轮参与时机、输入来源、状态保留、上下文贡献、展示与权限。
- 业务要求写入生效提示词。前置文风随正文注入，后置 Agent 独立处理。Skill 补充输出结构与协作方法，避免用固定示例覆盖用户的字段、视角或自定义要求。升级默认值时保留用户覆盖。
- 声明式结果通过 `execution.result.kind = document` 和 `components` 选择样式。以工作区的 `narrative.ts`、`componentScope.ts`、`NarrativeView.tsx` 为准。组件只排版声明的数据，不根据正文、人物属性或题材推断、改写、删减内容。未匹配内容通过安全富文本回退。权限、状态发布、工具调用、交易等另行校验。可复用组件优先，确需新增通用能力时同步检查宿主注册、测试与作者文档。
- 使用 `node scripts/build-plugin-packages.mjs <插件目录名>` 构建指定包，检查 `fixtures/packages/` 的版本、资源和 SHA-256。更新已发布内置包时同时核对 `repository/bundles.rs`、`repository/plugins.rs` 及归档契约测试。普通导入包不授予内置信任。
- 先建立回归用例，再验证有效提示词、真实请求组装、结构化输出、部分字段和异常回退。视图变更检查明暗主题、窄屏和长文本。报告实际跑过的验证，区分样例、真机与真实模型。有明确授权才安装、付费调用或发布，保留既有应用数据。

## 独立工作流 · 插件 v4

随附规范固定为2026-09-06的插件v4/模板v3；离线工具仅需Node >=22.19，适用于其他能读Markdown与操作文件的Agent工具。

### 开始

先完整阅读 [公共包规范](references/package-vnext.md)、[插件规范](references/plugin-v4.md) 和 [验证与交付](references/validation.md)。需要自定义结果视图时，再完整阅读 [声明式视图文法](references/plugin-view.md)。工具路径从本Skill目录解析，无需找到OMN源码。

把用户目标写成具体用途：需要什么信息、如何处理、什么算未知/无变化、公开什么、自己保存什么。信息足够则执行。`assets/starter` 是故事记忆的普通插件示例；复制到新的作者目录后改成用户题材，结果字段与视觉不受该示例限制。已有插件只改相关内容，保持无关工作。

### 创作

1. 选择“创作开始前”、 “正文完成后”或两者。前置只注入正文Agent，后置由对话Agent选择输入并编排独立插件Agent；全部已启用后置插件每轮参与。不要引入模板id依赖、builtin/locked或固定兄弟依赖。
2. 写系统提示词与Skill：明确希望收到的信息、消费方式、缺失信息处理、真实read_reference/read_private读取及publish_result提交。输入由对话Agent决定，业务语义不要求宿主新增校验分支。
3. 选择Markdown或自己的structured结果Schema，提供真实有效的 `examples/result.json`。需要自定义呈现时用允许的HTML绑定和CSS，不写JS、按钮或跨模板DOM。用户操作通过可选Action声明交给可信宿主确认执行。
4. 需要用户编辑系统提示词时声明promptTargets；这不是运行Slot，也不需要额外Action。只开放用户需要的目标，保存从下一轮生效，重试保留原快照。
5. 按验证文档实际运行样例Schema校验、validate、日夜preview和pack。工具位于 `assets/toolkit`；遵循同版校验器与compiler，改正内容而不是放宽技术边界。

### 完成

交付源码、`.omn-plugin`、sha256与validation报告，说明参与时机、可编辑设置、结果与可选操作，以及真实执行的检查。没有自定义view时不把提示词预览伪称插件Agent运行；没有真实Provider/Android时明确未验，保持 `runtimeVerified:false`。

普通记忆、环境、NPC、规划与新题材能力遵循同一装载/停用/移除规则。生成不自动装载、不付费调用、不发布、不清数据，也不修改全局Agent配置。
