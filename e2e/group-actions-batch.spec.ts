// 分组一键全收/全展、分组打开全部书签与书签多选批量整理的端到端测试。

import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { apiJson, login, topmostAt } from './helpers.ts'

const COLLAPSE_KEY = 'nav.collapsedGroups.v1'
const SHOWCASE_KEY = 'nav.showcaseMode.v1'
const createdGroups: string[] = []

interface BootstrapSnapshot {
  groups: { id: string; name: string }[]
  bookmarks: { id: string; groupId: string; title: string; url: string; visitCount: number }[]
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
): Promise<{ id: string }> {
  const created = await apiJson<{ id: string }>(page, '/api/bookmarks', {
    method: 'POST',
    body: { groupId, title, url },
  })
  expect(created.id).toBeTruthy()
  return created
}

test.beforeEach(async ({ page }) => {
  await login(page)
  await page.evaluate(
    `localStorage.removeItem(${JSON.stringify(COLLAPSE_KEY)}); localStorage.removeItem(${JSON.stringify(SHOWCASE_KEY)});`,
  )
})

test.afterEach(async ({ page }) => {
  for (const id of createdGroups.splice(0)) {
    await apiJson(page, `/api/groups/${id}`, { method: 'DELETE' }).catch(() => {})
  }
  await page
    .evaluate(
      `try { localStorage.removeItem(${JSON.stringify(COLLAPSE_KEY)}); localStorage.removeItem(${JSON.stringify(SHOWCASE_KEY)}); } catch {}`,
    )
    .catch(() => {})
})

test.describe('桌面端分组一键操作与批量整理', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('顶栏一键全部收起 / 全部展开支持刷新记忆，且搜索命中时禁用', async ({ page }) => {
    const stamp = Date.now()
    const g1Name = `全收甲 ${stamp}`
    const g2Name = `全收乙 ${stamp}`
    const g1 = await createGroup(page, g1Name)
    const g2 = await createGroup(page, g2Name)
    const term = `全收验证 ${stamp}`
    await createBookmark(page, g1, `${term} A`, `http://127.0.0.1:1/batch-col/${stamp}/1`)
    await createBookmark(page, g2, `${term} B`, `http://127.0.0.1:1/batch-col/${stamp}/2`)

    await page.reload()
    const panel1 = panelNamed(page, g1Name)
    const panel2 = panelNamed(page, g2Name)
    await expect(panel1.locator('.card')).toHaveCount(1)
    await expect(panel2.locator('.card')).toHaveCount(1)

    const collapseAllBtn = page.getByRole('button', { name: '全部收起分组', exact: true })
    await expect(collapseAllBtn).toBeEnabled()
    await collapseAllBtn.click()

    await expect(panel1.locator('.card')).toHaveCount(0)
    await expect(panel2.locator('.card')).toHaveCount(0)
    await expect(page.getByRole('button', { name: '全部展开分组', exact: true })).toBeVisible()

    // 刷新后维持全部收起
    await page.reload()
    await expect(panelNamed(page, g1Name).locator('.card')).toHaveCount(0)
    await expect(panelNamed(page, g2Name).locator('.card')).toHaveCount(0)
    const expandAllBtn = page.getByRole('button', { name: '全部展开分组', exact: true })
    await expect(expandAllBtn).toBeEnabled()

    // 搜索命中时自动临时展开并禁用一键切换按钮
    const search = page.locator('.search__input')
    await search.fill(term)
    await expect(panelNamed(page, g1Name).locator('.card')).toHaveCount(1)
    await expect(expandAllBtn).toBeDisabled()

    // 清空搜索后恢复全部收起并重新启用按钮
    await search.fill('')
    await expect(panelNamed(page, g1Name).locator('.card')).toHaveCount(0)
    await expect(expandAllBtn).toBeEnabled()

    // 点击全部展开
    await expandAllBtn.click()
    await expect(panelNamed(page, g1Name).locator('.card')).toHaveCount(1)
    await expect(panelNamed(page, g2Name).locator('.card')).toHaveCount(1)
    await expect(page.getByRole('button', { name: '全部收起分组', exact: true })).toBeVisible()
  })

  test('分组一键打开全部：<=5 条直接打开并计访问，>5 条先内联确认再打开', async ({ page }) => {
    await page.addInitScript(`
      window.__opened = []
      window.open = function(url, target, features) {
        window.__opened.push({ url: String(url), target: String(target), features: String(features) })
        return null
      }
    `)

    const stamp = Date.now()
    const smallName = `小分组 ${stamp}`
    const largeName = `大分组 ${stamp}`
    const smallId = await createGroup(page, smallName)
    const largeId = await createGroup(page, largeName)

    const smallB1 = await createBookmark(page, smallId, `小1 ${stamp}`, `http://127.0.0.1:1/open/${stamp}/s1`)
    const smallB2 = await createBookmark(page, smallId, `小2 ${stamp}`, `http://127.0.0.1:1/open/${stamp}/s2`)
    for (let i = 1; i <= 6; i += 1) {
      await createBookmark(page, largeId, `大${i} ${stamp}`, `http://127.0.0.1:1/open/${stamp}/l${i}`)
    }

    await page.reload()
    const smallPanel = panelNamed(page, smallName)
    const largePanel = panelNamed(page, largeName)

    // <= 5 条直接打开，不弹确认条
    await smallPanel.hover()
    await smallPanel.getByRole('button', { name: `打开「${smallName}」的全部书签`, exact: true }).click()
    await expect(smallPanel.locator('.panel__confirm')).toHaveCount(0)

    const smallOpened = (await page.evaluate('window.__opened')) as {
      url: string
      target: string
      features: string
    }[]
    expect(smallOpened.map((item) => item.url)).toEqual([
      `http://127.0.0.1:1/open/${stamp}/s1`,
      `http://127.0.0.1:1/open/${stamp}/s2`,
    ])
    expect(smallOpened.every((item) => item.target === '_blank' && item.features.includes('noopener'))).toBe(true)

    // 校验访问计数已同步上报
    await expect
      .poll(async () => {
        const boot = await apiJson<BootstrapSnapshot>(page, '/api/bootstrap')
        const hits = boot.bookmarks.filter((item) => item.id === smallB1.id || item.id === smallB2.id)
        return hits.every((item) => item.visitCount >= 1)
      })
      .toBe(true)

    // > 5 条先弹出内联确认条，取消时不打开且不误折叠分组
    await page.evaluate('window.__opened = []')
    await largePanel.hover()
    await largePanel.getByRole('button', { name: `打开「${largeName}」的全部书签`, exact: true }).click()
    await expect(largePanel.locator('.panel__confirm')).toBeVisible()
    await expect(largePanel.locator('.panel__confirm-text')).toContainText('将打开 6 个标签页')
    await expect(largePanel.locator('.card')).toHaveCount(6)
    expect((await page.evaluate('window.__opened')) as unknown[]).toHaveLength(0)

    await largePanel.getByRole('button', { name: '取消', exact: true }).click()
    await expect(largePanel.locator('.panel__confirm')).toHaveCount(0)
    await expect(largePanel.locator('.card')).toHaveCount(6)
    expect((await page.evaluate('window.__opened')) as unknown[]).toHaveLength(0)

    // 再次点击并确认打开
    await largePanel.hover()
    await largePanel.getByRole('button', { name: `打开「${largeName}」的全部书签`, exact: true }).click()
    await largePanel.getByRole('button', { name: '确认打开', exact: true }).click()
    await expect(largePanel.locator('.panel__confirm')).toHaveCount(0)
    await expect(largePanel.locator('.card')).toHaveCount(6)
    expect((await page.evaluate('window.__opened')) as unknown[]).toHaveLength(6)
  })

  test('整理模式多选、分组全选、跨分组批量移动与二次确认批量删除，Esc 优先退出整理', async ({ page, context }) => {
    const stamp = Date.now()
    const g1Name = `整理甲 ${stamp}`
    const g2Name = `整理乙 ${stamp}`
    const g3Name = `整理丙 ${stamp}`
    const g1 = await createGroup(page, g1Name)
    const g2 = await createGroup(page, g2Name)
    const g3 = await createGroup(page, g3Name)

    const a1Title = `甲一 ${stamp}`
    const a2Title = `甲二 ${stamp}`
    const b1Title = `乙一 ${stamp}`
    const b2Title = `乙二 ${stamp}`
    const c1Title = `丙一 ${stamp}`
    const a1Created = await createBookmark(page, g1, a1Title, `http://127.0.0.1:1/org/${stamp}/a1`)
    await createBookmark(page, g1, a2Title, `http://127.0.0.1:1/org/${stamp}/a2`)
    await createBookmark(page, g2, b1Title, `http://127.0.0.1:1/org/${stamp}/b1`)
    await createBookmark(page, g2, b2Title, `http://127.0.0.1:1/org/${stamp}/b2`)
    await createBookmark(page, g3, c1Title, `http://127.0.0.1:1/org/${stamp}/c1`)

    await page.reload()
    const panel1 = panelNamed(page, g1Name)
    const panel2 = panelNamed(page, g2Name)
    const panel3 = panelNamed(page, g3Name)

    // 进入整理模式，验证底部批量操作栏位于顶层未被裁切，且赏图胶囊自动隐藏
    await page.getByRole('button', { name: '整理', exact: true }).click()
    const bar = page.locator('.batch-bar')
    await expect(bar).toBeVisible()
    await expect(page.locator('.showcase-pill')).toHaveCount(0)
    expect(await topmostAt(page, '.batch-bar')).toBe('self')

    // 整理态下点击卡片只切换选中，不打开新标签页、不显示更多按钮、禁用拖拽且不计访问
    const pagesBefore = context.pages().length
    const a1Card = panel1.locator('.card', { hasText: a1Title })
    await expect(a1Card).toHaveAttribute('draggable', 'false')
    await expect(a1Card.locator('.card__more')).toHaveCount(0)
    await a1Card.click()
    await expect(a1Card).toHaveClass(/is-selected/)
    await expect(bar.locator('.batch-bar__count')).toHaveText('已选 1 项')
    expect(context.pages().length).toBe(pagesBefore)
    const afterSelectBoot = await apiJson<BootstrapSnapshot>(page, '/api/bootstrap')
    const a1Row = afterSelectBoot.bookmarks.find((item) => item.id === a1Created.id)
    expect(a1Row?.visitCount).toBe(0)

    // 搜索过滤期间点「全选本组」只选当前可见项，不误选被隐藏项
    const search = page.locator('.search__input')
    await search.fill(b1Title)
    await panel2.getByRole('button', { name: `全选「${g2Name}」的书签`, exact: true }).click()
    await expect(bar.locator('.batch-bar__count')).toHaveText('已选 2 项')
    await search.fill('')
    await expect(panel2.locator('.card', { hasText: b1Title })).toHaveClass(/is-selected/)
    await expect(panel2.locator('.card', { hasText: b2Title })).not.toHaveClass(/is-selected/)

    // 分组全选与取消本组（补全选 b2）
    await panel2.getByRole('button', { name: `全选「${g2Name}」的书签`, exact: true }).click()
    await expect(bar.locator('.batch-bar__count')).toHaveText('已选 3 项')
    await expect(panel2.getByRole('button', { name: `取消全选「${g2Name}」的书签`, exact: true })).toBeVisible()

    // 跨分组批量移动到丙组
    await bar.getByRole('combobox', { name: '选择目标分组' }).selectOption(g3)
    await bar.getByRole('button', { name: '移到分组', exact: true }).click()
    await expect(bar.locator('.batch-bar__count')).toHaveText('已选 0 项')
    await expect(panel1.locator('.card__title')).toHaveText([a2Title])
    await expect(panel2.locator('.card')).toHaveCount(0)
    await expect(panel3.locator('.card__title')).toHaveText([c1Title, a1Title, b1Title, b2Title])

    // 刷新确认服务端持久化
    await page.reload()
    await expect(panelNamed(page, g3Name).locator('.card__title')).toHaveText([c1Title, a1Title, b1Title, b2Title])

    // 二次确认批量删除
    await page.getByRole('button', { name: '整理', exact: true }).click()
    const p3 = panelNamed(page, g3Name)
    await p3.locator('.card', { hasText: b1Title }).click()
    await p3.locator('.card', { hasText: b2Title }).click()
    await expect(bar.locator('.batch-bar__count')).toHaveText('已选 2 项')

    await bar.getByRole('button', { name: '批量删除', exact: true }).click()
    const confirmBtn = bar.getByRole('button', { name: '确认删除 2 条？', exact: true })
    await expect(confirmBtn).toBeVisible()
    // 第一次点击不应立即删除
    await expect(p3.locator('.card')).toHaveCount(4)

    await confirmBtn.click()
    await expect(p3.locator('.card__title')).toHaveText([c1Title, a1Title])
    await expect(bar.locator('.batch-bar__count')).toHaveText('已选 0 项')

    // Esc 优先级：同时存在搜索词时，先退出整理模式，再按一次 Esc 才清空搜索
    const searchInput = page.locator('.search__input')
    await searchInput.fill(a1Title)
    await page.locator('.topbar__brand').click()
    await page.keyboard.press('Escape')
    await expect(bar).toHaveCount(0)
    await expect(searchInput).toHaveValue(a1Title)
    await page.keyboard.press('Escape')
    await expect(searchInput).toHaveValue('')
  })

  test('批量移动与批量删除在服务端报错时完整回滚并展示错误提示', async ({ page }) => {
    const stamp = Date.now()
    const srcName = `回滚源 ${stamp}`
    const dstName = `回滚目标 ${stamp}`
    const srcId = await createGroup(page, srcName)
    const dstId = await createGroup(page, dstName)
    const t1 = `回滚书签1 ${stamp}`
    const t2 = `回滚书签2 ${stamp}`
    await createBookmark(page, srcId, t1, `http://127.0.0.1:1/rb/${stamp}/1`)
    await createBookmark(page, srcId, t2, `http://127.0.0.1:1/rb/${stamp}/2`)

    await page.reload()
    const srcPanel = panelNamed(page, srcName)
    const dstPanel = panelNamed(page, dstName)

    await page.getByRole('button', { name: '整理', exact: true }).click()
    const bar = page.locator('.batch-bar')
    await srcPanel.getByRole('button', { name: `全选「${srcName}」的书签`, exact: true }).click()

    // 批量移动报错回滚
    await page.route('**/api/bookmarks/batch-move', (route) =>
      route.fulfill({ status: 500, json: { error: '测试批量移动失败' } }),
    )
    try {
      await bar.getByRole('combobox', { name: '选择目标分组' }).selectOption(dstId)
      await bar.getByRole('button', { name: '移到分组', exact: true }).click()
      await expect(page.locator('.toast.is-error', { hasText: '测试批量移动失败' })).toBeVisible()
      await expect(srcPanel.locator('.card__title')).toHaveText([t1, t2])
      await expect(dstPanel.locator('.card')).toHaveCount(0)
    } finally {
      await page.unroute('**/api/bookmarks/batch-move')
    }

    // 批量删除报错回滚
    await page.route('**/api/bookmarks/batch-delete', (route) =>
      route.fulfill({ status: 500, json: { error: '测试批量删除失败' } }),
    )
    try {
      await bar.getByRole('button', { name: '批量删除', exact: true }).click()
      await bar.getByRole('button', { name: '确认删除 2 条？', exact: true }).click()
      await expect(page.locator('.toast.is-error', { hasText: '测试批量删除失败' })).toBeVisible()
      await expect(srcPanel.locator('.card__title')).toHaveText([t1, t2])
    } finally {
      await page.unroute('**/api/bookmarks/batch-delete')
    }
  })
})

test.describe('移动端批量操作条层叠与触控可用性', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('顶栏与底部批量操作条无横向溢出且顶层可点', async ({ page }) => {
    const stamp = Date.now()
    const gName = `手机整理组 ${stamp}`
    const gId = await createGroup(page, gName)
    await createBookmark(page, gId, `手机书签 ${stamp}`, `http://127.0.0.1:1/mob/${stamp}`)

    await page.reload()
    expect(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')).toBe(true)

    await page.getByRole('button', { name: '整理', exact: true }).tap()
    const bar = page.locator('.batch-bar')
    await expect(bar).toBeVisible()
    expect(await topmostAt(page, '.batch-bar')).toBe('self')
    expect(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')).toBe(true)

    await panelNamed(page, gName).locator('.card').tap()
    await expect(bar.locator('.batch-bar__count')).toHaveText('已选 1 项')
    await bar.getByRole('button', { name: '完成', exact: true }).tap()
    await expect(bar).toHaveCount(0)
  })
})
