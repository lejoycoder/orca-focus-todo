import { assert, test } from 'orca/testing'
import type { Todo } from './types.ts'
import {
  DONE_RANGE_LABELS,
  DONE_RANGES,
  doneFilterSummary,
  doneTimeBounds,
  formatDoneAt,
  formatDoneAtFull,
  matchesDoneFilter,
  type DoneFilter
} from './doneFilter.ts'

const localMs = (year: number, month: number, day: number, hour = 0, minute = 0, second = 0, ms = 0) =>
  new Date(year, month - 1, day, hour, minute, second, ms).getTime()

const NOW = localMs(2026, 12, 20, 10, 23, 56, 0)

const todo = (id: string, extra: Partial<Todo> = {}): Todo => ({
  id,
  text: `Task ${id}`,
  done: true,
  createdAt: localMs(2026, 12, 1, 9, 0),
  ...extra
})

test('doneTimeBounds computes exact local calendar-day [00:00:00.000, 23:59:59.999] bounds for today, yesterday, 7d, and range', () => {
  assert.deepEqual(DONE_RANGES, ['any', 'today', 'yesterday', '7d', 'range'])
  assert.equal(DONE_RANGE_LABELS.today, '今天')
  assert.equal(DONE_RANGE_LABELS['7d'], '近 7 天')

  assert.deepEqual(doneTimeBounds({ mode: 'any', includeArchived: true }, NOW), { swapped: false })

  assert.deepEqual(doneTimeBounds({ mode: 'today', includeArchived: true }, NOW), {
    start: localMs(2026, 12, 20, 0, 0, 0, 0),
    end: localMs(2026, 12, 20, 23, 59, 59, 999),
    swapped: false
  })

  assert.deepEqual(doneTimeBounds({ mode: 'yesterday', includeArchived: true }, NOW), {
    start: localMs(2026, 12, 19, 0, 0, 0, 0),
    end: localMs(2026, 12, 19, 23, 59, 59, 999),
    swapped: false
  })

  // 7d includes today = 7 calendar days: Dec 14..Dec 20 inclusive.
  assert.deepEqual(doneTimeBounds({ mode: '7d', includeArchived: true }, NOW), {
    start: localMs(2026, 12, 14, 0, 0, 0, 0),
    end: localMs(2026, 12, 20, 23, 59, 59, 999),
    swapped: false
  })

  // Month/year rollover for yesterday and 7d.
  const jan1 = localMs(2026, 1, 1, 8, 0, 0, 0)
  assert.deepEqual(doneTimeBounds({ mode: 'yesterday', includeArchived: true }, jan1), {
    start: localMs(2025, 12, 31, 0, 0, 0, 0),
    end: localMs(2025, 12, 31, 23, 59, 59, 999),
    swapped: false
  })
  assert.deepEqual(doneTimeBounds({ mode: '7d', includeArchived: true }, jan1), {
    start: localMs(2025, 12, 26, 0, 0, 0, 0),
    end: localMs(2026, 1, 1, 23, 59, 59, 999),
    swapped: false
  })

  // Custom range: both bounds, start-only, end-only, reversed (from > to), invalid dates.
  assert.deepEqual(doneTimeBounds({ mode: 'range', from: '2026-12-10', to: '2026-12-15', includeArchived: true }, NOW), {
    start: localMs(2026, 12, 10, 0, 0, 0, 0),
    end: localMs(2026, 12, 15, 23, 59, 59, 999),
    from: '2026-12-10',
    to: '2026-12-15',
    swapped: false
  })
  assert.deepEqual(doneTimeBounds({ mode: 'range', from: '2026-12-10', includeArchived: true }, NOW), {
    start: localMs(2026, 12, 10, 0, 0, 0, 0),
    from: '2026-12-10',
    swapped: false
  })
  assert.deepEqual(doneTimeBounds({ mode: 'range', to: '2026-12-15', includeArchived: true }, NOW), {
    end: localMs(2026, 12, 15, 23, 59, 59, 999),
    to: '2026-12-15',
    swapped: false
  })
  // Reversed from > to normalizes cleanly without throwing.
  assert.deepEqual(doneTimeBounds({ mode: 'range', from: '2026-12-20', to: '2026-12-14', includeArchived: true }, NOW), {
    start: localMs(2026, 12, 14, 0, 0, 0, 0),
    end: localMs(2026, 12, 20, 23, 59, 59, 999),
    from: '2026-12-14',
    to: '2026-12-20',
    swapped: true
  })
  // Invalid calendar date (Feb 30) is safely ignored.
  assert.deepEqual(doneTimeBounds({ mode: 'range', from: '2026-02-30', to: '2026-12-15', includeArchived: true }, NOW), {
    end: localMs(2026, 12, 15, 23, 59, 59, 999),
    to: '2026-12-15',
    swapped: false
  })
})

test('matchesDoneFilter respects local midnight boundaries, excludes missing doneAt when active, and honours includeArchived', () => {
  const startOfToday = todo('t-start', { doneAt: localMs(2026, 12, 20, 0, 0, 0, 0) })
  const endOfToday = todo('t-end', { doneAt: localMs(2026, 12, 20, 23, 59, 59, 999) })
  const endOfYesterday = todo('y-end', { doneAt: localMs(2026, 12, 19, 23, 59, 59, 999) })
  const startOfYesterday = todo('y-start', { doneAt: localMs(2026, 12, 19, 0, 0, 0, 0) })
  const day7Start = todo('d7-start', { doneAt: localMs(2026, 12, 14, 0, 0, 0, 0) })
  const day8End = todo('d8-end', { doneAt: localMs(2026, 12, 13, 23, 59, 59, 999) })
  const tomorrowStart = todo('tom', { doneAt: localMs(2026, 12, 21, 0, 0, 0, 0) })
  const legacyNoDoneAt = todo('no-done-at', { done: true })
  const openTask = todo('open', { done: false, doneAt: undefined })
  const archivedToday = todo('arch-today', { doneAt: localMs(2026, 12, 20, 9, 0), archivedAt: localMs(2026, 12, 20, 9, 30) })

  const check = (item: Todo, filter: DoneFilter) => matchesDoneFilter(item, filter, NOW)

  // Mode 'any' keeps everything (including legacy done items without doneAt).
  assert.equal(check(legacyNoDoneAt, { mode: 'any', includeArchived: true }), true)
  assert.equal(check(openTask, { mode: 'any', includeArchived: true }), true)

  // Mode 'today'
  const todayFilter: DoneFilter = { mode: 'today', includeArchived: true }
  assert.equal(check(startOfToday, todayFilter), true)
  assert.equal(check(endOfToday, todayFilter), true)
  assert.equal(check(endOfYesterday, todayFilter), false)
  assert.equal(check(tomorrowStart, todayFilter), false)
  assert.equal(check(legacyNoDoneAt, todayFilter), false)
  assert.equal(check(openTask, todayFilter), false)
  assert.equal(check(archivedToday, todayFilter), true)
  assert.equal(check(archivedToday, { mode: 'today', includeArchived: false }), false)

  // Mode 'yesterday'
  const yFilter: DoneFilter = { mode: 'yesterday', includeArchived: true }
  assert.equal(check(startOfYesterday, yFilter), true)
  assert.equal(check(endOfYesterday, yFilter), true)
  assert.equal(check(startOfToday, yFilter), false)
  assert.equal(check(day7Start, yFilter), false)

  // Mode '7d'
  const weekFilter: DoneFilter = { mode: '7d', includeArchived: true }
  assert.equal(check(endOfToday, weekFilter), true)
  assert.equal(check(day7Start, weekFilter), true)
  assert.equal(check(day8End, weekFilter), false)
  assert.equal(check(tomorrowStart, weekFilter), false)

  // Mode 'range' single-sided and empty
  assert.equal(check(day7Start, { mode: 'range', from: '2026-12-14', includeArchived: true }), true)
  assert.equal(check(day8End, { mode: 'range', from: '2026-12-14', includeArchived: true }), false)
  assert.equal(check(day8End, { mode: 'range', to: '2026-12-13', includeArchived: true }), true)
  assert.equal(check(day7Start, { mode: 'range', to: '2026-12-13', includeArchived: true }), false)
  // Empty custom range still requires done + doneAt (never matches open or missing doneAt).
  assert.equal(check(day8End, { mode: 'range', includeArchived: true }), true)
  assert.equal(check(legacyNoDoneAt, { mode: 'range', includeArchived: true }), false)
  assert.equal(check(openTask, { mode: 'range', includeArchived: true }), false)
})

test('formatDoneAt, formatDoneAtFull, and doneFilterSummary format human-readable local dates and labels', () => {
  assert.equal(formatDoneAt(localMs(2026, 12, 20, 10, 15), NOW), '今天 10:15 完成')
  assert.equal(formatDoneAt(localMs(2026, 12, 20, 0, 5), NOW), '今天 00:05 完成')
  assert.equal(formatDoneAt(localMs(2026, 12, 19, 18, 20), NOW), '12-19 18:20 完成')
  assert.equal(formatDoneAt(localMs(2025, 11, 8, 9, 4), NOW), '2025-11-08 09:04 完成')
  assert.equal(formatDoneAtFull(localMs(2026, 12, 19, 18, 20)), '完成于 2026-12-19 18:20')

  assert.equal(doneFilterSummary({ mode: 'today', includeArchived: true }, NOW), '今天')
  assert.equal(doneFilterSummary({ mode: 'yesterday', includeArchived: true }, NOW), '昨天')
  assert.equal(doneFilterSummary({ mode: '7d', includeArchived: true }, NOW), '近 7 天')
  assert.equal(doneFilterSummary({ mode: 'range', from: '2026-12-14', to: '2026-12-20', includeArchived: true }, NOW), '2026-12-14 ~ 2026-12-20')
  assert.equal(doneFilterSummary({ mode: 'range', from: '2026-12-20', to: '2026-12-14', includeArchived: true }, NOW), '2026-12-14 ~ 2026-12-20')
  assert.equal(doneFilterSummary({ mode: 'range', from: '2026-12-14', includeArchived: true }, NOW), '2026-12-14 起')
  assert.equal(doneFilterSummary({ mode: 'range', to: '2026-12-20', includeArchived: true }, NOW), '截至 2026-12-20')
  assert.equal(doneFilterSummary({ mode: 'range', includeArchived: true }, NOW), '自定义时间段')
})
