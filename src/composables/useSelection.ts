// 书签批量整理模式的共享 UI 状态（A 形态模块级共享）。
// 仅在内存维护，不做持久化；登出、进入赏图态时由 App.vue 显式调用 exit()。

import { computed, readonly, ref } from 'vue'
import {
  isGroupAllSelected,
  pruneSelected,
  toggleGroupIds,
  toggleId,
} from '@/composables/selection'

const organizing = ref(false)
const selectedIds = ref<Set<string>>(new Set())
const count = computed(() => selectedIds.value.size)

function enter(): void {
  organizing.value = true
}

function exit(): void {
  organizing.value = false
  if (selectedIds.value.size > 0) selectedIds.value = new Set()
}

function toggleMode(): void {
  if (organizing.value) exit()
  else enter()
}

function toggle(id: string): void {
  selectedIds.value = toggleId(selectedIds.value, id)
}

function toggleGroup(ids: readonly string[]): void {
  selectedIds.value = toggleGroupIds(selectedIds.value, ids)
}

function clear(): void {
  if (selectedIds.value.size > 0) selectedIds.value = new Set()
}

function isSelected(id: string): boolean {
  return selectedIds.value.has(id)
}

function isGroupSelected(ids: readonly string[]): boolean {
  return isGroupAllSelected(selectedIds.value, ids)
}

function prune(existingIds: ReadonlySet<string>): void {
  if (selectedIds.value.size === 0) return
  const next = pruneSelected(selectedIds.value, existingIds)
  if (next.size !== selectedIds.value.size) selectedIds.value = next
}

export function useSelection() {
  return {
    organizing: readonly(organizing),
    selectedIds: readonly(selectedIds),
    count,
    enter,
    exit,
    toggleMode,
    toggle,
    toggleGroup,
    clear,
    isSelected,
    isGroupSelected,
    prune,
  }
}
