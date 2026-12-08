// 数据导出与备份序列化：纯函数，便于直接单测往返一致性与去敏白名单。

import type { Bookmark, Group, Settings } from '../../shared/types.ts'

/** 严格转义 HTML 特殊字符，防止书签标题、分组名或 URL 中的特殊符号破坏结构 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * 导出标准 Netscape Bookmark HTML（Chrome / Edge / Firefox 通用格式）。
 * 外层 <DL> 为根容器，每个分组作为一层 <H3> + <DL>，与 parseBookmarksHtml 无损互逆。
 */
export function serializeBookmarksHtml(
  groups: readonly Group[],
  bookmarks: readonly Bookmark[],
): string {
  const byGroup = new Map<string, Bookmark[]>()
  const groupIds = new Set(groups.map((group) => group.id))
  const ungrouped: Bookmark[] = []

  for (const bookmark of bookmarks) {
    if (!groupIds.has(bookmark.groupId)) {
      ungrouped.push(bookmark)
      continue
    }
    const bucket = byGroup.get(bookmark.groupId)
    if (bucket === undefined) byGroup.set(bookmark.groupId, [bookmark])
    else bucket.push(bookmark)
  }

  const lines: string[] = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<!-- This is an automatically generated file. -->',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>',
    '<H1>Bookmarks</H1>',
    '<DL><p>',
  ]

  for (const group of groups) {
    lines.push(`  <DT><H3>${escapeHtml(group.name)}</H3>`)
    lines.push('  <DL><p>')
    for (const bookmark of byGroup.get(group.id) ?? []) {
      lines.push(`    <DT><A HREF="${escapeHtml(bookmark.url)}">${escapeHtml(bookmark.title)}</A>`)
    }
    lines.push('  </DL><p>')
  }

  for (const bookmark of ungrouped) {
    lines.push(`  <DT><A HREF="${escapeHtml(bookmark.url)}">${escapeHtml(bookmark.title)}</A>`)
  }

  lines.push('</DL><p>')
  return `${lines.join('\n')}\n`
}

export interface BackupJsonPayload {
  version: 1
  exportedAt: string
  groups: Group[]
  bookmarks: Bookmark[]
  settings: {
    searchEngine: {
      name: string
      template: string
    }
    accent: string
  }
}

/**
 * 导出版本化结构化 JSON 备份。
 * 显式按白名单挑选字段，严禁输出 bookmarkletToken、sessionSecret 或任何登录凭据。
 */
export function serializeBackupJson(
  groups: readonly Group[],
  bookmarks: readonly Bookmark[],
  settings: Settings,
  exportedAt = new Date().toISOString(),
): string {
  const payload: BackupJsonPayload = {
    version: 1,
    exportedAt,
    groups: groups.map((group) => ({
      id: group.id,
      name: group.name,
      icon: group.icon,
      sortOrder: group.sortOrder,
    })),
    bookmarks: bookmarks.map((bookmark) => ({
      id: bookmark.id,
      groupId: bookmark.groupId,
      title: bookmark.title,
      url: bookmark.url,
      description: bookmark.description,
      hasIcon: bookmark.hasIcon,
      sortOrder: bookmark.sortOrder,
      updatedAt: bookmark.updatedAt,
      visitCount: bookmark.visitCount,
      lastVisitedAt: bookmark.lastVisitedAt,
      pinned: bookmark.pinned,
    })),
    settings: {
      searchEngine: {
        name: settings.searchEngine.name,
        template: settings.searchEngine.template,
      },
      accent: settings.accent,
    },
  }
  return `${JSON.stringify(payload, null, 2)}\n`
}
