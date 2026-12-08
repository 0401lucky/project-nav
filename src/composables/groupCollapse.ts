/** 浏览器偏好不是可信输入；坏数据只让分组回到默认展开，不影响首页。 */
export function parseCollapsedGroups(raw: string | null): string[] {
  if (raw === null) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed) || !parsed.every((id): id is string => typeof id === 'string')) {
      return []
    }
    return normalizeCollapsedGroupIds(parsed)
  } catch {
    return []
  }
}

/** 过滤空字符串并去重，供批量收起与本地存储解析复用 */
export function normalizeCollapsedGroupIds(groupIds: readonly string[]): string[] {
  return [...new Set(groupIds.filter((id) => id !== ''))]
}

/** 仅当存在分组且所有现有分组都处于收起集合中时，视作「全部已收起」 */
export function areAllGroupsCollapsed(
  collapsed: ReadonlySet<string>,
  groupIds: readonly string[],
): boolean {
  return groupIds.length > 0 && groupIds.every((id) => collapsed.has(id))
}
