import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type {
  Bookmark,
  BootstrapResponse,
  DuplicateAuditResponse,
  Group,
  LinkAuditEvent,
  LinkAuditItem,
} from '../../shared/types.ts'
import { auditLinksStream, findDuplicateBookmarks, probeBookmarkUrl } from '../lib/audit.ts'
import { authedClient, createApp, json, testDeps, withServer } from './helpers.ts'

function makeBookmark(id: string, groupId: string, title: string, url: string): Bookmark {
  return {
    id,
    groupId,
    title,
    url,
    description: null,
    hasIcon: false,
    sortOrder: 1024,
    updatedAt: 1000,
    visitCount: 0,
    lastVisitedAt: null,
    pinned: false,
  }
}

function parseNdjson<T>(text: string): T[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as T)
}

describe('书签体检：重复 URL 扫描', () => {
  it('按 normalizeUrl 归并重复链接，忽略单条书签', () => {
    const groups: Group[] = [
      { id: 'g1', name: '开发', icon: null, sortOrder: 1024 },
      { id: 'g2', name: '备份', icon: null, sortOrder: 2048 },
    ]
    const bookmarks: Bookmark[] = [
      { ...makeBookmark('b1', 'g1', 'Example 1', 'https://example.com/'), hasIcon: true },
      makeBookmark('b2', 'g2', 'Example 2', 'https://EXAMPLE.COM'),
      makeBookmark('b3', 'g1', 'Unique', 'https://unique.example.com/a'),
    ]

    const duplicates = findDuplicateBookmarks(groups, bookmarks)
    assert.equal(duplicates.length, 1)
    assert.equal(duplicates[0]!.normalizedUrl, 'https://example.com')
    assert.deepEqual(
      duplicates[0]!.items.map((item) => ({
        id: item.id,
        groupName: item.groupName,
        hasIcon: item.hasIcon,
      })),
      [
        { id: 'b1', groupName: '开发', hasIcon: true },
        { id: 'b2', groupName: '备份', hasIcon: false },
      ],
    )
  })

  it('GET /api/audit/duplicates 需要鉴权并返回重复组', async () => {
    const unauthedApp = createApp(testDeps())
    assert.equal((await unauthedApp.request('/api/audit/duplicates')).status, 401)

    const { api } = await authedClient()
    const boot = await json<BootstrapResponse>(await api.get('/api/bootstrap'))
    const g1 = boot.groups[0]!.id
    const g2 = (await json<Group>(await api.post('/api/groups', { name: '重复分组' }))).id

    await api.post('/api/bookmarks', { groupId: g1, title: '同址 A', url: 'https://dup.example.com/' })
    await api.post('/api/bookmarks', { groupId: g2, title: '同址 B', url: 'https://dup.example.com' })
    await api.post('/api/bookmarks', { groupId: g1, title: '唯一站点', url: 'https://only.example.com' })

    const res = await api.get('/api/audit/duplicates')
    assert.equal(res.status, 200)
    const body = await json<DuplicateAuditResponse>(res)
    assert.equal(body.groups.length, 1)
    assert.equal(body.groups[0]!.normalizedUrl, 'https://dup.example.com')
    assert.equal(body.groups[0]!.items.length, 2)
  })
})

describe('书签体检：按需死链分级巡检', () => {
  it('准确分级 200/302/404/410/403/429/CF 质询/HEAD 405 回退 GET/超时', async () => {
    const getHits: string[] = []
    await withServer(
      (res, req) => {
        if (req.url === '/ok') {
          res.writeHead(200)
          res.end('ok')
          return
        }
        if (req.url === '/redir') {
          res.writeHead(302, { Location: '/ok' })
          res.end()
          return
        }
        if (req.url === '/missing') {
          res.writeHead(404)
          res.end()
          return
        }
        if (req.url === '/gone') {
          res.writeHead(410)
          res.end()
          return
        }
        if (req.url === '/forbidden') {
          res.writeHead(403)
          res.end()
          return
        }
        if (req.url === '/ratelimit') {
          res.writeHead(429)
          res.end()
          return
        }
        if (req.url === '/cf') {
          res.writeHead(403, { 'cf-mitigated': 'challenge' })
          res.end()
          return
        }
        if (req.url === '/get-only') {
          if (req.method === 'HEAD') {
            res.writeHead(405)
            res.end()
            return
          }
          getHits.push(req.url)
          res.writeHead(200)
          res.end('hello')
          return
        }
        if (req.url === '/not-impl') {
          if (req.method === 'HEAD') {
            res.writeHead(501)
            res.end()
            return
          }
          getHits.push(req.url)
          res.writeHead(200)
          res.end('ok')
          return
        }
        if (req.url === '/head-reset') {
          if (req.method === 'HEAD') {
            req.socket.destroy()
            return
          }
          getHits.push(req.url)
          res.writeHead(200)
          res.end('recovered')
          return
        }
        if (req.url === '/slow') {
          setTimeout(() => {
            if (!res.writableEnded) {
              res.writeHead(200)
              res.end('late')
            }
          }, 300)
          return
        }
        res.writeHead(500)
        res.end()
      },
      async (base) => {
        assert.equal((await probeBookmarkUrl(`${base}/ok`)).status, 'ok')
        assert.equal((await probeBookmarkUrl(`${base}/redir`)).status, 'ok')
        assert.equal((await probeBookmarkUrl(`${base}/missing`)).status, 'broken')
        assert.equal((await probeBookmarkUrl(`${base}/gone`)).status, 'broken')
        assert.equal((await probeBookmarkUrl(`${base}/forbidden`)).status, 'warn')
        assert.equal((await probeBookmarkUrl(`${base}/ratelimit`)).status, 'warn')

        const cf = await probeBookmarkUrl(`${base}/cf`)
        assert.equal(cf.status, 'warn')
        assert.match(cf.reason, /Cloudflare/)

        const fallback = await probeBookmarkUrl(`${base}/get-only`)
        assert.equal(fallback.status, 'ok')
        assert.equal((await probeBookmarkUrl(`${base}/not-impl`)).status, 'ok')
        assert.equal((await probeBookmarkUrl(`${base}/head-reset`)).status, 'ok')
        assert.deepEqual(getHits, ['/get-only', '/not-impl', '/head-reset'])

        const refused = await probeBookmarkUrl('http://127.0.0.1:9/')
        assert.equal(refused.status, 'broken')

        const slow = await probeBookmarkUrl(`${base}/slow`, undefined, 60)
        assert.equal(slow.status, 'warn')
        assert.match(slow.reason, /超时/)
      },
    )
  })

  it('auditLinksStream 支持中途 AbortSignal 取消并立即停止派发新任务', async () => {
    const controller = new AbortController()
    const rows = Array.from({ length: 10 }, (_, idx) => ({
      id: `b${idx}`,
      groupId: 'g1',
      title: `站点 ${idx}`,
      url: `https://example.com/${idx}`,
    }))
    let started = 0
    const received: LinkAuditItem[] = []

    const summary = await auditLinksStream(
      rows,
      new Map([['g1', '常用']]),
      (item) => {
        received.push(item)
        if (received.length === 2) controller.abort()
      },
      controller.signal,
      {
        concurrency: 2,
        probe: async () => {
          started += 1
          await new Promise((resolve) => setTimeout(resolve, 15))
          return { status: 'ok', reason: 'HTTP 200', httpStatus: 200 }
        },
      },
    )

    assert.equal(summary.aborted, true)
    assert.ok(started < rows.length, `期望中止后不再派发全部任务，实际派发了 ${started} 条`)
    assert.equal(received.length, 2)
  })

  it('POST /api/audit/links 需要鉴权并流式推送 NDJSON 进度与最终汇总', async () => {
    const unauthedApp = createApp(testDeps())
    assert.equal(
      (await unauthedApp.request('/api/audit/links', { method: 'POST' })).status,
      401,
    )

    await withServer(
      (res, req) => {
        if (req.url === '/ok') {
          res.writeHead(200)
          res.end()
          return
        }
        if (req.url === '/cf') {
          res.writeHead(403, { 'cf-mitigated': 'challenge' })
          res.end()
          return
        }
        res.writeHead(404)
        res.end()
      },
      async (base) => {
        const { api } = await authedClient()
        const boot = await json<BootstrapResponse>(await api.get('/api/bootstrap'))
        const groupId = boot.groups[0]!.id
        await api.post('/api/bookmarks', { groupId, title: '正常', url: `${base}/ok` })
        await api.post('/api/bookmarks', { groupId, title: '质询', url: `${base}/cf` })
        await api.post('/api/bookmarks', { groupId, title: '死链', url: `${base}/404` })

        const res = await api.post('/api/audit/links')
        assert.equal(res.status, 200)
        assert.match(res.headers.get('content-type') ?? '', /application\/x-ndjson/)
        assert.equal(res.headers.get('cache-control'), 'no-cache')
        assert.equal(res.headers.get('x-accel-buffering'), 'no')

        const events = parseNdjson<LinkAuditEvent>(await res.text())
        const progress = events.filter((ev) => ev.type === 'progress')
        const done = events.find((ev) => ev.type === 'done')

        assert.equal(progress.length, 3)
        assert.deepEqual(
          progress.map((ev) => ev.done),
          [1, 2, 3],
        )
        assert.ok(done && done.type === 'done')
        assert.deepEqual(done.summary, {
          total: 3,
          ok: 1,
          warn: 1,
          broken: 1,
          aborted: false,
        })
      },
    )
  })
})
