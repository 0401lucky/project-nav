# 高频访问统计与置顶快捷区

> 父任务：`12-07-nav-showcase-and-features`（顺序 2，建议在 `12-07-ui-showcase-rail` 完成后实施）

## Goal

通过后端 SQLite 同步记录书签访问频次、最近访问时间与手动置顶状态，在首页顶部提供「置顶 / 常用」快捷区，并让搜索结果结合常用度排序，使高频书签在多设备间保持一致的一键直达体验。

## Requirements

- **R1 数据模型与无损迁移**：
  - `server/db.ts` 通过 `ensureColumn` 为 `bookmarks` 表补齐 3 列：`visit_count INTEGER NOT NULL DEFAULT 0`、`last_visited_at INTEGER`、`pinned INTEGER NOT NULL DEFAULT 0`。
  - `shared/types.ts` 的 `Bookmark` 同步新增：`visitCount: number`、`lastVisitedAt: number | null`、`pinned: boolean`。
  - 序列化层 `server/lib/serialize.ts` 与所有读取/写入路径保持字段完整映射。
- **R2 轻量异步访问上报**：
  - 后端新增 `POST /api/bookmarks/:id/visit`，递增 `visit_count = visit_count + 1` 并写入 `last_visited_at = Date.now()`，不存在返回 `404`，成功返回 `204`。
  - 前端在点击书签卡片（`BookmarkCard.vue`）、点击常用栏条目（`FrequentStrip.vue`）以及在搜索框回车打开匹配书签（`SearchBox.vue`）时：
    - 立即在本地 store 递增 `visitCount` 并更新 `lastVisitedAt`；
    - 通过 `api.recordVisit(id)`（底层使用 `keepalive: true` 的 `POST`）异步上报，绝不阻塞新标签页打开；上报失败静默忽略，不弹报错打扰浏览。
- **R3 书签手动置顶**：
  - 扩展 `PATCH /api/bookmarks/:id` 接受 `pinned?: boolean`（严格布尔校验，非法类型 400）。
  - `BookmarkCard.vue` 的更多菜单增加「置顶到常用 / 取消置顶」，调用 `data.updateBookmark(id, { pinned: !bookmark.pinned })` 走既有乐观更新与回滚机制。
  - 已置顶书签在常规卡片上用克制的微标（如强调色小点或图钉图标）标识。
- **R4 首页顶部「常用 / 置顶」快捷区（`FrequentStrip.vue`）**：
  - 展示时机：仅当至少有 1 条 `pinned === true` 或 `visitCount > 0` 的书签，且当前**没有**生效搜索过滤（`query.trim() === ''`）时显示。
  - 排序与截断规则：手动置顶书签排最前（组内按 `visitCount DESC, lastVisitedAt DESC`），其后用未置顶且 `visitCount > 0` 的高频书签补足，默认最多展示 `8` 条。
  - 支持单行/多列紧凑药丸卡片样式，并支持本地折叠记忆（`localStorage` 键 `nav.frequentCollapsed.v1`）。
- **R5 搜索结果常用度加权排序**：
  - 保持现有分组/标题/网址/描述命中逻辑不变；搜索命中时，在各分组内部及键盘 `↑↓` 备选序列中优先将「置顶书签」与「高访问频次书签」排在前面。
  - 清空搜索后立即恢复分组内原本的手工拖拽顺序，绝不覆盖 `sortOrder`。

## Acceptance Criteria

- [ ] 老数据库升级启动无报错，既有书签默认 `visitCount = 0`、`lastVisitedAt = null`、`pinned = false`。
- [ ] 点击书签或搜索回车打开后新标签页立刻响应，刷新页面后 `visitCount` 保持累加且顶部「常用」区按预期呈现。
- [ ] 在卡片菜单中切换置顶/取消置顶，顶部「常用」区即时更新并在刷新后持久化；服务端失败时正确回滚。
- [ ] 搜索命中时置顶与高频书签排序靠前；清空搜索后原分组拖拽顺序丝毫未变。
- [ ] 常用区在无置顶且无访问记录时自动不占位，搜索期间自动隐藏，支持本地折叠记忆。

## Out of Scope

- 不记录跨站访问明细日志表（只记聚合 `visit_count` 与 `last_visited_at`，保证数据库精简）。
- 不提供复杂的自定义权重公式面板。
