import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { Bookmark, BootstrapResponse, MetaResponse } from '../shared/types.ts'
import { apiJson, login } from './helpers.ts'

const A = 'https://old.example.test'
const A_ICON = A + '/favicon.png'
const A_OTHER_ICON = A + '/logo.png'
const B = 'https://new.example.test'
const REDIRECT = 'https://redirect.example.test/library'
const B_ICON = REDIRECT + '/icon.png'

async function ensureGroup(page: Page): Promise<string> {
  const boot = await apiJson<BootstrapResponse>(page, '/api/bootstrap')
  if (boot.groups[0] !== undefined) return boot.groups[0].id
  const { id } = await apiJson<{ id: string }>(page, '/api/groups', {
    method: 'POST',
    body: { name: '元信息测试分组' },
  })
  await page.reload()
  await expect(page.locator('.topbar__brand')).toBeVisible()
  return id
}

async function mockCreate(page: Page): Promise<void> {
  await page.route('**/api/bookmarks', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    const input = route.request().postDataJSON() as Partial<Bookmark>
    await route.fulfill({
      status: 201,
      json: {
        id: 'bookmark-meta-local-result',
        groupId: input.groupId,
        url: input.url,
        title: input.title,
        description: input.description,
        hasIcon: false,
        updatedAt: 0,
        sortOrder: 0,
        visitCount: 0,
        lastVisitedAt: null,
        pinned: false,
      } satisfies Partial<Bookmark>,
    })
  })
}

test.beforeEach(async ({ page }) => {
  await page.route('https://*.example.test/**', (route) => route.abort())
  await login(page)
  await ensureGroup(page)
})

test('换址时清除上一站的自动字段和候选；失败及抓取中仍能手填保存', async ({ page }) => {
  const slowStarted = Promise.withResolvers<void>()
  const releaseSlow = Promise.withResolvers<void>()
  const slowUrl = B + '/queue/'
  await page.route('**/api/meta', async (route) => {
    const { url } = route.request().postDataJSON() as { url: string }
    if (url === A) {
      await route.fulfill({
        json: { finalUrl: A, title: '旧站标题', description: '旧站描述', iconCandidates: [A_ICON, A_OTHER_ICON] },
      })
    } else if (url === B + '/queue') {
      await route.fulfill({ status: 503, json: { error: '模拟抓取失败' } })
    } else {
      expect(url).toBe(slowUrl)
      slowStarted.resolve()
      await releaseSlow.promise
      await route.fulfill({ json: { finalUrl: slowUrl, iconCandidates: [B_ICON] } })
    }
  })
  await mockCreate(page)
  await page.getByRole('button', { name: '新增', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '添加书签' })
  const url = dialog.getByRole('textbox', { name: '网址' })
  const title = dialog.getByRole('textbox', { name: '标题' })
  const desc = dialog.getByRole('textbox', { name: '描述' })
  const icons = dialog.locator('.icons__item')

  await url.fill(A)
  await expect(title).toHaveValue('旧站标题')
  await expect(desc).toHaveValue('旧站描述')
  await icons.nth(1).click()
  await expect(icons.nth(1)).toHaveClass(/is-chosen/)

  await url.fill(B + '/queue')
  await expect(title).toHaveValue('')
  await expect(desc).toHaveValue('')
  await expect(icons).toHaveCount(0)
  await expect(dialog.getByText(/模拟抓取失败/)).toBeVisible()

  await title.fill('手写标题')
  await desc.fill('手写描述')
  // 仅非根路径尾斜杠不同仍是另一个目标，必须单独抓取。
  await url.fill(slowUrl)
  try {
    await slowStarted.promise
    const [submitted] = await Promise.all([
      page.waitForRequest((r) => r.url().endsWith('/api/bookmarks') && r.method() === 'POST'),
      dialog.getByRole('button', { name: '添加书签', exact: true }).click(),
    ])
    expect(submitted.postDataJSON()).toMatchObject({ url: slowUrl, title: '手写标题', description: '手写描述' })
    expect(submitted.postDataJSON()).not.toHaveProperty('iconUrl')
    await expect(dialog).toHaveCount(0)
  } finally {
    releaseSlow.resolve()
  }
})

test('慢回包不覆盖新址或显式清空；重定向与同址写法保留当前候选', async ({ page }) => {
  const oldStarted = Promise.withResolvers<void>()
  const releaseOld = Promise.withResolvers<void>()
  const attempted: string[] = []
  await page.route('**/api/meta', async (route) => {
    const { url } = route.request().postDataJSON() as { url: string }
    attempted.push(url)
    let data: MetaResponse
    if (url === A) {
      oldStarted.resolve()
      await releaseOld.promise
      data = { finalUrl: A, title: '迟到旧标题', description: '迟到旧描述', iconCandidates: [A_ICON] }
    } else {
      data = { finalUrl: REDIRECT, title: '新站标题', description: '新站描述', iconCandidates: [B_ICON] }
    }
    await route.fulfill({ json: data })
  })
  await mockCreate(page)
  await page.getByRole('button', { name: '新增', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '添加书签' })
  const url = dialog.getByRole('textbox', { name: '网址' })
  const title = dialog.getByRole('textbox', { name: '标题' })
  const desc = dialog.getByRole('textbox', { name: '描述' })
  const chosen = dialog.locator('.icons__item.is-chosen')

  await url.fill(A)
  try {
    await oldStarted.promise
    await title.fill('随后清空')
    await title.fill('')
    await desc.fill('随后清空')
    await desc.fill('')
    await url.fill('new.example.test')
    await expect(url).toHaveValue(REDIRECT)
    await expect(chosen).toHaveAttribute('title', B_ICON)

    const oldResponse = page.waitForResponse((r) => (
      r.url().endsWith('/api/meta') && (r.request().postDataJSON() as { url: string }).url === A
    ))
    releaseOld.resolve()
    await (await oldResponse).finished()
    await expect(url).toHaveValue(REDIRECT)
    await expect(title).toHaveValue('')
    await expect(desc).toHaveValue('')
    await expect(chosen).toHaveAttribute('title', B_ICON)

    await url.fill('  HTTPS://REDIRECT.EXAMPLE.TEST/library  ')
    await url.press('Tab')
    await expect(chosen).toHaveAttribute('title', B_ICON)
    expect(attempted).toEqual([A, 'new.example.test'])

    await chosen.click()
    await title.fill('取手写标题')
    const [submitted] = await Promise.all([
      page.waitForRequest((r) => r.url().endsWith('/api/bookmarks') && r.method() === 'POST'),
      dialog.getByRole('button', { name: '添加书签', exact: true }).click(),
    ])
    expect(submitted.postDataJSON()).not.toHaveProperty('iconUrl')
  } finally {
    releaseOld.resolve()
  }
})

test('收藏按钮保留原页预填标题；既有书签编辑不补抓或清除图标', async ({ page }) => {
  const requests: string[] = []
  await page.route('**/api/meta', async (route) => {
    const { url } = route.request().postDataJSON() as { url: string }
    requests.push(url)
    await route.fulfill({ json: { finalUrl: url, title: '抓取标题', description: '抓取描述', iconCandidates: [] } })
  })
  const groupId = await ensureGroup(page)
  const suffix = Date.now()
  const seed = await apiJson<Bookmark>(page, '/api/bookmarks', {
    method: 'POST',
    body: { groupId, title: '既有编辑 ' + suffix, url: A + '/existing-' + suffix, description: '原描述' },
  })
  const expected = '原页预填标题'
  const hash = new URLSearchParams({ url: A, title: expected })
  await page.goto('/#add?' + hash)
  await page.reload()
  const create = page.getByRole('dialog', { name: '添加书签' })
  await expect(create.getByRole('button', { name: '关闭', exact: true })).toBeFocused()
  await expect(create.getByRole('textbox', { name: '描述' })).toHaveValue('抓取描述')
  await expect(create.getByRole('textbox', { name: '标题' })).toHaveValue(expected)
  await create.getByRole('textbox', { name: '网址' }).fill(B)
  await expect(create.getByRole('textbox', { name: '标题' })).toHaveValue('抓取标题')
  await create.getByRole('button', { name: '取消', exact: true }).click()

  const card = page.locator('.card').filter({ hasText: seed.title })
  await card.hover()
  await card.getByRole('button', { name: '更多操作' }).click()
  await page.getByRole('menuitem', { name: '编辑', exact: true }).click()
  const edit = page.getByRole('dialog', { name: '编辑书签' })
  const changedUrl = B + '/edited-' + suffix
  await edit.getByRole('textbox', { name: '网址' }).fill(changedUrl)
  await expect(edit.getByRole('textbox', { name: '标题' })).toHaveValue(seed.title)
  await expect(edit.getByRole('textbox', { name: '描述' })).toHaveValue('原描述')
  const [submitted] = await Promise.all([
    page.waitForRequest((r) => r.url().endsWith('/api/bookmarks/' + seed.id) && r.method() === 'PATCH'),
    edit.getByRole('button', { name: '保存修改' }).click(),
  ])
  expect(submitted.postDataJSON()).toMatchObject({ url: changedUrl, title: seed.title, description: '原描述' })
  expect(submitted.postDataJSON()).not.toHaveProperty('iconUrl')
  expect(requests).toEqual([A, B])
})
