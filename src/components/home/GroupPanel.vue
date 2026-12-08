<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import BookmarkCard from '@/components/home/BookmarkCard.vue'
import { useFilter } from '@/composables/useFilter'
import { useGroupCollapse } from '@/composables/useGroupCollapse'
import { useHomeContext } from '@/composables/homeContext'
import { useSelection } from '@/composables/useSelection'
import { useDataStore } from '@/stores/data'
import type { GroupWithBookmarks } from '@/stores/data'
import type { Bookmark } from '@/types'

/** 超过该数量时先内联确认，避免误点一次弹出过多标签页 */
const OPEN_ALL_CONFIRM_THRESHOLD = 5

const props = defineProps<{ entry: GroupWithBookmarks; groupIndex: number }>()

// 高亮区间来自搜索，直接在这里取，省得把整张表 prop 透传下来
const data = useDataStore()
const { result, query, activeBookmark } = useFilter()
const { drag, actions } = useHomeContext()
const collapse = useGroupCollapse()
const selection = useSelection()

const searchHasMatches = computed(() => result.value.visibleIds !== null)
// 搜索只改变显示，不改保存的偏好；无匹配时首页仍按原来的折叠状态展示。
const collapsed = computed(() => !searchHasMatches.value && collapse.isCollapsed(props.entry.group.id))
const collapseLabel = computed(() => searchHasMatches.value
  ? `搜索中已展开「${props.entry.group.name}」`
  : `${collapsed.value ? '展开' : '收起'}「${props.entry.group.name}」`)

/**
 * 过滤状态下不给拖：重排接口要求带上该分组的**全部**书签 id，
 * 而过滤后只剩子集，提交上去会被服务端判为「缺项」直接 400。
 * 整理模式下也禁用拖拽；窄屏同样不给拖，由 canDrag 负责。
 */
const filtering = computed(() => query.value.trim() !== '')
const draggable = computed(() => !filtering.value && !selection.organizing.value && drag.canDrag.value)

/** 当前分组里实际可见的书签 id：搜索过滤时仅勾选可见项，避免误删隐藏项 */
const visibleBookmarkIds = computed(() => props.entry.bookmarks.map((bookmark) => bookmark.id))
const groupAllSelected = computed(() => selection.isGroupSelected(visibleBookmarkIds.value))
const groupSelectLabel = computed(() =>
  `${groupAllSelected.value ? '取消全选' : '全选'}「${props.entry.group.name}」的书签`,
)
const openAllLabel = computed(() => `打开「${props.entry.group.name}」的全部书签`)

const confirmOpenAll = ref(false)

watch(
  [() => selection.organizing.value, () => props.entry.bookmarks.length],
  ([organizing, length]) => {
    if (organizing || length <= OPEN_ALL_CONFIRM_THRESHOLD) {
      confirmOpenAll.value = false
    }
  },
)

function openAllBookmarks(): void {
  confirmOpenAll.value = false
  for (const bookmark of props.entry.bookmarks) {
    window.open(bookmark.url, '_blank', 'noopener,noreferrer')
    data.recordVisit(bookmark.id)
  }
}

function onOpenAllClick(): void {
  const count = props.entry.bookmarks.length
  if (count === 0) return
  if (count <= OPEN_ALL_CONFIRM_THRESHOLD) {
    openAllBookmarks()
    return
  }
  confirmOpenAll.value = !confirmOpenAll.value
}

function toggleGroupSelection(): void {
  selection.toggleGroup(visibleBookmarkIds.value)
}

/**
 * 标题栏整条可拖，但从「添加」「编辑」按钮上按下时不能起拖。
 * dragstart 的 target 是标题栏本身而不是按钮，只能在按下那一刻记住落点。
 */
let pressedOnButton = false
let draggedHead = false

function onHeadPointerDown(event: PointerEvent): void {
  draggedHead = false
  pressedOnButton = event.target instanceof Element && event.target.closest('button') !== null
}

function onHeadDragStart(event: DragEvent): void {
  if (pressedOnButton || !draggable.value) {
    event.preventDefault()
    return
  }
  draggedHead = true
  drag.startGroup(event, props.entry.group)
}

function toggleCollapse(): void {
  if (!searchHasMatches.value) collapse.toggle(props.entry.group.id)
}

function onHeadClick(event: MouseEvent): void {
  // 拖拽之后的 click 不算折叠；下一次 pointerdown 才开始一次新的正常点击。
  // 按钮只在这里排除，仍须冒泡到 document 以关闭其他分组的卡片菜单。
  if (draggedHead || (event.target instanceof Element && event.target.closest('button'))) return
  toggleCollapse()
}

function onCardRemove(bookmark: Bookmark): void {
  actions.remove(bookmark)
}
</script>

<template>
  <section
    class="panel"
    :data-group-id="entry.group.id"
    :class="{
      'is-collapsed': collapsed,
      'is-organizing': selection.organizing.value,
      'is-dragging-over': drag.isDropAtEnd(entry.group.id, entry.bookmarks.length),
    }"
    @dragover.prevent="drag.overGroupBody(entry.group.id)"
    @drop.prevent="drag.dropBookmark()"
  >
    <header
      class="panel__head"
      :class="{ 'is-draggable': draggable }"
      :draggable="draggable ? 'true' : undefined"
      @pointerdown="onHeadPointerDown"
      @click="onHeadClick"
      @dragstart="onHeadDragStart"
      @dragend="drag.end()"
    >
      <button
        class="panel__toggle"
        type="button"
        :aria-label="collapseLabel"
        :title="searchHasMatches ? '搜索期间自动展开，清空搜索后恢复' : collapseLabel"
        :aria-expanded="!collapsed"
        :disabled="searchHasMatches"
        @click="toggleCollapse"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="m9 5 7 7-7 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
      <span v-if="entry.group.icon" class="panel__icon" aria-hidden="true">{{ entry.group.icon }}</span>
      <h2 class="panel__name" :title="entry.group.name">{{ entry.group.name }}</h2>
      <span class="panel__count">{{ entry.bookmarks.length }}</span>

      <!-- 桌面端悬停或键盘聚焦进来才出现，整理态与窄屏常显 -->
      <span class="panel__tools">
        <template v-if="selection.organizing.value">
          <button
            v-if="entry.bookmarks.length > 0"
            class="panel__select-all"
            :class="{ 'is-selected': groupAllSelected }"
            type="button"
            :aria-label="groupSelectLabel"
            :aria-pressed="groupAllSelected"
            @click="toggleGroupSelection"
          >
            {{ groupAllSelected ? '取消本组' : '全选本组' }}
          </button>
        </template>
        <template v-else>
          <button
            class="panel__tool"
            type="button"
            aria-label="添加"
            title="添加书签到这个分组"
            @click="actions.addBookmark(entry.group)"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
            </svg>
          </button>
          <button
            class="panel__tool"
            type="button"
            aria-label="编辑"
            title="编辑分组"
            @click="actions.editGroup(entry.group)"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M4 20h4L19 9l-4-4L4 16v4Z" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" />
            </svg>
          </button>
          <button
            v-if="entry.bookmarks.length > 0"
            class="panel__tool"
            :class="{ 'is-active': confirmOpenAll }"
            type="button"
            :aria-label="openAllLabel"
            :title="openAllLabel"
            :aria-expanded="entry.bookmarks.length > OPEN_ALL_CONFIRM_THRESHOLD ? confirmOpenAll : undefined"
            @click="onOpenAllClick"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M14 5h5v5M19 5l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"
                stroke="currentColor"
                stroke-width="1.9"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>
        </template>
      </span>
    </header>

    <!-- 组内书签较多时在标题下方展示轻量内联确认，避免原生 confirm 阻塞或被拦截 -->
    <div
      v-if="confirmOpenAll && !selection.organizing.value && entry.bookmarks.length > OPEN_ALL_CONFIRM_THRESHOLD"
      class="panel__confirm"
      role="region"
      :aria-label="`确认打开「${entry.group.name}」的全部书签`"
    >
      <p class="panel__confirm-text">
        将打开 {{ entry.bookmarks.length }} 个标签页，可能受浏览器弹窗策略拦截
      </p>
      <div class="panel__confirm-actions">
        <button class="panel__confirm-btn panel__confirm-btn--primary" type="button" @click="openAllBookmarks">
          确认打开
        </button>
        <button class="panel__confirm-btn" type="button" @click="confirmOpenAll = false">
          取消
        </button>
      </div>
    </div>

    <p v-if="!collapsed && entry.bookmarks.length === 0" class="panel__empty">拖动书签到这里，或点 +</p>

    <!-- 卸载卡片才能同时移除 Tab 目标和 Teleport 菜单。排序数据仍保持全量。 -->
    <ul v-else-if="!collapsed" class="panel__grid">
      <li
        v-for="(bookmark, index) in entry.bookmarks"
        :key="bookmark.id"
        class="panel__cell"
        :class="{ 'is-drop-before': drag.isDropBefore(entry.group.id, index) && !filtering }"
        @dragover.prevent="drag.overBookmark($event, entry.group.id, index)"
        @drop.prevent="drag.dropBookmark()"
      >
        <BookmarkCard
          :bookmark="bookmark"
          :highlight="result.highlights.get(bookmark.id)"
          :active="activeBookmark?.id === bookmark.id"
          :organizing="selection.organizing.value"
          :selected="selection.isSelected(bookmark.id)"
          :drag="
            draggable
              ? {
                  onStart: (event: DragEvent) => drag.startBookmark(event, bookmark),
                  onEnd: drag.end,
                }
              : undefined
          "
          @edit="actions.edit(bookmark)"
          @remove="onCardRemove(bookmark)"
          @move="actions.move(bookmark, $event)"
          @toggle-select="selection.toggle(bookmark.id)"
        />
      </li>
    </ul>
  </section>
</template>

<style scoped>
/*
  分组不再有自己的底色和模糊：整块启动器面板只有一层 backdrop-filter。
  保留 1px 透明边框，拖到分组末尾时变成强调色，作为落点反馈。
*/
.panel {
  border: 1px solid transparent;
  border-radius: var(--r-card);
  transition: border-color var(--dur) var(--ease);
}

.panel.is-dragging-over {
  border-color: var(--accent);
}

.panel__head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  height: 26px;
  padding: 0 6px;
  cursor: pointer;
}

.panel__toggle {
  display: grid;
  place-items: center;
  flex: 0 0 24px;
  height: 24px;
  color: var(--text-2);
  border-radius: var(--r-card);
}

.panel__toggle:hover:not(:disabled) {
  background: var(--glass-card-hover);
  color: var(--text);
}

.panel__toggle svg {
  transform: rotate(90deg);
  transition: transform var(--dur) var(--ease);
}

.is-collapsed .panel__toggle svg {
  transform: rotate(0deg);
}

/* 整条标题栏就是分组的拖拽把手；按钮上保持 base.css 的 pointer */
.panel__head.is-draggable {
  cursor: grab;
}

.panel__head.is-draggable:active {
  cursor: grabbing;
}

.panel__icon {
  font-size: 13px;
  line-height: 1;
}

.panel__name {
  flex: 0 1 auto;
  min-width: 0;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.panel__count {
  font-size: 11px;
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
}

/* 顶到右边；用透明度隐藏而不是 display: none，显隐时标题栏不跳 */
.panel__tools {
  display: flex;
  gap: 2px;
  margin-left: auto;
  opacity: 0;
  transition: opacity var(--dur) var(--ease);
}

.panel:hover .panel__tools,
.panel.is-collapsed .panel__tools,
.panel.is-organizing .panel__tools,
.panel:focus-within .panel__tools {
  opacity: 1;
}

.panel__tool {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  color: var(--text-3);
  border-radius: 7px;
  transition: background var(--dur) var(--ease), color var(--dur) var(--ease);
}

.panel__tool:hover,
.panel__tool.is-active {
  background: rgb(255 255 255 / 0.12);
  color: var(--text);
}

.panel__select-all {
  height: 22px;
  padding: 0 8px;
  font-size: 11px;
  font-weight: 500;
  color: var(--text-2);
  background: var(--glass-card);
  border: 1px solid var(--stroke);
  border-radius: var(--r-pill);
  white-space: nowrap;
  transition: background var(--dur) var(--ease), border-color var(--dur) var(--ease), color var(--dur) var(--ease);
}

.panel__select-all:hover {
  background: var(--glass-card-hover);
  color: var(--text);
}

.panel__select-all.is-selected {
  color: var(--accent);
  border-color: var(--accent);
}

.panel__confirm {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 6px 6px 8px;
  padding: 8px 10px;
  background: var(--glass-panel);
  border: 1px solid var(--stroke-strong);
  border-radius: var(--r-card);
}

.panel__confirm-text {
  font-size: 12px;
  line-height: 1.4;
  color: var(--text-2);
}

.panel__confirm-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.panel__confirm-btn {
  height: 26px;
  padding: 0 10px;
  font-size: 12px;
  color: var(--text-2);
  background: var(--glass-card);
  border: 1px solid var(--stroke);
  border-radius: var(--r-pill);
  transition: background var(--dur) var(--ease), color var(--dur) var(--ease), filter var(--dur) var(--ease);
}

.panel__confirm-btn:hover {
  background: var(--glass-card-hover);
  color: var(--text);
}

.panel__confirm-btn--primary {
  font-weight: 600;
  color: #10131a;
  background: var(--accent);
  border-color: transparent;
}

.panel__confirm-btn--primary:hover {
  background: var(--accent);
  color: #10131a;
  filter: brightness(1.08);
}

.panel__empty {
  padding: 6px 6px 4px;
  font-size: 12px;
  color: var(--text-3);
}

/* 桌面端是一行一条的竖排列表 */
.panel__grid {
  display: grid;
  gap: 1px;
}

.panel__cell {
  position: relative;
  min-width: 0;
}

/* 落点指示线：列表是竖排的，所以是贴在目标项上沿的一条横线 */
.panel__cell.is-drop-before::before {
  content: '';
  position: absolute;
  top: -1px;
  left: 4px;
  right: 4px;
  height: 2px;
  border-radius: 2px;
  background: var(--accent);
}

@media (max-width: 640px) {
  .panel__head {
    height: 36px;
  }

  .panel__toggle {
    flex-basis: 32px;
    height: 32px;
  }

  /* 小屏固定 3 列竖排卡片 */
  .panel__grid {
    grid-template-columns: repeat(3, 1fr);
  }

  /* 触屏没有悬停，工具按钮常显 */
  .panel__tools {
    opacity: 1;
  }
}
</style>
