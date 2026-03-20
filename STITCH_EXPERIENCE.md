# Stitch 经验记录

## 1. invariant
- 远端 `project` / `screen` 是唯一真相。
- 本地代码不维护影子状态，只做三件事：归一化远端响应、落盘 artifact、浏览器验证。
- 闭环的最小完整单元必须同时覆盖：
  `create_project -> generate -> edit -> variants -> get_screen -> export -> browser preview`

## 2. stable axis
- Stitch 当前稳定原语是 MCP tool，不是高层 SDK 包装。
- 稳定对象模型：
  - `project`
  - `screen`
  - `artifact(html/image)`
  - `theme/designMd`
- 稳定工作流：
  - 用 `callTool` 发起写操作
  - 用 `get_project/get_screen` 做回读
  - 用 `fetch` 保存 artifact
  - 用 Playwright 验证 HTML 可渲染

## 3. change axis
- prompt 文案
- deviceType
- modelId
- variantOptions
- 导出的具体视觉结果
- 远端响应中 `outputComponents` 的排列顺序

## 4. failure in current design
- 官方 `@google/stitch-sdk@0.0.3` 的高层 `project.generate()` / `screen.edit()` 假设设计结果总在 `outputComponents[0]`。
- 真实返回会混入 `text` / `suggestion` 组件，顺序不稳定，因此高层 API 会偶发取空。
- `get_screen` 的返回比生成响应更瘦，直接覆盖会丢失 `theme` / `designMd`。
- `list_screens` 在真实项目上返回空对象 `{}`，不能作为闭环完成性的可靠判据。
- HTML artifact 链接对 `curl -I` 不稳定，但用 Node `fetch()` 可以正常拿到内容。
- artifact 下载存在瞬时超时，必须有限重试，否则闭环会被网络噪声打断。

## 5. minimal structural fix
- 不再依赖 SDK 高层 `generate/edit`。
- 所有写操作直接走 `callTool`：
  - `create_project`
  - `generate_screen_from_text`
  - `edit_screens`
  - `generate_variants`
- 所有设计结果统一从 `outputComponents[].design.screens[]` 提取。
- 所有回读统一走：
  - `get_project`
  - `get_screen`
  - `list_projects`
- `get_screen` 结果只做补全，不覆盖生成响应中的 richer fields。
- artifact 下载增加有限重试。

## 6. verified capabilities
- 可创建项目
- 可生成首屏
- 可对已有屏幕做编辑
- 可生成 1-5 个变体
- 可拿到 HTML download URL
- 可拿到 screenshot download URL
- 可从生成响应中抽取 `theme`
- 可从生成响应中抽取 `designMd`
- 可把 HTML、图片、theme、DESIGN.md 落盘
- 可用 Playwright 加载本地导出的 HTML 并截图
- 可用 `listTools()` / `callTool()` 做 agent 编排
- 可用 `@google/stitch-sdk/ai` 接入 Vercel AI SDK

## 7. current boundaries
- 远端当前只暴露 8 个 MCP tools：
  - `create_project`
  - `get_project`
  - `list_projects`
  - `list_screens`
  - `get_screen`
  - `generate_screen_from_text`
  - `edit_screens`
  - `generate_variants`
- 没有独立的 “extract theme” tool；主题抽取本质上来自 `get_screen` / 生成响应里的字段。
- 没有独立的 “download artifact” tool；导出依赖 URL + 客户端下载。
- `list_screens` 当前不可靠，至少在本次真实验证中返回 `{}`。

## 8. closed loop implementation
- 常驻实现：
  - `src/stitch-workflow.ts`
  - `src/closed-loop.ts`
- 运行命令：
  - `npm run closed-loop`
- 输出目录：
  - `runs/<timestamp>/`
- 输出内容：
  - `operations/*.json`
  - `screens/*/screen.html`
  - `screens/*/screen.png`
  - `screens/*/theme.json`
  - `screens/*/DESIGN.md`
  - `screens/*/preview.png`
  - `summary.json`
  - `report.md`

## 9. latest verified run
- 运行目录：
  - `runs/2026-03-20T02-34-24-216Z/`
- 项目 ID：
  - `3009743109940413232`
- 通过 `get_screen` 验证到的屏幕数：
  - `5`
- 通过 `list_screens` 返回的屏幕数：
  - `0`
- 这说明闭环完成性目前应以 `get_screen` 和 artifact 落盘为准，不应以 `list_screens` 为准。

## 10. practical rules
- 把 Stitch 当成 “远端设计生成器 + artifact 服务”，不要当成本地状态库。
- 用高层 SDK 只适合 demo；要稳定自动化，直接走 `callTool`。
- 对任何长耗时生成，不要自动重试生成本身；只对 artifact 下载做有限重试。
- `outputComponents` 不是单一结构，必须动态拆分：
  - `design`
  - `text`
  - `suggestion`
- 如果要做 agent 自动化，schema discovery 走 `listTools()`，不要硬编码参数假设。

## 11. source documents
- `README.md`
- `runs/2026-03-20T02-34-24-216Z/report.md`
- `runs/2026-03-20T02-34-24-216Z/summary.json`
- https://stitch.withgoogle.com/docs/sdk/tutorial/
- https://stitch.withgoogle.com/docs/sdk/ai-sdk/
- https://stitch.withgoogle.com/docs/sdk/agent-workflows/
- https://stitch.withgoogle.com/docs/sdk/download-artifacts/
- https://github.com/google-labs-code/stitch-sdk

## 12. website generation loop
- 输入源固定为 `docs/about.md`。
- 先生成设计系统页，再把 `designMd/theme` 作为后续页面的唯一视觉约束。
- 页面生成目标：
  - `Home`
  - `About`
  - `Contact`
  - `Blog`
- 本地组装职责只有两件事：
  - 把 Stitch 导出的 HTML 固化到 `site/*.html`
  - 注入最小导航路由修正，让站点能本地互跳
- 设计系统页也必须进入 `site/design-system.html`；否则风格源只存在运行目录，不在最终产物里。

## 13. website-specific failure model
- Stitch 生成的页面导航文案通常正确，但 `href` 不可靠，不能把导出的 HTML 直接当成站点。
- 单页生成之间没有天然共享视觉状态；如果不先固化设计系统，再逐页引用，会出现品牌漂移。
- 因此网站生成的真实闭环不是 “多次 generate”，而是：
  `brief -> design system -> design reference -> pages -> static assembly -> browser preview`

## 14. website verification rule
- 最终站点至少应包含：
  - `site/design-system.html`
  - `site/index.html`
  - `site/about.html`
  - `site/contact.html`
  - `site/blog.html`
  - `site/DESIGN.md`
  - `site/theme.json`
  - `site/site-map.json`
  - `site/previews/*.png`
- 验证标准不是 `list_screens` 数量，而是：
  - 每个页面都有可落盘 HTML
  - 本地浏览器可加载
  - 导航可互跳
