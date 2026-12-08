# 数据导出备份、书签体检与补抓图标实时进度

> 父任务：`12-07-nav-showcase-and-features`（顺序 4，独立后端与设置面板能力）

## Goal

补齐数据导出与备份闭环、提供按需触发的书签体检（重复 URL 清理 + 死链分级巡检），并将设置面板中的「补抓缺失图标」升级为实时可见进度的交互，提升长期维护大量书签时的安全感与效率。

## Requirements

- **R1 数据导出与备份**：
  - 新增 `GET /api/export/html`：导出标准 Netscape Bookmark HTML（带正确 HTML 转义、`Content-Disposition: attachment`），可无损导入 Chrome / Edge / Firefox 及本站。
  - 新增 `GET /api/export/json`：导出版本化结构化 JSON 备份（含 `version`、`exportedAt`、`groups`、`bookmarks`（含置顶/统计字段如存在）以及非敏感 `settings` 如 `searchEngine`/`accent`），**严禁包含** `bookmarkletToken`、`sessionSecret` 或登录凭据。
  - 在设置面板的导入导出区提供「导出 HTML」「导出 JSON 备份」一键下载按钮。
- **R2 书签体检：重复 URL 扫描与清理**：
  - 新增 `GET /api/audit/duplicates`：基于 `server/lib/scraper.ts` 的 `normalizeUrl()` 对全库书签分组，返回所有存在 2 条及以上重复的组（每组列出重复书签 id、标题、所属分组名、原始 URL、是否有图标）。
  - 设置面板新增「书签体检」分区（`AuditSection.vue`）：可一键扫描重复链接，每组默认勾选保留 1 条（优先有图标/置顶/更早创建），用户可切换保留项并一键删除其余冗余书签。
- **R3 书签体检：按需死链分级巡检**：
  - 新增 `POST /api/audit/links`（NDJSON 流式响应）：仅在用户主动点击后由服务端并发探测（并发上限 `6`，单条超时 `8s`，先 `HEAD` 若返回 `405`/`501` 或异常则回退轻量 `GET`）。
  - 探测结果清晰分为三档：
    - `ok`：2xx / 3xx 正常；
    - `warn`（疑似受限 / 待人工确认）：`403`、`429`、Cloudflare 人机验证（`cf-mitigated: challenge`）、超时，防止反爬站点被误删；
    - `broken`（明确失效）：`404`、`410`、DNS 不可解析（`ENOTFOUND`）、连接被拒绝（`ECONNREFUSED`）、证书错误等。
  - 实时上报 `{ type: 'progress', done, total, result }` 及最终 `{ type: 'done', summary }`；支持前端点击「停止巡检」通过 `AbortController` 立即中止；结果列表支持直接删除死链或在新标签页打开人工核验。
- **R4 补抓缺失图标实时进度**：
  - 保留既有 `POST /api/bookmarks/icons/refetch-missing` 返回 `MissingIconReport` 保持向后兼容。
  - 新增 `POST /api/bookmarks/icons/refetch-missing/stream`（NDJSON 流式响应），每完成一条立即推送 `{ type: 'progress', done, total, succeeded, failedCount, bookmark?, failure? }`，结束时推送 `{ type: 'done', report: MissingIconReport }`。
  - `SettingsPanel.vue` 调用流式端点，在补抓期间实时展示 `已完成 / 总数` 进度条与成功/失败计数，并随每条成功实时调用 `data.replaceBookmark(bookmark)` 让首页图标即时点亮；支持中途取消。

## Acceptance Criteria

- [ ] 导出的 Netscape HTML 通过本站 `parseBookmarksHtml` / 导入接口往返测试不丢分组与书签。
- [ ] 导出的 JSON 不含 `bookmarkletToken` 等任何敏感字段，格式合法且可解析。
- [ ] 重复 URL 扫描能准确识别规范化后相同的书签（如带/不带尾斜杠），并支持一键清理多余副本。
- [ ] 死链巡检实时更新进度、支持随时停止，且正确区分 `broken` 与 `warn`（403 / CF 质询 / 超时归为 `warn`）。
- [ ] 补抓缺失图标期间界面实时展示进度条和计数，单条成功后书签图标立即更新；既有 `POST /api/bookmarks/icons/refetch-missing` 单元测试保持全绿。

## Out of Scope

- 不实现定时后台自动巡检或邮件/Webhook 告警。
- 不在本任务实现导出 JSON 的反向全量覆盖恢复（避免覆盖现有数据与密码状态带来高风险；浏览器 HTML 导出可直接走已有 HTML 导入入口）。
