<script lang="ts">
import { ref } from 'vue'
import { parseFrequentCollapsed } from '@/composables/frequent'

const STORAGE_KEY = 'nav.frequentCollapsed.v1'
const collapsed = ref(false)
let initialized = false

function initCollapsed(): void {
  if (initialized) return
  initialized = true
  try {
    collapsed.value = parseFrequentCollapsed(localStorage.getItem(STORAGE_KEY))
  } catch {
    // 浏览器禁用存储时静默降级为默认展开
  }
}

function persistCollapsed(): void {
  try {
    localStorage.setItem(STORAGE_KEY, collapsed.value ? '1' : '0')
  } catch {
    // 写入配额满或被禁用时保留当次内存状态
  }
}
</script>

<script setup lang="ts">
// ref 已由上面的普通 <script> 导入，两块同处一个模块作用域，不能重复导入
import { computed } from 'vue'
import FallbackIcon from '@/components/ui/FallbackIcon.vue'
import { pickFrequentBookmarks } from '@/composables/frequent'
import { useFilter } from '@/composables/useFilter'
import { useSelection } from '@/composables/useSelection'
import { useDataStore } from '@/stores/data'
import type { Bookmark } from '@/types'

initCollapsed()

const data = useDataStore()
const { query } = useFilter()
const selection = useSelection()

const items = computed(() => pickFrequentBookmarks(data.bookmarks, 8))
/** 仅在非搜索态、非批量整理态且至少存在 1 条置顶或访问过的书签时展示 */
const visible = computed(() => query.value.trim() === '' && !selection.organizing.value && items.value.length > 0)

/** 记录加载失败的图标键（id:updatedAt），换新图标后会自动重试 */
const failedIconKeys = ref(new Set<string>())

function iconKey(bookmark: Bookmark): string {
  return `${bookmark.id}:${bookmark.updatedAt}`
}

function showIcon(bookmark: Bookmark): boolean {
  return bookmark.hasIcon && !failedIconKeys.value.has(iconKey(bookmark))
}

function markIconFailed(bookmark: Bookmark): void {
  const next = new Set(failedIconKeys.value)
  next.add(iconKey(bookmark))
  failedIconKeys.value = next
}

function toggle(): void {
  collapsed.value = !collapsed.value
  persistCollapsed()
}

function onHeadClick(event: MouseEvent): void {
  // 按钮保留冒泡以关闭其他卡片菜单，这里排除按钮避免切换两次
  if (event.target instanceof Element && event.target.closest('button') !== null) return
  toggle()
}

function onAuxClick(event: MouseEvent, id: string): void {
  if (event.button === 1) data.recordVisit(id)
}
</script>

<template>
  <section
    v-if="visible"
    class="frequent"
    :class="{ 'is-collapsed': collapsed }"
    aria-label="常用与置顶"
  >
    <header class="frequent__head" @click="onHeadClick">
      <button
        class="frequent__toggle"
        type="button"
        :aria-label="collapsed ? '展开常用快捷' : '收起常用快捷'"
        :aria-expanded="!collapsed"
        @click="toggle"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="m9 5 7 7-7 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
      <h2 class="frequent__title">常用快捷</h2>
      <span class="frequent__count">{{ items.length }}</span>
    </header>

    <ul v-if="!collapsed" class="frequent__list">
      <li v-for="bookmark in items" :key="bookmark.id" class="frequent__cell">
        <a
          class="frequent__item"
          :class="{ 'is-pinned': bookmark.pinned }"
          :href="bookmark.url"
          target="_blank"
          rel="noopener noreferrer"
          :title="bookmark.description ?? bookmark.url"
          @click="data.recordVisit(bookmark.id)"
          @auxclick="onAuxClick($event, bookmark.id)"
        >
          <img
            v-if="showIcon(bookmark)"
            class="frequent__icon"
            :src="`/icons/${bookmark.id}.webp?v=${bookmark.updatedAt}`"
            alt=""
            width="20"
            height="20"
            loading="lazy"
            decoding="async"
            @error="markIconFailed(bookmark)"
          />
          <FallbackIcon v-else class="frequent__icon" :title="bookmark.title" :url="bookmark.url" />

          <span class="frequent__label">{{ bookmark.title }}</span>

          <span v-if="bookmark.pinned" class="frequent__pin" title="已置顶" aria-hidden="true">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M16 3a1 1 0 0 1 .7.3l4 4a1 1 0 0 1-.2 1.56l-3.3 2.13-.76 4.58a1 1 0 0 1-1.7.54l-2.8-2.8-5.1 5.1a1 1 0 1 1-1.42-1.42l5.1-5.1-2.8-2.8a1 1 0 0 1 .54-1.7l4.58-.76 2.13-3.3A1 1 0 0 1 16 3Z" />
            </svg>
          </span>
        </a>
      </li>
    </ul>
  </section>
</template>

<style scoped>
/* 首页常驻区域严禁额外 backdrop-filter，仅用半透明玻璃令牌 */
.frequent {
  margin-bottom: 14px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--stroke);
}

.frequent.is-collapsed {
  padding-bottom: 6px;
}

.frequent__head {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 26px;
  padding: 0 6px;
  cursor: pointer;
}

.frequent__toggle {
  display: grid;
  place-items: center;
  flex: 0 0 24px;
  height: 24px;
  color: var(--text-2);
  border-radius: var(--r-card);
}

.frequent__toggle:hover {
  background: var(--glass-card-hover);
  color: var(--text);
}

.frequent__toggle svg {
  transform: rotate(90deg);
  transition: transform var(--dur) var(--ease);
}

.is-collapsed .frequent__toggle svg {
  transform: rotate(0deg);
}

.frequent__title {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--text-2);
}

.frequent__count {
  font-size: 11px;
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
}

.frequent__list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(136px, 1fr));
  gap: 6px;
  margin-top: 6px;
}

.frequent__cell {
  min-width: 0;
}

.frequent__item {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  padding: 5px 8px;
  background: var(--glass-card);
  border: 1px solid var(--stroke);
  border-radius: var(--r-card);
  transition: background var(--dur) var(--ease), border-color var(--dur) var(--ease);
}

.frequent__item:hover {
  background: var(--glass-card-hover);
  border-color: var(--stroke-strong);
}

.frequent__item .frequent__icon {
  flex: 0 0 auto;
  width: 20px;
  height: 20px;
  border-radius: 5px;
  object-fit: cover;
  font-size: 10px;
}

.frequent__label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
  line-height: 1.35;
  color: var(--text);
}

.frequent__pin {
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  color: var(--accent);
}

@media (max-width: 640px) {
  .frequent__head {
    height: 36px;
  }

  .frequent__toggle {
    flex-basis: 32px;
    height: 32px;
  }

  .frequent__list {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
