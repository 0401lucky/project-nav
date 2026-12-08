<script setup lang="ts">
import { groupRailBadge } from '@/composables/showcase'
import { useDataStore } from '@/stores/data'

const emit = defineEmits<{
  expand: []
  search: []
  selectGroup: [groupId: string]
  settings: []
}>()

const data = useDataStore()
</script>

<template>
  <!-- 桌面端赏图态左侧极窄索引轨：与 .launcher 互斥渲染，全页只保持一层大面积模糊 -->
  <nav class="rail" aria-label="分组快捷索引">
    <div class="rail__top">
      <button
        class="rail__btn rail__btn--accent"
        type="button"
        aria-label="展开书签面板"
        title="展开书签面板 (H)"
        @click="emit('expand')"
      >
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="3" stroke="currentColor" stroke-width="1.8" />
          <path d="M9 4v16" stroke="currentColor" stroke-width="1.8" />
          <path d="m13 9 3 3-3 3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>

      <button
        class="rail__btn"
        type="button"
        aria-label="搜索书签"
        title="搜索书签 (/)"
        @click="emit('search')"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="11" cy="11" r="6.5" stroke="currentColor" stroke-width="1.8" />
          <path d="m16 16 4 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
        </svg>
      </button>
    </div>

    <span class="rail__divider" aria-hidden="true" />

    <ul v-if="data.loaded" class="rail__groups">
      <li v-for="group in data.groups" :key="group.id" class="rail__cell">
        <button
          class="rail__btn rail__group"
          :class="{ 'is-text': !group.icon?.trim() }"
          type="button"
          :title="group.name"
          :aria-label="`定位到分组 ${group.name}`"
          @click="emit('selectGroup', group.id)"
        >
          {{ groupRailBadge(group) }}
        </button>
      </li>
    </ul>

    <div class="rail__foot">
      <span class="rail__divider" aria-hidden="true" />
      <button
        class="rail__btn"
        type="button"
        aria-label="设置"
        title="设置"
        @click="emit('settings')"
      >
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z"
            stroke="currentColor"
            stroke-width="1.7"
          />
          <path
            d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.65 8.86a1.7 1.7 0 0 0-.34-1.87l-.06-.06A2 2 0 1 1 7.08 4.1l.06.06a1.7 1.7 0 0 0 1.87.34H9.1a1.7 1.7 0 0 0 1.03-1.56V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.01a1.7 1.7 0 0 0 1.56 1.03H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.56 1.03Z"
            stroke="currentColor"
            stroke-width="1.5"
          />
        </svg>
      </button>
    </div>
  </nav>
</template>

<style scoped>
/* 与 .launcher 共用同套毛玻璃质感与外边距，切换时视觉连贯 */
.rail {
  display: flex;
  flex-direction: column;
  align-items: center;
  flex: 1 1 auto;
  min-height: 0;
  width: 56px;
  margin: 22px;
  padding: 10px 0;
  gap: 8px;
  overflow: hidden;
  background: var(--glass-launcher);
  border: 1px solid var(--stroke);
  border-radius: var(--r-launcher);
  box-shadow: 0 30px 80px rgb(0 0 0 / 0.35);
  backdrop-filter: blur(var(--blur-launcher)) saturate(1.25);
}

.rail__top,
.rail__foot {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
}

.rail__divider {
  width: 24px;
  height: 1px;
  background: var(--stroke);
  flex: 0 0 auto;
}

.rail__groups {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  padding: 2px 0;
  overflow-y: auto;
  scrollbar-width: none;
}

.rail__groups::-webkit-scrollbar {
  display: none;
}

.rail__cell {
  flex: 0 0 auto;
}

.rail__btn {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: 12px;
  color: var(--text-2);
  transition: background var(--dur) var(--ease), color var(--dur) var(--ease), transform var(--dur) var(--ease);
}

.rail__btn:hover {
  background: var(--glass-card-hover);
  color: var(--text);
}

.rail__btn--accent {
  color: var(--accent);
}

.rail__btn--accent:hover {
  background: var(--glass-card-hover);
  color: var(--accent);
}

.rail__group {
  font-size: 16px;
  line-height: 1;
}

.rail__group.is-text {
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
  background: var(--glass-card);
  border: 1px solid var(--stroke);
}

.rail__group.is-text:hover {
  background: var(--glass-card-hover);
  border-color: var(--stroke-strong);
}

/* 窄屏赏图态不渲染侧边轨，由底部悬浮胶囊承担恢复入口 */
@media (max-width: 640px) {
  .rail {
    display: none;
  }
}
</style>
