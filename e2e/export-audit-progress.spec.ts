// 数据导出备份、书签体检（重复清理 + 死链分级巡检）与补抓图标实时进度的端到端测试。

import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import type {
  Bookmark,
  BootstrapResponse,
  DuplicateAuditResponse,
  LinkAuditEvent,
  MissingIconProgressEvent,
} from '../shared/types.ts'
import { apiJson, login } from './helpers.ts'

const createdGroups: string[] = []

async function createGroup(page: Page, name: string): Promise<string> {
  const group = await apiJson<{ id: string }>(page, '/api/groups', {
    method: 'POST',
    body: { name },
  })
  expect(group.id).toBeTruthy()
  createdGroups.push(group.id)
  return group.id
}

async function createBookmark(
  page: Page,
  groupId: string,
  title: string,
  url: string,
): Promise<Bookmark> {
  const created = await apiJson<Bookmark>(page, '/api/bookmarks', {
    method: 'POST',
    body: { groupId, title, url, iconUrl: null },
  })
  expect(created.id).toBeTruthy()
  return created
}

async function openSettings(page: Page): Promise<void> {
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '设置' })).toBeVisible()
}

test.beforeEach(async ({ page }) => {
  await login(page)
})

test.afterEach(async ({ page }) => {
  for (const id of createdGroups.splice(0)) {
    await apiJson(page, `/api/groups/${id}`, { method: 'DELETE' }).catch(() => {})
  }
})

test.describe('数据导出、书签体检与补抓图标进度', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('导出 HTML 与 JSON：可导入范围说明清晰，JSON 不含 bookmarkletToken', async ({ page }) => {
    const stamp = Date.now()
    const groupName = `导出组 <A&B> ${stamp}`
    const title = `导出书签 & "测试" ${stamp}`
    const url = `http://127.0.0.1:1/export/${stamp}?a=1&b=2`

    const groupId = await createGroup(page, groupName)
    const created = await createBookmark(page, groupId, title, url)
    await apiJson(page, `/api/bookmarks/${created.id}`, {
      method: 'PATCH',
      body: { pinned: true },
    })

    const boot = await apiJson<BootstrapResponse>(page, '/api/bootstrap')
    expect(boot.settings.bookmarkletToken).toBeTruthy()

    await page.reload()
    await openSettings(page)
    const dialog = page.getByRole('dialog', { name: '设置' })
    await expect(dialog.getByRole('heading', { name: '导入与导出', exact: true })).toBeVisible()
    await expect(dialog.getByText('旧站导出的 JSON', { exact: true })).toBeVisible()
    await expect(dialog.getByText('导出书签数据 JSON', { exact: true })).toBeVisible()
    await expect(dialog.getByText(/仅供留档，不能导回本站。整站恢复请备份 data\/ 目录。/)).toBeVisible()

    // 导出 HTML
    const [htmlDownload] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('button', { name: '导出 HTML', exact: true }).click(),
    ])
    expect(htmlDownload.suggestedFilename()).toMatch(/^bookmarks-\d{4}-\d{2}-\d{2}\.html$/)
    const htmlPath = await htmlDownload.path()
    expect(htmlPath).toBeTruthy()
    const htmlContent = await readFile(htmlPath!, 'utf8')
    expect(htmlContent).toContain('<!DOCTYPE NETSCAPE-Bookmark-file-1>')
    expect(htmlContent).toContain(`导出组 &lt;A&amp;B&gt; ${stamp}`)
    expect(htmlContent).toContain(`导出书签 &amp; &quot;测试&quot; ${stamp}`)

    // 导出留档用的 JSON
    const [jsonDownload] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('button', { name: '导出 JSON', exact: true }).click(),
    ])
    expect(jsonDownload.suggestedFilename()).toMatch(/^bookmarks-backup-\d{4}-\d{2}-\d{2}\.json$/)
    const jsonPath = await jsonDownload.path()
    expect(jsonPath).toBeTruthy()
    const jsonText = await readFile(jsonPath!, 'utf8')
    expect(jsonText).not.toContain('bookmarkletToken')
    expect(jsonText).not.toContain(boot.settings.bookmarkletToken)

    const backup = JSON.parse(jsonText) as {
      version: number
      bookmarks: Bookmark[]
      settings: Record<string, unknown>
    }
    expect(backup.version).toBe(1)
    expect(Object.keys(backup.settings).sort()).toEqual(['accent', 'searchEngine'])
    expect(backup.bookmarks.some((item) => item.id === created.id && item.pinned)).toBe(true)
  })

  test('重复 URL 扫描可识别规范化同址并支持切换保留项一键清理', async ({ page }) => {
    const stamp = Date.now()
    const normalizedTarget = `http://127.0.0.1:1/dup/${stamp}`
    const g1 = await createGroup(page, `重复源甲 ${stamp}`)
    const g2 = await createGroup(page, `重复源乙 ${stamp}`)
    const b1 = await createBookmark(page, g1, `副本甲 ${stamp}`, `${normalizedTarget}/`)
    const b2 = await createBookmark(page, g2, `副本乙 ${stamp}`, normalizedTarget)
    await apiJson(page, `/api/bookmarks/${b2.id}`, { method: 'PATCH', body: { pinned: true } })

    // 透传真实服务端响应，仅保留本用例新建的重复组，防止非空测试库中已有重复项被连带删除
    await page.route('**/api/audit/duplicates', async (route) => {
      const response = await route.fetch()
      const payload = (await response.json()) as DuplicateAuditResponse
      const scoped: DuplicateAuditResponse = {
        groups: payload.groups.filter((group) => group.normalizedUrl === normalizedTarget),
      }
      await route.fulfill({ response, json: scoped })
    })

    try {
      await page.reload()
      await openSettings(page)
      const dialog = page.getByRole('dialog', { name: '设置' })

      await dialog.getByRole('button', { name: '扫描重复链接', exact: true }).click()
      const dupGroup = dialog.locator('.audit__group', { hasText: normalizedTarget })
      await expect(dupGroup).toBeVisible()

      // 默认优先保留置顶的副本乙
      const b1Row = dupGroup.locator('.audit__dup-item', { hasText: `副本甲 ${stamp}` })
      const b2Row = dupGroup.locator('.audit__dup-item', { hasText: `副本乙 ${stamp}` })
      await expect(b2Row.locator('.audit__state')).toHaveText('保留')
      await expect(b1Row.locator('.audit__state')).toHaveText('将删除')

      // 切换保留项为副本甲，清理其余冗余
      await b1Row.locator('input[type="radio"]').check()
      await expect(b1Row.locator('.audit__state')).toHaveText('保留')
      await expect(b2Row.locator('.audit__state')).toHaveText('将删除')

      await dialog.getByRole('button', { name: '删除冗余（1）', exact: true }).click()
      await expect(dupGroup).toHaveCount(0)

      const boot = await apiJson<BootstrapResponse>(page, '/api/bootstrap')
      expect(boot.bookmarks.some((item) => item.id === b1.id)).toBe(true)
      expect(boot.bookmarks.some((item) => item.id === b2.id)).toBe(false)
    } finally {
      await page.unroute('**/api/audit/duplicates')
    }
  })

  test('死链分级巡检实时展示进度、区分失效与待确认，并支持直接删除失效书签', async ({ page }) => {
    const stamp = Date.now()
    const gName = `巡检分组 ${stamp}`
    const gId = await createGroup(page, gName)
    const brokenBm = await createBookmark(page, gId, `失效站 ${stamp}`, `http://127.0.0.1:1/dead/${stamp}`)
    const warnBm = await createBookmark(page, gId, `反爬站 ${stamp}`, `http://127.0.0.1:1/cf/${stamp}`)

    const events: LinkAuditEvent[] = [
      {
        type: 'progress',
        done: 1,
        total: 3,
        result: {
          id: 'ok-virtual',
          groupName: gName,
          title: '正常站',
          url: 'http://127.0.0.1:1/ok',
          status: 'ok',
          reason: 'HTTP 200',
          httpStatus: 200,
        },
      },
      {
        type: 'progress',
        done: 2,
        total: 3,
        result: {
          id: warnBm.id,
          groupName: gName,
          title: warnBm.title,
          url: warnBm.url,
          status: 'warn',
          reason: '站点开启了 Cloudflare 人机验证',
          httpStatus: 403,
        },
      },
      {
        type: 'progress',
        done: 3,
        total: 3,
        result: {
          id: brokenBm.id,
          groupName: gName,
          title: brokenBm.title,
          url: brokenBm.url,
          status: 'broken',
          reason: '页面不存在（HTTP 404）',
          httpStatus: 404,
        },
      },
      {
        type: 'done',
        summary: { total: 3, ok: 1, warn: 1, broken: 1, aborted: false },
      },
    ]

    await page.route('**/api/audit/links', (route) =>
      route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8' },
        body: `${events.map((ev) => JSON.stringify(ev)).join('\n')}\n`,
      }),
    )

    try {
      await page.reload()
      await openSettings(page)
      const dialog = page.getByRole('dialog', { name: '设置' })

      await dialog.getByRole('button', { name: '开始巡检', exact: true }).click()
      await expect(dialog.locator('.audit__summary')).toContainText(
        '已检测 3 / 3 · 正常 1 · 待确认 1 · 失效 1',
      )

      // 默认停在明确失效页签
      await expect(dialog.getByRole('tab', { name: '明确失效（1）' })).toHaveAttribute('aria-selected', 'true')
      await expect(dialog.locator('.audit__link-item', { hasText: brokenBm.title })).toBeVisible()
      await expect(dialog.locator('.audit__link-item', { hasText: '页面不存在（HTTP 404）' })).toBeVisible()

      // 切到待人工确认页签
      await dialog.getByRole('tab', { name: '待人工确认（1）' }).click()
      await expect(dialog.locator('.audit__link-item', { hasText: warnBm.title })).toBeVisible()
      await expect(dialog.locator('.audit__link-item', { hasText: 'Cloudflare' })).toBeVisible()

      // 切回明确失效并直接删除该死链
      await dialog.getByRole('tab', { name: '明确失效（1）' }).click()
      await dialog.getByRole('button', { name: `删除失效书签 ${brokenBm.title}`, exact: true }).click()
      await expect(dialog.locator('.audit__link-item', { hasText: brokenBm.title })).toHaveCount(0)

      const boot = await apiJson<BootstrapResponse>(page, '/api/bootstrap')
      expect(boot.bookmarks.some((item) => item.id === brokenBm.id)).toBe(false)
      expect(boot.bookmarks.some((item) => item.id === warnBm.id)).toBe(true)
    } finally {
      await page.unroute('**/api/audit/links')
    }

    // 验证中途停止巡检：进度条可见，点停止后标记「（已停止）」且不弹错误提示
    let releaseAudit: () => void = () => {}
    await page.route('**/api/audit/links', async (route) => {
      await new Promise<void>((resolve) => {
        releaseAudit = resolve
      })
      await route.abort().catch(() => {})
    })

    try {
      const dialog = page.getByRole('dialog', { name: '设置' })
      await dialog.getByRole('button', { name: '开始巡检', exact: true }).click()
      await expect(dialog.getByRole('progressbar', { name: '死链巡检进度' })).toBeVisible()
      await dialog.getByRole('button', { name: '停止巡检', exact: true }).click()

      await expect(dialog.locator('.audit__summary')).toContainText('（已停止）')
      await expect(dialog.getByRole('button', { name: '开始巡检', exact: true })).toBeVisible()
      await expect(page.locator('.toast.is-error')).toHaveCount(0)
    } finally {
      releaseAudit()
      await page.unroute('**/api/audit/links')
    }
  })

  test('补抓缺失图标实时进度更新书签图标，且支持中途停止不报异常', async ({ page }) => {
    const stamp = Date.now()
    const gId = await createGroup(page, `补抓分组 ${stamp}`)
    const target = await createBookmark(page, gId, `待补图 ${stamp}`, `http://127.0.0.1:1/icon/${stamp}`)

    const updatedBookmark: Bookmark = {
      ...target,
      hasIcon: true,
      updatedAt: target.updatedAt + 1000,
    }

    const streamEvents: MissingIconProgressEvent[] = [
      {
        type: 'progress',
        done: 1,
        total: 2,
        succeeded: 1,
        failedCount: 0,
        bookmark: updatedBookmark,
      },
      {
        type: 'progress',
        done: 2,
        total: 2,
        succeeded: 1,
        failedCount: 1,
        failure: { id: 'fail-virtual', title: '无图站', reason: '站点没有提供图标' },
      },
      {
        type: 'done',
        report: {
          total: 2,
          succeeded: 1,
          failed: [{ id: 'fail-virtual', title: '无图站', reason: '站点没有提供图标' }],
        },
      },
    ]

    // 流式补抓接口被 mock 了，磁盘上没有真实图标文件；同时拦截图标请求返回有效图片，
    // 避免浏览器收到 404 触发 @error 后立刻退回 FallbackIcon。
    const tinyPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
      'base64',
    )
    await page.route(`**/icons/${target.id}.webp*`, (route) =>
      route.fulfill({ status: 200, contentType: 'image/png', body: tinyPng }),
    )
    await page.route('**/api/bookmarks/icons/refetch-missing/stream', (route) =>
      route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8' },
        body: `${streamEvents.map((ev) => JSON.stringify(ev)).join('\n')}\n`,
      }),
    )

    try {
      await page.reload()
      await openSettings(page)
      const dialog = page.getByRole('dialog', { name: '设置' })

      await dialog.getByRole('button', { name: '补抓缺失图标', exact: true }).click()
      await expect(dialog.locator('.repair__report')).toContainText('补抓 2 个：成功 1，失败 1')
      await expect(dialog.locator('.repair__list')).toContainText('站点没有提供图标')

      // 首页对应卡片无需刷新已切到图标元素（img src 指向 /icons/{id}.webp）
      await expect(
        page.locator(`.panel .card img[src^="/icons/${target.id}.webp"]`),
      ).toHaveCount(1)
    } finally {
      await page.unroute(`**/icons/${target.id}.webp*`)
      await page.unroute('**/api/bookmarks/icons/refetch-missing/stream')
    }

    // 验证中途停止交互
    await createBookmark(page, gId, `慢补图 ${stamp}`, `http://127.0.0.1:1/slow-icon/${stamp}`)
    await page.reload()

    let releasePending: () => void = () => {}
    await page.route('**/api/bookmarks/icons/refetch-missing/stream', async (route) => {
      await new Promise<void>((resolve) => {
        releasePending = resolve
      })
      await route.abort().catch(() => {})
    })

    try {
      await openSettings(page)
      const dialog = page.getByRole('dialog', { name: '设置' })
      await dialog.getByRole('button', { name: '补抓缺失图标', exact: true }).click()

      await expect(dialog.getByRole('progressbar', { name: '补抓图标进度' })).toBeVisible()
      await dialog.getByRole('button', { name: '停止补抓', exact: true }).click()

      await expect(dialog.locator('.repair__report')).toContainText('已停止补抓')
      await expect(page.locator('.toast.is-error')).toHaveCount(0)
    } finally {
      releasePending()
      await page.unroute('**/api/bookmarks/icons/refetch-missing/stream')
    }
  })
})
