<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { UnauthorizedError, api, describeError } from '@/api/client'
import { useToast } from '@/composables/useToast'
import { useAuthStore } from '@/stores/auth'
import { useDataStore } from '@/stores/data'
import type { DuplicateBookmarkItem, DuplicateGroup, LinkAuditItem } from '@/types'

const data = useDataStore()
const toast = useToast()

function handleError(error: unknown): void {
  if (error instanceof UnauthorizedError) useAuthStore().markUnauthorized()
  toast.error(describeError(error))
}

// ---------------- 重复 URL 扫描与清理 ----------------

const scanningDup = ref(false)
const cleaningDup = ref(false)
const dupScanned = ref(false)
const duplicateGroups = ref<DuplicateGroup[]>([])
/** 每组被选中保留的那一条书签 id（键为 normalizedUrl） */
const keepIds = ref<Record<string, string>>({})

/** 默认保留优先级：有图标 > 已置顶 > 更早出现（列表靠前） */
function pickDefaultKeepId(items: readonly DuplicateBookmarkItem[]): string {
  const best = [...items].sort((a, b) => {
    if (a.hasIcon !== b.hasIcon) return a.hasIcon ? -1 : 1
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    return 0
  })[0]
  return best?.id ?? ''
}

const redundantIds = computed<string[]>(() => {
  const ids: string[] = []
  for (const group of duplicateGroups.value) {
    const keep = keepIds.value[group.normalizedUrl]
    for (const item of group.items) {
      if (item.id !== keep) ids.push(item.id)
    }
  }
  return ids
})

async function scanDuplicates(): Promise<void> {
  scanningDup.value = true
  try {
    const res = await api.auditDuplicates()
    duplicateGroups.value = res.groups
    const nextKeep: Record<string, string> = {}
    for (const group of res.groups) {
      nextKeep[group.normalizedUrl] = pickDefaultKeepId(group.items)
    }
    keepIds.value = nextKeep
    dupScanned.value = true
  } catch (error) {
    handleError(error)
  } finally {
    scanningDup.value = false
  }
}

function chooseKeep(normalizedUrl: string, id: string): void {
  keepIds.value = { ...keepIds.value, [normalizedUrl]: id }
}

function pruneDeletedBookmarks(deletedIds: ReadonlySet<string>): void {
  if (duplicateGroups.value.length > 0) {
    const nextKeep = { ...keepIds.value }
    duplicateGroups.value = duplicateGroups.value
      .map((group) => ({
        ...group,
        items: group.items.filter((item) => !deletedIds.has(item.id)),
      }))
      .filter((group) => {
        if (group.items.length < 2) {
          delete nextKeep[group.normalizedUrl]
          return false
        }
        if (deletedIds.has(nextKeep[group.normalizedUrl] ?? '')) {
          nextKeep[group.normalizedUrl] = pickDefaultKeepId(group.items)
        }
        return true
      })
    keepIds.value = nextKeep
  }
  if (auditItems.value.length > 0) {
    auditItems.value = auditItems.value.filter((entry) => !deletedIds.has(entry.id))
  }
}

async function cleanDuplicates(): Promise<void> {
  const ids = redundantIds.value
  if (ids.length === 0) return
  cleaningDup.value = true
  try {
    const ok = await data.batchDeleteBookmarks(ids)
    if (!ok) return
    pruneDeletedBookmarks(new Set(ids))
    toast.show(`已清理 ${ids.length} 条重复书签`)
  } finally {
    cleaningDup.value = false
  }
}

// ---------------- 死链分级巡检 ----------------

const auditingLinks = ref(false)
const auditStarted = ref(false)
const auditAborted = ref(false)
const linkDone = ref(0)
const linkTotal = ref(0)
const linkOk = ref(0)
const linkWarn = ref(0)
const linkBroken = ref(0)
const auditItems = ref<LinkAuditItem[]>([])
const activeTab = ref<'broken' | 'warn'>('broken')
const deletingId = ref<string | null>(null)

let linkController: AbortController | null = null

const brokenItems = computed(() => auditItems.value.filter((item) => item.status === 'broken'))
const warnItems = computed(() => auditItems.value.filter((item) => item.status === 'warn'))
const visibleItems = computed(() => (activeTab.value === 'broken' ? brokenItems.value : warnItems.value))
const linkPercent = computed(() =>
  linkTotal.value === 0 ? 0 : Math.min(100, Math.round((linkDone.value / linkTotal.value) * 100)),
)

async function startLinkAudit(): Promise<void> {
  if (auditingLinks.value) return
  linkController?.abort()
  const controller = new AbortController()
  linkController = controller

  auditingLinks.value = true
  auditStarted.value = true
  auditAborted.value = false
  linkDone.value = 0
  linkTotal.value = data.bookmarks.length
  linkOk.value = 0
  linkWarn.value = 0
  linkBroken.value = 0
  auditItems.value = []
  activeTab.value = 'broken'

  try {
    await api.auditLinks((ev) => {
      if (ev.type === 'progress') {
        linkDone.value = ev.done
        linkTotal.value = ev.total
        if (ev.result.status === 'ok') linkOk.value += 1
        else if (ev.result.status === 'warn') linkWarn.value += 1
        else linkBroken.value += 1

        if (ev.result.status !== 'ok') {
          auditItems.value = [...auditItems.value, ev.result]
        }
        return
      }
      linkTotal.value = ev.summary.total
      linkOk.value = ev.summary.ok
      linkWarn.value = ev.summary.warn
      linkBroken.value = ev.summary.broken
      auditAborted.value = ev.summary.aborted
    }, controller.signal)

    if (!controller.signal.aborted && brokenItems.value.length === 0 && warnItems.value.length > 0) {
      activeTab.value = 'warn'
    }
  } catch (error) {
    handleError(error)
  } finally {
    if (linkController === controller) linkController = null
    auditingLinks.value = false
  }
}

function stopLinkAudit(): void {
  if (!auditingLinks.value || linkController === null) return
  auditAborted.value = true
  linkController.abort()
}

async function deleteBrokenItem(item: LinkAuditItem): Promise<void> {
  deletingId.value = item.id
  try {
    const ok = await data.batchDeleteBookmarks([item.id])
    if (!ok) return
    pruneDeletedBookmarks(new Set([item.id]))
    toast.show(`已删除「${item.title}」`)
  } finally {
    deletingId.value = null
  }
}

onBeforeUnmount(() => {
  linkController?.abort()
})
</script>

<template>
  <div class="audit">
    <!-- 1. 重复链接扫描与清理 -->
    <div class="audit__card">
      <div class="audit__row">
        <div class="audit__text">
          <p class="audit__title">重复链接扫描</p>
          <p class="field__hint">按规范化网址归并重复书签，默认保留最佳项</p>
        </div>
        <button class="btn" type="button" :disabled="scanningDup || cleaningDup" @click="scanDuplicates">
          {{ scanningDup ? '扫描中…' : '扫描重复链接' }}
        </button>
      </div>

      <p v-if="dupScanned && duplicateGroups.length === 0" class="audit__empty" role="status">
        未发现重复链接
      </p>

      <div v-if="duplicateGroups.length > 0" class="audit__dup-list">
        <div v-for="group in duplicateGroups" :key="group.normalizedUrl" class="audit__group">
          <div class="audit__group-head">
            <span class="audit__url" :title="group.normalizedUrl">{{ group.normalizedUrl }}</span>
            <span class="audit__badge">{{ group.items.length }} 条</span>
          </div>
          <div class="audit__items">
            <label v-for="item in group.items" :key="item.id" class="audit__dup-item">
              <input
                type="radio"
                :name="`dup-keep-${group.normalizedUrl}`"
                :checked="keepIds[group.normalizedUrl] === item.id"
                @change="chooseKeep(group.normalizedUrl, item.id)"
              />
              <span class="audit__item-main">
                <span class="audit__item-title">{{ item.title }}</span>
                <span class="audit__item-meta">
                  {{ item.groupName }}
                  <span v-if="item.hasIcon" class="audit__tag">有图标</span>
                  <span v-if="item.pinned" class="audit__tag">置顶</span>
                </span>
              </span>
              <span
                class="audit__state"
                :class="keepIds[group.normalizedUrl] === item.id ? 'is-keep' : 'is-drop'"
              >
                {{ keepIds[group.normalizedUrl] === item.id ? '保留' : '将删除' }}
              </span>
            </label>
          </div>
        </div>

        <div class="audit__footer">
          <span class="field__hint">将删除 {{ redundantIds.length }} 条冗余书签</span>
          <button
            class="btn btn--danger"
            type="button"
            :disabled="cleaningDup || redundantIds.length === 0"
            @click="cleanDuplicates"
          >
            {{ cleaningDup ? '清理中…' : `删除冗余（${redundantIds.length}）` }}
          </button>
        </div>
      </div>
    </div>

    <!-- 2. 死链分级巡检 -->
    <div class="audit__card">
      <div class="audit__row">
        <div class="audit__text">
          <p class="audit__title">失效链接巡检</p>
          <p class="field__hint">按需探测全库链接，自动区分明确失效与疑似反爬/超时</p>
        </div>
        <button
          v-if="!auditingLinks"
          class="btn"
          type="button"
          :disabled="data.bookmarks.length === 0"
          @click="startLinkAudit"
        >
          开始巡检
        </button>
        <button v-else class="btn btn--danger" type="button" @click="stopLinkAudit">停止巡检</button>
      </div>

      <div v-if="auditStarted" class="audit__progress-box" role="status" aria-live="polite">
        <div
          class="progress"
          role="progressbar"
          :aria-valuenow="linkDone"
          :aria-valuemin="0"
          :aria-valuemax="linkTotal"
          aria-label="死链巡检进度"
        >
          <div class="progress__bar" :style="{ width: `${linkPercent}%` }" />
        </div>
        <p class="audit__summary">
          已检测 {{ linkDone }} / {{ linkTotal }} · 正常 {{ linkOk }} · 待确认 {{ linkWarn }} · 失效
          {{ linkBroken }}
          <span v-if="auditAborted">（已停止）</span>
        </p>
      </div>

      <div v-if="auditStarted && (brokenItems.length > 0 || warnItems.length > 0 || !auditingLinks)" class="audit__results">
        <div class="audit__tabs" role="tablist" aria-label="巡检结果分类">
          <button
            class="tab"
            :class="{ 'is-on': activeTab === 'broken' }"
            type="button"
            role="tab"
            :aria-selected="activeTab === 'broken'"
            @click="activeTab = 'broken'"
          >
            明确失效（{{ brokenItems.length }}）
          </button>
          <button
            class="tab"
            :class="{ 'is-on': activeTab === 'warn' }"
            type="button"
            role="tab"
            :aria-selected="activeTab === 'warn'"
            @click="activeTab = 'warn'"
          >
            待人工确认（{{ warnItems.length }}）
          </button>
        </div>

        <p v-if="visibleItems.length === 0" class="audit__empty">
          {{ activeTab === 'broken' ? '未发现明确失效的链接' : '没有需要人工确认的链接' }}
        </p>

        <ul v-else class="audit__link-list">
          <li v-for="item in visibleItems" :key="item.id" class="audit__link-item">
            <div class="audit__item-main">
              <span class="audit__item-title">{{ item.title }}</span>
              <span class="audit__item-meta">{{ item.groupName }} · {{ item.url }}</span>
              <span class="audit__reason" :class="item.status === 'broken' ? 'is-broken' : 'is-warn'">
                {{ item.reason }}
              </span>
            </div>
            <div class="audit__actions">
              <a
                class="mini-btn"
                :href="item.url"
                target="_blank"
                rel="noopener noreferrer"
                :aria-label="`在新标签页核验 ${item.title}`"
              >
                核验
              </a>
              <button
                class="mini-btn mini-btn--danger"
                type="button"
                :disabled="deletingId === item.id"
                :aria-label="`删除失效书签 ${item.title}`"
                @click="deleteBrokenItem(item)"
              >
                删除
              </button>
            </div>
          </li>
        </ul>
      </div>
    </div>
  </div>
</template>

<style scoped>
.audit {
  display: grid;
  gap: 12px;
}

.audit__card {
  display: grid;
  gap: 10px;
  padding: 10px 12px;
  background: rgb(0 0 0 / 0.22);
  border: 1px solid var(--stroke);
  border-radius: 12px;
}

.audit__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.audit__row .btn {
  flex: 0 0 auto;
}

.audit__text {
  min-width: 0;
}

.audit__title {
  font-size: 13px;
}

.audit__row .field__hint {
  margin-top: 2px;
}

.audit__empty {
  font-size: 12px;
  color: var(--text-2);
}

.audit__dup-list {
  display: grid;
  gap: 10px;
}

.audit__group {
  display: grid;
  gap: 6px;
  padding: 8px 10px;
  background: rgb(255 255 255 / 0.04);
  border: 1px solid var(--stroke);
  border-radius: 10px;
}

.audit__group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}

.audit__url {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-2);
}

.audit__badge {
  flex: 0 0 auto;
  padding: 1px 7px;
  font-size: 11px;
  color: var(--text-2);
  background: rgb(255 255 255 / 0.08);
  border-radius: var(--r-pill);
}

.audit__items {
  display: grid;
  gap: 6px;
}

.audit__dup-item {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  cursor: pointer;
}

.audit__item-main {
  display: grid;
  gap: 2px;
  flex: 1 1 auto;
  min-width: 0;
}

.audit__item-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text);
}

.audit__item-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--text-3);
}

.audit__tag {
  padding: 0 5px;
  border-radius: 4px;
  background: rgb(255 255 255 / 0.09);
  color: var(--text-2);
}

.audit__state {
  flex: 0 0 auto;
  padding: 2px 7px;
  font-size: 11px;
  border-radius: var(--r-pill);
}

.audit__state.is-keep {
  color: #10131a;
  background: var(--accent);
  font-weight: 600;
}

.audit__state.is-drop {
  color: rgb(255 180 180);
  background: rgb(220 80 80 / 0.18);
}

.audit__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.audit__progress-box {
  display: grid;
  gap: 6px;
}

.progress {
  height: 6px;
  overflow: hidden;
  background: rgb(255 255 255 / 0.1);
  border-radius: var(--r-pill);
}

.progress__bar {
  height: 100%;
  background: var(--accent);
  border-radius: var(--r-pill);
  transition: width var(--dur) var(--ease);
}

.audit__summary {
  font-size: 12px;
  color: var(--text-2);
}

.audit__results {
  display: grid;
  gap: 8px;
}

.audit__tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.tab {
  padding: 5px 10px;
  font-size: 12px;
  color: var(--text-2);
  background: rgb(255 255 255 / 0.06);
  border: 1px solid var(--stroke);
  border-radius: var(--r-pill);
  transition: background var(--dur) var(--ease), color var(--dur) var(--ease);
}

.tab:hover {
  background: rgb(255 255 255 / 0.12);
  color: var(--text);
}

.tab.is-on {
  color: #10131a;
  background: var(--accent);
  border-color: transparent;
  font-weight: 600;
}

.audit__link-list {
  display: grid;
  gap: 6px;
  max-height: 240px;
  overflow-y: auto;
}

.audit__link-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  font-size: 12px;
  background: rgb(255 255 255 / 0.04);
  border: 1px solid var(--stroke);
  border-radius: 10px;
}

.audit__reason {
  font-size: 11px;
}

.audit__reason.is-broken {
  color: rgb(255 170 170);
}

.audit__reason.is-warn {
  color: rgb(250 218 140);
}

.audit__actions {
  display: flex;
  flex: 0 0 auto;
  gap: 6px;
}

.mini-btn {
  padding: 4px 8px;
  font-size: 11px;
  color: var(--text);
  background: var(--glass-card);
  border: 1px solid var(--stroke);
  border-radius: 7px;
  transition: background var(--dur) var(--ease);
}

.mini-btn:hover:not(:disabled) {
  background: var(--glass-card-hover);
}

.mini-btn--danger {
  color: rgb(255 190 190);
  border-color: rgb(220 90 90 / 0.45);
}

.mini-btn--danger:hover:not(:disabled) {
  background: rgb(220 80 80 / 0.22);
}
</style>
