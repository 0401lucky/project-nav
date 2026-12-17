// 登录态。密码错误与锁定的提示都落在这里，登录屏只负责展示。

import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { ApiError, api, resetSessionRequests, sessionSignal } from '@/api/client'

export const useAuthStore = defineStore('auth', () => {
  const loggedIn = ref(false)
  const pending = ref(false)
  const error = ref<string | null>(null)

  /** 429 表示连错被锁，登录屏据此把提示写得更明确 */
  const locked = ref(false)

  const canSubmit = computed(() => !pending.value)

  async function login(password: string): Promise<boolean> {
    const session = sessionSignal()
    pending.value = true
    error.value = null
    locked.value = false
    try {
      await api.login(password)
      if (session.aborted) return false
      markLoggedIn()
      return true
    } catch (thrown) {
      if (session.aborted) return false
      if (thrown instanceof ApiError) {
        locked.value = thrown.status === 429
        // 429 时服务端把"还需等多久"放在 detail 里，优先给用户看
        error.value = thrown.detail ?? thrown.message
      } else {
        error.value = '无法连接到服务器'
      }
      return false
    } finally {
      pending.value = false
    }
  }

  async function logout(): Promise<void> {
    const session = sessionSignal()
    try {
      await api.logout()
    } catch (thrown) {
      if (!session.aborted) throw thrown
    } finally {
      if (!session.aborted) endSession(false)
    }
  }

  function endSession(expired: boolean): void {
    resetSessionRequests()
    error.value = expired ? '登录已失效，请重新登录' : null
    locked.value = false
    loggedIn.value = false
  }

  function markUnauthorized(): void {
    // 初访没有 Cookie，不算登录时效提示；只有已进入首页的会话才提示过期。
    endSession(loggedIn.value)
  }

  function markLoggedIn(): void {
    if (!loggedIn.value) resetSessionRequests()
    error.value = null
    locked.value = false
    loggedIn.value = true
  }

  return { loggedIn, pending, error, locked, canSubmit, login, logout, markUnauthorized, markLoggedIn }
})
