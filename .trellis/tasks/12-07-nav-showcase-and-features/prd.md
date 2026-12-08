# 导航站交互重构与功能扩展（方案 A + 全套实用功能）

## Goal

在严守现有性能预算与极简依赖架构的前提下，将个人书签导航站升级为**「纯净赏图态 + 侧边极窄索引轨」**的新颖交互形态（方案 A），并补齐高频访问统计与置顶、分组一键操作与批量整理、数据导出备份、书签体检以及壁纸淡入/触屏修复/快捷键/补抓进度等关键体验打磨。

## Constraints & Non-Functional Requirements

- **依赖与体积预算**：运行时依赖保持白名单（`vue`、`pinia`、`hono`、`@hono/node-server`、`sharp`），不引入动画库或新运行时依赖；首屏 JS gzip 保持 `< 80KB`。
- **状态架构**：Pinia 保持 3 个 store（`useAuthStore`、`useDataStore`、`useSettingsStore`），不新增第四个 store；纯浏览器 UI 偏好使用模块级 composable（A 形态）+ `localStorage` 异常降级；纯逻辑拆出零运行时 import 文件供 `node:test` 单测。
- **渲染与层叠预算**：
  - `backdrop-filter` 严格限定在启动器/侧轨面板、弹出层（`SlidePanel`/`card-menu`/`Toast`/轻浮胶囊）和卡片悬停三类容器。
  - `<Wallpaper />` 保持在 `.app` 之外；所有 `position: fixed` 弹层/悬浮条/胶囊必须位于 `.launcher` 之外或 `Teleport` 到 `body`。
- **数据库兼容性**：沿用 `server/db.ts:78-80` 的 `migrate()` / `ensureColumn()`，不引入迁移框架，所有既有老库升级启动零破坏。
- **代码与文案语言**：面向用户的文案、注释与文档全部使用简体中文，代码标识符遵循英文约定。

## Source Requirements & Task Map

本需求拆分为 4 个独立可规划、实施、验证和归档的子任务，按推荐顺序推进：

| 顺序 | 子任务目录 | 范围概要 | 依赖说明 |
| --- | --- | --- | --- |
| 1 | `12-07-ui-showcase-rail` | **UI 方案 A 与壁纸细节打磨**：桌面端 56px 侧边分组索引轨（点击唤出并滚动定位）、移动端收起为底部极简胶囊、`localStorage` 记忆展开/赏图态、右下角壁纸快切胶囊（含极简时钟）、双击空白壁纸与快捷键 `H`/`W`/`N`、壁纸双层无缝交叉淡入、触屏自定义壁纸删除按钮常显 | 无前置依赖 |
| 2 | `12-07-visit-stats-pin` | **高频访问统计与置顶快捷区**：SQLite 新增 `visit_count`/`last_visited_at`/`pinned`、异步 `keepalive` 访问上报接口、卡片菜单置顶/取消置顶、首页顶部「常用 / 置顶」快捷区（可折叠、搜索时自动隐藏）、搜索结果常用度加权排序 | 建议在子任务 1 后（首页布局定型） |
| 3 | `12-07-group-actions-batch` | **分组一键操作与书签批量整理**：顶栏一键「全部收起 / 全部展开」、分组「一键打开全部书签」（超过 5 条二次确认）、书签多选批量整理模式（跨组多选、批量移动、批量删除及对应原子事务接口） | 建议在子任务 1 后（顶栏与首页结构定型） |
| 4 | `12-07-export-audit-progress` | **数据导出备份、书签体检与补抓图标实时进度**：导出标准浏览器书签 HTML 与去敏 JSON 备份、重复 URL 扫描与清理、按需死链巡检（流式进度、可中断、区分明确失效与疑似受限/CF 挑战）、补抓缺失图标实时进度展示 | 独立于前 3 项，建议最后收尾（JSON 导出可一并包含子任务 2 的置顶/统计字段） |

## Out of Scope

- 不引入拖拽库、动画库、路由库或第四个 Pinia store。
- 不实现自动定时后台巡检死链（仅按需手动触发，避免常态打扰外部站点）。
- 不实现移动端触摸拖拽排序（遵循既有 PRD 边界，移动端重排维持原策略，整理需求通过子任务 3 的批量移动覆盖）。
- 不在导出 JSON 中包含密码哈希、`SESSION_SECRET` 或 `bookmarkletToken` 等敏感凭据。

## Cross-Child Acceptance Criteria

- [ ] 全部 4 个子任务各自通过 `npm run typecheck`、`npm test`、`npm run build` 及 Playwright E2E 回归验证。
- [ ] 构建产物首屏 JS gzip 体积 `< 80KB`，`package.json` 的 `dependencies` 未新增运行时包，Pinia store 数量维持 3 个。
- [ ] 桌面端（`1440×900`）与移动端（`390×844`）下，所有新增层叠元素（侧边轨、赏图胶囊、批量操作条、弹层）均经 `elementFromPoint` 验证无误遮挡且无水平滚动条。
- [ ] 全站既有核心能力（登录锁、增删改查、拖拽排序、分组折叠记忆、壁纸横竖配对与上传、HTML/旧 JSON 导入、bookmarklet `#add` 预填）零回归。
