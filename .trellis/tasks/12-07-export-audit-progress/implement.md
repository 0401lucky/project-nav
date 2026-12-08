# 实施计划：数据导出备份、书签体检与补抓图标实时进度

## 有序实施清单

1. **共享类型与导出模块**
   - 更新 `shared/types.ts`
   - 新建 `server/lib/export.ts`、`server/routes/export.ts`，挂载到 `server/app.ts`
   - 新建 `server/__tests__/export.test.ts`（含 HTML 导出→导入往返验证、JSON 去敏断言）
2. **书签体检模块（重复 URL + 流式死链巡检）**
   - 新建 `server/lib/audit.ts`、`server/routes/audit.ts`，挂载到 `server/app.ts`
   - 新建 `server/__tests__/audit.test.ts`（重复规范化归并 + 本地 mock HTTP 服务覆盖 200/404/403/CF 质询/HEAD 回退 GET/中途取消）
3. **补抓缺失图标流式进度升级**
   - 扩展 `server/lib/icons.ts`（`onItem` + `AbortSignal`）与 `server/routes/bookmarks.ts`（`/icons/refetch-missing/stream`）
   - 在 `server/__tests__/bookmark-icons.test.ts` 补流式进度测试，确保旧同步接口测试保持全绿
4. **前端 API 客户端与设置面板升级**
   - 更新 `src/api/client.ts`（`streamNdjson`、防 401 误下载的导出下载函数、体检与流式补抓方法）
   - 更新 `src/components/panels/ImportSection.vue`（新增导出 HTML / JSON 按钮）
   - 新建 `src/components/panels/AuditSection.vue`（重复清理 + 流式死链巡检与取消）
   - 更新 `src/components/panels/SettingsPanel.vue`（接入 `AuditSection` + 实时补抓图标进度条与停止按钮）
5. **E2E 与质量门禁**
   - 新增 `e2e/export-audit-progress.spec.ts` 覆盖：导出 HTML/JSON 下载验证、重复 URL 扫描与清理、死链巡检进度展示与取消、补抓图标实时进度展示

## 验证命令

```bash
npm run typecheck
npm test
npm run build
NAV_PASSWORD=<密码> npm run e2e
```
