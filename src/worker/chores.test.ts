import { assert, test } from 'orca/testing'
import type { Todo } from '../core/types.ts'
import { autoArchive, DEFAULT_SETTINGS, dueReminder, parseSettings } from './chores.ts'

const TODAY = '2026-03-04'
const DAY = 86_400_000
const todo = (id: string, extra: Partial<Todo> = {}): Todo => ({ id, text: `Task ${id}`, done: false, createdAt: 0, ...extra })

test('settings fall back to their defaults and exclude removed vaultFolder', () => {
  assert.deepEqual(parseSettings({}), DEFAULT_SETTINGS)
  assert.equal(DEFAULT_SETTINGS.autoTickOnItemDone, true)
  assert.equal(DEFAULT_SETTINGS.fallbackWorkspace, '')
  assert.equal('vaultFolder' in DEFAULT_SETTINGS, false)
  assert.deepEqual(
    parseSettings({
      autoTickOnItemDone: false,
      fallbackWorkspace: '  Shirley  ',
      archiveAfterDays: 3.9,
      dueReminders: false,
      vaultFolder: ' D:\\Vault\\Todo '
    }),
    {
      autoTickOnItemDone: false,
      fallbackWorkspace: 'Shirley',
      archiveAfterDays: 3,
      dueReminders: false
    }
  )
  assert.equal(parseSettings({ archiveAfterDays: -1 }).archiveAfterDays, 14)
})

test('reminds once for each due day, in one notification', () => {
  const list = [
    todo('a', { due: TODAY }),
    todo('b', { due: '2026-03-01' }),
    todo('c', { due: '2026-03-09' }),
    todo('d', { due: TODAY, done: true }),
    todo('e', { due: TODAY, archivedAt: 1 })
  ]
  const first = dueReminder(list, {}, TODAY)
  assert.deepEqual(first.reminder, { title: '2 to-dos due', body: 'Task a\nTask b' })
  assert.deepEqual(first.reminded, { a: TODAY, b: '2026-03-01' })
  // Told once: nothing more until a due day changes.
  assert.equal(dueReminder(list, first.reminded, TODAY).reminder, null)
  const moved = dueReminder([todo('a', { due: '2026-03-03' })], first.reminded, TODAY)
  assert.deepEqual(moved.reminder, { title: 'To-do overdue', body: 'Task a' })
  assert.deepEqual(dueReminder([todo('a', { due: TODAY })], {}, TODAY).reminder, { title: 'To-do due today', body: 'Task a' })
  // A finished to-do drops out of the record.
  assert.deepEqual(dueReminder([todo('a', { due: TODAY, done: true })], first.reminded, TODAY).reminded, {})
})

test('archives to-dos done long enough ago', () => {
  const now = 100 * DAY
  const list = [
    todo('old', { done: true, doneAt: now - 15 * DAY }),
    todo('recent', { done: true, doneAt: now - 2 * DAY }),
    todo('open'),
    todo('undated', { done: true })
  ]
  const archived = autoArchive(list, 14, now)
  assert.deepEqual(archived.map((t) => t.archivedAt), [now, undefined, undefined, undefined])
  assert.equal(autoArchive(list, 0, now), list)
  assert.equal(autoArchive(archived, 14, now), archived)
})
