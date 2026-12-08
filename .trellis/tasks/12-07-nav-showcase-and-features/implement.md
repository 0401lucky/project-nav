# 父任务集成执行计划

> 父任务不直接作为实现目标启动；按顺序依次启动、实现、质检并归档各子任务，最后做一次全量集成复核。

## 子任务执行顺序

1. **子任务 1**：`12-07-ui-showcase-rail` — UI 方案 A、无缝壁纸淡入、触屏壁纸删除、快捷键扩展
   - 门禁：`npm run typecheck && npm test && npm run build` + 新增/既有 E2E 全部通过
2. **子任务 2**：`12-07-visit-stats-pin` — 高频访问统计与置顶快捷区
   - 门禁：`npm run typecheck && npm test && npm run build` + 新增/既有 E2E 全部通过
3. **子任务 3**：`12-07-group-actions-batch` — 分组一键操作与书签批量整理
   - 门禁：`npm run typecheck && npm test && npm run build` + 新增/既有 E2E 全部通过
4. **子任务 4**：`12-07-export-audit-progress` — 数据导出备份、书签体检与补抓图标实时进度
   - 门禁：`npm run typecheck && npm test && npm run build` + 新增/既有 E2E 全部通过

## 最终集成复核（全部子任务完成后）

- [ ] 检查 `npm run build` 产出的主 bundle gzip 体积仍 `< 80KB`
- [ ] 检查 `package.json` 未新增运行时依赖
- [ ] 跑一遍全量单元测试（`npm test`）与全量 E2E（`npm run e2e`）
- [ ] 更新 `.trellis/spec/frontend/` 与 `.trellis/spec/backend/` 中因新增能力而变更的契约与层级说明
