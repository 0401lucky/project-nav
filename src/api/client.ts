// 唯一的 HTTP 出口。组件不直接 fetch：
// 统一在这里处理错误形状、204 空响应和 401。

import type {
  ApiError as ApiErrorBody,
  BatchDeleteResult,
  Bookmark,
  BootstrapResponse,
  DuplicateAuditResponse,
  Group,
  IconRefreshResponse,
  ImportResult,
  LinkAuditEvent,
  MetaResponse,
  MissingIconProgressEvent,
  MissingIconReport,
  Settings,
  Wallpaper,
} from '@/types'

export class SessionEndedError extends Error {
  constructor() {
    super('登录已失效，请重新登录')
    this.name = 'SessionEndedError'
  }
}

// 会话切换后，不再接收前一会话的响应。各调用方也用同一个信号
// 来区分「当前操作失败」和「旧状态已经清空，不应还原快照」。
let sessionController = new AbortController()
let expiryHandler: (() => void) | undefined

export function sessionSignal(): AbortSignal {
  return sessionController.signal
}

export function resetSessionRequests(): void {
  const previous = sessionController
  sessionController = new AbortController()
  previous.abort()
}

export function onSessionExpiry(handler: () => void): () => void {
  expiryHandler = handler
  return () => {
    if (expiryHandler === handler) expiryHandler = undefined
  }
}

function assertSession(signal: AbortSignal): void {
  if (signal.aborted) throw new SessionEndedError()
}

async function inSession<T>(run: (session: AbortSignal) => Promise<T>): Promise<T> {
  const session = sessionSignal()
  try {
    const value = await run(session)
    assertSession(session)
    return value
  } catch (error) {
    assertSession(session)
    throw error
  }
}

export class ApiError extends Error {
  readonly status: number
  readonly detail: string | undefined

  constructor(status: number, message: string, detail?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
  }
}

interface RequestOptions {
  /**
   * 401 是否表示"会话失效"（默认 true）。
   *
   * 登录接口必须传 false：那里 401 是「密码错误」，属于普通业务错误。
   * 两者混在一起会把密码错误吞成"掉线"，用户看到的就是错误的提示。
   */
  sessionExpiryOn401?: boolean
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  options: RequestOptions = {},
): Promise<T> {
  return inSession(async (session) => {
    // FormData 交给运行时自己设 Content-Type，才能带上 multipart 边界
    const isForm = body instanceof FormData
    const response = await fetch(path, {
      method,
      headers: body === undefined || isForm ? undefined : { 'Content-Type': 'application/json' },
      body: isForm ? body : body === undefined ? undefined : JSON.stringify(body),
      signal: session,
    })
    await ensureOk(response, session, options)
    if (response.status === 204) return undefined as T
    return (await response.json()) as T
  })
}

async function readErrorBody(response: Response): Promise<ApiErrorBody | null> {
  try {
    return (await response.json()) as ApiErrorBody
  } catch {
    return null
  }
}

async function ensureOk(
  response: Response,
  session: AbortSignal,
  options: RequestOptions = {},
): Promise<void> {
  // 即使底层传输无法取消，也不能把旧响应的 401 当成新会话掉线。
  assertSession(session)
  if (response.status === 401 && options.sessionExpiryOn401 !== false) {
    expiryHandler?.()
    throw new SessionEndedError()
  }
  if (!response.ok) {
    const payload = await readErrorBody(response)
    throw new ApiError(
      response.status,
      payload?.error ?? `请求失败（${response.status}）`,
      payload?.detail,
    )
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

/**
 * 读取服务端推送的 NDJSON 流，统一走 401/ApiError 校验；
 * 收到外部 AbortSignal 中止时静默结束，不把主动停止当成异常。
 */
function streamNdjson<T>(
  path: string,
  onEvent: (event: T) => void,
  signal?: AbortSignal,
): Promise<void> {
  return inSession(async (session) => {
    if (signal === undefined) return readNdjson(path, onEvent, session, session)
    if (signal.aborted) return

    const combined = new AbortController()
    const abort = () => combined.abort()
    session.addEventListener('abort', abort)
    signal.addEventListener('abort', abort)
    try {
      await readNdjson(path, onEvent, session, combined.signal)
    } finally {
      session.removeEventListener('abort', abort)
      signal.removeEventListener('abort', abort)
    }
  })
}

async function readNdjson<T>(
  path: string,
  onEvent: (event: T) => void,
  session: AbortSignal,
  signal: AbortSignal,
): Promise<void> {
  let response: Response
  try {
    response = await fetch(path, { method: 'POST', signal })
  } catch (error) {
    if (signal.aborted || isAbortError(error)) return
    throw error
  }

  try {
    if (signal.aborted) return
    await ensureOk(response, session)
  } catch (error) {
    if (signal.aborted || isAbortError(error)) return
    throw error
  }

  if (response.body === null) {
    try {
      const text = await response.text()
      for (const line of text.split('\n')) {
        if (signal.aborted) return
        const trimmed = line.trim()
        if (trimmed !== '') onEvent(JSON.parse(trimmed) as T)
      }
    } catch (error) {
      if (signal.aborted || isAbortError(error)) return
      throw error
    }
    return
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let streamEnded = false

  const flushLines = (chunk: string) => {
    buffer += chunk
    let newlineIndex = buffer.indexOf('\n')
    while (newlineIndex !== -1 && !signal.aborted) {
      const line = buffer.slice(0, newlineIndex).trim()
      buffer = buffer.slice(newlineIndex + 1)
      if (line !== '') onEvent(JSON.parse(line) as T)
      newlineIndex = buffer.indexOf('\n')
    }
  }

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) {
        streamEnded = true
        break
      }
      flushLines(decoder.decode(value, { stream: true }))
      if (signal.aborted) break
    }
    if (!signal.aborted) {
      flushLines(decoder.decode())
      const tail = buffer.trim()
      if (tail !== '') onEvent(JSON.parse(tail) as T)
    }
  } catch (error) {
    if (signal.aborted || isAbortError(error)) return
    throw error
  } finally {
    if (!streamEnded) {
      void reader.cancel().catch(() => {})
    }
  }
}

function filenameFromDisposition(header: string | null, fallback: string): string {
  if (header === null) return fallback
  const quoted = /filename="([^"]+)"/i.exec(header)
  if (quoted?.[1]) return quoted[1]
  const plain = /filename=([^;\s]+)/i.exec(header)
  return plain?.[1] ?? fallback
}

/**
 * 先通过 fetch 校验 401/ok 再触发 Blob 下载，防止会话过期时把 401 JSON 误存成导出文件。
 */
async function downloadExport(format: 'html' | 'json'): Promise<void> {
  const originSession = sessionSignal()
  const { blob, filename } = await inSession(async (session) => {
    const response = await fetch(`/api/export/${format}`, { method: 'GET', signal: session })
    await ensureOk(response, session)

    const stamp = new Date().toISOString().slice(0, 10)
    const fallback =
      format === 'html' ? `bookmarks-${stamp}.html` : `bookmarks-backup-${stamp}.json`
    const filename = filenameFromDisposition(response.headers.get('content-disposition'), fallback)
    return { blob: await response.blob(), filename }
  })
  assertSession(originSession)
  const objectUrl = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = objectUrl
  link.download = filename
  document.body.appendChild(link)
  try {
    link.click()
  } finally {
    link.remove()
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
  }
}

/** 把任意异常翻成给用户看的一句话。两个 store 共用，避免各写一份措辞不同的版本。 */
export function describeError(error: unknown): string {
  if (error instanceof ApiError) return error.detail ?? error.message
  if (error instanceof SessionEndedError) return error.message
  return '操作失败，请稍后再试'
}

export interface BookmarkInput {
  groupId: string
  title: string
  url: string
  description?: string | null
  iconUrl?: string | null
}

export type BookmarkPatch = Partial<BookmarkInput> & { pinned?: boolean }

export interface GroupInput {
  name: string
  icon?: string | null
}

export const api = {
  bootstrap: () => request<BootstrapResponse>('GET', '/api/bootstrap'),

  login: (password: string) =>
    request<void>('POST', '/api/auth/login', { password }, { sessionExpiryOn401: false }),

  logout: () => request<void>('POST', '/api/auth/logout'),

  meta: (url: string) => request<MetaResponse>('POST', '/api/meta', { url }),

  createGroup: (input: GroupInput) => request<Group>('POST', '/api/groups', input),
  updateGroup: (id: string, patch: Partial<GroupInput>) =>
    request<Group>('PATCH', `/api/groups/${encodeURIComponent(id)}`, patch),
  deleteGroup: (id: string, moveTo?: string) => {
    const query = moveTo === undefined ? '' : `?moveTo=${encodeURIComponent(moveTo)}`
    return request<void>('DELETE', `/api/groups/${encodeURIComponent(id)}${query}`)
  },
  orderGroups: (ids: string[]) => request<void>('PUT', '/api/groups/order', { ids }),

  createBookmark: (input: BookmarkInput) => request<Bookmark>('POST', '/api/bookmarks', input),
  updateBookmark: (id: string, patch: BookmarkPatch) =>
    request<Bookmark>('PATCH', `/api/bookmarks/${encodeURIComponent(id)}`, patch),
  deleteBookmark: (id: string) =>
    request<void>('DELETE', `/api/bookmarks/${encodeURIComponent(id)}`),
  getBookmark: (id: string) => request<Bookmark>('GET', `/api/bookmarks/${encodeURIComponent(id)}`),
  /**
   * 轻量异步访问上报：使用 keepalive 保证跳转/新标签打开时尽量送达；
   * 失败静默忽略，绝不阻塞浏览也不弹错打扰用户。
   */
  recordVisit: (id: string): void => {
    void inSession(async (session) => {
      const response = await fetch(`/api/bookmarks/${encodeURIComponent(id)}/visit`, {
        method: 'POST',
        keepalive: true,
        signal: session,
      })
      if (response.status === 401) await ensureOk(response, session)
    }).catch(() => {})
  },
  refetchIcon: (id: string) =>
    request<IconRefreshResponse>('POST', `/api/bookmarks/${encodeURIComponent(id)}/icon/refetch`),
  /** 会把网址发给第三方图标服务，只能由用户点击触发 */
  publicIcon: (id: string) =>
    request<IconRefreshResponse>('POST', `/api/bookmarks/${encodeURIComponent(id)}/icon/public`),
  uploadIcon: (id: string, file: Blob) => {
    const form = new FormData()
    form.set('file', file)
    return request<IconRefreshResponse>('PUT', `/api/bookmarks/${encodeURIComponent(id)}/icon`, form)
  },
  refetchMissingIcons: () => request<MissingIconReport>('POST', '/api/bookmarks/icons/refetch-missing'),
  refetchMissingIconsStream: (
    onEvent: (event: MissingIconProgressEvent) => void,
    signal?: AbortSignal,
  ) => streamNdjson<MissingIconProgressEvent>('/api/bookmarks/icons/refetch-missing/stream', onEvent, signal),
  orderBookmarks: (groupId: string, ids: string[]) =>
    request<void>('PUT', '/api/bookmarks/order', { groupId, ids }),
  batchMoveBookmarks: (ids: string[], groupId: string) =>
    request<Bookmark[]>('POST', '/api/bookmarks/batch-move', { ids, groupId }),
  batchDeleteBookmarks: (ids: string[]) =>
    request<BatchDeleteResult>('POST', '/api/bookmarks/batch-delete', { ids }),

  settings: () => request<Settings>('GET', '/api/settings'),
  patchSettings: (patch: Partial<Settings>) =>
    request<Settings>('PATCH', '/api/settings', patch),

  uploadWallpaper: (file: File) => {
    const form = new FormData()
    form.set('file', file)
    return request<Wallpaper>('POST', '/api/wallpapers', form)
  },
  deleteWallpaper: (id: string) =>
    request<void>('DELETE', `/api/wallpapers/${encodeURIComponent(id)}`),

  importHtml: (file: File) => {
    const form = new FormData()
    form.set('file', file)
    return request<ImportResult>('POST', '/api/import/html', form)
  },
  /** 旧站 JSON 直接当请求体发，服务端同时接受裸数组与 { items: [...] } */
  importLegacy: (payload: unknown) =>
    request<ImportResult>('POST', '/api/import/legacy', payload),

  downloadExport: (format: 'html' | 'json') => downloadExport(format),

  auditDuplicates: () => request<DuplicateAuditResponse>('GET', '/api/audit/duplicates'),
  auditLinks: (onEvent: (event: LinkAuditEvent) => void, signal?: AbortSignal) =>
    streamNdjson<LinkAuditEvent>('/api/audit/links', onEvent, signal),
}
