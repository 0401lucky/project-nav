<script setup lang="ts">
import { computed } from 'vue'
import IconButton from '@/components/ui/IconButton.vue'
import { useFilter } from '@/composables/useFilter'
import { useGroupCollapse } from '@/composables/useGroupCollapse'
import { useSelection } from '@/composables/useSelection'
import { useDataStore } from '@/stores/data'

const emit = defineEmits<{ add: []; settings: []; collapse: [] }>()

const data = useDataStore()
const { result } = useFilter()
const collapse = useGroupCollapse()
const selection = useSelection()

const groupIds = computed(() => data.groups.map((group) => group.id))
const searchHasMatches = computed(() => result.value.visibleIds !== null)
const allCollapsed = computed(() => collapse.areAllCollapsed(groupIds.value))
const collapseDisabled = computed(() => data.isEmpty || searchHasMatches.value)
const collapseLabel = computed(() => (allCollapsed.value ? '全部展开分组' : '全部收起分组'))

/** 已经进入整理模式时，即使书签被删光也必须允许点「完成」退出 */
const organizeDisabled = computed(() => !selection.organizing.value && data.total === 0)

function toggleAllGroups(): void {
  if (collapseDisabled.value) return
  if (allCollapsed.value) collapse.expandAll()
  else collapse.collapseAll(groupIds.value)
}
</script>

<template>
  <header class="topbar">
    <div class="topbar__brand">
      <span class="topbar__title">书签</span>
      <span v-if="data.total > 0" class="topbar__count">{{ data.total }}</span>
    </div>

    <div class="topbar__actions">
      <button
        class="topbar__organize"
        :class="{ 'is-active': selection.organizing.value }"
        type="button"
        :aria-pressed="selection.organizing.value"
        :disabled="organizeDisabled"
        @click="selection.toggleMode()"
      >
        {{ selection.organizing.value ? '完成' : '整理' }}
      </button>

      <!-- 全页唯一的实心强调色按钮：新增书签是最常用的操作 -->
      <button class="topbar__add" type="button" @click="emit('add')">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
        </svg>
        新增
      </button>

      <IconButton
        :label="collapseLabel"
        :disabled="collapseDisabled"
        @click="toggleAllGroups"
      >
        <!-- 全部已收起时显示双向下展开箭头，否则显示双向收起箭头 -->
        <svg v-if="allCollapsed" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="m7 6 5 5 5-5M7 13l5 5 5-5"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
        <svg v-else width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="m7 11 5-5 5 5M7 18l5-5 5 5"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </IconButton>

      <IconButton label="收起为赏图模式" @click="emit('collapse')">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="3" stroke="currentColor" stroke-width="1.7" />
          <path d="M9 4v16" stroke="currentColor" stroke-width="1.7" />
          <path d="m16 9-3 3 3 3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </IconButton>
      <IconButton label="设置" @click="emit('settings')">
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
      </IconButton>
    </div>
  </header>
</template>

<style scoped>
.topbar {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: var(--topbar-h);
  padding: 0 16px 0 20px;
  flex: 0 0 auto;
}

.topbar__brand {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.topbar__title {
  font-size: 16px;
  font-weight: 600;
  letter-spacing: 0.16em;
}

.topbar__count {
  font-size: 12px;
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
}

.topbar__actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.topbar__organize {
  height: 34px;
  padding: 0 12px;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-2);
  background: var(--glass-card);
  border: 1px solid var(--stroke);
  border-radius: var(--r-pill);
  white-space: nowrap;
  transition: background var(--dur) var(--ease), border-color var(--dur) var(--ease), color var(--dur) var(--ease);
}

.topbar__organize:hover:not(:disabled) {
  background: var(--glass-card-hover);
  color: var(--text);
}

.topbar__organize.is-active {
  color: var(--accent);
  border-color: var(--accent);
  background: rgb(255 255 255 / 0.1);
}

.topbar__organize:disabled {
  opacity: 0.38;
  cursor: default;
}

.topbar__add {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 14px 0 11px;
  font-size: 13px;
  font-weight: 600;
  /* 强调色是浅色，文字用深色才读得清 */
  color: #10131a;
  background: var(--accent);
  border-radius: var(--r-pill);
  white-space: nowrap;
  transition: filter var(--dur) var(--ease);
}

.topbar__add:hover {
  filter: brightness(1.08);
}

@media (max-width: 640px) {
  .topbar {
    padding: 0 10px 0 14px;
  }

  .topbar__actions {
    gap: 4px;
  }

  .topbar__organize {
    padding: 0 10px;
  }

  .topbar__add {
    padding: 0 11px 0 9px;
  }
}
</style>
