// Pure store.json schema, boundary validation, and category helpers shared by worker, panel, and CLI.
import { parseRefState, withRefs, type RefState } from './refs.ts'
import { listOf, parseTodos } from './todos.ts'
import { DEFAULT_LIST, type Todo, type TodoList } from './types.ts'

export const STORE_SCHEMA_VERSION = 1 as const
export const DEFAULT_TITLE = 'Focus Todo'
export const MAX_TITLE_LENGTH = 40

/** A category title as stored: trimmed, within the limit, and never empty. */
export function cleanTitle(typed: string, fallback: string = DEFAULT_TITLE): string {
  return typed.trim().replace(/\s+/g, ' ').slice(0, MAX_TITLE_LENGTH).trim() || fallback
}

/** Parses categories from storage or store.json: always non-empty and always includes `DEFAULT_LIST`. */
export function parseLists(raw: Record<string, unknown>): TodoList[] {
  const lists: TodoList[] = []
  for (const item of Array.isArray(raw.lists) ? raw.lists : []) {
    const { id, title, project } = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    if (typeof id === 'string' && id && !lists.some((list) => list.id === id)) {
      lists.push({
        id,
        title: cleanTitle(typeof title === 'string' ? title : ''),
        ...(typeof project === 'string' ? { project: project.trim() } : {})
      })
    }
  }
  if (!lists.some((list) => list.id === DEFAULT_LIST)) {
    lists.unshift({ id: DEFAULT_LIST, title: cleanTitle(typeof raw.title === 'string' ? raw.title : '') })
  }
  return lists
}

/** Finds an existing category by id or title (case-insensitive). */
export function findCategory(lists: readonly TodoList[], query: string): TodoList | undefined {
  const needle = query.trim().toLowerCase()
  if (!needle) {
    return undefined
  }
  return lists.find((list) => list.id.toLowerCase() === needle || list.title.toLowerCase() === needle)
}

/** Moves any to-do whose category no longer exists back to the default category. */
export function reassignMissingLists(todos: readonly Todo[], lists: readonly TodoList[]): Todo[] {
  const valid = new Set(lists.map((list) => list.id))
  let changed = false
  const next = todos.map((todo) => {
    if (todo.list === undefined) {
      return todo
    }
    if (todo.list === DEFAULT_LIST || !valid.has(todo.list)) {
      changed = true
      const { list: _list, ...rest } = todo
      return rest
    }
    return todo
  })
  return changed ? next : [...todos]
}

export interface FocusTodoStore {
  schemaVersion: typeof STORE_SCHEMA_VERSION
  lists: TodoList[]
  todos: Todo[]
  refs: RefState
}

export function emptyStore(): FocusTodoStore {
  return {
    schemaVersion: STORE_SCHEMA_VERSION,
    lists: [{ id: DEFAULT_LIST, title: DEFAULT_TITLE }],
    todos: [],
    refs: { prefixes: {}, next: {} }
  }
}

/** Single boundary validator for reading store.json from disk. */
export function parseStore(value: unknown): FocusTodoStore {
  const raw = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>
  const lists = parseLists(raw)
  const todos = reassignMissingLists(parseTodos(raw.todos), lists)
  const refs = parseRefState(raw.refs)
  return {
    schemaVersion: STORE_SCHEMA_VERSION,
    lists,
    todos,
    refs
  }
}

/** Normalizes lists, orphan categories, and short refs before persisting store.json. */
export function normalizeStore(store: FocusTodoStore): FocusTodoStore {
  const lists = parseLists({ lists: store.lists })
  const reassigned = reassignMissingLists(parseTodos(store.todos), lists)
  const given = withRefs(reassigned, store.refs)
  return {
    schemaVersion: STORE_SCHEMA_VERSION,
    lists,
    // Re-run parseTodos so key ordering matches parseStore identically (stable storeSignature).
    todos: parseTodos(given.todos),
    refs: given.state
  }
}

/** Canonical JSON signature for watcher deduplication. */
export function storeSignature(store: FocusTodoStore): string {
  return JSON.stringify(store)
}

/** Category summary counts for CLI and UI. */
export function categoryStats(
  todos: readonly Todo[],
  lists: readonly TodoList[]
): { id: string; title: string; totalCount: number; openCount: number; isDefault: boolean }[] {
  const live = todos.filter((todo) => todo.archivedAt === undefined)
  return lists.map((list) => {
    let totalCount = 0
    let openCount = 0
    for (const todo of live) {
      if (listOf(todo) === list.id) {
        totalCount++
        if (!todo.done) {
          openCount++
        }
      }
    }
    return {
      id: list.id,
      title: list.title,
      totalCount,
      openCount,
      isDefault: list.id === DEFAULT_LIST
    }
  })
}
