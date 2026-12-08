# 技术设计：分组一键操作与书签批量整理

## 1. 跨层契约与后端设计

- **共享类型（`shared/types.ts`）**：
  - `BatchMoveRequest { ids: string[]; groupId: string }`
  - `BatchDeleteResult { deleted: number }`
- **数据访问层（`server/lib/repo.ts`）**：
  - `batchMoveBookmarks(db, ids: readonly string[], targetGroupId: string): Bookmark[]`
    - 事务内：查出 `ids` 中当前存在且 `group_id !== targetGroupId` 的书签（按现有排序保持相对次序），追加到 `targetGroupId` 末尾重新生成 `sort_order` 并更新 `group_id`、`updated_at`；已是目标分组的项不动。返回更新后的全部 `ids` 对应书签。
  - `batchDeleteBookmarks(db, ids: readonly string[]): string[]`
    - 事务内：查出实际存在的 id 集合并逐一 `DELETE FROM bookmarks WHERE id = ?`，返回实际被删的 id 列表供路由清理图标。
- **路由层（`server/routes/bookmarks.ts`）**：
  - 注册位置必须在 `/:id` 动态路由**之前**！
  - `POST /batch-move`：校验 `groupId` 存在、`ids` 为非空字符串数组（沿用 `requireIdList` 且限制上限如 500），调用 `batchMoveBookmarks` 并返回更新后的 `Bookmark[]`。
  - `POST /batch-delete`：校验 `ids` 非空且不重复，调用 `batchDeleteBookmarks` 后 `await deleteIcons(deps.paths, removedIds)`，返回 `{ deleted: removedIds.length }`。

## 2. 前端状态与纯逻辑设计

- **扩展 `src/composables/useGroupCollapse.ts`**：
  - 新增 `collapseAll(groupIds: readonly string[])` 与 `expandAll()`，一次性写入 `collapsedIds` 并 `persist()`。
- **纯逻辑 `src/composables/selection.ts`**（零运行时 import，配 `selection.test.ts`）：
  - `toggleId(selected: ReadonlySet<string>, id: string): Set<string>`
  - `toggleGroupIds(selected: ReadonlySet<string>, groupBookmarkIds: readonly string[]): Set<string>`（本组全选时取消本组，否则补全选中本组）
  - `pruneSelected(selected: ReadonlySet<string>, existingIds: ReadonlySet<string>): Set<string>`（书签被删后自动剔除失效 id）
- **状态 `src/composables/useSelection.ts`**（A 形态模块级共享）：
  - 维护 `organizing = ref(false)` 与 `selectedIds = ref<Set<string>>(new Set())`。
  - 提供 `enter()`、`exit()`（清空选择）、`toggle(id)`、`toggleGroup(ids)`、`clear()`、`isSelected(id)`、`count`。
  - 登出时在 `App.vue` 的 `logout()` 显式调用 `selection.exit()`。
- **扩展 `src/stores/data.ts`**：
  - 新增 `batchMoveBookmarks(ids: string[], targetGroupId: string): Promise<boolean>`：先 `await flushPendingDeletes()`，存快照，乐观将 `ids` 移到 `targetGroupId` 末尾，请求成功后以服务端返回覆盖，失败走 `handleFailure`。
  - 新增 `batchDeleteBookmarks(ids: string[]): Promise<boolean>`：先 `await flushPendingDeletes()`，存快照，乐观过滤 `ids`，请求失败走 `handleFailure`。

## 3. UI 交互细节

- `TopBar.vue`：新增「全部收起/全部展开」按钮与「整理 / 完成」开关（移动端也保持紧凑可达）。
- `GroupPanel.vue`：
  - 普通态：标题栏增加「打开全部」图标按钮（`bookmarks.length > 0` 时显示），数量 `> 5` 时通过内联轻确认条或 `window.confirm`（更推荐使用组件内二次确认气泡/原生轻量交互，避免被浏览器静默拦截，也方便 E2E 断言）。
  - 整理态：标题栏工具区替换为「全选本组 / 取消全选」按钮。
- `BookmarkCard.vue`：
  - 新增 `organizing?: boolean`、`selected?: boolean` props 与 `toggleSelect` emit。
  - `organizing` 为真时：`<a>` 拦截点击（`@click.prevent="emit('toggleSelect')"`）、隐藏更多按钮、禁用右键菜单、左侧叠加勾选框。
- `BatchActionBar.vue`（新建，置于 `App.vue` 中 `.launcher` **之外**）：
  - `position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%); z-index: 15;`
  - 复用 `--glass-launcher` + `--blur-panel`。
  - 「移到分组」使用 `<select>` 或轻量向上展开列表选择目标分组；「删除」采用两段式按钮（首次点变「确认删除 N 条？」，3 秒未点自动复原，免弹窗打断且防误触）。

## 4. 风险与回滚点

- 路由顺序：`POST /batch-move`、`POST /batch-delete` 必须注册在 `/:id` 之前，否则不会冲突但需确保路径清晰。
- 过滤与整理模式交互：整理模式下仍允许用搜索框筛出目标书签后勾选整理，此时「全选本组」只选当前可见的本组书签，避免误删不可见项！
- 拖拽互斥：`App.vue` 中 `drag.enabled` 需同时观察 `filtering || selection.organizing.value`。
