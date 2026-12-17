# 状态管理

> Pinia setup store，只有三个。这份文档的重心在**乐观更新**和**服务端状态的同步规则**，
> 它们是这个项目里最容易写错的部分。

---

## 三个 store

| store | 负责 | 生命周期 |
| --- | --- | --- |
| `useAuthStore` | 登录态、密码错误、锁定状态 | 登出时由调用方 `data.reset()` / `settings.reset()` 配合 |
| `useDataStore` | 分组与书签的全量数据 | 登录后 `applyBootstrap` 一次性灌入 |
| `useSettingsStore` | 设置、壁纸清单、壁纸选择模型 | 同上 |

全部用 setup 语法，不用 options 语法：

```ts
export const useDataStore = defineStore('data', () => {
  const groups = ref<Group[]>([])
  const byGroup = computed<GroupWithBookmarks[]>(() => { /* ... */ })
  function applyBootstrap(payload: BootstrapResponse): void { /* ... */ }

  return { groups, bookmarks, loaded, byGroup, applyBootstrap, /* ... */ }
})
```

---

## 加第四个 store 之前

`design.md` 只规划了这三个。搜索状态（`useFilter`）和提示队列（`useToast`）
都**没有**做成 store——它们各自只在两处用到，用模块级 `ref` 就够了。

判断顺序：

1. 只有当前组件用 → 组件内 `ref`
2. 跨组件 UI 状态、无需服务端同步 → 模块级 `ref` 的 composable（见 [hook-guidelines.md](./hook-guidelines.md)）；浏览器折叠偏好也属于此类
3. 服务端数据、登录态及其同步生命周期 → store

---

## 状态分类

| 类别 | 存在哪 | 例子 |
| --- | --- | --- |
| 服务端数据 | store | `groups`、`bookmarks`、`settings`、`wallpapers` |
| 跨组件 UI 状态 | store 或模块级 ref | `auth.loggedIn`、`useFilter.query` |
| 组件局部 UI 状态 | 组件内 `ref` | `App.vue` 的 `panel`、`BookmarkForm` 的 `saving` |
| 派生数据 | `computed`，**不要**另存一份 | `byGroup`、`currentWallpaper`、`visibleByGroup` |

派生状态永远从源数据算，不要用 `watch` 同步出第二份 ref——那会立刻产生一致性问题。

### 浏览器级 UI 偏好与多选整理状态

- **分组折叠偏好（`useGroupCollapse`）**：共享模块级 `Set<string>`，支持单组 `toggle`/`expand` 以及整站 `collapseAll`/`expandAll`/`areAllCollapsed`，持久化键 `nav.collapsedGroups.v1`。
- **赏图态偏好（`useShowcase`）**：共享模块级 `Ref<boolean>`，持久化键 `nav.showcaseMode.v1`，默认展开（`false`），读写异常静默降级，登录切换不清除。
- **常用区折叠偏好（`FrequentStrip.vue`）**：持久化键 `nav.frequentCollapsed.v1`，仅在非搜索态、非整理态且存在置顶或访问记录时展示，最多 8 条。
- **批量整理状态（`useSelection`）**：共享模块级 `organizing` 与 `selectedIds`，进入整理态时禁用拖拽与卡片跳链，登出、401 会话过期或进入赏图态时显式 `exit()`；批量移动与批量删除前必须先 `flushPendingDeletes()` 并走快照回滚。
- **访问计数上报（`data.recordVisit`）**：点击书签或搜索回车时本地立即累加 `visitCount` 并通过 `keepalive: true` 异步上报 `POST /api/bookmarks/:id/visit`；服务端故意**不刷新 `updated_at`**，避免让前端图标缓存键失效。

`useGroupCollapse()` 共享模块级 `Set<string>`，仅通过 `isCollapsed(id)`、`toggle(id)`、
`expand(id)`、`collapseAll(ids)`、`expandAll()` 访问；localStorage 的 `nav.collapsedGroups.v1` 保存稳定分组 id 数组。
首次调用时读取，刷新或重新打开后恢复，组件卸载、搜索过滤及登录切换不清除偏好。
`parseCollapsedGroups(raw: string | null): string[]` 拒绝损坏 JSON、非数组或混合类型，
过滤空字符串并去重；存储读取异常使用默认展开，写入失败保留当次内存状态。

- 实际是否收起由 `!searchHasMatches && isCollapsed(id)` 派生；
  `searchHasMatches` 判断 `result.visibleIds !== null`，不能只看查询非空。
- 匹配时临时展开并禁用折叠按钮；清空或无匹配时回到保存值，不把搜索展示写回偏好。
- 折叠只控制卡片挂载，不过滤 store 的分组/书签；排序接口仍需要全量 id。
- `BookmarkForm` 仅在 `createBookmark()` 返回非 null 后 `expand(created.groupId)`；
  取消、失败、编辑和拖入都不自动改动偏好。

回归点见 `groupCollapse.test.ts` 与 `e2e/group-collapse.spec.ts`：独立折叠、刷新/重开、
搜索卸载后恢复、存储访问受限与写入配额失败、新增成功/失败、隐藏链接不参与 Tab。

---

## 服务端状态

### 只拉一次

首页登录后只发一次 `/api/bootstrap`，拿到全量数据：

```ts
async function loadAll(session: AbortSignal): Promise<boolean> {
  if (session.aborted) return false
  const payload = await api.bootstrap()
  if (session.aborted) return false
  data.applyBootstrap(payload)
  settings.applyBootstrap(payload)
  return true
}
```

之后所有改动都在本地改。没有轮询、没有重新拉取（导入完成后会再调一次 `loadAll`）。

### 写操作与会话隔离

在第一次 await 之前用 `sessionSignal()` 捕获本次会话。以创建书签为例：

```ts
async function createBookmark(input: BookmarkInput): Promise<Bookmark | null> {
  const session = sessionSignal()
  const snap = snapshot()                          // 1. 先存快照
  try {
    const created = await api.createBookmark(input)
    if (session.aborted) return null
    bookmarks.value = [...bookmarks.value, created] // 2. 成功就落地
    return created
  } catch (error) {
    handleFailure(error, snap, session)            // 3. 仅当前会话回滚和提示
    return null
  }
}
```

有些操作要先改本地再发请求（`updateGroup`、`removeGroup`、`applyBookmarkOrder`），
顺序是「快照 → 改本地 → 发请求 → 失败 `handleFailure`」，快照照样要存。

```ts
function handleFailure(error: unknown, snap: Snapshot, session: AbortSignal): void {
  if (session.aborted) return
  restore(snap)
  toast.error(describeError(error))
}
```

旧请求的成功回包、失败快照、延迟任务都可能覆盖重新登录后的数据。
每次跨越异步边界后，写状态或发起下一次请求前都要检查原信号。

### 成功后以服务端返回为准

```ts
const session = sessionSignal()
const updated = await api.updateGroup(id, patch)
if (session.aborted) return false
// 以服务端返回为准，避免本地推断和真实结果有偏差
groups.value = groups.value.map((group) => (group.id === id ? updated : group))
```

本地推断的 `updatedAt`、`sortOrder` 可能和服务端算出来的不一致，能覆盖就覆盖。

### 写操作的返回类型约定

| 返回 | 含义 | 调用方怎么用 |
| --- | --- | --- |
| `Promise<boolean>` | 改/删是否成功 | `if (ok) closePanel()` |
| `Promise<Group \| null>` | 创建的分组，失败为 `null` | `if (created !== null)` |
| `Promise<Bookmark \| null>` | 创建的书签，失败为 `null` | 表单里判断是否关闭面板 |

调用方靠返回值决定后续动作（关面板、跳转），**不要**靠 `try/catch` 包 store 方法——
错误已经处理过了，不会往外抛。

### 顺序只在本地数组里体现

`bookmarks` 数组的次序就是显示次序，`byGroup` **只做分区、不重排**：

```ts
/** 按分组分区，保持数组原有次序；空分组也保留，否则新建分组看不见 */
const byGroup = computed<GroupWithBookmarks[]>(() => { /* ... */ })
```

好处是本地重排只要重排数组，不用在客户端复刻服务端的 `sort_order` 计算规则。
翻倍/中位数的排序算法只存在于服务端（`server/lib/order.ts`）。

重排的纯逻辑在 `composables/drag.ts`，改这部分先读它顶部的注释。

### 后台任务靠轮询单条感知

新增书签时图标在服务端后台下载（`scheduleIconCache`），接口不通知完成。`createBookmark`
在带了 `iconUrl` 时调用 `waitForIcon(id)`：隔 2s、4s、8s 各 `GET /api/bookmarks/:id` 一次，
`hasIcon` 变 true 就 `replaceBookmark(latest)`；书签已被删或请求失败就停，不提示用户。

同步的图标接口（重抓 / 上传 / 公共服务）返回 `{ bookmark, error? }`，拿到后同样走
`replaceBookmark`，**不要**整表重拉；只有批量补抓这种一次改很多条的才用 `reloadBookmarks()`。
图标契约的服务端部分见 [../backend/icon-pipeline.md](../backend/icon-pipeline.md)。

---

## 401 的处理

`api/client.ts` 收到当前会话的 401 时先通知 `onSessionExpiry`，再抛 `SessionEndedError`。
但**登录接口必须显式关掉**这个行为：

```ts
login: (password: string) =>
  request<void>('POST', '/api/auth/login', { password }, { sessionExpiryOn401: false }),
```

否则「密码错误」（服务端也返回 401）会被翻译成「登录已失效，请重新登录」，
用户看到的是错误的提示。

`App.vue` 注册 `auth.markUnauthorized`，在登录态变为 false 时同步关闭面板、清空私有数据和待删队列。
主动退出前先提交待删项。旧会话的 401 不得终止新会话。
用 `e2e/session-lifecycle.spec.ts` 验证过期、重新登录、错误密码、主动退出和导出中断。

---

## 壁纸的选择模型

`settings.wallpaper` 存的是壁纸行的 `id`，不是「第几张」。内置壁纸横竖成对（`pairId`），
所以选中一行之后还要按屏幕方向挑：

```ts
/** 取某个方向的壁纸：选中项本身就是就返回它，否则从同一 pairId 里找 */
function atOrientation(orientation: WallpaperOrientation): Wallpaper | null { /* ... */ }
```

- 选中项被删或从未选过 → `currentWallpaper` 回落到第一张（首屏不会没背景）
- 上传的壁纸 `pairId` 为 `null` → 只有自己一张，没有配对
- 删除当前选中的壁纸时，本地要把 `wallpaper` 置空，服务和后端行为对齐

---

## 常见错误

### 乐观更新漏了回滚

每个 `try` 之前都要有 `const snap = snapshot()`。漏掉后接口一失败，界面上就留着
一条并不存在的书签，刷新才消失。

### 回滚时把别人的改动也吞了

`snapshot()` 存的是数组副本（`[...groups.value]`），`restore()` 整个换回去。
如果失败期间用户又做了别的操作，那些操作会被一起回滚——单人站点可接受，
但如果将来加了并发操作，要改成按 id 精确回滚。

### `reset()` 漏清字段

登出要清干净。`useSettingsStore.reset()` 里**故意保留** `wallpapers`：
壁纸清单是公开构建产物，登录屏也要用。敏感字段（`bookmarkletToken`）必须清。

### 在组件里直接改 store 的数组

`data.groups.push(...)` 绕过 store 方法就没有乐观更新的失败回滚。
所有改动都通过 store 暴露的方法。

### 以为 `loaded` 和登录态是一回事

`loaded` 表示数据到了，`auth.loggedIn` 表示会话有效。未登录时 `loaded` 是 `false`，
`BookmarkGrid` 靠它避免空状态一闪而过。
