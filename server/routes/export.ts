import { Hono } from 'hono'
import { serializeBackupJson, serializeBookmarksHtml } from '../lib/export.ts'
import { listBookmarks, listGroups } from '../lib/repo.ts'
import { readSettings } from '../lib/settings-store.ts'
import type { AppDeps } from '../types.ts'

function todayStamp(): string {
  return new Date().toISOString().slice(0, 10)
}

export function exportRoutes(deps: AppDeps): Hono {
  const app = new Hono()

  app.get('/html', () => {
    const html = serializeBookmarksHtml(listGroups(deps.db), listBookmarks(deps.db))
    return new Response(html, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Disposition': `attachment; filename="bookmarks-${todayStamp()}.html"`,
        'Cache-Control': 'no-store',
      },
    })
  })

  app.get('/json', () => {
    const json = serializeBackupJson(
      listGroups(deps.db),
      listBookmarks(deps.db),
      readSettings(deps.db),
    )
    return new Response(json, {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="bookmarks-backup-${todayStamp()}.json"`,
        'Cache-Control': 'no-store',
      },
    })
  })

  return app
}
