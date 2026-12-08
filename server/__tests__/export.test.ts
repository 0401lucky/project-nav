import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Bookmark, BootstrapResponse, Group } from '../../shared/types.ts'
import { parseBookmarksHtml } from '../lib/bookmarks-html.ts'
import { serializeBackupJson, serializeBookmarksHtml } from '../lib/export.ts'
import type { BackupJsonPayload } from '../lib/export.ts'
import { authedClient, createApp, json, testDeps } from './helpers.ts'

describe('数据导出与备份', () => {
  it('HTML 导出经 parseBookmarksHtml 往返不丢分组与书签，且正确转义特殊字符', () => {
    const groups: Group[] = [
      { id: 'g1', name: '开发 & 工具 <"测试">', icon: null, sortOrder: 1024 },
      { id: 'g2', name: '设计资源', icon: null, sortOrder: 2048 },
    ]
    const bookmarks: Bookmark[] = [
      {
        id: 'b1',
        groupId: 'g1',
        title: 'Docs & "API" <v2>',
        url: 'https://example.com/docs?a=1&b=2',
        description: null,
        hasIcon: true,
        sortOrder: 1024,
        updatedAt: 1000,
        visitCount: 3,
        lastVisitedAt: 2000,
        pinned: true,
      },
      {
        id: 'b2',
        groupId: 'g2',
        title: 'Figma',
        url: 'https://www.figma.com',
        description: '协作设计',
        hasIcon: false,
        sortOrder: 1024,
        updatedAt: 1000,
        visitCount: 0,
        lastVisitedAt: null,
        pinned: false,
      },
    ]

    const html = serializeBookmarksHtml(groups, bookmarks)
    assert.match(html, /^<!DOCTYPE NETSCAPE-Bookmark-file-1>/)
    assert.ok(html.includes('开发 &amp; 工具 &lt;&quot;测试&quot;&gt;'))
    assert.ok(html.includes('HREF="https://example.com/docs?a=1&amp;b=2"'))

    const parsed = parseBookmarksHtml(html)
    assert.deepEqual(parsed, [
      {
        name: '开发 & 工具 <"测试">',
        bookmarks: [{ title: 'Docs & "API" <v2>', url: 'https://example.com/docs?a=1&b=2' }],
      },
      {
        name: '设计资源',
        bookmarks: [{ title: 'Figma', url: 'https://www.figma.com' }],
      },
    ])
  })

  it('JSON 备份仅按白名单导出非敏感设置，严禁包含 bookmarkletToken', () => {
    const raw = serializeBackupJson(
      [{ id: 'g1', name: '常用', icon: null, sortOrder: 1024 }],
      [
        {
          id: 'b1',
          groupId: 'g1',
          title: 'GitHub',
          url: 'https://github.com',
          description: '代码托管',
          hasIcon: true,
          sortOrder: 1024,
          updatedAt: 12345,
          visitCount: 7,
          lastVisitedAt: 67890,
          pinned: true,
        },
      ],
      {
        wallpaper: 'wp-1',
        searchEngine: { name: 'Bing', template: 'https://www.bing.com/search?q=%s' },
        accent: '#7fd1ae',
        bookmarkletToken: 'super-secret-token-xyz',
      },
      '2026-12-07T00:00:00.000Z',
    )

    assert.equal(raw.includes('super-secret-token-xyz'), false)
    assert.equal(raw.includes('bookmarkletToken'), false)
    assert.equal(raw.includes('sessionSecret'), false)

    const parsed = JSON.parse(raw) as BackupJsonPayload & { settings: Record<string, unknown> }
    assert.equal(parsed.version, 1)
    assert.equal(parsed.exportedAt, '2026-12-07T00:00:00.000Z')
    assert.equal(parsed.groups.length, 1)
    assert.equal(parsed.bookmarks[0]?.pinned, true)
    assert.equal(parsed.bookmarks[0]?.visitCount, 7)
    assert.deepEqual(Object.keys(parsed.settings).sort(), ['accent', 'searchEngine'])
    assert.equal(parsed.settings.accent, '#7fd1ae')
  })

  it('路由需要鉴权，登录后返回附件头与有效内容', async () => {
    const unauthedApp = createApp(testDeps())
    assert.equal((await unauthedApp.request('/api/export/html')).status, 401)
    assert.equal((await unauthedApp.request('/api/export/json')).status, 401)

    const { deps, api } = await authedClient()
    const boot = await json<BootstrapResponse>(await api.get('/api/bootstrap'))
    const groupId = boot.groups[0]!.id
    const created = await json<Bookmark>(
      await api.post('/api/bookmarks', {
        groupId,
        title: '导出测试 <A&B>',
        url: 'https://example.org/test?x=1&y=2',
      }),
    )
    await api.patch(`/api/bookmarks/${created.id}`, { pinned: true })

    const htmlRes = await api.get('/api/export/html')
    assert.equal(htmlRes.status, 200)
    assert.match(htmlRes.headers.get('content-type') ?? '', /text\/html/)
    assert.match(
      htmlRes.headers.get('content-disposition') ?? '',
      /^attachment; filename="bookmarks-\d{4}-\d{2}-\d{2}\.html"$/,
    )
    const parsedHtml = parseBookmarksHtml(await htmlRes.text())
    const allImported = parsedHtml.flatMap((group) => group.bookmarks)
    assert.ok(
      allImported.some(
        (item) =>
          item.title === '导出测试 <A&B>' && item.url === 'https://example.org/test?x=1&y=2',
      ),
    )

    const jsonRes = await api.get('/api/export/json')
    assert.equal(jsonRes.status, 200)
    assert.match(jsonRes.headers.get('content-type') ?? '', /application\/json/)
    assert.match(
      jsonRes.headers.get('content-disposition') ?? '',
      /^attachment; filename="bookmarks-backup-\d{4}-\d{2}-\d{2}\.json"$/,
    )
    const jsonText = await jsonRes.text()
    assert.equal(jsonText.includes(boot.settings.bookmarkletToken), false)
    assert.equal(jsonText.includes(deps.config.sessionSecret), false)
    assert.equal(jsonText.includes(deps.config.password), false)
    const payload = JSON.parse(jsonText) as BackupJsonPayload
    assert.equal(payload.version, 1)
    assert.ok(payload.bookmarks.some((item) => item.id === created.id && item.pinned))
  })
})
