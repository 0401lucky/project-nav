# 实施计划：高频访问统计与置顶快捷区

## 有序实施清单

1. **数据库与共享类型**
   - 更新 `shared/types.ts`、`server/types.ts`、`server/db.ts`（`ensureColumn`）、`server/lib/serialize.ts`
   - 更新 `server/lib/repo.ts`（`recordBookmarkVisit` + `updateBookmark` 支持 `pinned`）与 `server/routes/bookmarks.ts`（`POST /:id/visit` + `PATCH /:id` 校验 `pinned`）
   - 补充 `server/__tests__/bookmarks.test.ts` 与 `server/__tests__/db.test.ts` 测试（老库迁移、`visit` 递增且不刷新 `updatedAt`、`pinned` 校验与持久化）
2. **前端纯逻辑与测试**
   - 新建 `src/composables/frequent.ts` 与 `src/composables/frequent.test.ts`
   - 更新 `src/api/client.ts` 与 `src/stores/data.ts`
3. **首页高频区、卡片菜单与搜索加权**
   - 新建 `src/components/home/FrequentStrip.vue` 并接入 `src/components/home/BookmarkGrid.vue`
   - 更新 `src/components/home/BookmarkCard.vue`（点击/中键统计 + 置顶菜单项 + 置顶微标）
   - 更新 `src/components/home/SearchBox.vue`（回车打开统计）与 `src/composables/useFilter.ts`（搜索结果按常用度排序）
4. **E2E 与质量门禁**
   - 新增 `e2e/visit-stats-pin.spec.ts` 验证：点击书签刷新后统计留存、置顶/取消置顶与常用区展示/隐藏、搜索排序优先且清空后原顺序不变

## 验证命令

```bash
npm run typecheck
npm test
npm run build
NAV_PASSWORD=<密码> npm run e2e
```
