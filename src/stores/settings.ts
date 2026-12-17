// 设置与壁纸清单。
//
// 壁纸的选择模型：settings.wallpaper 存的是 wallpapers 表里的行 id。
// 用户选中的那一行可能带 pairId（内置壁纸横竖成对），此时按屏幕方向
// 从同一 pairId 里挑对应的一张；上传的壁纸没有 pairId，就只有自己。

import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api, describeError, sessionSignal } from '@/api/client'
import { useToast } from '@/composables/useToast'
import type { BootstrapResponse, SearchEngine, Settings, Wallpaper, WallpaperOrientation } from '@/types'

/** 与 scripts/build-wallpapers.ts 写出的 manifest.json 对应 */
interface WallpaperManifestEntry {
  id: string
  orientation: WallpaperOrientation
  pairId: string | null
  widths: number[]
}

export const FALLBACK_SEARCH_ENGINE: SearchEngine = {
  name: 'Google',
  template: 'https://www.google.com/search?q=%s',
}

export const useSettingsStore = defineStore('settings', () => {
  const wallpaper = ref('')
  const searchEngine = ref<SearchEngine>({ ...FALLBACK_SEARCH_ENGINE })
  const accent = ref('#e8c87a')
  const bookmarkletToken = ref('')

  const wallpapers = ref<Wallpaper[]>([])

  const toast = useToast()

  /** 用户选中的那一行；没选过或已被删时回落到第一张，首屏就不会没有背景 */
  const currentWallpaper = computed<Wallpaper | null>(() => {
    const selected = wallpapers.value.find((item) => item.id === wallpaper.value)
    return selected ?? wallpapers.value[0] ?? null
  })

  /** 取某个方向的壁纸：选中项本身就是就返回它，否则从同一 pairId 里找 */
  function atOrientation(orientation: WallpaperOrientation): Wallpaper | null {
    const current = currentWallpaper.value
    if (current === null) return null
    if (current.orientation === orientation) return current
    if (current.pairId === null) return null
    return (
      wallpapers.value.find(
        (item) => item.pairId === current.pairId && item.orientation === orientation,
      ) ?? null
    )
  }

  /** 各方向实际要显示的那张；选中项没有该方向的配对时为 null */
  const portraitWallpaper = computed(() => atOrientation('portrait'))

  const landscapeWallpaper = computed(() => atOrientation('landscape'))

  const applyBootstrap = (payload: BootstrapResponse): void => {
    applySettings(payload.settings)
    wallpapers.value = payload.wallpapers
  }

  /**
   * 登录屏也要有壁纸，但壁纸清单正常是随 /api/bootstrap 一起下发的（需要鉴权）。
   * manifest.json 是构建产物里的公开静态文件，内容只有 id、方向、档位宽度，
   * 没有任何敏感信息，所以未登录时用它兜底。
   * 不给它开公开 API——prd 要求未登录访问任何 API 都被拒绝。
   */
  async function loadPublicManifest(): Promise<void> {
    if (wallpapers.value.length > 0) return
    const session = sessionSignal()
    try {
      // 壁纸目录缓存一周，内置主题变动时更新清单版本，避免登录屏沿用旧列表。
      const response = await fetch('/wallpapers/manifest.json?v=portraits-3')
      if (!response.ok) return
      const manifest = (await response.json()) as { wallpapers?: unknown }
      if (session.aborted || wallpapers.value.length > 0 || !Array.isArray(manifest.wallpapers)) return
      wallpapers.value = (manifest.wallpapers as WallpaperManifestEntry[]).map((entry) => ({
        id: entry.id,
        builtin: true,
        orientation: entry.orientation,
        pairId: entry.pairId,
        widths: entry.widths,
      }))
    } catch {
      /* 拿不到就只是没有背景，不影响登录 */
    }
  }

  function applySettings(next: Settings): void {
    wallpaper.value = next.wallpaper
    searchEngine.value = next.searchEngine
    accent.value = next.accent
    bookmarkletToken.value = next.bookmarkletToken
  }

  /** 登录屏只保留内置公开壁纸，bootstrap 里的上传壁纸不随之保留。 */
  function reset(): void {
    wallpaper.value = ''
    searchEngine.value = { ...FALLBACK_SEARCH_ENGINE }
    accent.value = '#e8c87a'
    bookmarkletToken.value = ''
    wallpapers.value = wallpapers.value.filter((item) => item.builtin)
    saving.value = false
  }

  // ---------------- 写操作 ----------------

  /** 上传壁纸期间置 true，面板据此禁用按钮 */
  const saving = ref(false)

  interface SettingsSnapshot {
    wallpaper: string
    searchEngine: SearchEngine
    accent: string
  }

  function snapshot(): SettingsSnapshot {
    return {
      wallpaper: wallpaper.value,
      searchEngine: { ...searchEngine.value },
      accent: accent.value,
    }
  }

  function restore(snap: SettingsSnapshot): void {
    wallpaper.value = snap.wallpaper
    searchEngine.value = snap.searchEngine
    accent.value = snap.accent
  }

  /** 乐观改设置，失败回滚并以服务端返回为准覆盖本地 */
  async function patchSettings(change: Partial<Settings>): Promise<boolean> {
    const session = sessionSignal()
    const snap = snapshot()
    if (change.wallpaper !== undefined) wallpaper.value = change.wallpaper
    if (change.searchEngine !== undefined) searchEngine.value = { ...change.searchEngine }
    if (change.accent !== undefined) accent.value = change.accent

    try {
      const next = await api.patchSettings(change)
      if (session.aborted) return false
      applySettings(next)
      return true
    } catch (error) {
      if (session.aborted) return false
      restore(snap)
      toast.error(describeError(error))
      return false
    }
  }

  const saveSearchEngine = (engine: SearchEngine) => patchSettings({ searchEngine: engine })

  const saveAccent = (color: string) => patchSettings({ accent: color })

  const selectWallpaper = (id: string) => patchSettings({ wallpaper: id })

  async function uploadWallpaper(file: File): Promise<boolean> {
    const session = sessionSignal()
    saving.value = true
    try {
      const created = await api.uploadWallpaper(file)
      if (session.aborted) return false
      wallpapers.value = [...wallpapers.value, created]
      // 上传完直接换过去，省得用户再点一次
      await patchSettings({ wallpaper: created.id })
      return !session.aborted
    } catch (error) {
      if (!session.aborted) toast.error(describeError(error))
      return false
    } finally {
      if (!session.aborted) saving.value = false
    }
  }

  async function removeWallpaper(id: string): Promise<boolean> {
    const session = sessionSignal()
    const before = wallpapers.value
    const wasSelected = wallpaper.value === id

    wallpapers.value = wallpapers.value.filter((item) => item.id !== id)
    // 服务端删掉当前壁纸时会把选择清空，本地跟着做，免得选中一个不存在的 id
    if (wasSelected) wallpaper.value = ''

    try {
      await api.deleteWallpaper(id)
      return !session.aborted
    } catch (error) {
      if (session.aborted) return false
      wallpapers.value = before
      if (wasSelected) wallpaper.value = id
      toast.error(describeError(error))
      return false
    }
  }

  return {
    wallpaper,
    searchEngine,
    accent,
    bookmarkletToken,
    wallpapers,
    currentWallpaper,
    portraitWallpaper,
    landscapeWallpaper,
    saving,
    applyBootstrap,
    applySettings,
    loadPublicManifest,
    reset,
    saveSearchEngine,
    saveAccent,
    selectWallpaper,
    uploadWallpaper,
    removeWallpaper,
  }
})
