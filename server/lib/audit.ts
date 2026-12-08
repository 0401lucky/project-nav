// 书签体检核心逻辑：重复 URL 规范化扫描与按需死链分级巡检。

import type {
  Bookmark,
  DuplicateBookmarkItem,
  DuplicateGroup,
  Group,
  LinkAuditItem,
  LinkAuditStatus,
  LinkAuditSummary,
} from '../../shared/types.ts'
import { UNCATEGORIZED_GROUP } from '../types.ts'
import { normalizeUrl, USER_AGENT } from './scraper.ts'

export const LINK_AUDIT_CONCURRENCY = 6
export const LINK_AUDIT_TIMEOUT_MS = 8000

export interface ProbeResult {
  status: LinkAuditStatus
  reason: string
  httpStatus?: number
}

export interface AuditLinksOptions {
  concurrency?: number
  timeoutMs?: number
  probe?: (url: string, signal?: AbortSignal) => Promise<ProbeResult>
}

/**
 * 基于 normalizeUrl 对全库书签归并，仅返回存在 2 条及以上重复的组。
 * 保持书签既有顺序，方便前端按顺序或图标/置顶状态挑选保留项。
 */
export function findDuplicateBookmarks(
  groups: readonly Group[],
  bookmarks: readonly Bookmark[],
): DuplicateGroup[] {
  const groupNameById = new Map(groups.map((group) => [group.id, group.name]))
  const buckets = new Map<string, DuplicateBookmarkItem[]>()

  for (const bookmark of bookmarks) {
    const key = normalizeUrl(bookmark.url) ?? bookmark.url
    const item: DuplicateBookmarkItem = {
      id: bookmark.id,
      groupId: bookmark.groupId,
      groupName: groupNameById.get(bookmark.groupId) ?? UNCATEGORIZED_GROUP,
      title: bookmark.title,
      url: bookmark.url,
      hasIcon: bookmark.hasIcon,
      pinned: bookmark.pinned,
    }
    const existing = buckets.get(key)
    if (existing === undefined) buckets.set(key, [item])
    else existing.push(item)
  }

  const duplicates: DuplicateGroup[] = []
  for (const [normalizedUrl, items] of buckets) {
    if (items.length >= 2) duplicates.push({ normalizedUrl, items })
  }
  return duplicates
}

class RequestTimeoutError extends Error {
  constructor() {
    super('请求超时')
    this.name = 'RequestTimeoutError'
  }
}

class RequestAbortedError extends Error {
  constructor() {
    super('请求已中止')
    this.name = 'RequestAbortedError'
  }
}

async function fetchWithTimeout(
  url: string,
  method: 'HEAD' | 'GET',
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<Response> {
  if (externalSignal?.aborted) throw new RequestAbortedError()

  const timeoutCtrl = new AbortController()
  const timer = setTimeout(() => timeoutCtrl.abort(), timeoutMs)
  const signal = externalSignal
    ? AbortSignal.any([timeoutCtrl.signal, externalSignal])
    : timeoutCtrl.signal

  try {
    return await fetch(url, {
      method,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
      },
      redirect: 'follow',
      signal,
    })
  } catch (error) {
    if (externalSignal?.aborted) throw new RequestAbortedError()
    if (timeoutCtrl.signal.aborted) throw new RequestTimeoutError()
    throw error
  } finally {
    clearTimeout(timer)
  }
}

function releaseBody(response: Response): void {
  try {
    void response.body?.cancel().catch(() => {})
  } catch {
    /* 已关闭的流忽略 */
  }
}

function classifyResponse(response: Response): ProbeResult {
  const httpStatus = response.status
  if ((response.headers.get('cf-mitigated') ?? '').toLowerCase().includes('challenge')) {
    return { status: 'warn', reason: '站点开启了 Cloudflare 人机验证', httpStatus }
  }
  if (httpStatus >= 200 && httpStatus < 400) {
    return { status: 'ok', reason: `HTTP ${httpStatus}`, httpStatus }
  }
  if (httpStatus === 401) {
    return { status: 'warn', reason: '页面需要登录验证（HTTP 401）', httpStatus }
  }
  if (httpStatus === 403) {
    return { status: 'warn', reason: '站点拒绝访问（HTTP 403），可能存在反爬限制', httpStatus }
  }
  if (httpStatus === 429) {
    return { status: 'warn', reason: '请求过于频繁（HTTP 429），请人工核验', httpStatus }
  }
  if (httpStatus === 404) {
    return { status: 'broken', reason: '页面不存在（HTTP 404）', httpStatus }
  }
  if (httpStatus === 410) {
    return { status: 'broken', reason: '页面已永久移除（HTTP 410）', httpStatus }
  }
  if (httpStatus === 526) {
    return { status: 'broken', reason: '站点证书无效（HTTP 526）', httpStatus }
  }
  return { status: 'broken', reason: `页面返回 HTTP ${httpStatus}`, httpStatus }
}

function extractErrorCode(error: unknown): string {
  let cursor: unknown = error
  for (let depth = 0; depth < 4 && cursor !== null && typeof cursor === 'object'; depth += 1) {
    const code = (cursor as { code?: unknown }).code
    if (typeof code === 'string' && code !== '') return code
    cursor = (cursor as { cause?: unknown }).cause
  }
  return ''
}

function classifyNetworkError(error: unknown): ProbeResult {
  if (error instanceof RequestTimeoutError) {
    return { status: 'warn', reason: '请求超时（超过 8 秒），请人工核验' }
  }
  const code = extractErrorCode(error)
  if (
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    code === 'UND_ERR_HEADERS_TIMEOUT' ||
    code === 'ETIMEDOUT'
  ) {
    return { status: 'warn', reason: '连接超时，请人工核验' }
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return { status: 'broken', reason: '域名不存在或无法解析' }
  }
  if (code === 'ECONNREFUSED') {
    return { status: 'broken', reason: '连接被拒绝' }
  }
  if (
    code.startsWith('ERR_TLS') ||
    code.startsWith('ERR_SSL') ||
    code.includes('CERT') ||
    code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'
  ) {
    return { status: 'broken', reason: 'TLS 证书无效' }
  }
  return { status: 'broken', reason: '无法连接到站点' }
}

/**
 * 探测单条书签链接状态：
 * 先发 HEAD，遇到 405/501 或 HEAD 异常（非超时/非主动取消）时回退轻量 GET（只读响应头即取消 body）。
 */
export async function probeBookmarkUrl(
  url: string,
  signal?: AbortSignal,
  timeoutMs = LINK_AUDIT_TIMEOUT_MS,
): Promise<ProbeResult> {
  let fallbackGet = false
  let headError: unknown

  try {
    const response = await fetchWithTimeout(url, 'HEAD', timeoutMs, signal)
    releaseBody(response)
    if (response.status === 405 || response.status === 501) {
      fallbackGet = true
    } else {
      return classifyResponse(response)
    }
  } catch (error) {
    if (error instanceof RequestAbortedError || signal?.aborted) throw new RequestAbortedError()
    if (error instanceof RequestTimeoutError) return classifyNetworkError(error)
    headError = error
    fallbackGet = true
  }

  if (!fallbackGet) return classifyNetworkError(headError)

  try {
    const response = await fetchWithTimeout(url, 'GET', timeoutMs, signal)
    releaseBody(response)
    return classifyResponse(response)
  } catch (error) {
    if (error instanceof RequestAbortedError || signal?.aborted) throw new RequestAbortedError()
    return classifyNetworkError(error)
  }
}

export interface AuditBookmarkRow {
  id: string
  groupId: string
  title: string
  url: string
}

/**
 * 并发巡检书签链接，逐条回调进度，响应 AbortSignal 立即停止派发新探测。
 */
export async function auditLinksStream(
  rows: readonly AuditBookmarkRow[],
  groupNameById: ReadonlyMap<string, string>,
  onItem: (item: LinkAuditItem, done: number, total: number) => void | Promise<void>,
  signal?: AbortSignal,
  options: AuditLinksOptions = {},
): Promise<LinkAuditSummary> {
  const total = rows.length
  const concurrency = Math.max(1, options.concurrency ?? LINK_AUDIT_CONCURRENCY)
  const probe =
    options.probe ?? ((url: string, sig?: AbortSignal) => probeBookmarkUrl(url, sig, options.timeoutMs))

  let cursor = 0
  let done = 0
  let ok = 0
  let warn = 0
  let broken = 0

  async function worker(): Promise<void> {
    while (cursor < total && !signal?.aborted) {
      const row = rows[cursor++]!
      let result: ProbeResult
      try {
        result = await probe(row.url, signal)
      } catch (error) {
        if (error instanceof RequestAbortedError || signal?.aborted) return
        result = classifyNetworkError(error)
      }
      if (signal?.aborted) return

      done += 1
      if (result.status === 'ok') ok += 1
      else if (result.status === 'warn') warn += 1
      else broken += 1

      const item: LinkAuditItem = {
        id: row.id,
        groupName: groupNameById.get(row.groupId) ?? UNCATEGORIZED_GROUP,
        title: row.title,
        url: row.url,
        status: result.status,
        reason: result.reason,
        ...(result.httpStatus === undefined ? {} : { httpStatus: result.httpStatus }),
      }
      await onItem(item, done, total)
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, total) }, worker)
  await Promise.all(workers)

  return {
    total,
    ok,
    warn,
    broken,
    aborted: signal?.aborted === true,
  }
}
