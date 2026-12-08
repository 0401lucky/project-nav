// 全局快捷键。只在 App.vue 注册一次；组件自己范围内的按键（比如输入框里的 Esc）
// 由组件用 @keydown 处理，不往这里堆。

import { onBeforeUnmount, onMounted } from 'vue'

export interface HotkeyHandlers {
  /** / 或 Cmd/Ctrl+K */
  focusSearch: () => void
  /** Esc */
  escape: () => void
  /** H：切换展开态与赏图态 */
  toggleShowcase?: () => void
  /** W：切换到下一个壁纸主题 */
  nextWallpaper?: () => void
  /** N：打开新增书签面板 */
  addBookmark?: () => void
  /** 单键快捷键前置条件（如已登录且未打开面板） */
  canRunSingleKey?: () => boolean
}

/** 正在输入框里打字时不抢按键，否则「/」或单键会变成无法输入的字符 */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT'
}

function isComposing(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229
}

export function useHotkeys(handlers: HotkeyHandlers): void {
  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      handlers.escape()
      return
    }

    // Cmd+K / Ctrl+K 在输入框里也要生效，所以不查 isTyping
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault()
      handlers.focusSearch()
      return
    }

    if (isComposing(event) || isTyping(event.target)) return

    if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault()
      handlers.focusSearch()
      return
    }

    // 单键快捷键：无修饰键、非长按重复，且满足调用方允许条件（已登录、无面板打开）
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return
    if (handlers.canRunSingleKey && !handlers.canRunSingleKey()) return

    const key = event.key.toLowerCase()
    if (key === 'h' && handlers.toggleShowcase) {
      event.preventDefault()
      handlers.toggleShowcase()
    } else if (key === 'w' && handlers.nextWallpaper) {
      event.preventDefault()
      handlers.nextWallpaper()
    } else if (key === 'n' && handlers.addBookmark) {
      event.preventDefault()
      handlers.addBookmark()
    }
  }

  onMounted(() => {
    window.addEventListener('keydown', onKeydown)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeydown)
  })
}
