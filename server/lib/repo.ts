// 数据访问层：所有 SQL 与排序规则的落点。路由只做「解析 → 校验 → 调这里 → 响应」。
// 列列表的统一排序、换分组后的序号处理都集中在本文件，避免各路由各写一套。

import type { BootstrapResponse, Bookmark, Group, Wallpaper, WallpaperOrientation } from '../../shared/types.ts'
import type { BookmarkRow, Db, GroupRow, WallpaperRow } from '../types.ts'
import { newId } from './id.ts'
import { appendSortOrder, plannedOrders } from './order.ts'
import { execute, queryAll, queryOne, transaction } from './query.ts'
import { toBookmark, toGroup, toWallpaper } from './serialize.ts'
import { readSettings } from './settings-store.ts'

/** 全站统一排序：sort_order 为主，created_at 兜底避免并列时顺序抖动 */
const GROUP_ORDER = 'ORDER BY sort_order ASC, created_at ASC'
const BOOKMARK_ORDER = 'ORDER BY sort_order ASC, created_at ASC'
// 登录屏和删除当前壁纸时会回落到首张。更换整批内置图后，旧上传也不应排在它们前面。
const WALLPAPER_ORDER = 'ORDER BY builtin DESC, created_at ASC, id ASC'

function requireRow<T>(row: T | undefined, what: string): T {
  if (row === undefined) throw new Error(`${what}写入后读不回来`)
  return row
}

// ---------------- 读取 ----------------

export function listGroupRows(db: Db): GroupRow[] {
  return queryAll<GroupRow>(db, `SELECT * FROM groups ${GROUP_ORDER}`)
}

export function listBookmarkRows(db: Db): BookmarkRow[] {
  return queryAll<BookmarkRow>(db, `SELECT * FROM bookmarks ${BOOKMARK_ORDER}`)
}

export function listWallpaperRows(db: Db): WallpaperRow[] {
  return queryAll<WallpaperRow>(db, `SELECT * FROM wallpapers ${WALLPAPER_ORDER}`)
}

export function findGroupRow(db: Db, id: string): GroupRow | undefined {
  return queryOne<GroupRow>(db, 'SELECT * FROM groups WHERE id = ?', id)
}

export function findBookmarkRow(db: Db, id: string): BookmarkRow | undefined {
  return queryOne<BookmarkRow>(db, 'SELECT * FROM bookmarks WHERE id = ?', id)
}

export function listGroups(db: Db): Group[] {
  return listGroupRows(db).map(toGroup)
}

export function listBookmarks(db: Db): Bookmark[] {
  return listBookmarkRows(db).map(toBookmark)
}

export function listWallpapers(db: Db): Wallpaper[] {
  return listWallpaperRows(db).map(toWallpaper)
}

export function readBootstrap(db: Db): BootstrapResponse {
  return {
    groups: listGroups(db),
    bookmarks: listBookmarks(db),
    settings: readSettings(db),
    wallpapers: listWallpapers(db),
  }
}

// ---------------- 分组写入 ----------------

export interface NewGroup {
  name: string
  icon: string | null
}

export interface GroupPatch {
  name?: string
  icon?: string | null
}

export function createGroup(db: Db, input: NewGroup): Group {
  const id = newId()
  const last = queryOne<{ max_order: number | null }>(
    db,
    'SELECT MAX(sort_order) AS max_order FROM groups',
  )
  execute(
    db,
    'INSERT INTO groups (id, name, icon, sort_order, created_at) VALUES (?, ?, ?, ?, ?)',
    id,
    input.name,
    input.icon,
    appendSortOrder(last?.max_order ?? null),
    Date.now(),
  )
  return toGroup(requireRow(findGroupRow(db, id), '分组'))
}

export function updateGroup(db: Db, id: string, patch: GroupPatch): Group | undefined {
  const current = findGroupRow(db, id)
  if (current === undefined) return undefined

  execute(
    db,
    'UPDATE groups SET name = ?, icon = ? WHERE id = ?',
    patch.name ?? current.name,
    patch.icon === undefined ? current.icon : patch.icon,
    id,
  )
  const updated = findGroupRow(db, id)
  return updated === undefined ? undefined : toGroup(updated)
}

/**
 * 删除分组。
 * @param moveTo 有值时把组内书签迁到该分组并追加到其末尾，否则靠外键级联一起删掉。
 */
export function deleteGroup(db: Db, id: string, moveTo: string | null): void {
  transaction(db, () => {
    if (moveTo !== null) {
      const now = Date.now()
      const rows = listBookmarkRows(db)
      const targetIds = rows.filter((row) => row.group_id === moveTo).map((row) => row.id)
      const movingIds = rows.filter((row) => row.group_id === id).map((row) => row.id)

      for (const { id: bookmarkId, sortOrder } of plannedOrders([...targetIds, ...movingIds])) {
        execute(
          db,
          'UPDATE bookmarks SET group_id = ?, sort_order = ?, updated_at = ? WHERE id = ?',
          moveTo,
          sortOrder,
          now,
          bookmarkId,
        )
      }
    }
    execute(db, 'DELETE FROM groups WHERE id = ?', id)
  })
}

export function reorderGroups(db: Db, ids: readonly string[]): void {
  transaction(db, () => {
    for (const { id, sortOrder } of plannedOrders(ids)) {
      execute(db, 'UPDATE groups SET sort_order = ? WHERE id = ?', sortOrder, id)
    }
  })
}

// ---------------- 书签写入 ----------------

export interface NewBookmark {
  groupId: string
  title: string
  url: string
  description: string | null
}

export interface BookmarkPatch {
  title?: string
  url?: string
  description?: string | null
  groupId?: string
  pinned?: boolean
}

export function createBookmark(db: Db, input: NewBookmark): Bookmark {
  const id = newId()
  const now = Date.now()
  const last = queryOne<{ max_order: number | null }>(
    db,
    'SELECT MAX(sort_order) AS max_order FROM bookmarks WHERE group_id = ?',
    input.groupId,
  )

  execute(
    db,
    `INSERT INTO bookmarks (id, group_id, title, url, description, has_icon, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    id,
    input.groupId,
    input.title,
    input.url,
    input.description,
    appendSortOrder(last?.max_order ?? null),
    now,
    now,
  )
  return toBookmark(requireRow(findBookmarkRow(db, id), '书签'))
}

export function updateBookmark(db: Db, id: string, patch: BookmarkPatch): Bookmark | undefined {
  const current = findBookmarkRow(db, id)
  if (current === undefined) return undefined

  const nextGroupId = patch.groupId ?? current.group_id
  const nextPinned = patch.pinned === undefined ? current.pinned : patch.pinned ? 1 : 0
  execute(
    db,
    'UPDATE bookmarks SET group_id = ?, title = ?, url = ?, description = ?, pinned = ?, updated_at = ? WHERE id = ?',
    nextGroupId,
    patch.title ?? current.title,
    patch.url ?? current.url,
    patch.description === undefined ? current.description : patch.description,
    nextPinned,
    Date.now(),
    id,
  )

  if (nextGroupId !== current.group_id) {
    appendToGroupEnd(db, id, nextGroupId)
  }

  const updated = findBookmarkRow(db, id)
  return updated === undefined ? undefined : toBookmark(updated)
}

/**
 * 原子递增访问计数并记录最近访问时间。
 * 故意不刷新 updated_at：前端拿 ?v=updatedAt 当图标缓存键，高频点击不该让图标缓存失效。
 */
export function recordBookmarkVisit(db: Db, id: string, now = Date.now()): boolean {
  if (findBookmarkRow(db, id) === undefined) return false
  execute(
    db,
    'UPDATE bookmarks SET visit_count = visit_count + 1, last_visited_at = ? WHERE id = ?',
    now,
    id,
  )
  return true
}

export function deleteBookmark(db: Db, id: string): boolean {
  if (findBookmarkRow(db, id) === undefined) return false
  execute(db, 'DELETE FROM bookmarks WHERE id = ?', id)
  return true
}

/** 只有图标管道该动这个标记：置 1 之前必须已经确保文件在盘上 */
export function setBookmarkHasIcon(db: Db, id: string, hasIcon: boolean): void {
  execute(
    db,
    'UPDATE bookmarks SET has_icon = ?, updated_at = ? WHERE id = ?',
    hasIcon ? 1 : 0,
    Date.now(),
    id,
  )
}

/** 按给定顺序重编号，列表里不属于该分组的书签会被一并移入 */
export function reorderBookmarks(db: Db, groupId: string, ids: readonly string[]): void {
  const now = Date.now()
  transaction(db, () => {
    for (const { id, sortOrder } of plannedOrders(ids)) {
      execute(
        db,
        'UPDATE bookmarks SET group_id = ?, sort_order = ?, updated_at = ? WHERE id = ?',
        groupId,
        sortOrder,
        now,
        id,
      )
    }
  })
}

/**
 * 批量移入目标分组末尾：保持待移项在既有排序中的相对次序，
 * 已在目标分组的项保持原样不改 sort_order 与 updated_at。
 */
export function batchMoveBookmarks(
  db: Db,
  ids: readonly string[],
  targetGroupId: string,
): Bookmark[] {
  const idSet = new Set(ids)
  return transaction(db, () => {
    const rows = listBookmarkRows(db)
    const moving = rows.filter((row) => idSet.has(row.id) && row.group_id !== targetGroupId)
    if (moving.length > 0) {
      const now = Date.now()
      let lastOrder =
        queryOne<{ max_order: number | null }>(
          db,
          'SELECT MAX(sort_order) AS max_order FROM bookmarks WHERE group_id = ?',
          targetGroupId,
        )?.max_order ?? null
      for (const row of moving) {
        lastOrder = appendSortOrder(lastOrder)
        execute(
          db,
          'UPDATE bookmarks SET group_id = ?, sort_order = ?, updated_at = ? WHERE id = ?',
          targetGroupId,
          lastOrder,
          now,
          row.id,
        )
      }
    }
    return listBookmarkRows(db)
      .filter((row) => idSet.has(row.id))
      .map(toBookmark)
  })
}

/** 批量删除书签，返回实际存在并被删除的 id 列表供调用方清理图标 */
export function batchDeleteBookmarks(db: Db, ids: readonly string[]): string[] {
  return transaction(db, () => {
    const removed: string[] = []
    for (const id of ids) {
      if (findBookmarkRow(db, id) === undefined) continue
      execute(db, 'DELETE FROM bookmarks WHERE id = ?', id)
      removed.push(id)
    }
    return removed
  })
}

function appendToGroupEnd(db: Db, id: string, groupId: string): void {
  const last = queryOne<{ max_order: number | null }>(
    db,
    'SELECT MAX(sort_order) AS max_order FROM bookmarks WHERE group_id = ? AND id <> ?',
    groupId,
    id,
  )
  execute(
    db,
    'UPDATE bookmarks SET sort_order = ? WHERE id = ?',
    appendSortOrder(last?.max_order ?? null),
    id,
  )
}

// ---------------- 壁纸写入 ----------------

export interface NewWallpaper {
  id: string
  orientation: WallpaperOrientation
  widths: number[]
}

export function findWallpaperRow(db: Db, id: string): WallpaperRow | undefined {
  return queryOne<WallpaperRow>(db, 'SELECT * FROM wallpapers WHERE id = ?', id)
}

export function createWallpaper(db: Db, input: NewWallpaper): Wallpaper {
  execute(
    db,
    `INSERT INTO wallpapers (id, builtin, orientation, pair_id, widths, created_at)
     VALUES (?, 0, ?, NULL, ?, ?)`,
    input.id,
    input.orientation,
    JSON.stringify(input.widths),
    Date.now(),
  )
  return toWallpaper(requireRow(findWallpaperRow(db, input.id), '壁纸'))
}

export function deleteWallpaperRow(db: Db, id: string): boolean {
  if (findWallpaperRow(db, id) === undefined) return false
  execute(db, 'DELETE FROM wallpapers WHERE id = ?', id)
  return true
}
