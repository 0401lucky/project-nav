# 技术设计：UI 方案 A 与壁纸细节打磨

## 1. 模块划分与职责边界

### 纯逻辑层（零运行时 import，供 `node:test` 直测）
- `src/composables/showcase.ts`（新建）
  - `parseShowcaseMode(raw: string | null): boolean`：仅 `'1'` / `'true'` 返回 `true`，其余（含损坏值、`null`）返回 `false`。
  - `groupWallpaperThemes(wallpapers: readonly Wallpaper[], preferred: WallpaperOrientation): Wallpaper[]`：按 `pairId ?? id` 聚合壁纸主题，每个主题挑当前方向优先的一张代表（与 `WallpaperPicker.vue` 复用同一分组逻辑，消除重复）。
  - `stepWallpaperTheme(themes: readonly Wallpaper[], currentId: string | null, currentPairId: string | null, delta: 1 | -1): Wallpaper | null`：环形步进切上/下一主题；主题数 `≤ 1` 时返回 `null`。
  - `groupRailBadge(group: Group): string`：优先返回 `group.icon`，否则回落 `group.name` 首个有效字符（复用纯字符串逻辑）。
- `src/composables/showcase.test.ts`（新建）：覆盖上述全部纯函数的正常与边界用例。

### 状态与 Composable 层
- `src/composables/useShowcase.ts`（新建，A 形态模块级共享）
  - 持有模块级 `showcase = ref(false)`，首次调用时从 `localStorage.getItem('nav.showcaseMode.v1')` 初始化，异常静默降级。
  - 暴露只读 `showcase: Readonly<Ref<boolean>>` 及 `setShowcase(next)`、`toggleShowcase()`、`enterShowcase()`、`exitShowcase()`。
  - 退出登录不清除该浏览器偏好（与 `useGroupCollapse` 一致）。
- `src/composables/useHotkeys.ts`（扩展）
  - `HotkeyHandlers` 新增可选回调：`toggleShowcase?: () => void`、`nextWallpaper?: () => void`、`addBookmark?: () => void`、`canRunSingleKey?: () => boolean`。
  - 单键 `h` / `w` / `n` 严格校验：`!isTyping(target)`、`!event.ctrlKey && !event.metaKey && !event.altKey`、`!event.repeat`、且 `canRunSingleKey()` 为真。

### 视图组件层
- `src/components/home/VerticalRail.vue`（新建）
  - 仅在桌面端且 `showcase === true` 时显示；宽度 `56px`、外边距 `22px`、圆角 `var(--r-launcher)`，复用 `--glass-launcher` 与 `--blur-launcher`（与 `.launcher` 互斥渲染，始终只保持**一层**常驻 `backdrop-filter`）。
  - 内含：展开按钮（`aria-label="展开书签面板"`）、搜索按钮（`aria-label="搜索书签"`）、可纵向滚动的分组图标列表（每个按钮带 `title` 和 `aria-label="定位到分组 <name>"`）、底部设置按钮。
- `src/components/home/ShowcasePill.vue`（新建）
  - 放在 `.app` 内、`.launcher` **之外**（`position: fixed; z-index: 15`），复用 `--glass-launcher` + `--blur-panel`。
  - 桌面端固定右下角（`right: 22px; bottom: 22px`）：显示 `HH:MM` 时钟 + 上/下一张壁纸按钮（主题数 > 1 时可点）+ 赏图/展开切换按钮。
  - 移动端（`≤640px`）：仅在 `showcase === true` 时于底部居中显示（`bottom: max(18px, env(safe-area-inset-bottom))`），提供「展开书签」与「下一张壁纸」。
  - 时钟采用对齐到下一整分钟的 `setTimeout` + 60s 间隔（或 15s 轻量校准），组件卸载时 `clearTimeout`/`clearInterval`。
- `src/components/home/Wallpaper.vue`（重构无缝淡入）
  - 引入 `previous` 快照状态（记录上一张已 `loaded === true` 的 `{ base, portrait }`）。
  - 当当前壁纸 `id` 变化且上一张已加载完成时，保留旧层 `<picture class="wallpaper__layer wallpaper__layer--prev">` 显示，新层 `<picture class="wallpaper__layer wallpaper__layer--curr">` 从 `opacity: 0` 加载，触发 `@load` 后翻为 `is-loaded`（`opacity: 1`），在 `transitionend`（或 `450ms` 兜底 timer）后清空 `previous`。
  - 首次加载（无 `previous`）时仍依赖 `.wallpaper__lqip`，不改变首屏请求模式。
  - 双击空白壁纸触发赏图态：在 `App.vue` 的 `.app` 根容器上监听 `@dblclick`，仅当 `auth.loggedIn && panel === null && event.target === event.currentTarget` 时触发 `toggleShowcase()`（这样既不把壁纸层提进 `.app`，又能精准命中右侧空白区域，完全遵守层叠铁律一！）。
- `src/components/home/TopBar.vue`（微调）
  - 新增收起至赏图态的 `IconButton`（`label="收起为赏图模式"`），`emit('collapse')`。
- `src/components/home/GroupPanel.vue`（微调）
  - 为 `<section class="panel">` 补充 `:data-group-id="entry.group.id"`，供点击左轨分组图标后定位 `document.querySelector('[data-group-id="..."]')?.scrollIntoView({ behavior: 'smooth', block: 'start' })`。
- `src/components/panels/WallpaperPicker.vue`（修复触屏删除）
  - 复用 `groupWallpaperThemes()`，并在 `@media (max-width: 640px), (hover: none)` 下将 `.tile__remove` 设为 `opacity: 1; width: 24px; height: 24px;`。

## 2. 关键交互时序

1. **左轨点击分组图标**：
   `exitShowcase()` → `collapse.expand(groupId)` → `await nextTick()` → 定位 `[data-group-id="${groupId}"]` 并 `scrollIntoView({ behavior: 'smooth', block: 'start' })`。
2. **赏图态按 `/` 或 `Ctrl+K`**：
   `if (showcase.value) exitShowcase()` → `await nextTick()` → `searchBox.value?.focus()`。
3. **壁纸快速轮换**：
   `App.vue` 封装 `stepWallpaper(delta: 1 | -1)`，基于当前屏幕方向和 `groupWallpaperThemes()` 计算目标壁纸 id，调用 `settings.selectWallpaper(target.id)`。

## 3. 风险与回滚点

- **层叠风险**：`.app` 双击监听绝不拦截子元素事件（严格判 `event.target === event.currentTarget`）；`ShowcasePill` 必须在 `.launcher` 外部，避免受 `backdrop-filter` 包含块裁切。
- **模糊性能风险**：桌面端 `.launcher` 与 `.rail` 通过 `v-if / v-else` 互斥，不同时存在两层大面积模糊；`ShowcasePill` 面积极小，且移动端关闭模糊降档遵循 `--blur-panel`。
- **回滚点**：所有变更集中在前端组件与 2 个新 composable，零后端/数据库改动，可随时完整回退。
