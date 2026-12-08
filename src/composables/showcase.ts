// 赏图态偏好、壁纸主题去重步进与侧边索引轨徽章的纯逻辑。
// 约束与 filter.ts / labels.ts 一致：零运行时 import，供 node:test 直接执行。

import type { Group, Wallpaper, WallpaperOrientation } from '../types'

/** 浏览器存储的赏图态标记不是可信输入；仅明确的 '1' / 'true' 启用赏图态，其余回落为展开态 */
export function parseShowcaseMode(raw: string | null): boolean {
  return raw === '1' || raw === 'true'
}

/**
 * 将壁纸按主题聚合（同 pairId 的横竖两张视为同一主题），每个主题挑当前方向优先的一张代表。
 * 保留主题首次出现的顺序，且不修改输入数组。
 */
export function groupWallpaperThemes(
  wallpapers: readonly Wallpaper[],
  preferred: WallpaperOrientation,
): Wallpaper[] {
  const byTheme = new Map<string, Wallpaper[]>()
  for (const item of wallpapers) {
    const key = item.pairId ?? item.id
    const bucket = byTheme.get(key)
    if (bucket === undefined) byTheme.set(key, [item])
    else bucket.push(item)
  }

  return [...byTheme.values()].map(
    (group) => group.find((item) => item.orientation === preferred) ?? (group[0] as Wallpaper),
  )
}

/**
 * 按主题环形步进切换壁纸，避免连续切换时在同一 pairId 的横竖版本间停留。
 * 主题数 <= 1 时无可切换目标，返回 null。
 */
export function stepWallpaperTheme(
  themes: readonly Wallpaper[],
  currentId: string | null,
  currentPairId: string | null,
  delta: 1 | -1,
): Wallpaper | null {
  if (themes.length <= 1) return null

  const index = themes.findIndex(
    (item) =>
      (currentId !== null && item.id === currentId) ||
      (currentPairId !== null && item.pairId === currentPairId),
  )

  if (index === -1) {
    return delta === 1 ? (themes[0] ?? null) : (themes[themes.length - 1] ?? null)
  }

  const next = (index + delta + themes.length) % themes.length
  return themes[next] ?? null
}

/**
 * 左侧索引轨上每个分组的徽章字符：
 * 优先使用分组自定义图标，否则取分组名首个字母、数字或汉字（转大写），最后兜底首字符或 '?'。
 */
export function groupRailBadge(group: Pick<Group, 'name' | 'icon'>): string {
  const icon = group.icon?.trim()
  if (icon !== undefined && icon !== '') return icon

  const match = /[\p{L}\p{N}]/u.exec(group.name)
  if (match !== null) {
    return [...match[0].toUpperCase()][0] ?? '?'
  }

  const trimmed = group.name.trim()
  if (trimmed !== '') {
    return [...trimmed][0] ?? '?'
  }

  return '?'
}
