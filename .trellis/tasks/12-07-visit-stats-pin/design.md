# 技术设计：高频访问统计与置顶快捷区

## 1. 数据流与跨层契约

```
SQLite bookmarks (+visit_count, +last_visited_at, +pinned)
  → server/lib/serialize.ts (toBookmark)
  → shared/types.ts (Bookmark)
  → src/api/client.ts (recordVisit + updateBookmark)
  → src/stores/data.ts (recordVisit 乐观递增, updateBookmark 支持 pinned)
  → src/composables/frequent.ts (纯函数 pickFrequentBookmarks / sortSearchHits)
  → FrequentStrip.vue & useFilter.ts
```

## 2. 后端改动边界

- `server/db.ts`：`migrate(db)` 追加 3 次 `ensureColumn`：
  - `ensureColumn(db, 'bookmarks', 'visit_count', 'INTEGER NOT NULL DEFAULT 0')`
  - `ensureColumn(db, 'bookmarks', 'last_visited_at', 'INTEGER')`
  - `ensureColumn(db, 'bookmarks', 'pinned', 'INTEGER NOT NULL DEFAULT 0')`
- `server/types.ts`：`BookmarkRow` 补 `visit_count: number`、`last_visited_at: number | null`、`pinned: number`。
- `server/lib/repo.ts`：
  - `BookmarkPatch` 新增 `pinned?: boolean`，`updateBookmark` 同步更新 `pinned`（注意不改变 `sort_order` 与组内位置）。
  - 新增 `recordBookmarkVisit(db, id, now = Date.now()): boolean`：原子 `UPDATE bookmarks SET visit_count = visit_count + 1, last_visited_at = ? WHERE id = ?`（**不刷新 `updated_at`**，避免无谓触发前端图标缓存键 `/icons/{id}.webp?v={updatedAt}` 失效！）。
- `server/routes/bookmarks.ts`：
  - 新增 `POST /:id/visit` → 调 `recordBookmarkVisit`，不存在回 `404`，成功回 `204`。
  - `PATCH /:id` 校验 `body.pinned`（传入非 `boolean` 抛 `ValidationError('置顶状态必须是布尔值')`）。

## 3. 前端改动边界

- **纯逻辑模块 `src/composables/frequent.ts`**（零运行时 import，配 `frequent.test.ts`）：
  - `compareFrequent(a: Bookmark, b: Bookmark): number`：先比 `pinned`（true 在前），再比 `visitCount` 降序，再比 `lastVisitedAt ?? 0` 降序，平局保持稳定。
  - `pickFrequentBookmarks(bookmarks: readonly Bookmark[], limit = 8): Bookmark[]`：过滤 `b.pinned || b.visitCount > 0`，按 `compareFrequent` 排序并截断前 `limit` 条。
  - `sortByFrequent(bookmarks: readonly Bookmark[]): Bookmark[]`：返回新数组按 `compareFrequent` 排序，用于搜索命中时的分组内重排。
- **`src/api/client.ts`**：
  - `BookmarkPatch` 增加 `pinned?: boolean`。
  - 新增 `recordVisit: (id: string) => void`（内部走 `fetch('/api/bookmarks/' + encodeURIComponent(id) + '/visit', { method: 'POST', keepalive: true }).catch(() => {})` — 明确允许的唯一静默上报路径，因页面跳转/新标签打开时不应因偶发中断弹出错误 Toast）。
- **`src/stores/data.ts`**：
  - `updateBookmark` 乐观更新 `pinned`（且仅修改 `pinned` 时保持原数组位置，不要动 `sortOrder`）。
  - 新增 `recordVisit(id: string): void`：本地将对应书签 `visitCount + 1`、`lastVisitedAt = Date.now()`（保留数组原位），并触发 `api.recordVisit(id)`。
- **组件改动**：
  - 新建 `src/components/home/FrequentStrip.vue`：置于 `BookmarkGrid.vue` 列表上方，无独立 `backdrop-filter`，紧凑芯片/网格展示最多 8 条，支持右键/点击计数及折叠记忆。
  - `BookmarkCard.vue`：链接 `@click`（左键/中键 `@auxclick`）触发 `data.recordVisit(bookmark.id)`；更多菜单第一组新增「置顶到常用 / 取消置顶」。
  - `SearchBox.vue`：回车打开匹配书签时调用 `data.recordVisit(active.id)`。
  - `useFilter.ts`：搜索命中（`ids !== null`）时对每个命中分组的 `bookmarks` 应用 `sortByFrequent`，非搜索态原样返回 `data.byGroup`。

## 4. 关键权衡与防坑点

- **不刷新 `updated_at`**：`recordBookmarkVisit` 故意不动 `updated_at`，确保高频点击不会让 `/icons/{id}.webp?v={updatedAt}` 缓存失效导致重复拉图标。
- **中键打开统计**：除了左键 `@click`，给 `<a>` 补 `@auxclick`（检查 `event.button === 1`）一并计入访问，贴合桌面用户习惯。
- **回滚策略**：新增列皆有默认值，后端接口完全增量，可随时安全回滚。
