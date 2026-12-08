import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  isGroupAllSelected,
  pruneSelected,
  toggleGroupIds,
  toggleId,
} from './selection.ts'

describe('书签批量选择纯逻辑', () => {
  it('toggleId 切换单项且不修改原集合', () => {
    const initial = new Set(['a'])
    const added = toggleId(initial, 'b')
    assert.deepEqual([...added], ['a', 'b'])
    assert.deepEqual([...initial], ['a'], '不应修改原始集合')

    const removed = toggleId(added, 'a')
    assert.deepEqual([...removed], ['b'])
  })

  it('isGroupAllSelected 空组返回 false，全覆盖才返回 true', () => {
    const selected = new Set(['a', 'b', 'x'])
    assert.equal(isGroupAllSelected(selected, []), false, '空组不能算全选')
    assert.equal(isGroupAllSelected(selected, ['a', 'b']), true)
    assert.equal(isGroupAllSelected(selected, ['a', 'b', 'c']), false)
  })

  it('toggleGroupIds 部分选中时先补全本组，全选后再点则仅取消本组', () => {
    const selected = new Set(['a', 'other'])
    const afterSelectAll = toggleGroupIds(selected, ['a', 'b', 'c'])
    assert.deepEqual([...afterSelectAll].sort(), ['a', 'b', 'c', 'other'])

    const afterUnselectGroup = toggleGroupIds(afterSelectAll, ['a', 'b', 'c'])
    assert.deepEqual([...afterUnselectGroup], ['other'], '取消本组时不能清掉其他分组的已选项')

    const afterEmpty = toggleGroupIds(selected, [])
    assert.deepEqual([...afterEmpty].sort(), ['a', 'other'])
  })

  it('pruneSelected 剔除已不存在的书签 id', () => {
    const selected = new Set(['a', 'gone', 'b'])
    const pruned = pruneSelected(selected, new Set(['a', 'b', 'c']))
    assert.deepEqual([...pruned], ['a', 'b'])
  })
})
