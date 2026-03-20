# Stitch 闭环探索

## 1. invariant
- Stitch 的远端 `project` / `screen` 是唯一真相。
- 本地只负责归一化响应、导出 artifacts、做浏览器验证。
- 闭环必须覆盖项目、屏幕、artifact、主题四类对象。

## 2. failure in current design
- 官方 `@google/stitch-sdk@0.0.3` 的 `project.generate()` / `screen.edit()` 假设设计结果总在 `outputComponents[0]`。
- 实际返回会混入 `text` / `suggestion` 组件，顺序不稳定，高层 API 因此会偶发取空。

## 3. minimal structural fix
- 所有写操作直接走 `callTool`。
- 所有设计结果统一从 `outputComponents[].design.screens[]` 归一化。
- 所有回读验证统一走 `get_project` / `list_projects` / `list_screens` / `get_screen`。
- artifact 下载走 `fetch`，Playwright 只做本地 HTML 预览截图。

## 4. verification
- 运行: `npm run closed-loop`
- 输出: `runs/<timestamp>/`
- 报告: `runs/<timestamp>/report.md`
- 汇总: `runs/<timestamp>/summary.json`
- 长期经验沉淀: `STITCH_EXPERIENCE.md`
- 网站生成: `npm run website`
- 网站输出: `site/`

## 网站闭环
- 输入真相: `docs/about.md`
- 生成顺序: design system -> Home -> About -> Contact -> Blog
- 最终输出:
  `site/design-system.html`
  `site/index.html`
  `site/about.html`
  `site/contact.html`
  `site/blog.html`
  `site/DESIGN.md`
  `site/theme.json`
  `site/previews/*.png`
- 运行记录:
  `runs/website-<timestamp>/report.md`
  `runs/website-<timestamp>/summary.json`

## Public Repo
- 已忽略本地敏感或高噪声内容:
  `.env*`
  `docs/about.md`
  `runs/`
  `site/`
  `node_modules/`
- 可公开样板:
  `.env.example`
- 本地私有输入:
  `docs/about.md`
- 运行前自行提供 brief:
  `mkdir -p docs && $EDITOR docs/about.md`

## 能力边界
- 远端 MCP 工具: `create_project`, `get_project`, `list_projects`, `list_screens`, `get_screen`, `generate_screen_from_text`, `edit_screens`, `generate_variants`
- 导出能力: HTML, screenshot image, theme JSON, `DESIGN.md`
- 编排能力: `listTools()` / `callTool()`
- LLM 集成: `@google/stitch-sdk/ai` 的 `stitchTools()`

## 来源
- https://stitch.withgoogle.com/docs/sdk/tutorial/
- https://stitch.withgoogle.com/docs/sdk/ai-sdk/
- https://stitch.withgoogle.com/docs/sdk/agent-workflows/
- https://stitch.withgoogle.com/docs/sdk/download-artifacts/
- https://github.com/google-labs-code/stitch-sdk
