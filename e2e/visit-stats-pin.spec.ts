// 高频访问统计、手动置顶、常用快捷区与搜索结果常用度加权排序的端到端测试。

import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { apiJson, login, topmostAt } from './helpers.ts'

const FREQUENT_COLLAPSE_KEY = 'nav.frequentCollapsed.v1'
const createdGroups: string[] = []

interface BookmarkSnapshot {
  id: string
  groupId: string
  title: string
  visitCount: number
  lastVisitedAt: number | null
  pinned: boolean
}

function panelNamed(page: Page, name: string): Locator {
  return page.locator('.panel', { has: page.getByRole('heading', { name, exact: true }) })
}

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
): Promise<BookmarkSnapshot> {
  const created = await apiJson<BookmarkSnapshot>(page, '/api/bookmarks', {
    method: 'POST',
    body: { groupId, title, url },
  })
  expect(created.id).toBeTruthy()
  return created
}

test.beforeEach(async ({ page }) => {
  await login(page)
  await page.evaluate(`localStorage.removeItem(${JSON.stringify(FREQUENT_COLLAPSE_KEY)})`)
})

test.afterEach(async ({ page }) => {
  for (const id of createdGroups.splice(0)) {
    await apiJson(page, `/api/groups/${id}`, { method: 'DELETE' })
  }
  await page
    .evaluate(`try { localStorage.removeItem(${JSON.stringify(FREQUENT_COLLAPSE_KEY)}) } catch {}`)
    .catch(() => {})
})

test('点击书签与搜索回车后访问计数持久化，置顶/取消置顶与失败回滚正常', async ({ page }) => {
  const stamp = Date.now()
  const groupName = `访问统计 ${stamp}`
  const groupId = await createGroup(page, groupName)
  const title = `高频目标 ${stamp}`
  const created = await createBookmark(
    page,
    groupId,
    title,
    `http://127.0.0.1:1/visit/${stamp}`,
  )

  await page.reload()
  const panel = panelNamed(page, groupName)
  const card = panel.locator('.card', { hasText: title })
  await expect(card).toBeVisible()

  // 点击卡片：不阻塞新标签页打开，异步 POST /:id/visit 落库
  const visitResp1 = page.waitForResponse(
    (res) => res.url().includes(`/api/bookmarks/${created.id}/visit`) && res.request().method() === 'POST',
  )
  const popup1Promise = page.waitForEvent('popup')
  await card.click()
  const popup1 = await popup1Promise
  await popup1.close()
  expect((await visitResp1).status()).toBe(204)

  // 搜索回车打开同样计入访问
  const search = page.locator('.search__input')
  await search.fill(title)
  await expect(card).toHaveClass(/is-active/)
  const visitResp2 = page.waitForResponse(
    (res) => res.url().includes(`/api/bookmarks/${created.id}/visit`) && res.request().method() === 'POST',
  )
  const popup2Promise = page.waitForEvent('popup')
  await search.press('Enter')
  const popup2 = await popup2Promise
  await popup2.close()
  expect((await visitResp2).status()).toBe(204)
  await search.fill('')

  // 刷新后校验服务端持久化与常用区展示
  await page.reload()
  const afterVisit = await apiJson<BookmarkSnapshot>(page, `/api/bookmarks/${created.id}`)
  expect(afterVisit.visitCount).toBe(2)
  expect(afterVisit.lastVisitedAt).not.toBeNull()

  // 在卡片菜单中置顶
  const freshCard = panelNamed(page, groupName).locator('.card', { hasText: title })
  await freshCard.locator('.card__more').click({ force: true })
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  const pinResp = page.waitForResponse(
    (res) => res.url().includes(`/api/bookmarks/${created.id}`) && res.request().method() === 'PATCH',
  )
  await menu.getByRole('menuitem', { name: '置顶到常用', exact: true }).click()
  expect((await pinResp).status()).toBe(200)

  // 卡片显示置顶微标，顶部常用区出现该条目且带置顶样式，并用 elementFromPoint 确认可命中
  await expect(freshCard.locator('.card__pin')).toBeVisible()
  const frequent = page.locator('.frequent')
  await expect(frequent).toBeVisible()
  const frequentItem = frequent.locator('.frequent__item.is-pinned', { hasText: title })
  await expect(frequentItem).toBeVisible()
  expect(await topmostAt(page, '.frequent__toggle')).toBe('self')
  expect(await topmostAt(page, '.frequent__item')).toBe('self')

  // 点击常用区条目同样不阻塞新标签页打开且累加访问计数
  const visitResp3 = page.waitForResponse(
    (res) => res.url().includes(`/api/bookmarks/${created.id}/visit`) && res.request().method() === 'POST',
  )
  const popup3Promise = page.waitForEvent('popup')
  await frequentItem.click()
  const popup3 = await popup3Promise
  await popup3.close()
  expect((await visitResp3).status()).toBe(204)

  // 刷新后置顶状态与第 3 次访问计数均保留
  await page.reload()
  await expect(panelNamed(page, groupName).locator('.card', { hasText: title }).locator('.card__pin')).toBeVisible()
  await expect(page.locator('.frequent .frequent__item.is-pinned', { hasText: title })).toBeVisible()

  // 模拟服务端 500 取消置顶失败：乐观更新后自动回滚且弹错
  await page.route(`**/api/bookmarks/${created.id}`, (route) => {
    if (route.request().method() === 'PATCH') {
      return route.fulfill({ status: 500, json: { error: '测试置顶回滚' } })
    }
    return route.continue()
  })
  const pinnedCard = panelNamed(page, groupName).locator('.card', { hasText: title })
  try {
    await pinnedCard.locator('.card__more').click({ force: true })
    await page.getByRole('menuitem', { name: '取消置顶', exact: true }).click()
    await expect(page.locator('.toast.is-error')).toContainText('测试置顶回滚')
    await expect(pinnedCard.locator('.card__pin')).toBeVisible()
  } finally {
    await page.unroute(`**/api/bookmarks/${created.id}`)
  }

  // 正常取消置顶并刷新确认持久化；同时断言多次点击「更多」按钮没有误累加访问计数
  await pinnedCard.locator('.card__more').click({ force: true })
  const unpinResp = page.waitForResponse(
    (res) => res.url().includes(`/api/bookmarks/${created.id}`) && res.request().method() === 'PATCH',
  )
  await page.getByRole('menuitem', { name: '取消置顶', exact: true }).click()
  expect((await unpinResp).status()).toBe(200)
  await expect(pinnedCard.locator('.card__pin')).toHaveCount(0)

  await page.reload()
  const afterUnpin = await apiJson<BookmarkSnapshot>(page, `/api/bookmarks/${created.id}`)
  expect(afterUnpin.pinned).toBe(false)
  expect(afterUnpin.visitCount).toBe(3)
})

test('搜索命中时置顶与高频书签排序靠前，清空后恢复手工顺序；常用区支持折叠记忆且搜索时自动隐藏', async ({
  page,
}) => {
  const stamp = Date.now()
  const groupName = `排序验证 ${stamp}`
  const groupId = await createGroup(page, groupName)
  const term = `排序样本${stamp}`
  const titleA = `${term} 甲冷门`
  const titleB = `${term} 乙高频`
  const titleC = `${term} 丙置顶`

  await createBookmark(page, groupId, titleA, `http://127.0.0.1:1/order/${stamp}/a`)
  const bmB = await createBookmark(page, groupId, titleB, `http://127.0.0.1:1/order/${stamp}/b`)
  const bmC = await createBookmark(page, groupId, titleC, `http://127.0.0.1:1/order/${stamp}/c`)

  // B 访问两次，C 置顶但未访问
  await apiJson(page, `/api/bookmarks/${bmB.id}/visit`, { method: 'POST' })
  await apiJson(page, `/api/bookmarks/${bmB.id}/visit`, { method: 'POST' })
  await apiJson(page, `/api/bookmarks/${bmC.id}`, { method: 'PATCH', body: { pinned: true } })

  await page.reload()
  const panel = panelNamed(page, groupName)
  // 非搜索态严格维持原本手工顺序 A → B → C
  await expect(panel.locator('.card__title')).toHaveText([titleA, titleB, titleC])

  // 常用区展示且支持折叠记忆
  const frequent = page.locator('.frequent')
  await expect(frequent).toBeVisible()
  await expect(frequent.locator('.frequent__item', { hasText: titleC })).toBeVisible()

  const toggle = frequent.locator('.frequent__toggle')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(frequent.locator('.frequent__list')).toHaveCount(0)
  expect(await page.evaluate(`localStorage.getItem(${JSON.stringify(FREQUENT_COLLAPSE_KEY)})`)).toBe('1')

  await page.reload()
  await expect(page.locator('.frequent .frequent__toggle')).toHaveAttribute('aria-expanded', 'false')
  await page.locator('.frequent .frequent__toggle').click()
  await expect(page.locator('.frequent .frequent__list')).toBeVisible()

  // 搜索期间常用区自动隐藏，命中组内按「置顶 → 高频 → 冷门」排序（C → B → A）
  const search = page.locator('.search__input')
  await search.fill(term)
  await expect(page.locator('.frequent')).toHaveCount(0)
  const freshPanel = panelNamed(page, groupName)
  await expect(freshPanel.locator('.card__title')).toHaveText([titleC, titleB, titleA])
  // ↑↓ 键盘选中首项是排第一的置顶项 C，按 ↓ 到高频项 B
  await expect(freshPanel.locator('.card').nth(0)).toHaveClass(/is-active/)
  await search.press('ArrowDown')
  await expect(freshPanel.locator('.card').nth(1)).toHaveClass(/is-active/)

  // 清空搜索后常用区恢复展示，分组内恢复原手工顺序 A → B → C
  await search.fill('')
  await expect(page.locator('.frequent')).toBeVisible()
  await expect(freshPanel.locator('.card__title')).toHaveText([titleA, titleB, titleC])
})

test('无置顶且无访问记录时常用区自动不占位，且不修改服务端数据', async ({ page }) => {
  const before = await apiJson<{ bookmarks: BookmarkSnapshot[] }>(page, '/api/bootstrap')
  await page.route('**/api/bootstrap', async (route) => {
    const response = await route.fetch()
    const payload = (await response.json()) as { bookmarks: BookmarkSnapshot[] }
    await route.fulfill({
      response,
      json: {
        ...payload,
        bookmarks: payload.bookmarks.map((item) => ({
          ...item,
          visitCount: 0,
          lastVisitedAt: null,
          pinned: false,
        })),
      },
    })
  })
  try {
    await page.reload()
    await expect(page.locator('.search__input')).toBeVisible()
    await expect(page.locator('.frequent')).toHaveCount(0)
  } finally {
    await page.unroute('**/api/bootstrap')
  }

  const after = await apiJson<{ bookmarks: BookmarkSnapshot[] }>(page, '/api/bootstrap')
  expect(after.bookmarks.length).toBe(before.bookmarks.length)
})

test('常用区在 localStorage 读取禁用或写入配额满时平滑降级且无页面报错', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))

  const stamp = Date.now()
  const groupId = await createGroup(page, `降级验证 ${stamp}`)
  const created = await createBookmark(
    page,
    groupId,
    `降级书签 ${stamp}`,
    `http://127.0.0.1:1/degrade/${stamp}`,
  )
  await apiJson(page, `/api/bookmarks/${created.id}`, { method: 'PATCH', body: { pinned: true } })

  // localStorage 整体禁用：默认展开且内存内仍可收起/展开
  await page.addInitScript(`Object.defineProperty(window, 'localStorage', {
    get() { throw new DOMException('Storage blocked', 'SecurityError') }
  })`)
  await page.reload()
  const toggle = page.locator('.frequent .frequent__toggle')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  expect(errors).toEqual([])
})

test('常用区在 localStorage 写入配额满时不回滚当次内存折叠状态', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))

  const stamp = Date.now()
  const groupId = await createGroup(page, `配额验证 ${stamp}`)
  const created = await createBookmark(
    page,
    groupId,
    `配额书签 ${stamp}`,
    `http://127.0.0.1:1/quota/${stamp}`,
  )
  await apiJson(page, `/api/bookmarks/${created.id}`, { method: 'PATCH', body: { pinned: true } })

  await page.reload()
  await page.locator('.frequent .frequent__toggle').click()
  await expect(page.locator('.frequent .frequent__toggle')).toHaveAttribute('aria-expanded', 'false')

  await page.addInitScript(`Storage.prototype.setItem = function () {
    throw new DOMException('Storage full', 'QuotaExceededError')
  }`)
  await page.reload()
  const toggle = page.locator('.frequent .frequent__toggle')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(errors).toEqual([])
})
