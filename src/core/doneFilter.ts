// Pure completion-time range math and human-readable formatting in local timezone.
import { dayOf } from './todos.ts'
import type { Todo } from './types.ts'

export const DONE_RANGES = ['any', 'today', 'yesterday', '7d', 'range'] as const
export type DoneRange = (typeof DONE_RANGES)[number]

export const DONE_RANGE_LABELS: Record<DoneRange, string> = {
  any: '全部',
  today: '今天',
  yesterday: '昨天',
  '7d': '近 7 天',
  range: '自定义'
}

export interface DoneFilter {
  mode: DoneRange
  /** Optional local start day (`YYYY-MM-DD`, inclusive) used when `mode === 'range'`. */
  from?: string
  /** Optional local end day (`YYYY-MM-DD`, inclusive) used when `mode === 'range'`. */
  to?: string
  /** Whether archived completed to-dos (`archivedAt !== undefined`) are included when filtering by completion time. */
  includeArchived: boolean
}

export interface DoneTimeBounds {
  /** Inclusive local ms epoch lower bound (`00:00:00.000`). */
  start?: number
  /** Inclusive local ms epoch upper bound (`23:59:59.999`). */
  end?: number
  /** Effective start day (`YYYY-MM-DD`) for custom range after normalization. */
  from?: string
  /** Effective end day (`YYYY-MM-DD`) for custom range after normalization. */
  to?: string
  /** True when user supplied `from > to` and bounds were normalized by swapping. */
  swapped: boolean
}

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/

function parseLocalDay(value: string | undefined): [number, number, number] | null {
  if (!value) {
    return null
  }
  const match = DAY_RE.exec(value.trim())
  if (!match) {
    return null
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const probe = new Date(year, month - 1, day)
  if (probe.getFullYear() !== year || probe.getMonth() !== month - 1 || probe.getDate() !== day) {
    return null
  }
  return [year, month - 1, day]
}

function localStartOfDay(year: number, monthIndex: number, day: number): number {
  return new Date(year, monthIndex, day, 0, 0, 0, 0).getTime()
}

function localEndOfDay(year: number, monthIndex: number, day: number): number {
  return new Date(year, monthIndex, day, 23, 59, 59, 999).getTime()
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** Computes inclusive local-timezone `[00:00:00.000, 23:59:59.999]` bounds for a completion-time filter. */
export function doneTimeBounds(filter: DoneFilter, now: number): DoneTimeBounds {
  if (filter.mode === 'any') {
    return { swapped: false }
  }
  const anchor = new Date(now)
  if (filter.mode === 'today') {
    return {
      start: localStartOfDay(anchor.getFullYear(), anchor.getMonth(), anchor.getDate()),
      end: localEndOfDay(anchor.getFullYear(), anchor.getMonth(), anchor.getDate()),
      swapped: false
    }
  }
  if (filter.mode === 'yesterday') {
    const prev = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - 1)
    return {
      start: localStartOfDay(prev.getFullYear(), prev.getMonth(), prev.getDate()),
      end: localEndOfDay(prev.getFullYear(), prev.getMonth(), prev.getDate()),
      swapped: false
    }
  }
  if (filter.mode === '7d') {
    const startDay = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - 6)
    return {
      start: localStartOfDay(startDay.getFullYear(), startDay.getMonth(), startDay.getDate()),
      end: localEndOfDay(anchor.getFullYear(), anchor.getMonth(), anchor.getDate()),
      swapped: false
    }
  }
  // Custom range (`mode === 'range'`).
  const rawFrom = filter.from?.trim() ?? ''
  const rawTo = filter.to?.trim() ?? ''
  const fromParts = parseLocalDay(rawFrom)
  const toParts = parseLocalDay(rawTo)
  if (fromParts && toParts) {
    if (rawFrom > rawTo) {
      return {
        start: localStartOfDay(toParts[0], toParts[1], toParts[2]),
        end: localEndOfDay(fromParts[0], fromParts[1], fromParts[2]),
        from: rawTo,
        to: rawFrom,
        swapped: true
      }
    }
    return {
      start: localStartOfDay(fromParts[0], fromParts[1], fromParts[2]),
      end: localEndOfDay(toParts[0], toParts[1], toParts[2]),
      from: rawFrom,
      to: rawTo,
      swapped: false
    }
  }
  if (fromParts) {
    return {
      start: localStartOfDay(fromParts[0], fromParts[1], fromParts[2]),
      from: rawFrom,
      swapped: false
    }
  }
  if (toParts) {
    return {
      end: localEndOfDay(toParts[0], toParts[1], toParts[2]),
      to: rawTo,
      swapped: false
    }
  }
  return { swapped: false }
}

/**
 * Whether `todo` matches the active completion-time filter.
 * - Under `any`, all tasks pass (including historical done tasks without `doneAt`).
 * - Under `today` / `yesterday` / `7d` / `range`, only completed tasks with a valid numeric `doneAt`
 *   inside the local calendar-day closed interval match; archived items are included only when `includeArchived` is true.
 */
export function matchesDoneFilter(todo: Todo, filter: DoneFilter, now: number): boolean {
  if (filter.mode === 'any') {
    return true
  }
  if (!todo.done) {
    return false
  }
  if (!filter.includeArchived && todo.archivedAt !== undefined) {
    return false
  }
  if (typeof todo.doneAt !== 'number' || !Number.isFinite(todo.doneAt)) {
    return false
  }
  const bounds = doneTimeBounds(filter, now)
  if (bounds.start !== undefined && todo.doneAt < bounds.start) {
    return false
  }
  if (bounds.end !== undefined && todo.doneAt > bounds.end) {
    return false
  }
  return true
}

/** Short local completion-time label for completed cards (e.g. `今天 10:15 完成`, `12-19 18:20 完成`). */
export function formatDoneAt(doneAt: number, now: number): string {
  const d = new Date(doneAt)
  const n = new Date(now)
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  if (dayOf(doneAt) === dayOf(now)) {
    return `今天 ${time} 完成`
  }
  if (d.getFullYear() === n.getFullYear()) {
    return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${time} 完成`
  }
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${time} 完成`
}

/** Full local completion-time tooltip (e.g. `完成于 2026-12-19 18:20`). */
export function formatDoneAtFull(doneAt: number): string {
  const d = new Date(doneAt)
  return `完成于 ${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** Concise human-readable description of the active completion-time filter for the status banner. */
export function doneFilterSummary(filter: DoneFilter, now: number): string {
  if (filter.mode === 'today') {
    return '今天'
  }
  if (filter.mode === 'yesterday') {
    return '昨天'
  }
  if (filter.mode === '7d') {
    return '近 7 天'
  }
  if (filter.mode === 'range') {
    const bounds = doneTimeBounds(filter, now)
    if (bounds.from && bounds.to) {
      return `${bounds.from} ~ ${bounds.to}`
    }
    if (bounds.from) {
      return `${bounds.from} 起`
    }
    if (bounds.to) {
      return `截至 ${bounds.to}`
    }
    return '自定义时间段'
  }
  return '全部'
}
