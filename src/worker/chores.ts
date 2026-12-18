// What the worker does on the clock: parse settings, remind of due days, and archive old done
// to-dos. Each is a pure function over the list; src/worker.ts runs them on timers and stores results.
import { titleOf } from '../core/todos.ts'
import type { Todo } from '../core/types.ts'

export interface Settings {
  /** Automatically tick a to-do when its bound Bot Item transitions to `done`. */
  autoTickOnItemDone: boolean
  /** Fallback workspace or Bot name to open when toggling from a full-page view with no workspace. */
  fallbackWorkspace: string
  /** Archive done to-dos after this many days; 0 never does. */
  archiveAfterDays: number
  /** Show a desktop notification when a to-do becomes due. */
  dueReminders: boolean
  /** A folder of Markdown notes to keep the lists in step with; empty keeps them on this machine. */
  vaultFolder: string
}

export const DEFAULT_SETTINGS: Settings = {
  autoTickOnItemDone: true,
  fallbackWorkspace: '',
  archiveAfterDays: 14,
  dueReminders: true,
  vaultFolder: ''
}

export function parseSettings(stored: Record<string, unknown>): Settings {
  const days = stored.archiveAfterDays
  return {
    autoTickOnItemDone: stored.autoTickOnItemDone !== false,
    fallbackWorkspace: typeof stored.fallbackWorkspace === 'string' ? stored.fallbackWorkspace.trim() : '',
    archiveAfterDays:
      typeof days === 'number' && Number.isFinite(days) && days >= 0 ? Math.floor(days) : DEFAULT_SETTINGS.archiveAfterDays,
    dueReminders: stored.dueReminders !== false,
    vaultFolder: typeof stored.vaultFolder === 'string' ? stored.vaultFolder.trim() : ''
  }
}

// --- due reminders -------------------------------------------------------------------------

export interface Reminder {
  title: string
  body: string
}

/** Which due day each to-do was last reminded of, by id. */
export type Reminded = Record<string, string>

/**
 * The reminder to show now, if any: for open to-dos that are due today or overdue and have not
 * been reminded of that due day yet. One notification covers them all. Also answers the record
 * to store, with entries of to-dos that no longer need one dropped.
 */
export function dueReminder(
  todos: readonly Todo[],
  reminded: Reminded,
  today: string
): { reminder: Reminder | null; reminded: Reminded } {
  const pending = todos.filter((todo) => !todo.done && todo.archivedAt === undefined && todo.due !== undefined && todo.due <= today)
  const fresh = pending.filter((todo) => reminded[todo.id] !== todo.due)
  const next: Reminded = {}
  for (const todo of pending) {
    next[todo.id] = todo.due as string
  }
  if (fresh.length === 0) {
    return { reminder: null, reminded: next }
  }
  const overdue = fresh.filter((todo) => (todo.due as string) < today).length
  const kind = overdue === fresh.length ? 'overdue' : overdue === 0 ? 'due today' : 'due'
  const reminder =
    fresh.length === 1
      ? { title: overdue === 1 ? 'To-do overdue' : 'To-do due today', body: titleOf(fresh[0]) }
      : {
          title: `${fresh.length} to-dos ${kind}`,
          body: fresh
            .slice(0, 4)
            .map((todo) => titleOf(todo))
            .join('\n')
        }
  return { reminder, reminded: next }
}

// --- archiving -----------------------------------------------------------------------------

const DAY_MS = 86_400_000

/** Archives to-dos done more than `days` ago. Answers the same array when nothing changes. */
export function autoArchive(todos: readonly Todo[], days: number, now: number): readonly Todo[] {
  if (days <= 0) {
    return todos
  }
  const cutoff = now - days * DAY_MS
  const due = (todo: Todo) =>
    todo.done && todo.archivedAt === undefined && todo.doneAt !== undefined && todo.doneAt <= cutoff
  return todos.some(due) ? todos.map((todo) => (due(todo) ? { ...todo, archivedAt: now } : todo)) : todos
}
