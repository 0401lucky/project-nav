import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, describe, it } from 'node:test'
import { createDb, DEFAULT_GROUP_ICON, DEFAULT_GROUP_NAME } from '../db.ts'
import { SORT_STEP } from '../lib/order.ts'
import { readSettings } from '../lib/settings-store.ts'
import { queryAll } from '../lib/query.ts'
import { listBookmarks } from '../lib/repo.ts'
import type { GroupRow } from '../types.ts'

describe('数据库首次启动', () => {
  it('建出默认分组与默认设置', () => {
    const db = createDb(':memory:')

    const groups = queryAll<GroupRow>(db, 'SELECT * FROM groups')
    assert.equal(groups.length, 1)
    assert.equal(groups[0]!.name, DEFAULT_GROUP_NAME)
    assert.equal(groups[0]!.icon, DEFAULT_GROUP_ICON)
    assert.equal(groups[0]!.sort_order, SORT_STEP)

    const settings = readSettings(db)
    assert.equal(settings.wallpaper, '')
    assert.equal(settings.accent, '#e8c87a')
    assert.equal(settings.searchEngine.name, 'Google')
    assert.match(settings.searchEngine.template, /%s/)
    assert.match(settings.bookmarkletToken, /^[0-9a-f]{64}$/)
  })

  it('外键级联打开，删除分组会带走书签', () => {
    const db = createDb(':memory:')
    const groupId = queryAll<GroupRow>(db, 'SELECT * FROM groups')[0]!.id
    const now = Date.now()
    db.prepare(
      `INSERT INTO bookmarks (id, group_id, title, url, description, has_icon, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, 0, ?, ?, ?)`,
    ).run('bm1', groupId, '示例', 'https://example.com', SORT_STEP, now, now)

    db.prepare('DELETE FROM groups WHERE id = ?').run(groupId)

    assert.equal(queryAll(db, 'SELECT * FROM bookmarks').length, 0)
  })
})

describe('数据库重开', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nav-db-'))
  after(() => rmSync(dir, { recursive: true, force: true }))

  it('已有库不会被重新播种，设置与数据都保留', () => {
    const file = join(dir, 'nav.sqlite')

    const first = createDb(file)
    const token = readSettings(first).bookmarkletToken
    const groupId = queryAll<GroupRow>(first, 'SELECT * FROM groups')[0]!.id
    first.close()

    const second = createDb(file)
    assert.equal(readSettings(second).bookmarkletToken, token)
    assert.equal(queryAll<GroupRow>(second, 'SELECT * FROM groups').length, 1)
    assert.equal(queryAll<GroupRow>(second, 'SELECT * FROM groups')[0]!.id, groupId)
    second.close()
  })

  it('老库升级无损补齐 visit_count / last_visited_at / pinned 默认值', () => {
    const file = join(dir, 'legacy.sqlite')
    const legacy = new DatabaseSync(file)
    legacy.exec(`
      CREATE TABLE groups (
        id          TEXT PRIMARY KEY,
        name        TEXT NOT NULL,
        icon        TEXT,
        sort_order  INTEGER NOT NULL,
        created_at  INTEGER NOT NULL
      );
      CREATE TABLE bookmarks (
        id          TEXT PRIMARY KEY,
        group_id    TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        title       TEXT NOT NULL,
        url         TEXT NOT NULL,
        description TEXT,
        has_icon    INTEGER NOT NULL DEFAULT 0,
        sort_order  INTEGER NOT NULL,
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL
      );
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE wallpapers (
        id          TEXT PRIMARY KEY,
        builtin     INTEGER NOT NULL DEFAULT 0,
        orientation TEXT NOT NULL,
        pair_id     TEXT,
        created_at  INTEGER NOT NULL
      );
      CREATE TABLE login_attempts (ip TEXT PRIMARY KEY, fails INTEGER NOT NULL, locked_until INTEGER);
    `)
    const now = Date.now()
    legacy
      .prepare('INSERT INTO groups (id, name, icon, sort_order, created_at) VALUES (?, ?, ?, ?, ?)')
      .run('g1', '旧分组', null, SORT_STEP, now)
    legacy
      .prepare(
        `INSERT INTO bookmarks (id, group_id, title, url, description, has_icon, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, 0, ?, ?, ?)`,
      )
      .run('b1', 'g1', '旧书签', 'https://example.com', SORT_STEP, now, now)
    legacy.close()

    const upgraded = createDb(file)
    const [bookmark] = listBookmarks(upgraded)
    assert.ok(bookmark !== undefined)
    assert.equal(bookmark.id, 'b1')
    assert.equal(bookmark.visitCount, 0)
    assert.equal(bookmark.lastVisitedAt, null)
    assert.equal(bookmark.pinned, false)
    upgraded.close()
  })
})
