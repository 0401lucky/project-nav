# 实施计划：分组一键操作与书签批量整理

## 有序实施清单

1. **后端批量接口与测试**
   - 更新 `shared/types.ts`、`server/lib/repo.ts`、`server/routes/bookmarks.ts`
   - 在 `server/__tests__/bookmarks.test.ts` 补充 `batch-move` 与 `batch-delete`（正常、空列表 400、目标分组不存在 404、图标清理）单元测试
2. **前端纯逻辑、store 与 composable**
   - 扩展 `src/composables/useGroupCollapse.ts`（`collapseAll` / `expandAll`）并在 `groupCollapse.test.ts` 补测
   - 新建 `src/composables/selection.ts`、`src/composables/selection.test.ts`、`src/composables/useSelection.ts`
   - 更新 `src/api/client.ts` 与 `src/stores/data.ts`（`batchMoveBookmarks`、`batchDeleteBookmarks`）
3. **前端组件接入**
   - 新建 `src/components/home/BatchActionBar.vue`
   - 更新 `src/components/home/TopBar.vue`、`GroupPanel.vue`、`BookmarkCard.vue`、`App.vue`
   - 确保 `Esc` 优先退出整理模式、拖拽在整理模式下禁用、登出时清理整理态
4. **E2E 与质量门禁**
   - 新增 `e2e/group-actions-batch.spec.ts` 覆盖：一键全收/全展及刷新记忆、分组打开全部（阈值确认）、跨分组批量移动与批量删除、失败回滚与层叠命中校验

## 验证命令

```bash
npm run typecheck
npm test
npm run build
NAV_PASSWORD=<密码> npm run e2e
```
