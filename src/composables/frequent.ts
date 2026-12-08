// 首页常用/置顶区与搜索结果加权排序的纯逻辑。
// 约束与 filter.ts / labels.ts 一致：零运行时 import，供 node:test 直接执行。

import type { Bookmark } from '../types'

/**
 * 常用度比较：手动置顶优先，其次访问次数降序，再按最近访问时间降序；
 * 全部相等时返回 0，依赖 ES 稳定排序保留原有手工顺序。
 */
export function compareFrequent(a: Bookmark, b: Bookmark): number {
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
  if (a.visitCount !== b.visitCount) return b.visitCount - a.visitCount
  return (b.lastVisitedAt ?? 0) - (a.lastVisitedAt ?? 0)
}

/**
 * 选出首页顶部「常用」快捷区展示的书签：
 * 只纳入已置顶或有访问记录的条目，按 compareFrequent 排序并截断到 limit 条。
 */
export function pickFrequentBookmarks(bookmarks: readonly Bookmark[], limit = 8): Bookmark[] {
  if (limit <= 0) return []
  return bookmarks
    .filter((bookmark) => bookmark.pinned || bookmark.visitCount > 0)
    .sort(compareFrequent)
    .slice(0, limit)
}

/** 返回按常用度排序的新数组，用于搜索命中时的分组内重排，不修改入参。 */
export function sortByFrequent(bookmarks: readonly Bookmark[]): Bookmark[] {
  return [...bookmarks].sort(compareFrequent)
}

/** 常用区折叠偏好解析：只认显式的 '1' / 'true'，其余（含空值与损坏值）回落为展开。 */
export function parseFrequentCollapsed(raw: string | null): boolean {
  return raw === '1' || raw === 'true'
}
