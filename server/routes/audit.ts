import { Hono } from 'hono'
import { stream } from 'hono/streaming'
import type { DuplicateAuditResponse, LinkAuditEvent } from '../../shared/types.ts'
import { auditLinksStream, findDuplicateBookmarks } from '../lib/audit.ts'
import { listBookmarks, listGroups } from '../lib/repo.ts'
import type { AppDeps } from '../types.ts'

export function auditRoutes(deps: AppDeps): Hono {
  const app = new Hono()

  app.get('/duplicates', (c) => {
    const payload: DuplicateAuditResponse = {
      groups: findDuplicateBookmarks(listGroups(deps.db), listBookmarks(deps.db)),
    }
    return c.json(payload)
  })

  app.post('/links', (c) => {
    const groups = listGroups(deps.db)
    const bookmarks = listBookmarks(deps.db)
    const groupNameById = new Map(groups.map((group) => [group.id, group.name]))

    c.header('Content-Type', 'application/x-ndjson; charset=utf-8')
    c.header('Cache-Control', 'no-cache')
    c.header('X-Accel-Buffering', 'no')

    return stream(c, async (s) => {
      const controller = new AbortController()
      const abort = () => controller.abort()
      s.onAbort(abort)
      c.req.raw.signal.addEventListener('abort', abort, { once: true })

      const writeEvent = async (event: LinkAuditEvent): Promise<void> => {
        if (controller.signal.aborted) return
        try {
          await s.writeln(JSON.stringify(event))
        } catch {
          // 客户端提前关闭连接时中止后续探测，避免把断开当成服务端异常
          controller.abort()
        }
      }

      try {
        const summary = await auditLinksStream(
          bookmarks,
          groupNameById,
          async (result, done, total) => {
            await writeEvent({ type: 'progress', done, total, result })
          },
          controller.signal,
        )
        await writeEvent({ type: 'done', summary })
      } finally {
        c.req.raw.signal.removeEventListener('abort', abort)
      }
    })
  })

  return app
}
