import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { Bookmark, BootstrapResponse, Settings } from '../shared/types.ts'
import { apiJson, login } from './helpers.ts'

async function openSettings(page: Page): Promise<void> {
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '设置' })).toBeVisible()
}

async function enterPassword(page: Page, password: string): Promise<void> {
  const input = page.locator('input[type=password]')
  await input.fill(password)
  await input.press('Enter')
}

async function seedBookmark(page: Page, title: string): Promise<Bookmark> {
  const { id: groupId } = await apiJson<{ id: string }>(page, '/api/groups', {
    method: 'POST',
    body: { name: title + ' 分组' },
  })
  return apiJson<Bookmark>(page, '/api/bookmarks', {
    method: 'POST',
    body: { title, groupId, url: 'https://example.test/' + Date.now() },
  })
}

test('会话过期关闭设置、丢弃上传壁纸和旧回包；重新登录取新数据', async ({ page }) => {
  const OK_ACCENT = '#7fd1ae'
  const FAIL_ACCENT = '#8ab4f8'
  const trigger = '#e79ab5'
  // 模拟传输未能取消：强制让两个延迟的旧响应在新会话建立后送达。
  await page.addInitScript(`
    const transport = window.fetch.bind(window)
    window.fetch = (input, init) => {
      if (String(input) === '/api/settings' && init?.method === 'PATCH') {
        const request = JSON.parse(init.body)
        if ([${JSON.stringify(OK_ACCENT)}, ${JSON.stringify(FAIL_ACCENT)}].includes(request.accent)) {
          return transport(input, { ...init, signal: undefined })
        }
      }
      return transport(input, init)
    }
  `)
  const oldOkStarted = Promise.withResolvers<void>()
  const oldFailStarted = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const customId = 'private-session-wallpaper-fixture'
  const previousMarker = '旧会话分组'
  const currentMarker = '新会话分组'
  const previousToken = 'fixture-previous'
  const staleToken = 'fixture-stale-response'
  const currentToken = 'fixture-current'
  let snapshots = 0
  let oldSettings: Settings | undefined

  await page.route('**/wallpapers/' + customId + '-*', (route) => route.fulfill({
    path: 'e2e/fixtures/upload.png',
    contentType: 'image/png',
  }))
  await page.route('**/api/bootstrap', async (route) => {
    const response = await route.fetch()
    if (response.status() !== 200) {
      await route.fulfill({ response })
      return
    }
    const snapshot = (await response.json()) as BootstrapResponse
    snapshots += 1
    const first = snapshots === 1
    const marker = { id: 'session-marker-' + snapshots, name: first ? previousMarker : currentMarker, icon: null, sortOrder: 0 }
    snapshot.groups = [marker, ...snapshot.groups]
    snapshot.settings = {
      ...snapshot.settings,
      ...(first ? { wallpaper: customId } : {}),
      bookmarkletToken: first ? previousToken : currentToken,
    }
    if (first) {
      oldSettings = snapshot.settings
      snapshot.wallpapers.push({
        id: customId, builtin: false, orientation: 'landscape', pairId: null, widths: [256],
      })
    }
    await route.fulfill({ response, json: snapshot })
  })
  await page.route('**/api/settings', async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue()
    const { accent } = route.request().postDataJSON() as { accent: string }
    if (accent === OK_ACCENT) {
      oldOkStarted.resolve()
      await release.promise
      await route.fulfill({ json: { ...oldSettings, accent, bookmarkletToken: staleToken } })
    } else if (accent === FAIL_ACCENT) {
      oldFailStarted.resolve()
      await release.promise
      await route.fulfill({ status: 401, json: { error: '前一会话到期' } })
    } else {
      expect(accent).toBe(trigger)
      await route.continue()
    }
  })

  await login(page)
  await expect(page.getByRole('heading', { name: previousMarker })).toBeVisible()
  const privateImage = `img.wallpaper__img[src*="${customId}"]`
  await expect.poll(() => page.evaluate(`(() => {
    const img = document.querySelector(${JSON.stringify(privateImage)})
    return Boolean(img?.complete && img.naturalWidth > 0)
  })()`)).toBe(true)
  await openSettings(page)
  await expect(page.locator('.bookmarklet__link')).toHaveAttribute('href', new RegExp(previousToken))
  await page.getByRole('button', { name: '强调色 ' + OK_ACCENT }).click()
  await page.getByRole('button', { name: '强调色 ' + FAIL_ACCENT }).click()
  try {
    await Promise.all([oldOkStarted.promise, oldFailStarted.promise])
    await page.context().clearCookies()
    await page.getByRole('button', { name: '强调色 ' + trigger }).click()

    await expect(page.locator('.login__input')).toBeVisible()
    await expect(page.getByRole('alert')).toHaveText('登录已失效，请重新登录')
    await expect(page.locator('.sheet-root')).toHaveCount(0)
    await expect(page.locator('img[src*="' + customId + '"]')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: previousMarker })).toHaveCount(0)

    await enterPassword(page, process.env.NAV_PASSWORD ?? '')
    await expect(page.getByRole('heading', { name: currentMarker })).toBeVisible()
    await openSettings(page)
    const responses = [OK_ACCENT, FAIL_ACCENT].map((accent) => page.waitForResponse((r) => (
      r.url().endsWith('/api/settings') &&
      r.request().method() === 'PATCH' &&
      (r.request().postDataJSON() as { accent: string }).accent === accent
    )))
    release.resolve()
    await Promise.all((await Promise.all(responses)).map((response) => response.finished()))
    await expect(page.getByRole('dialog', { name: '设置' })).toBeVisible()
    await expect(page.locator('.bookmarklet__link')).toHaveAttribute('href', new RegExp(currentToken))
    await expect(page.locator('img[src*="' + customId + '"]')).toHaveCount(0)
    expect(snapshots).toBe(2)
  } finally {
    release.resolve()
  }
})

for (const target of [
  { button: '开始巡检', endpoint: '/api/audit/links' },
  { button: '导出 JSON', endpoint: '/api/export/json' },
]) {
  test(target.button + '收到 401 回到登录且不留下设置面板或导出文件', async ({ page }) => {
    await login(page)
    if (target.endpoint === '/api/audit/links') {
      await seedBookmark(page, '巡检 401 流程 ' + Date.now())
      await page.reload()
    }
    await openSettings(page)
    const downloads: string[] = []
    page.on('download', (download) => downloads.push(download.suggestedFilename()))
    await page.context().clearCookies()
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith(target.endpoint)),
      page.getByRole('button', { name: target.button, exact: true }).click(),
    ])
    expect(response.status()).toBe(401)
    await expect(page.locator('.login__input')).toBeVisible()
    await expect(page.getByRole('alert')).toHaveText('登录已失效，请重新登录')
    await expect(page.locator('.sheet-root')).toHaveCount(0)
    expect(downloads).toEqual([])
  })
}

test('密码错误仍是输入提示；主动退出先提交撤销期删除', async ({ page }) => {
  await page.goto('/')
  await enterPassword(page, 'isolated-wrong-password-fixture')
  await expect(page.getByRole('alert')).toHaveText('密码错误')
  await enterPassword(page, process.env.NAV_PASSWORD ?? '')
  await expect(page.locator('.topbar__brand')).toBeVisible()

  const bookmark = await seedBookmark(page, '退出前提交删除 ' + Date.now())
  await page.reload()
  const card = page.locator('.card').filter({ hasText: bookmark.title })
  await card.hover()
  await card.getByRole('button', { name: '更多操作' }).click()
  const calls: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/bookmarks/' + bookmark.id) && request.method() === 'DELETE') calls.push('delete')
    if (request.url().endsWith('/api/auth/logout')) calls.push('logout')
  })
  await page.getByRole('menuitem', { name: '删除', exact: true }).click()
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeVisible()
  await openSettings(page)
  await page.getByRole('button', { name: '退出登录', exact: true }).click()
  await expect(page.locator('.login__input')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(calls).toEqual(['delete', 'logout'])

  await enterPassword(page, process.env.NAV_PASSWORD ?? '')
  await expect(page.locator('.topbar__brand')).toBeVisible()
  const state = await apiJson<BootstrapResponse>(page, '/api/bootstrap')
  expect(state.bookmarks.some((entry) => entry.id === bookmark.id)).toBe(false)
})
