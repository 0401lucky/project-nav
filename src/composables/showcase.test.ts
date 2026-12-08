import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Wallpaper } from '../types.ts'
import {
  groupRailBadge,
  groupWallpaperThemes,
  parseShowcaseMode,
  stepWallpaperTheme,
} from './showcase.ts'

function wp(
  id: string,
  orientation: 'landscape' | 'portrait',
  pairId: string | null,
  builtin = true,
): Wallpaper {
  return { id, builtin, orientation, pairId, widths: [1920] }
}

describe('赏图态偏好解析', () => {
  it('仅识别 1 和 true，其余值与损坏输入安全回落为 false', () => {
    assert.equal(parseShowcaseMode('1'), true)
    assert.equal(parseShowcaseMode('true'), true)

    for (const raw of [null, '', '0', 'false', 'TRUE', 'yes', '{bad', '2']) {
      assert.equal(parseShowcaseMode(raw), false, `输入 ${String(raw)} 应回落为 false`)
    }
  })
})

describe('壁纸主题聚合', () => {
  const list: Wallpaper[] = [
    wp('dawn-land', 'landscape', 'dawn'),
    wp('dawn-port', 'portrait', 'dawn'),
    wp('night-port', 'portrait', 'night'),
    wp('night-land', 'landscape', 'night'),
    wp('custom-1', 'landscape', null, false),
    wp('custom-2', 'portrait', null, false),
  ]

  it('按 pairId 去重并优先选取当前方向，同时保留无配对自定义壁纸', () => {
    const land = groupWallpaperThemes(list, 'landscape')
    assert.deepEqual(
      land.map((item) => item.id),
      ['dawn-land', 'night-land', 'custom-1', 'custom-2'],
    )

    const port = groupWallpaperThemes(list, 'portrait')
    assert.deepEqual(
      port.map((item) => item.id),
      ['dawn-port', 'night-port', 'custom-1', 'custom-2'],
    )
  })

  it('空列表返回空数组', () => {
    assert.deepEqual(groupWallpaperThemes([], 'landscape'), [])
  })
})

describe('壁纸主题环形步进', () => {
  const themes: Wallpaper[] = [
    wp('dawn-land', 'landscape', 'dawn'),
    wp('night-land', 'landscape', 'night'),
    wp('custom-1', 'landscape', null, false),
  ]

  it('主题数不超过 1 时返回 null', () => {
    assert.equal(stepWallpaperTheme([], null, null, 1), null)
    assert.equal(stepWallpaperTheme([themes[0]!], 'dawn-land', 'dawn', 1), null)
    assert.equal(stepWallpaperTheme([themes[0]!], 'dawn-land', 'dawn', -1), null)
  })

  it('支持按 id 或同 pairId 定位并正反向环形步进', () => {
    // 当前是 dawn 的竖版 id，但 pairId 相同，也应定位到 dawn 主题并切向 night
    assert.equal(stepWallpaperTheme(themes, 'dawn-port', 'dawn', 1)?.id, 'night-land')
    // 反向从首项回绕到末项
    assert.equal(stepWallpaperTheme(themes, 'dawn-land', 'dawn', -1)?.id, 'custom-1')
    // 正向从末项回绕到首项
    assert.equal(stepWallpaperTheme(themes, 'custom-1', null, 1)?.id, 'dawn-land')
  })

  it('当前壁纸不在主题列表中时按方向选取首项或末项', () => {
    assert.equal(stepWallpaperTheme(themes, 'deleted-id', null, 1)?.id, 'dawn-land')
    assert.equal(stepWallpaperTheme(themes, 'deleted-id', null, -1)?.id, 'custom-1')
  })
})

describe('索引轨分组徽章', () => {
  it('优先展示分组图标（忽略前后空白）', () => {
    assert.equal(groupRailBadge({ name: '开发工具', icon: ' 🛠️ ' }), '🛠️')
  })

  it('无图标或空白图标时提取分组名首个有效字并转大写', () => {
    assert.equal(groupRailBadge({ name: '开发工具', icon: null }), '开')
    assert.equal(groupRailBadge({ name: '（codex）工作', icon: '   ' }), 'C')
    assert.equal(groupRailBadge({ name: 'dev tools', icon: '' }), 'D')
  })

  it('纯符号名称回落首字符，空白名称回落问号', () => {
    assert.equal(groupRailBadge({ name: ' ★ ', icon: null }), '★')
    assert.equal(groupRailBadge({ name: '   ', icon: null }), '?')
  })
})
