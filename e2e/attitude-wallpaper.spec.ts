import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { apiJson, login } from './helpers.ts'

const THEME = 'nav-06-attitude'

async function chooseTheme(page: Page, orientation: 'landscape' | 'portrait'): Promise<void> {
  await page.getByRole('button', { name: '设置' }).click()
  await expect(page.locator('.sheet__title')).toHaveText('设置')
  const tile = page.getByRole('button', { name: '选择内置壁纸 冷眼训练场' })
  await expect(tile.locator('img')).toHaveAttribute('src', new RegExp(`${THEME}-${orientation}-`))
  const save = page.waitForResponse((response) => (
    response.url().endsWith('/api/settings') && response.request().method() === 'PATCH'
  ))
  await tile.click()
  expect((await save).ok()).toBe(true)
  await expect(tile).toHaveClass(/is-current/)
  await page.getByRole('button', { name: '关闭' }).click()
}

async function expectWallpaper(page: Page, orientation: 'landscape' | 'portrait'): Promise<void> {
  const image = page.locator('.wallpaper__img')
  await expect(image).toHaveClass(/is-loaded/)
  await expect.poll(() => image.evaluate((element) => {
    const img = element as unknown as { complete: boolean; naturalWidth: number; currentSrc: string }
    return img.complete && img.naturalWidth > 0 ? img.currentSrc : ''
  })).toMatch(new RegExp(`${THEME}-${orientation}-\\d+\\.(avif|webp)$`))
  await expect(page.locator('.wallpaper__prev-img')).toHaveCount(0)
}

test.describe('新增壁纸：桌面横图', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('登录入口仍默认球场，选中冷眼训练场后走横图并记住选择', async ({ page }, testInfo) => {
    const manifest = page.waitForResponse((response) => (
      new URL(response.url()).pathname === '/wallpapers/manifest.json'
    ))
    await page.goto('/')
    const response = await manifest
    expect(response.ok()).toBe(true)
    expect(new URL(response.url()).searchParams.get('v')).toBeTruthy()
    await expect(page.locator('.wallpaper__img')).toHaveAttribute('src', /nav-01-sport-landscape-/)

    await login(page)
    const initial = await apiJson<{ settings: { wallpaper: string } }>(page, '/api/bootstrap')
    try {
      await chooseTheme(page, 'landscape')
      await expectWallpaper(page, 'landscape')
      await page.getByRole('button', { name: '收起为赏图模式' }).click()
      await expect(page.locator('.launcher')).toHaveCount(0)
      await page.reload()
      await expectWallpaper(page, 'landscape')
      await expect(page.locator('.launcher')).toHaveCount(0)
      await page.screenshot({ path: testInfo.outputPath('attitude-desktop.png'), animations: 'disabled' })

      await page.setViewportSize({ width: 900, height: 1000 })
      await expectWallpaper(page, 'portrait')
      await page.setViewportSize({ width: 1440, height: 900 })
      await expectWallpaper(page, 'landscape')
    } finally {
      await apiJson(page, '/api/settings', { method: 'PATCH', body: { wallpaper: initial.settings.wallpaper } })
    }
  })
})

test.describe('新增壁纸：手机竖图', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })

  test('使用设置切换竖图，收起书签后露出完整赏图', async ({ page }, testInfo) => {
    await login(page)
    const initial = await apiJson<{ settings: { wallpaper: string } }>(page, '/api/bootstrap')
    try {
      await chooseTheme(page, 'portrait')
      await expectWallpaper(page, 'portrait')
      await page.getByRole('button', { name: '收起为赏图模式' }).tap()
      await expect(page.locator('.launcher')).toHaveCount(0)
      await expect(page.locator('.showcase-pill')).toBeVisible()
      await page.screenshot({ path: testInfo.outputPath('attitude-mobile.png'), animations: 'disabled' })
      await page.getByRole('button', { name: '展开书签' }).tap()
      await expect(page.locator('.launcher')).toBeVisible()
    } finally {
      await apiJson(page, '/api/settings', { method: 'PATCH', body: { wallpaper: initial.settings.wallpaper } })
    }
  })
})
