<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { sessionSignal } from '@/api/client'
import { useSelection } from '@/composables/useSelection'
import { useToast } from '@/composables/useToast'
import { useDataStore } from '@/stores/data'

/** 二次确认删除的等待超时，超时自动复原防止悬停误删 */
const CONFIRM_RESET_MS = 3000

const data = useDataStore()
const selection = useSelection()
const toast = useToast()
const session = sessionSignal()

const targetGroupId = ref(data.groups[0]?.id ?? '')
const busy = ref(false)
const confirmDelete = ref(false)
let confirmTimer: ReturnType<typeof setTimeout> | null = null

const count = computed(() => selection.count.value)
const canMove = computed(() => !busy.value && count.value > 0 && targetGroupId.value !== '')
const canDelete = computed(() => !busy.value && count.value > 0)

function clearConfirmTimer(): void {
  if (confirmTimer !== null) {
    clearTimeout(confirmTimer)
    confirmTimer = null
  }
}

function resetDeleteConfirm(): void {
  clearConfirmTimer()
  confirmDelete.value = false
}

// 分组列表变化时，若之前选中的目标分组被删或尚为空，自动回落到首个分组
watch(
  () => data.groups,
  (groups) => {
    if (groups.some((group) => group.id === targetGroupId.value)) return
    targetGroupId.value = groups[0]?.id ?? ''
  },
  { immediate: true },
)

// 选中数量变化或退出整理时立即重置删除二次确认，避免误删与预期不符的数量
watch([count, () => selection.organizing.value], () => {
  resetDeleteConfirm()
})

onBeforeUnmount(() => {
  clearConfirmTimer()
})

async function onMove(): Promise<void> {
  if (!canMove.value) return
  resetDeleteConfirm()

  const ids = [...selection.selectedIds.value]
  const groupName = data.groups.find((group) => group.id === targetGroupId.value)?.name
  if (groupName === undefined) return

  busy.value = true
  try {
    const ok = await data.batchMoveBookmarks(ids, targetGroupId.value)
    if (ok && !session.aborted) {
      selection.clear()
      toast.show(`已将 ${ids.length} 条移到「${groupName}」`)
    }
  } finally {
    busy.value = false
  }
}

async function onDeleteClick(): Promise<void> {
  if (!canDelete.value) return
  if (!confirmDelete.value) {
    confirmDelete.value = true
    clearConfirmTimer()
    confirmTimer = setTimeout(() => {
      confirmDelete.value = false
      confirmTimer = null
    }, CONFIRM_RESET_MS)
    return
  }

  resetDeleteConfirm()
  const ids = [...selection.selectedIds.value]

  busy.value = true
  try {
    const ok = await data.batchDeleteBookmarks(ids)
    if (ok && !session.aborted) {
      selection.clear()
      toast.show(`已删除 ${ids.length} 条书签`)
    }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <!-- 置于 .launcher 外部（z-index: 15），不被 backdrop-filter 包含块与 overflow: hidden 裁切 -->
  <aside
    v-if="selection.organizing.value"
    class="batch-bar"
    role="region"
    aria-label="批量操作栏"
  >
    <span class="batch-bar__count">已选 {{ count }} 项</span>

    <span class="batch-bar__sep" aria-hidden="true" />

    <div class="batch-bar__move">
      <select
        v-model="targetGroupId"
        class="batch-bar__select"
        aria-label="选择目标分组"
        :disabled="busy || count === 0 || data.groups.length === 0"
      >
        <option v-for="group in data.groups" :key="group.id" :value="group.id">
          {{ group.icon ? `${group.icon} ${group.name}` : group.name }}
        </option>
      </select>
      <button
        class="batch-bar__btn batch-bar__btn--primary"
        type="button"
        :disabled="!canMove"
        @click="void onMove()"
      >
        移到分组
      </button>
    </div>

    <button
      class="batch-bar__btn batch-bar__btn--danger"
      :class="{ 'is-confirming': confirmDelete }"
      type="button"
      :disabled="!canDelete"
      @click="void onDeleteClick()"
    >
      {{ confirmDelete ? `确认删除 ${count} 条？` : '批量删除' }}
    </button>

    <button
      v-if="count > 0"
      class="batch-bar__btn"
      type="button"
      :disabled="busy"
      @click="selection.clear()"
    >
      清空已选
    </button>

    <button
      class="batch-bar__btn"
      type="button"
      :disabled="busy"
      @click="selection.exit()"
    >
      完成
    </button>
  </aside>
</template>

<style scoped>
/* 弹出/浮层类容器，使用 --blur-panel 令牌，窄屏自动降档 */
.batch-bar {
  position: fixed;
  left: 50%;
  bottom: max(20px, env(safe-area-inset-bottom));
  z-index: 15;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: calc(100vw - 24px);
  padding: 8px 12px;
  background: var(--glass-launcher);
  border: 1px solid var(--stroke-strong);
  border-radius: var(--r-panel);
  backdrop-filter: blur(var(--blur-panel)) saturate(1.2);
  box-shadow: 0 18px 44px rgb(0 0 0 / 0.45);
}

.batch-bar__count {
  padding: 0 4px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.batch-bar__sep {
  width: 1px;
  height: 16px;
  background: var(--stroke);
  flex: 0 0 auto;
}

.batch-bar__move {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.batch-bar__select {
  height: 32px;
  max-width: 168px;
  padding: 0 24px 0 10px;
  font-size: 13px;
  color: var(--text);
  background: var(--glass-card);
  border: 1px solid var(--stroke);
  border-radius: var(--r-card);
  color-scheme: dark;
  transition: border-color var(--dur) var(--ease);
}

.batch-bar__select:focus-visible {
  border-color: var(--accent);
}

.batch-bar__select:disabled {
  opacity: 0.45;
  cursor: default;
}

.batch-bar__select option {
  background: #1a1e26;
  color: #f4f6fa;
}

.batch-bar__btn {
  height: 32px;
  padding: 0 12px;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-2);
  background: var(--glass-card);
  border: 1px solid var(--stroke);
  border-radius: var(--r-pill);
  white-space: nowrap;
  transition: background var(--dur) var(--ease), color var(--dur) var(--ease), border-color var(--dur) var(--ease), filter var(--dur) var(--ease);
}

.batch-bar__btn:hover:not(:disabled) {
  background: var(--glass-card-hover);
  color: var(--text);
}

.batch-bar__btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.batch-bar__btn--primary {
  font-weight: 600;
  color: #10131a;
  background: var(--accent);
  border-color: transparent;
}

.batch-bar__btn--primary:hover:not(:disabled) {
  background: var(--accent);
  color: #10131a;
  filter: brightness(1.08);
}

.batch-bar__btn--danger {
  color: rgb(255 180 180);
  border-color: rgb(220 80 80 / 0.35);
}

.batch-bar__btn--danger:hover:not(:disabled) {
  background: rgb(220 80 80 / 0.22);
  color: rgb(255 210 210);
}

.batch-bar__btn--danger.is-confirming {
  color: #fff;
  background: rgb(210 62 62 / 0.85);
  border-color: rgb(255 150 150 / 0.6);
}

@media (max-width: 640px) {
  .batch-bar {
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
    width: calc(100vw - 20px);
    padding: 8px 10px;
    bottom: max(12px, env(safe-area-inset-bottom));
  }

  .batch-bar__sep {
    display: none;
  }

  .batch-bar__move {
    flex: 1 1 100%;
    justify-content: center;
  }

  .batch-bar__select {
    flex: 1 1 auto;
    max-width: none;
    min-width: 0;
  }
}
</style>
