// 书签批量多选的纯逻辑：零运行时 import，可由 node:test 直接执行。

/** 切换单个书签的选中态，返回新集合，不修改入参 */
export function toggleId(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

/** 仅当组内存在可见书签且全部已选中时返回 true */
export function isGroupAllSelected(
  selected: ReadonlySet<string>,
  groupBookmarkIds: readonly string[],
): boolean {
  return groupBookmarkIds.length > 0 && groupBookmarkIds.every((id) => selected.has(id))
}

/**
 * 切换整组可见书签的选中态：
 * 本组已全选时取消本组全部；否则补全选中本组全部，不影响其他分组的已选项。
 */
export function toggleGroupIds(
  selected: ReadonlySet<string>,
  groupBookmarkIds: readonly string[],
): Set<string> {
  const next = new Set(selected)
  if (groupBookmarkIds.length === 0) return next

  if (isGroupAllSelected(selected, groupBookmarkIds)) {
    for (const id of groupBookmarkIds) next.delete(id)
  } else {
    for (const id of groupBookmarkIds) next.add(id)
  }
  return next
}

/** 剔除已不存在的书签 id，防止删除或数据刷新后选中计数残留失效项 */
export function pruneSelected(
  selected: ReadonlySet<string>,
  existingIds: ReadonlySet<string>,
): Set<string> {
  const next = new Set<string>()
  for (const id of selected) {
    if (existingIds.has(id)) next.add(id)
  }
  return next
}
