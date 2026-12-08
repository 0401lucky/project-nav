// 赏图态、侧边索引轨、壁纸快切胶囊、无缝淡入与触屏自定义壁纸删除的端到端测试。

import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { apiJson, login, topmostAt } from './helpers.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const UPLOAD_IMAGE = resolve(HERE, 'fixtures/upload.png')
const SHOWCASE_KEY = 'nav.showcaseMode.v1'
const COLLAPSE_KEY = 'nav.collapsedGroups.v1'

const createdGroups: string[] = []
let initialWallpaper: string | null = null
let initialWallpaperIds = new Set<string>()

interface BootstrapSnapshot {
  groups: { id: string; name: string; icon: string | null }[]
  settings: { wallpaper: string }
  wallpapers: { id: string; builtin: boolean; orientation: string; pairId: string | null }[]
}

function panelNamed(page: Page, name: string): Locator {
  return page.locator('.panel', { has: page.getByRole('heading', { name, exact: true }) })
}

async function createGroup(page: Page, name: string, icon?: string): Promise<string> {
  const group = await apiJson<{ id: string }>(page, '/api/groups', {
    method: 'POST',
    body: icon === undefined ? { name } : { name, icon },
  })
  expect(group.id).toBeTruthy()
  createdGroups.push(group.id)
  return group.id
}

test.beforeEach(async ({ page }) => {
  await login(page)
  const boot = await apiJson<BootstrapSnapshot>(page, '/api/bootstrap')
  initialWallpaper = boot.settings.wallpaper
  initialWallpaperIds = new Set(boot.wallpapers.map((item) => item.id))
  await page.evaluate(
    `localStorage.removeItem(${JSON.stringify(SHOWCASE_KEY)}); localStorage.removeItem(${JSON.stringify(COLLAPSE_KEY)});`,
  )
})

test.afterEach(async ({ page }) => {
  for (const id of createdGroups.splice(0)) {
    await apiJson(page, `/api/groups/${id}`, { method: 'DELETE' })
  }
  if (initialWallpaper !== null) {
    await apiJson(page, '/api/settings', {
      method: 'PATCH',
      body: { wallpaper: initialWallpaper },
    })
    initialWallpaper = null
  }
  const latest = await apiJson<BootstrapSnapshot>(page, '/api/bootstrap').catch(() => null)
  if (latest !== null) {
    for (const wp of latest.wallpapers) {
      if (!wp.builtin && !initialWallpaperIds.has(wp.id)) {
        await apiJson(page, `/api/wallpapers/${wp.id}`, { method: 'DELETE' })
      }
    }
  }
  await page
    .evaluate(
      `try { localStorage.removeItem(${JSON.stringify(SHOWCASE_KEY)}); localStorage.removeItem(${JSON.stringify(COLLAPSE_KEY)}); } catch {}`,
    )
    .catch(() => {})
})

test.describe('桌面端赏图态与索引轨', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('顶栏按钮、左轨展开、双击空白处与 H 键切换并持久化，异常存储安全回落', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))

    await expect(page.locator('.launcher')).toBeVisible()
    await expect(page.locator('.showcase-pill')).toBeVisible()
    await expect(page.locator('.pill__clock')).toHaveText(/^\d{2}:\d{2}$/)
    expect(await topmostAt(page, '.showcase-pill')).toBe('self')

    // 1. 顶栏按钮进入赏图态
    await page.getByRole('button', { name: '收起为赏图模式' }).click()
    await expect(page.locator('.launcher')).toHaveCount(0)
    await expect(page.locator('.rail')).toBeVisible()
    expect(await topmostAt(page, '.rail')).toBe('self')
    expect(await topmostAt(page, '.showcase-pill')).toBe('self')

    // 刷新页面后维持赏图态
    await page.reload()
    await expect(page.locator('.rail')).toBeVisible()
    await expect(page.locator('.launcher')).toHaveCount(0)

    // 2. 左轨展开按钮切回展开态
    await page.getByRole('button', { name: '展开书签面板' }).click()
    await expect(page.locator('.launcher')).toBeVisible()
    await expect(page.locator('.rail')).toHaveCount(0)

    // 3. 双击启动器内部不误触发；双击右侧壁纸空白区进入赏图态，再双击切回展开态
    await page.locator('.topbar__brand').dblclick()
    await expect(page.locator('.launcher')).toBeVisible()
    await page.mouse.dblclick(1360, 420)
    await expect(page.locator('.rail')).toBeVisible()
    await page.mouse.dblclick(1360, 420)
    await expect(page.locator('.launcher')).toBeVisible()

    // 4. H 键切换赏图态，N 键打开新增书签面板且面板开启时 H 不生效
    await page.keyboard.press('h')
    await expect(page.locator('.rail')).toBeVisible()
    await page.keyboard.press('n')
    await expect(page.locator('.sheet__title')).toHaveText('添加书签')
    await expect.poll(() => topmostAt(page, '.sheet')).toBe('self')
    await page.keyboard.press('h')
    await expect(page.locator('.rail')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.sheet')).toHaveCount(0)
    await page.keyboard.press('h')
    await expect(page.locator('.launcher')).toBeVisible()

    // 5. 损坏值与 localStorage 不可用时安全回落为展开态，内存切换仍可用
    await page.evaluate(`localStorage.setItem(${JSON.stringify(SHOWCASE_KEY)}, '{broken')`)
    await page.reload()
    await expect(page.locator('.launcher')).toBeVisible()

    await page.addInitScript(`Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('Storage blocked', 'SecurityError') }
    })`)
    await page.reload()
    await expect(page.locator('.launcher')).toBeVisible()
    await page.getByRole('button', { name: '收起为赏图模式' }).click()
    await expect(page.locator('.rail')).toBeVisible()
    expect(errors).toEqual([])
  })

  test('左轨点击折叠分组可展开并定位，按 / 与 Ctrl+K 自动展开并聚焦搜索框', async ({ page }) => {
    const stamp = Date.now()
    const groupName = `赏图定位组 ${stamp}`
    const groupId = await createGroup(page, groupName, '🧭')
    await apiJson(page, '/api/bookmarks', {
      method: 'POST',
      body: {
        groupId,
        title: `赏图定位书签 ${stamp}`,
        url: `http://127.0.0.1:1/showcase/${stamp}`,
      },
    })

    await page.reload()
    const targetPanel = panelNamed(page, groupName)
    await expect(targetPanel).toHaveAttribute('data-group-id', groupId)

    // 先折叠目标分组，再进入赏图态
    await targetPanel.locator('.panel__toggle').click()
    await expect(targetPanel.locator('.panel__toggle')).toHaveAttribute('aria-expanded', 'false')
    await page.getByRole('button', { name: '收起为赏图模式' }).click()
    await expect(page.locator('.rail')).toBeVisible()

    // 点击左轨分组图标：展开启动器、自动展开被折叠的该分组
    await page.getByRole('button', { name: `定位到分组 ${groupName}` }).click()
    await expect(page.locator('.launcher')).toBeVisible()
    await expect(targetPanel.locator('.panel__toggle')).toHaveAttribute('aria-expanded', 'true')
    await expect(targetPanel.locator('.card__title')).toContainText(`赏图定位书签 ${stamp}`)

    // 赏图态按 / 展开并聚焦搜索框
    await page.keyboard.press('h')
    await expect(page.locator('.rail')).toBeVisible()
    await page.keyboard.press('/')
    await expect(page.locator('.launcher')).toBeVisible()
    await expect(page.locator('.search__input')).toBeFocused()

    // 输入框聚焦时按 H 不触发赏图态，而是正常输入字符
    await page.keyboard.type('h')
    await expect(page.locator('.search__input')).toHaveValue('h')
    await expect(page.locator('.launcher')).toBeVisible()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')

    // 赏图态按 Ctrl+K 也能自动展开并聚焦搜索框
    await page.keyboard.press('h')
    await expect(page.locator('.rail')).toBeVisible()
    await page.keyboard.press('Control+k')
    await expect(page.locator('.launcher')).toBeVisible()
    await expect(page.locator('.search__input')).toBeFocused()
  })

  test('右下角胶囊与 W 键按主题轮换壁纸且不退回模糊 LQIP，bookmarklet 保持赏图态', async ({ page }) => {
    const boot = await apiJson<BootstrapSnapshot>(page, '/api/bootstrap')
    const themeKeys = new Set(boot.wallpapers.map((item) => item.pairId ?? item.id))
    test.skip(themeKeys.size < 2, '壁纸主题不足 2 个，跳过轮换验证')

    await expect(page.locator('.wallpaper__img')).toHaveClass(/is-loaded/)
    const initialSrc = await page.locator('.wallpaper__img').getAttribute('src')

    // 点下一张壁纸：必须切到不同主题的图，且不再退回 LQIP
    await page.getByRole('button', { name: '下一张壁纸' }).click()
    await expect(page.locator('.wallpaper__img')).not.toHaveAttribute('src', initialSrc ?? '')
    await expect(page.locator('.wallpaper__img')).toHaveClass(/is-loaded/)
    await expect(page.locator('.wallpaper__lqip')).toHaveCount(0)

    const secondSrc = await page.locator('.wallpaper__img').getAttribute('src')
    const secondBoot = await apiJson<BootstrapSnapshot>(page, '/api/bootstrap')
    const initialWp = boot.wallpapers.find((w) => w.id === boot.settings.wallpaper) ?? boot.wallpapers[0]
    const secondWp = secondBoot.wallpapers.find((w) => w.id === secondBoot.settings.wallpaper)
    expect(secondWp?.pairId ?? secondWp?.id).not.toBe(initialWp?.pairId ?? initialWp?.id)

    // 点上一张壁纸回到初始主题
    await page.getByRole('button', { name: '上一张壁纸' }).click()
    await expect(page.locator('.wallpaper__img')).toHaveAttribute('src', initialSrc ?? '')

    // 按 W 键切向下一主题
    await page.keyboard.press('w')
    await expect(page.locator('.wallpaper__img')).toHaveAttribute('src', secondSrc ?? '')

    // 赏图态下从外部页面经 bookmarklet 带 #add 跳转打开新增书签面板，关闭面板后仍维持赏图态
    await page.getByRole('button', { name: '收起为赏图模式' }).click()
    await expect(page.locator('.rail')).toBeVisible()
    await page.goto('about:blank')
    await page.goto('/#add?url=https%3A%2F%2Fexample.com%2Frail&title=%E8%B5%8F%E5%9B%BE%E4%B9%A6%E7%AD%BE')
    await expect(page.locator('.sheet__title')).toHaveText('添加书签')
    await expect(page.locator('#bm-title')).toHaveValue('赏图书签')
    await page.getByRole('button', { name: '关闭' }).click()
    await expect(page.locator('.sheet')).toHaveCount(0)
    await expect(page.locator('.rail')).toBeVisible()
  })
})

test.describe('移动端赏图态与触屏壁纸删除', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('进入赏图态收起启动器并露出底部胶囊，切壁纸与展开恢复正常', async ({ page }) => {
    await expect(page.locator('.launcher')).toBeVisible()
    await expect(page.locator('.showcase-pill')).toBeHidden()

    await page.getByRole('button', { name: '收起为赏图模式' }).tap()
    await expect(page.locator('.launcher')).toHaveCount(0)
    await expect(page.locator('.rail')).toBeHidden()
    await expect(page.locator('.showcase-pill')).toBeVisible()
    expect(await topmostAt(page, '.showcase-pill')).toBe('self')
    expect(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')).toBe(true)

    const switchBtn = page.getByRole('button', { name: '切换壁纸' })
    if (await switchBtn.isEnabled()) {
      await expect(page.locator('.wallpaper__img')).toHaveAttribute('src', /.+/)
      const beforeSrc = await page.locator('.wallpaper__img').getAttribute('src')
      await switchBtn.tap()
      await expect(page.locator('.wallpaper__img')).not.toHaveAttribute('src', beforeSrc ?? '')
    }

    await page.getByRole('button', { name: '展开书签' }).tap()
    await expect(page.locator('.launcher')).toBeVisible()
    await expect(page.locator('.showcase-pill')).toBeHidden()
  })

  test('移动端设置面板中自定义壁纸删除按钮无需 hover 即常显、热区足够并可删除', async ({ page }) => {
    await page.getByRole('button', { name: '设置' }).tap()
    await expect(page.locator('.sheet__title')).toHaveText('设置')

    const beforeCount = await page.locator('.tile').count()
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: '上传图片' }).tap()
    await (await chooser).setFiles(UPLOAD_IMAGE)

    await expect(page.locator('.tile')).toHaveCount(beforeCount + 1, { timeout: 30_000 })

    const removeBtn = page
      .locator('.cell', { has: page.locator('.tile.is-current') })
      .locator('.tile__remove')
    await expect(removeBtn).toBeVisible()
    await expect(removeBtn).toHaveCSS('opacity', '1')

    const box = await removeBtn.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.width).toBeGreaterThanOrEqual(24)
    expect(box!.height).toBeGreaterThanOrEqual(24)

    await removeBtn.tap()
    await expect(page.locator('.tile')).toHaveCount(beforeCount)
  })
})
