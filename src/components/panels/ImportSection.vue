<script setup lang="ts">
import { ref } from 'vue'
import { api, describeError, sessionSignal } from '@/api/client'
import { useToast } from '@/composables/useToast'
import type { ImportResult } from '@/types'

const emit = defineEmits<{ imported: [] }>()

const toast = useToast()
const session = sessionSignal()
const busy = ref(false)

const htmlInput = ref<HTMLInputElement | null>(null)
const jsonInput = ref<HTMLInputElement | null>(null)

function handleError(error: unknown): void {
  if (!session.aborted) toast.error(describeError(error))
}

function report(result: ImportResult): void {
  if (result.bookmarks === 0) {
    toast.show('没有新的书签可导入，可能与现有的重复')
    return
  }
  toast.show(`导入完成：新增 ${result.groups} 个分组、${result.bookmarks} 个书签`)
}

async function run(task: () => Promise<ImportResult>): Promise<void> {
  if (session.aborted) return
  busy.value = true
  try {
    const result = await task()
    if (session.aborted) return
    report(result)
    emit('imported')
  } catch (error) {
    handleError(error)
  } finally {
    busy.value = false
  }
}

async function runExport(format: 'html' | 'json'): Promise<void> {
  busy.value = true
  try {
    await api.downloadExport(format)
    if (session.aborted) return
    toast.show(format === 'html' ? '已导出书签 HTML' : '已导出书签数据 JSON')
  } catch (error) {
    handleError(error)
  } finally {
    busy.value = false
  }
}

function pick(input: HTMLInputElement | null): void {
  input?.click()
}

async function takeFile(event: Event): Promise<File | null> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0] ?? null
  // 先清空，这样连续选同一个文件也能再次触发 change
  input.value = ''
  return file
}

async function onHtml(event: Event): Promise<void> {
  const file = await takeFile(event)
  if (file === null) return
  await run(() => api.importHtml(file))
}

async function onJson(event: Event): Promise<void> {
  const file = await takeFile(event)
  if (file === null) return

  // 在本地先解析，坏文件就别往服务端发了
  let payload: unknown
  try {
    payload = JSON.parse(await file.text())
  } catch {
    if (!session.aborted) toast.error('这个文件不是合法的 JSON')
    return
  }
  await run(() => api.importLegacy(payload))
}
</script>

<template>
  <div class="import">
    <div class="import__row">
      <div class="import__text">
        <p class="import__title">浏览器书签 HTML</p>
        <p class="field__hint">Chrome / Edge / Firefox 导出的 .html，文件夹会变成分组</p>
      </div>
      <button class="btn" type="button" :disabled="busy" @click="pick(htmlInput)">选择文件</button>
    </div>

    <div class="import__row">
      <div class="import__text">
        <p class="import__title">旧站导出的 JSON</p>
        <p class="field__hint">旧站 /api/projects 保存下来的内容，category 会变成分组</p>
      </div>
      <button class="btn" type="button" :disabled="busy" @click="pick(jsonInput)">选择文件</button>
    </div>

    <div class="import__row">
      <div class="import__text">
        <p class="import__title">导出浏览器书签 HTML</p>
        <p class="field__hint">标准 Netscape 格式，可导入 Chrome / Edge / Firefox 或本站</p>
      </div>
      <button class="btn" type="button" :disabled="busy" @click="runExport('html')">导出 HTML</button>
    </div>

    <div class="import__row">
      <div class="import__text">
        <p class="import__title">导出书签数据 JSON</p>
        <p class="field__hint">
          包含分组、书签和部分界面设置，不含图片、令牌或登录凭据。仅供留档，不能导回本站。整站恢复请备份 data/ 目录。
        </p>
      </div>
      <button class="btn" type="button" :disabled="busy" @click="runExport('json')">导出 JSON</button>
    </div>

    <input
      ref="htmlInput"
      class="import__input"
      type="file"
      accept="text/html,.html,.htm"
      @change="onHtml"
    />
    <input
      ref="jsonInput"
      class="import__input"
      type="file"
      accept="application/json,.json"
      @change="onJson"
    />
  </div>
</template>

<style scoped>
.import {
  display: grid;
  gap: 12px;
}

.import__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  background: rgb(0 0 0 / 0.22);
  border: 1px solid var(--stroke);
  border-radius: 12px;
}

.import__text {
  min-width: 0;
}

.import__title {
  font-size: 13px;
}

.import__row .field__hint {
  margin-top: 2px;
}

.import__row .btn {
  flex: 0 0 auto;
}

/* 文件选择靠按钮触发，原生控件藏起来 */
.import__input {
  display: none;
}
</style>
