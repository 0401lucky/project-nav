# 总体技术设计：导航站交互重构与功能扩展

## 1. 架构与边界总览

整体延续单页应用（无路由）+ Hono REST/NDJSON 后端 + SQLite 架构，不改变目录分层，只在既有层次内扩展：

```
shared/types.ts                  ← 前后端唯一类型契约（Bookmark 扩展、Batch/Audit/Progress 类型）
src/
  composables/                   ← 新增浏览器偏好/纯逻辑模块（纯函数单独拆出供 node:test 测）
    showcase.ts / useShowcase.ts       (子任务 1：赏图态偏好 + 主题轮换纯逻辑)
    frequent.ts                        (子任务 2：高频/置顶筛选与搜索常用度排序纯逻辑)
    selection.ts / useSelection.ts     (子任务 3：多选批量整理状态与纯逻辑)
  components/home/
    VerticalRail.vue                   (子任务 1：桌面端 56px 分组索引轨)
    ShowcasePill.vue                   (子任务 1：桌面右下角快切胶囊 / 移动端底部赏图胶囊)
    FrequentStrip.vue                  (子任务 2：顶部常用/置顶快捷栏)
    BatchActionBar.vue                 (子任务 3：底部批量操作悬浮条，位于 .launcher 外)
  components/panels/
    AuditSection.vue                   (子任务 4：设置面板内的书签体检组件)
server/
  db.ts                          ← ensureColumn 无损迁移 bookmarks 新列
  lib/
    export.ts                    ← Netscape HTML & 去敏 JSON 序列化 (子任务 4)
    audit.ts                     ← 重复 URL 检测 & 并发死链探测 (子任务 4)
    icons.ts                     ← 补抓缺失图标支持进度回调 onProgress (子任务 4)
  routes/
    bookmarks.ts                 ← 新增 /:id/visit、/batch-move、/batch-delete、/icons/refetch-missing/stream
    export.ts                    ← 新增 /api/export/html、/api/export/json
    audit.ts                     ← 新增 /api/audit/duplicates、/api/audit/links
```

## 2. 跨子任务关键不变量

1. **层叠上下文表（更新后）**：
   | 层 | 元素 | `z-index` | 容器归属 |
   | --- | --- | --- | --- |
   | 壁纸 | `.wallpaper` | `0` | `.app` 之外 |
   | 主界面 | `.app`（含 `.launcher`、`.rail`） | `1` | 根级 |
   | 悬浮胶囊 / 批量操作条 | `.showcase-pill`、`.batch-bar` | `15` | `.app` 内、`.launcher` **之外** |
   | 滑出面板 | `.sheet-root` | `30` | `.app` 内、`.launcher` **之外** |
   | 提示 | `.toasts` | `40` | `.app` 内、`.launcher` **之外** |
   | 卡片菜单 | `.card-menu` | `60` | `Teleport to="body"` |
2. **Esc 键优先级链**（统一在 `App.vue` 与组件层协同）：
   `card-menu`（document 捕获） → `SlidePanel`（面板开启时） → 批量整理模式（退出整理模式） → 清空搜索词。
3. **全局单键快捷键守卫**（`H`/`W`/`N`）：
   - 必须在 `auth.loggedIn === true`、`panel === null`、非批量模式冲突且 `!isTyping(target)`、无 `ctrl/meta/alt` 修饰键时生效。
4. **流式进度传输选择（子任务 4）**：
   - 采用原生 `fetch` + `ReadableStream` 读取 **NDJSON**（每行一个 JSON 事件），无需引入 SSE 客户端库，且可直接走 `POST`（支持传递 `AbortSignal` 与自定义 body），与 Hono `stream()` 原生契合；同时保留旧 `POST /api/bookmarks/icons/refetch-missing` 返回 `MissingIconReport` 保持向后兼容。

## 3. 兼容性与回滚策略

- 4 个子任务各自独立提交、独立测试通过后再进入下一个子任务。
- SQLite 仅做新增可空/带默认值列（`visit_count`、`last_visited_at`、`pinned`），不删改旧列，任意子任务代码回滚均不影响老数据读取。
- `localStorage` 新增键（`nav.showcaseMode.v1`、`nav.frequentCollapsed.v1`）全部包裹 `try/catch` 与严格解析函数，异常或损坏值静默回落默认值。
