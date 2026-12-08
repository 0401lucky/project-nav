# 技术设计：数据导出备份、书签体检与补抓图标实时进度

## 1. 跨层契约（`shared/types.ts`）

新增共享类型：
- `DuplicateGroup { normalizedUrl: string; items: { id: string; groupId: string; groupName: string; title: string; url: string; hasIcon: boolean }[] }`
- `LinkAuditStatus = 'ok' | 'warn' | 'broken'`
- `LinkAuditItem { id: string; groupName: string; title: string; url: string; status: LinkAuditStatus; reason: string; httpStatus?: number }`
- `LinkAuditEvent`（联合类型：`progress` | `done`）
- `MissingIconProgressEvent`（联合类型：`progress` | `done`）

## 2. 后端模块设计

- **`server/lib/export.ts`**（新建，纯序列化逻辑，易单测）：
  - `serializeBookmarksHtml(groups: readonly Group[], bookmarks: readonly Bookmark[]): string`：生成标准 `<!DOCTYPE NETSCAPE-Bookmark-file-1>`，对标题、URL、分组名做严格 HTML 实体转义（`& < > "`），确保与 `server/lib/bookmarks-html.ts` 完美互逆。
  - `serializeBackupJson(groups, bookmarks, settings): string`：输出 `{ version: 1, exportedAt, groups, bookmarks, settings: { searchEngine, accent } }`，明确白名单挑字段，杜绝泄漏 `bookmarkletToken`。
- **`server/routes/export.ts`**（新建，挂载于 `/api/export`）：
  - `GET /html`：返回 `text/html; charset=utf-8` + `Content-Disposition: attachment; filename="bookmarks-YYYY-MM-DD.html"`。
  - `GET /json`：返回 `application/json; charset=utf-8` + `Content-Disposition: attachment; filename="bookmarks-backup-YYYY-MM-DD.json"`。
- **`server/lib/audit.ts`**（新建）：
  - `findDuplicateBookmarks(groups, bookmarks): DuplicateGroup[]`：复用 `normalizeUrl(url) ?? url` 作为归并键，筛出 `items.length >= 2` 的组。
  - `probeBookmarkUrl(url: string, signal?: AbortSignal): Promise<{ status: LinkAuditStatus; reason: string; httpStatus?: number }>`：
    - 先 `HEAD`（`redirect: 'follow'`，超时 8s，传入外部中止信号合并 `AbortSignal.any`）；
    - 若状态为 `405` / `501` 或网络层拒绝 `HEAD`，回退轻量 `GET`（只读状态头后立即取消 body stream）；
    - 状态映射：
      - `200..399` → `ok`
      - `cf-mitigated: challenge` / `403` / `429` / 超时 → `warn`
      - `404` / `410` / `5xx`（除可重试/CF） / DNS 失败 / 连接拒绝 / TLS 证书失败 → `broken`
  - `auditLinksStream(rows, groupNameById, onItem, signal)`：并发上限 `6`，响应 `signal.aborted` 立即停止派发新探测。
- **`server/routes/audit.ts`**（新建，挂载于 `/api/audit`）：
  - `GET /duplicates` → 返回 `{ groups: DuplicateGroup[] }`。
  - `POST /links` → 使用 Hono `stream()`（`hono/streaming` 内置模块，零额外依赖）写入 `application/x-ndjson; charset=utf-8`，逐行输出 `LinkAuditEvent`，响应连接断开（`stream.onAbort`）时中止 `AbortController`。
- **`server/lib/icons.ts` & `server/routes/bookmarks.ts`**（向后兼容升级）：
  - `refetchMissingIcons(db, paths, options?: { onItem?: ..., signal?: AbortSignal })`：支持可选单条完成回调与取消信号；老调用方不传参行为 100% 不变。
  - 新增 `POST /api/bookmarks/icons/refetch-missing/stream`：用 Hono `stream()` 输出 NDJSON `MissingIconProgressEvent`。

## 3. 前端流式读取与 UI 设计

- **`src/api/client.ts`**：
  - 新增通用内部工具 `streamNdjson<T>(path: string, onEvent: (ev: T) => void, signal?: AbortSignal): Promise<void>`：
    - 统一处理 `401 → UnauthorizedError`、`!response.ok → ApiError`、按 `\n` 逐行解析 JSON，不绕过 `api/client.ts` 的鉴权与错误处理铁律！
  - 新增 `exportHtmlUrl = '/api/export/html'` / `exportJsonUrl = '/api/export/json'`（或通过 `downloadFile` 带 401 校验触发 Blob 下载，避免会话失效时下载到一段 401 JSON 文本！）。
  - 新增 `auditDuplicates()`、`auditLinks(onEvent, signal)`、`refetchMissingIconsStream(onEvent, signal)`。
- **组件更新**：
  - `ImportSection.vue`：标题升级为「导入与导出」，在导入两行下方增加「导出浏览器书签 HTML」与「导出完整 JSON 备份」按钮（走 `api.downloadExport` 校验 401）。
  - 新建 `src/components/panels/AuditSection.vue` 并挂入 `SettingsPanel.vue`：
    - 「扫描重复链接」：立即展示重复组卡片，默认勾选多余项，一键删除（调用已有删除/批量删除能力并刷新列表）；
    - 「巡检失效链接」：开始/停止按钮、实时进度条（`done / total`）、筛选页签（明确失效 / 待确认），每条结果支持新标签页打开核验或直接删除。
  - `SettingsPanel.vue`：补抓缺失图标改调 `api.refetchMissingIconsStream`，显示实时进度条、`done / total` 文案、停止按钮，并在每次收到成功的 `bookmark` 时调用 `data.replaceBookmark(ev.bookmark)`（最后无需整表重拉，体验更快更顺）。

## 4. 风险与回滚点

- **下载接口 401 陷阱**：直接用 `<a href="/api/export/html" download>` 在会话过期时会把 `{"error":"未登录"}` 当成 `.html` 下载下来；因此前端改走 `api/client.ts` 的 `fetch` → 校验 401/ok → `URL.createObjectURL(blob)` 触发下载并立即 `revokeObjectURL`。
- **反向代理缓冲**：NDJSON 响应头显式设置 `Cache-Control: no-cache`、`X-Accel-Buffering: no`，确保在 Nginx 反代下也能实时流式推送进度而不被缓冲到结束。
- **测试可控性**：死链探测与补抓进度单测全部使用本地 `node:http` 临时测试服务（不访问公网），保证测试稳定快速。
