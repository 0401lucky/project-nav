<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ApiError, api, describeError, sessionSignal } from '@/api/client'
import type { BookmarkInput } from '@/api/client'
import FallbackIcon from '@/components/ui/FallbackIcon.vue'
import { useGroupCollapse } from '@/composables/useGroupCollapse'
import { useDataStore } from '@/stores/data'
import type { Bookmark, IconRefreshResponse } from '@/types'

const props = defineProps<{
  /** 有值表示编辑，无值表示新增 */
  bookmark?: Bookmark | null
  /** 从 bookmarklet 的 #add 带进来的预填 */
  prefill?: { url?: string; title?: string }
  /** 新增时默认选中的分组：从某个分组的「添加」进来就是那个分组，没有就取第一个 */
  defaultGroupId?: string
}>()

const emit = defineEmits<{ saved: []; cancel: [] }>()

const data = useDataStore()
const collapse = useGroupCollapse()
const session = sessionSignal()

const isEdit = computed(() => props.bookmark != null)

const url = ref(props.bookmark?.url ?? props.prefill?.url ?? '')
const title = ref(props.bookmark?.title ?? props.prefill?.title ?? '')
const description = ref(props.bookmark?.description ?? '')
const groupId = ref(props.bookmark?.groupId ?? props.defaultGroupId ?? data.groups[0]?.id ?? '')

type FieldSource = 'empty' | 'auto' | 'prefill' | 'manual'

let titleSource: FieldSource = title.value.trim() === '' ? 'empty' : 'prefill'
let descriptionSource: FieldSource = description.value.trim() === '' ? 'empty' : 'manual'

// 即使明确清空输入，也把它记为手填，不能再被异步抓取补回。
function editTitle(): void {
  titleSource = 'manual'
}

function editDescription(): void {
  descriptionSource = 'manual'
}

const urlKey = computed(() => metadataKey(url.value))
const candidates = ref<string[]>([])
let candidateKey = ''
const chosenIcon = ref<string | null>(null)
const fetching = ref(false)
const fetchNote = ref<string | null>(null)

const saving = ref(false)
const formError = ref<string | null>(null)

const canSave = computed(
  () => !saving.value && title.value.trim() !== '' && url.value.trim() !== '' && groupId.value !== '',
)

/** 只做同址比较，不代替服务端校验。裸域名和相同的根路径写法不算更换网址。 */
function metadataKey(value: string): string {
  const raw = value.trim()
  if (raw === '') return ''
  const hasScheme = /^https?:\/\//i.test(raw)
  try {
    const parsed = new URL(hasScheme ? raw : 'https://' + raw)
    if (!hasScheme && !parsed.hostname.includes('.') && parsed.hostname !== 'localhost') return raw
    return parsed.href
  } catch {
    return raw
  }
}

let debounceTimer: ReturnType<typeof setTimeout> | undefined
let lastRequested = ''
let requestSeq = 0
let applyingFinalUrl = false

/**
 * 贴完网址自动补全标题、描述与图标候选。
 * 只在新增时抓：已经由用户确认过的内容不应被覆盖。
 */
async function fetchMeta(): Promise<void> {
  const target = urlKey.value
  if (target === '' || isEdit.value || session.aborted || target === lastRequested) return

  lastRequested = target
  const seq = ++requestSeq
  fetching.value = true
  fetchNote.value = null
  try {
    const meta = await api.meta(url.value.trim())
    // 序号也要检查：A → B → A 时，第一份 A 仍然过期。
    if (session.aborted || seq !== requestSeq || urlKey.value !== target) return
    if (meta.finalUrl.trim() !== '') {
      // 服务端补协议或重定向仍然是本次抓取，不能触发换址回收。
      applyingFinalUrl = true
      url.value = meta.finalUrl
      applyingFinalUrl = false
      lastRequested = urlKey.value
    }
    if (meta.title !== undefined && titleSource === 'empty') {
      title.value = meta.title
      titleSource = 'auto'
    }
    if (meta.description !== undefined && descriptionSource === 'empty') {
      description.value = meta.description
      descriptionSource = 'auto'
    }
    candidates.value = meta.iconCandidates
    candidateKey = urlKey.value
    chosenIcon.value = meta.iconCandidates[0] ?? null
    if (meta.error !== undefined) {
      fetchNote.value = `没能抓取到信息（${meta.error}），可以手动填写`
    } else if (meta.iconCandidates.length === 0) {
      fetchNote.value = '这个站点没有提供图标，会用首字色块'
    }
  } catch (error) {
    if (session.aborted || seq !== requestSeq || urlKey.value !== target) return
    // 抓取失败不阻塞保存
    fetchNote.value =
      error instanceof ApiError ? `没能抓取到信息：${error.message}` : '没能抓取到信息，可以手动填写'
  } finally {
    if (seq === requestSeq) fetching.value = false
  }
}

function scheduleMeta(): void {
  clearTimeout(debounceTimer)
  debounceTimer = setTimeout(fetchMeta, 500)
}

watch(urlKey, (next, previous) => {
  if (isEdit.value || applyingFinalUrl) return
  clearTimeout(debounceTimer)
  requestSeq += 1
  lastRequested = ''
  fetching.value = false
  fetchNote.value = null
  candidates.value = []
  candidateKey = ''
  chosenIcon.value = null

  // 收藏按钮带来的原网页标题可留给原网址，但不能串给另一个站点。
  if (titleSource === 'auto' || (titleSource === 'prefill' && previous !== '')) {
    title.value = ''
    titleSource = 'empty'
  }
  if (descriptionSource === 'auto') {
    description.value = ''
    descriptionSource = 'empty'
  }
  if (next !== '') scheduleMeta()
}, { flush: 'sync' })

if (!isEdit.value && urlKey.value !== '') scheduleMeta()

function flushDebounce(): void {
  clearTimeout(debounceTimer)
  if (!isEdit.value) void fetchMeta()
}

onBeforeUnmount(() => {
  clearTimeout(debounceTimer)
  requestSeq += 1
})

// ---------------- 编辑时的图标操作：立即生效，不等「保存修改」 ----------------

/** 以 store 里的最新数据为准：重抓、上传之后图标会变 */
const live = computed(() => {
  const id = props.bookmark?.id
  if (id === undefined) return null
  return data.bookmarks.find((item) => item.id === id) ?? props.bookmark ?? null
})

const liveIconSrc = computed(() =>
  live.value === null ? '' : `/icons/${live.value.id}.webp?v=${live.value.updatedAt}`,
)

type IconAction = 'refetch' | 'public' | 'upload'
const iconBusy = ref<IconAction | null>(null)
const iconNote = ref<{ text: string; error: boolean } | null>(null)
const iconInput = ref<HTMLInputElement | null>(null)

async function runIcon(
  action: IconAction,
  task: (id: string) => Promise<IconRefreshResponse>,
  success: string,
): Promise<void> {
  const id = props.bookmark?.id
  if (id === undefined || iconBusy.value !== null) return
  iconBusy.value = action
  iconNote.value = null
  try {
    const result = await task(id)
    if (session.aborted) return
    data.replaceBookmark(result.bookmark)
    iconNote.value =
      result.error === undefined ? { text: success, error: false } : { text: result.error, error: true }
  } catch (error) {
    if (!session.aborted) iconNote.value = { text: describeError(error), error: true }
  } finally {
    iconBusy.value = null
  }
}

function uploadIcon(file: Blob): void {
  void runIcon('upload', (id) => api.uploadIcon(id, file), '已换上新图标')
}

function onIconFile(event: Event): void {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  // 先清空，连续选同一个文件也能再次触发 change
  input.value = ''
  if (file !== undefined) uploadIcon(file)
}

/** 编辑面板里任意位置粘贴图片都当作换图标；粘贴文字照常进输入框 */
function onPaste(event: ClipboardEvent): void {
  if (!isEdit.value) return
  const file = [...(event.clipboardData?.files ?? [])].find((item) => item.type.startsWith('image/'))
  if (file === undefined) return
  event.preventDefault()
  uploadIcon(file)
}

async function save(): Promise<void> {
  if (session.aborted) return
  if (!canSave.value) {
    formError.value =
      title.value.trim() === ''
        ? '标题不能为空'
        : url.value.trim() === ''
          ? '网址不能为空'
          : '请选择分组'
    return
  }

  saving.value = true
  formError.value = null

  const icon = candidateKey === urlKey.value ? chosenIcon.value : null
  const input: BookmarkInput = {
    groupId: groupId.value,
    title: title.value.trim(),
    url: url.value.trim(),
    description: description.value.trim() === '' ? null : description.value.trim(),
    // 候选只属于抓取时的网址。取消选择和编辑时都不发送 null，
    // 因为 null 是服务端的「清除图标」，不是保持原样。
    ...(icon === null ? {} : { iconUrl: icon }),
  }

  let ok: boolean
  if (props.bookmark != null) {
    ok = await data.updateBookmark(props.bookmark.id, input)
  } else {
    const created = await data.createBookmark(input)
    ok = created !== null
    if (created !== null && !session.aborted) collapse.expand(created.groupId)
  }

  saving.value = false
  if (ok && !session.aborted) emit('saved')
}
</script>

<template>
  <form class="form" @submit.prevent="save" @paste="onPaste">
    <div class="field">
      <label class="field__label" for="bm-url">网址</label>
      <input
        id="bm-url"
        v-model="url"
        class="input"
        type="text"
        placeholder="粘贴网址，会自动补全标题"
        autocomplete="off"
        spellcheck="false"
        @blur="flushDebounce"
      />
      <p v-if="fetching" class="field__hint">正在抓取页面信息…</p>
      <p v-else-if="fetchNote" class="field__hint">{{ fetchNote }}</p>
    </div>

    <div class="field">
      <label class="field__label" for="bm-title">标题</label>
      <input id="bm-title" v-model="title" class="input" type="text" placeholder="标题" @input="editTitle" />
    </div>

    <div class="field">
      <label class="field__label" for="bm-desc">描述</label>
      <textarea id="bm-desc" v-model="description" class="textarea" placeholder="可选" rows="2" @input="editDescription" />
    </div>

    <div class="field">
      <label class="field__label" for="bm-group">分组</label>
      <select id="bm-group" v-model="groupId" class="select">
        <option v-for="group in data.groups" :key="group.id" :value="group.id">
          {{ group.icon ? `${group.icon} ` : '' }}{{ group.name }}
        </option>
      </select>
    </div>

    <!-- 候选图标是外链预览，只在这一处允许：保存后由服务端下载到本地 -->
    <div v-if="!isEdit && candidates.length > 0" class="field">
      <span class="field__label">图标</span>
      <div class="icons">
        <button
          v-for="candidate in candidates"
          :key="candidate"
          class="icons__item"
          :class="{ 'is-chosen': chosenIcon === candidate }"
          type="button"
          :title="candidate"
          @click="chosenIcon = chosenIcon === candidate ? null : candidate"
        >
          <img :src="candidate" alt="" loading="lazy" decoding="async" />
        </button>
      </div>
      <p class="field__hint">已默认选中第一个；再点一次可取消，不选就用首字色块</p>
    </div>

    <div v-if="live !== null" class="field">
      <span class="field__label">图标</span>
      <div class="icon-edit">
        <img
          v-if="live.hasIcon"
          class="icon-edit__preview"
          :src="liveIconSrc"
          alt=""
          width="40"
          height="40"
        />
        <FallbackIcon v-else :title="live.title" :url="live.url" :size="40" />
        <div class="icon-edit__actions">
          <button
            class="btn btn--small"
            type="button"
            :disabled="iconBusy !== null"
            @click="runIcon('refetch', api.refetchIcon, '已重新抓取图标')"
          >
            {{ iconBusy === 'refetch' ? '抓取中…' : '重新抓取' }}
          </button>
          <button class="btn btn--small" type="button" :disabled="iconBusy !== null" @click="iconInput?.click()">
            {{ iconBusy === 'upload' ? '上传中…' : '上传图片' }}
          </button>
          <button
            class="btn btn--small"
            type="button"
            :disabled="iconBusy !== null"
            title="会把这个网站的域名发给 Google 的图标服务"
            @click="runIcon('public', api.publicIcon, '已从公共服务获取图标')"
          >
            {{ iconBusy === 'public' ? '获取中…' : '从公共服务获取' }}
          </button>
        </div>
      </div>
      <input ref="iconInput" type="file" accept="image/*" hidden @change="onIconFile" />
      <p v-if="iconNote" :class="iconNote.error ? 'field__error' : 'field__hint'" role="status">
        {{ iconNote.text }}
      </p>
      <p v-else class="field__hint">
        按已保存的网址抓取；也可以在面板里直接 Ctrl+V 粘贴图片。「从公共服务获取」会把域名发给 Google
      </p>
    </div>

    <p v-if="formError" class="field__error" role="alert">{{ formError }}</p>

    <div class="btn-row">
      <button class="btn" type="button" @click="emit('cancel')">取消</button>
      <button class="btn btn--primary" type="submit" :disabled="!canSave">
        {{ saving ? '保存中…' : isEdit ? '保存修改' : '添加书签' }}
      </button>
    </div>
  </form>
</template>

<style scoped>
.icons {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.icons__item {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  background: rgb(0 0 0 / 0.3);
  border: 1px solid var(--stroke);
  border-radius: 10px;
  transition: border-color var(--dur) var(--ease);
}

.icons__item img {
  width: 24px;
  height: 24px;
  object-fit: contain;
}

.icons__item.is-chosen {
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent);
}

.icon-edit {
  display: flex;
  align-items: center;
  gap: 12px;
}

.icon-edit__preview {
  width: 40px;
  height: 40px;
  border-radius: 10px;
  object-fit: contain;
  flex: 0 0 auto;
}

.icon-edit__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.btn--small {
  padding: 6px 11px;
  font-size: 12px;
}
</style>
