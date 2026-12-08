import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  compareFrequent,
  parseFrequentCollapsed,
  pickFrequentBookmarks,
  sortByFrequent,
} from './frequent.ts'
import type { Bookmark } from '../types.ts'

function bookmark(over: Partial<Bookmark> & { id: string }): Bookmark {
  return {
    groupId: 'g1',
    title: over.id,
    url: `https://${over.id}.example.com`,
    description: null,
    hasIcon: false,
    sortOrder: 1024,
    updatedAt: 1,
    visitCount: 0,
    lastVisitedAt: null,
    pinned: false,
    ...over,
  }
}

describe('compareFrequent', () => {
  it('手动置顶永远排在未置顶之前，即使未置顶访问次数更高', () => {
    const pinnedCold = bookmark({ id: 'p', pinned: true, visitCount: 0 })
    const hotUnpinned = bookmark({ id: 'h', pinned: false, visitCount: 99, lastVisitedAt: 9999 })
    assert.ok(compareFrequent(pinnedCold, hotUnpinned) < 0)
    assert.ok(compareFrequent(hotUnpinned, pinnedCold) > 0)
  })

  it('同置顶状态下按 visitCount 降序，再按 lastVisitedAt 降序', () => {
    const moreVisits = bookmark({ id: 'a', visitCount: 5, lastVisitedAt: 100 })
    const fewerVisits = bookmark({ id: 'b', visitCount: 3, lastVisitedAt: 500 })
    assert.ok(compareFrequent(moreVisits, fewerVisits) < 0)

    const recent = bookmark({ id: 'c', visitCount: 5, lastVisitedAt: 200 })
    assert.ok(compareFrequent(recent, moreVisits) < 0)

    const same = bookmark({ id: 'd', visitCount: 5, lastVisitedAt: 200 })
    assert.equal(compareFrequent(recent, same), 0)
  })
})

describe('pickFrequentBookmarks', () => {
  it('无置顶且无访问记录时返回空数组', () => {
    const list = [bookmark({ id: 'a' }), bookmark({ id: 'b' })]
    assert.deepEqual(pickFrequentBookmarks(list), [])
  })

  it('置顶优先、随后高频补足，默认截断前 8 条', () => {
    const list: Bookmark[] = [
      bookmark({ id: 'cold' }),
      bookmark({ id: 'v1', visitCount: 1, lastVisitedAt: 10 }),
      bookmark({ id: 'v2', visitCount: 2, lastVisitedAt: 20 }),
      bookmark({ id: 'v3', visitCount: 3, lastVisitedAt: 30 }),
      bookmark({ id: 'v4', visitCount: 4, lastVisitedAt: 40 }),
      bookmark({ id: 'v5', visitCount: 5, lastVisitedAt: 50 }),
      bookmark({ id: 'v6', visitCount: 6, lastVisitedAt: 60 }),
      bookmark({ id: 'v7', visitCount: 7, lastVisitedAt: 70 }),
      bookmark({ id: 'p1', pinned: true, visitCount: 0 }),
      bookmark({ id: 'p2', pinned: true, visitCount: 3, lastVisitedAt: 100 }),
    ]

    assert.deepEqual(
      pickFrequentBookmarks(list).map((item) => item.id),
      ['p2', 'p1', 'v7', 'v6', 'v5', 'v4', 'v3', 'v2'],
    )
    assert.deepEqual(
      pickFrequentBookmarks(list, 3).map((item) => item.id),
      ['p2', 'p1', 'v7'],
    )
    assert.deepEqual(pickFrequentBookmarks(list, 0), [])
  })

  it('不修改传入数组', () => {
    const list = [
      bookmark({ id: 'low', visitCount: 1 }),
      bookmark({ id: 'high', visitCount: 9 }),
    ]
    pickFrequentBookmarks(list)
    assert.deepEqual(list.map((item) => item.id), ['low', 'high'])
  })
})

describe('sortByFrequent', () => {
  it('按常用度重排，平局保持原顺序且不修改入参', () => {
    const list = [
      bookmark({ id: 'first-cold' }),
      bookmark({ id: 'second-cold' }),
      bookmark({ id: 'visited', visitCount: 2, lastVisitedAt: 10 }),
      bookmark({ id: 'pinned', pinned: true, visitCount: 0 }),
    ]
    assert.deepEqual(
      sortByFrequent(list).map((item) => item.id),
      ['pinned', 'visited', 'first-cold', 'second-cold'],
    )
    assert.deepEqual(
      list.map((item) => item.id),
      ['first-cold', 'second-cold', 'visited', 'pinned'],
    )
  })
})

describe('parseFrequentCollapsed', () => {
  it('仅显式 1 或 true 视为收起，其余与坏值默认展开', () => {
    assert.equal(parseFrequentCollapsed('1'), true)
    assert.equal(parseFrequentCollapsed('true'), true)
    for (const raw of [null, '', '0', 'false', 'yes', '{}', 'invalid']) {
      assert.equal(parseFrequentCollapsed(raw), false, `raw=${String(raw)} 应回落为展开`)
    }
  })
})
