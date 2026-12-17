<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { api, onSessionExpiry, sessionSignal } from '@/api/client'
import BatchActionBar from '@/components/home/BatchActionBar.vue'
import BookmarkGrid from '@/components/home/BookmarkGrid.vue'
import SearchBox from '@/components/home/SearchBox.vue'
import ShowcasePill from '@/components/home/ShowcasePill.vue'
import TopBar from '@/components/home/TopBar.vue'
import VerticalRail from '@/components/home/VerticalRail.vue'
import Wallpaper from '@/components/home/Wallpaper.vue'
import LoginScreen from '@/components/login/LoginScreen.vue'
import BookmarkForm from '@/components/panels/BookmarkForm.vue'
import GroupForm from '@/components/panels/GroupForm.vue'
import SettingsPanel from '@/components/panels/SettingsPanel.vue'
import SlidePanel from '@/components/panels/SlidePanel.vue'
import Toast from '@/components/ui/Toast.vue'
import { useFilter } from '@/composables/useFilter'
import { useDrag } from '@/composables/useDrag'
import { useGroupCollapse } from '@/composables/useGroupCollapse'
import { useHotkeys } from '@/composables/useHotkeys'
import { provideHomeContext } from '@/composables/homeContext'
import type { CardActions } from '@/composables/homeContext'
import { groupWallpaperThemes, stepWallpaperTheme } from '@/composables/showcase'
import { useSelection } from '@/composables/useSelection'
import { useShowcase } from '@/composables/useShowcase'
import { useToast } from '@/composables/useToast'
import { useAuthStore } from '@/stores/auth'
import { useDataStore } from '@/stores/data'
import { useSettingsStore } from '@/stores/settings'
import type { Bookmark, Group, WallpaperOrientation } from '@/types'

const auth = useAuthStore()
const stopSessionExpiry = onSessionExpiry(auth.markUnauthorized)
const data = useDataStore()
const settings = useSettingsStore()
const toast = useToast()
const drag = useDrag()
const collapse = useGroupCollapse()
const selection = useSelection()
const { showcase, toggleShowcase, enterShowcase, exitShowcase } = useShowcase()
const { query: searchQuery, clear: clearSearch } = useFilter()

const searchBox = ref<InstanceType<typeof SearchBox> | null>(null)

// ---------------- 面板 ----------------

type PanelKind =
  | 'add-bookmark'
  | 'edit-bookmark'
  | 'add-group'
  | 'edit-group'
  | 'settings'

const panel = ref<PanelKind | null>(null)
const activeBookmark = ref<Bookmark | null>(null)
const activeGroup = ref<Group | null>(null)
const prefill = ref<{ url?: string; title?: string }>({})

const PANEL_TITLES: Record<PanelKind, string> = {
  'add-bookmark': '添加书签',
  'edit-bookmark': '编辑书签',
  'add-group': '新建分组',
  'edit-group': '编辑分组',
  settings: '设置',
}

const panelTitle = computed(() => (panel.value === null ? '' : PANEL_TITLES[panel.value]))

function closePanel(): void {
  panel.value = null
  activeBookmark.value = null
  activeGroup.value = null
  prefill.value = {}
}

function addBookmarkTo(group?: Group): void {
  activeBookmark.value = null
  activeGroup.value = group ?? data.groups[0] ?? null
  panel.value = 'add-bookmark'
}

const actions: CardActions = {
  edit: (bookmark) => {
    activeBookmark.value = bookmark
    panel.value = 'edit-bookmark'
  },
  remove: (bookmark) => data.removeBookmark(bookmark.id),
  move: (bookmark, groupId) => void moveBookmark(bookmark, groupId),
  addBookmark: (group) => addBookmarkTo(group),
  editGroup: (group) => {
    activeGroup.value = group
    panel.value = 'edit-group'
  },
  addGroup: () => {
    panel.value = 'add-group'
  },
}

async function moveBookmark(bookmark: Bookmark, groupId: string): Promise<void> {
  // 先记下名字：请求期间分组可能被改名，提示以点下去时看到的为准
  const name = data.groups.find((group) => group.id === groupId)?.name
  if (name === undefined) return
  const session = sessionSignal()
  const ok = await data.updateBookmark(bookmark.id, { groupId })
  if (ok && !session.aborted) toast.show(`已移到「${name}」`)
}

provideHomeContext({ drag, actions })

// ---------------- 赏图态与壁纸主题轮换 ----------------

const orientationQuery = window.matchMedia('(orientation: portrait)')
const portraitNow = ref(orientationQuery.matches)

function syncOrientation(event: MediaQueryList | MediaQueryListEvent): void {
  portraitNow.value = event.matches
}

const preferredOrientation = computed<WallpaperOrientation>(() =>
  portraitNow.value ? 'portrait' : 'landscape',
)

const wallpaperThemes = computed(() =>
  groupWallpaperThemes(settings.wallpapers, preferredOrientation.value),
)

const canSwitchWallpaper = computed(() => wallpaperThemes.value.length > 1)

async function stepWallpaper(delta: 1 | -1): Promise<void> {
  const current = settings.currentWallpaper
  const target = stepWallpaperTheme(
    wallpaperThemes.value,
    current?.id ?? null,
    current?.pairId ?? null,
    delta,
  )
  if (target === null) return
  await settings.selectWallpaper(target.id)
}

async function focusSearch(): Promise<void> {
  if (!auth.loggedIn || panel.value !== null) return
  if (showcase.value) {
    exitShowcase()
    await nextTick()
  }
  searchBox.value?.focus()
}

/** 桌面端点击左轨分组图标：切回展开态、清空可能遮挡目标的搜索过滤、展开被折叠组并滚动到位 */
async function jumpToGroup(groupId: string): Promise<void> {
  if (showcase.value) exitShowcase()
  if (searchQuery.value.trim() !== '') clearSearch()
  collapse.expand(groupId)
  await nextTick()
  const target = Array.from(document.querySelectorAll<HTMLElement>('[data-group-id]')).find(
    (el) => el.dataset.groupId === groupId,
  )
  const behavior: ScrollBehavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 'auto'
    : 'smooth'
  target?.scrollIntoView({ behavior, block: 'start' })
}

/** 双击桌面右侧壁纸空白区切换赏图态；严格判 target === currentTarget，不误伤子控件 */
function onAppDblClick(event: MouseEvent): void {
  if (!auth.loggedIn || panel.value !== null) return
  if (event.target !== event.currentTarget) return
  if (window.matchMedia('(max-width: 640px)').matches) return
  toggleShowcase()
}

// ---------------- 快捷键 ----------------

useHotkeys({
  focusSearch: () => void focusSearch(),
  escape: () => {
    // 优先级：先关闭滑出面板，其次退出批量整理模式，最后清空搜索
    if (panel.value !== null) {
      closePanel()
      return
    }
    if (selection.organizing.value) {
      selection.exit()
      return
    }
    if (searchQuery.value !== '') clearSearch()
  },
  toggleShowcase: () => toggleShowcase(),
  nextWallpaper: () => void stepWallpaper(1),
  addBookmark: () => addBookmarkTo(),
  canRunSingleKey: () => auth.loggedIn && panel.value === null && !selection.organizing.value,
})

/**
 * 过滤状态或批量整理状态下禁用拖拽：
 * 过滤后只剩子集，提交排序会被服务端判为「缺项」直接 400；
 * 批量整理态点选书签时也不应误触发拖拽。
 */
watch(
  () => searchQuery.value.trim() !== '' || selection.organizing.value,
  (disabled) => {
    drag.enabled.value = !disabled
  },
  { immediate: true },
)

// 进入赏图态时自动退出整理模式，避免底部批量栏与赏图胶囊重叠
watch(showcase, (inShowcase) => {
  if (inShowcase && selection.organizing.value) selection.exit()
})

// 书签数据变化（删除、刷新等）时自动剔除已不存在的选中 id
watch(
  () => data.bookmarks,
  (list) => {
    if (selection.count.value === 0) return
    selection.prune(new Set(list.map((item) => item.id)))
  },
)

// ---------------- 启动 ----------------

const booting = ref(true)
const bootError = ref<string | null>(null)

async function loadAll(session: AbortSignal): Promise<boolean> {
  if (session.aborted) return false
  const payload = await api.bootstrap()
  if (session.aborted) return false
  data.applyBootstrap(payload)
  settings.applyBootstrap(payload)
  return true
}

async function bootstrap(): Promise<void> {
  const session = sessionSignal()
  try {
    if (!(await loadAll(session)) || session.aborted) return
    auth.markLoggedIn()
    bootError.value = null
    openPrefilledAdd()
  } catch {
    if (!session.aborted) bootError.value = '无法连接到服务器，请确认服务已启动'
  }
}

/** 导入之后要把分组与书签重新拉一遍 */
async function reload(): Promise<void> {
  const session = sessionSignal()
  try {
    // 待删除项在服务端还在，不先提交的话拉回来它又会出现
    await data.flushPendingDeletes()
    await loadAll(session)
  } catch {
    if (!session.aborted) toast.error('刷新数据失败，请重试')
  }
}

async function logout(): Promise<void> {
  const session = sessionSignal()
  closePanel()
  selection.exit()
  // 主动退出前仍提交可撤销删除；掉线时清掉队列，不能跨会话重放。
  await data.flushPendingDeletes()
  if (!session.aborted) await auth.logout()
}

watch(
  () => auth.loggedIn,
  (loggedIn) => {
    if (loggedIn) {
      if (!data.loaded) void bootstrap()
      return
    }

    closePanel()
    selection.exit()
    drag.end()
    clearSearch()
    data.reset()
    settings.reset()
    toast.clear()
    bootError.value = null
    void settings.loadPublicManifest()
  },
  // API 一判定会话失效就清空；不能等旧请求的 await 继续后再做。
  { flush: 'sync' },
)

/** bookmarklet 跳过来时带的 #add?url=&title=，登录后自动开面板预填 */
let prefillHandled = false

function openPrefilledAdd(): void {
  if (prefillHandled) return
  prefillHandled = true

  const hash = location.hash
  if (!hash.startsWith('#add')) return

  // 必须用 URLSearchParams：服务端生成的查询串里空格是 +，
  // decodeURIComponent 不会把 + 还原成空格
  const index = hash.indexOf('?')
  const params = new URLSearchParams(index === -1 ? '' : hash.slice(index + 1))
  const url = params.get('url')
  const title = params.get('title')
  if (url === null && title === null) return

  prefill.value = {
    ...(url === null ? {} : { url }),
    ...(title === null ? {} : { title }),
  }
  activeGroup.value = data.groups[0] ?? null
  panel.value = 'add-bookmark'
  // 清掉 hash，刷新时不要又弹一次
  history.replaceState(null, '', location.pathname)
}

onMounted(async () => {
  orientationQuery.addEventListener('change', syncOrientation)
  await bootstrap()
  // 未登录时要给登录屏一个背景，用公开的静态 manifest 兜底
  await settings.loadPublicManifest()
  booting.value = false
})

onBeforeUnmount(() => {
  stopSessionExpiry()
  orientationQuery.removeEventListener('change', syncOrientation)
})

/** 强调色写到根节点，全站取色都从这里来 */
const rootStyle = computed(() => ({ '--accent': settings.accent }))
</script>

<template>
  <!--
    壁纸必须放在 .app 外面。
    .app 是 z-index:1 的层叠上下文，壁纸放在里面时它就成了「定位元素 + z-index:0」，
    按 CSS 绘制顺序，定位元素（第 6 层）会盖住非定位的静态内容（第 3、5 层），
    于是搜索框、连接失败提示、空状态这些静态块连一个像素都画不出来，
    还被那层不透明的 scrim 挡掉点击。
    移到外面后 .app 整体位于壁纸之上，内部就不必逐处补 z-index。
  -->
  <Wallpaper :key="auth.loggedIn ? 'private' : 'public'" />

  <div class="app" :style="rootStyle" @dblclick="onAppDblClick">
    <template v-if="!booting">
      <p v-if="bootError" class="app__error">{{ bootError }}</p>

      <LoginScreen v-else-if="!auth.loggedIn" />

      <template v-else>
        <div v-if="!showcase" class="launcher" :class="{ 'is-organizing': selection.organizing.value }">
          <!--
            启动器：顶栏、搜索框、分组列表都装进左侧这一块毛玻璃，右侧留给壁纸人物。
            全页常驻大面积元素只有它或 VerticalRail 一层 backdrop-filter。
            SlidePanel、Toast、ShowcasePill、BatchActionBar 必须留在它外面：带 backdrop-filter
            的祖先会成为 fixed 后代的包含块，放进来就会被限制在面板范围内，还会被 overflow: hidden 裁掉。
          -->
          <TopBar
            @add="addBookmarkTo()"
            @settings="panel = 'settings'"
            @collapse="enterShowcase()"
          />

          <!-- 搜索框放在不滚动的区域，滚动网格时它一直在 -->
          <div class="app__search">
            <SearchBox ref="searchBox" />
          </div>

          <main class="app__main">
            <!-- 数据没到之前不渲染网格，避免空状态一闪而过 -->
            <BookmarkGrid v-if="data.loaded" />
          </main>
        </div>

        <VerticalRail
          v-else
          @expand="exitShowcase()"
          @search="void focusSearch()"
          @select-group="void jumpToGroup($event)"
          @settings="panel = 'settings'"
        />

        <!-- 整理模式下隐藏赏图胶囊，避免与底部批量操作条视觉争抢或重叠 -->
        <ShowcasePill
          v-if="!selection.organizing.value"
          :showcase="showcase"
          :can-switch-wallpaper="canSwitchWallpaper"
          @prev-wallpaper="void stepWallpaper(-1)"
          @next-wallpaper="void stepWallpaper(1)"
          @toggle-showcase="toggleShowcase()"
        />

        <BatchActionBar v-if="!showcase" />
      </template>
    </template>

    <SlidePanel v-if="auth.loggedIn" :open="panel !== null" :title="panelTitle" @close="closePanel">
      <!-- key 让每次打开都拿到全新实例，表单里的初始值才会跟着换 -->
      <BookmarkForm
        v-if="panel === 'add-bookmark' || panel === 'edit-bookmark'"
        :key="activeBookmark?.id ?? 'new-bookmark'"
        :bookmark="activeBookmark"
        :default-group-id="activeGroup?.id"
        :prefill="prefill"
        @saved="closePanel"
        @cancel="closePanel"
      />

      <GroupForm
        v-else-if="panel === 'add-group' || panel === 'edit-group'"
        :key="activeGroup?.id ?? 'new-group'"
        :group="activeGroup"
        @saved="closePanel"
        @cancel="closePanel"
      />

      <SettingsPanel v-else-if="panel === 'settings'" @logout="logout" @imported="reload" />
    </SlidePanel>

    <Toast />
  </div>
</template>

<style scoped>
.app {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  height: 100%;
}

/* 允许用 backdrop-filter 的容器之一；面板本身不动，书签列表在 .app__main 里滚动 */
.launcher {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  /* 样稿只写了 clamp，641～663px 宽时最小值 620px 加外边距会溢出，用 min() 兜底 */
  width: min(var(--launcher-w), calc(100% - 44px));
  margin: 22px;
  overflow: hidden;
  background: var(--glass-launcher);
  border: 1px solid var(--stroke);
  border-radius: var(--r-launcher);
  box-shadow: 0 30px 80px rgb(0 0 0 / 0.35);
  backdrop-filter: blur(var(--blur-launcher)) saturate(1.25);
}

.app__search {
  flex: 0 0 auto;
  padding: 0 16px;
  border-bottom: 1px solid var(--stroke);
}

.app__main {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 16px 20px;
}

/* 批量整理模式下给底部留足滚动空间，避免最底行书签被固定操作条遮挡 */
.launcher.is-organizing .app__main {
  padding-bottom: 96px;
}

.app__error {
  display: grid;
  place-content: center;
  height: 100%;
  font-size: 14px;
  color: var(--text-2);
}

/* 窄屏铺满全屏，模糊由令牌降一档 */
@media (max-width: 640px) {
  .launcher {
    width: 100%;
    margin: 0;
    border: none;
    border-radius: 0;
    box-shadow: none;
  }

  /* 移动端批量操作条会折行增高，底部留足滚动空间避免遮挡最底行书签 */
  .launcher.is-organizing .app__main {
    padding-bottom: calc(148px + env(safe-area-inset-bottom));
  }
}
</style>
