import { readonly, ref } from 'vue'
import { parseShowcaseMode } from '@/composables/showcase'

const STORAGE_KEY = 'nav.showcaseMode.v1'
const showcase = ref(false)
let initialized = false

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, showcase.value ? '1' : '0')
  } catch {
    // 浏览器可能禁用存储或配额已满；保留当前内存中的赏图态，不回滚本次切换。
  }
}

function setShowcase(next: boolean): void {
  if (showcase.value === next) return
  showcase.value = next
  persist()
}

function toggleShowcase(): void {
  setShowcase(!showcase.value)
}

function enterShowcase(): void {
  setShowcase(true)
}

function exitShowcase(): void {
  setShowcase(false)
}

/** 赏图态浏览器偏好（A 形态模块级共享）：登录切换与组件卸载不清除。 */
export function useShowcase() {
  if (!initialized) {
    initialized = true
    try {
      showcase.value = parseShowcaseMode(localStorage.getItem(STORAGE_KEY))
    } catch {
      // localStorage 访问受限时静默降级为默认展开态。
    }
  }

  return {
    showcase: readonly(showcase),
    setShowcase,
    toggleShowcase,
    enterShowcase,
    exitShowcase,
  }
}
