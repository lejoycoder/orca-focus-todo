// What the panel knows and the pure rules over it: which tasks show, in what order, what a
// form stands for, and how Bot Items are filtered and bound. No DOM and no Orca here, so every
// rule is unit-tested in Node.
import { parseProjectColors, type ProjectColors } from '../core/projectColors.ts'
import { cleanTitle, DEFAULT_TITLE, MAX_TITLE_LENGTH, parseLists } from '../core/store.ts'
import {
  cleanTags,
  daysBetween,
  listOf,
  needsYou,
  parseBotItem,
  priorityOf,
  projectsOf,
  sortByPriority,
  tagsOf,
  withDone
} from '../core/todos.ts'
import { DEFAULT_LIST, PRIORITIES, type BotItemBinding, type Priority, type Todo, type TodoList } from '../core/types.ts'
import type { OrcaProject, OrcaWorkspace, WorkspaceRef } from '../protocol.ts'
import type { BotItemInfo, LocalBot } from '../worker/botItems.ts'

export { cleanTitle, DEFAULT_TITLE, MAX_TITLE_LENGTH, type TodoList }

/** `archived` lists what was put away: out of the other three, still searchable here. */
export type View = 'open' | 'done' | 'all' | 'archived'
export const VIEWS: readonly View[] = ['open', 'done', 'all', 'archived']

/** `manual` is the order the person dragged the tasks into: the order they are stored in. */
export type Sort = 'manual' | 'priority' | 'due' | 'newest' | 'oldest'
export const SORTS: readonly Sort[] = ['manual', 'priority', 'due', 'newest', 'oldest']
export const SORT_LABELS: Record<Sort, string> = {
  manual: 'Manual',
  priority: 'Priority',
  due: 'Due date',
  newest: 'Newest',
  oldest: 'Oldest'
}

/** The filter's name for tasks without a project. */
export const NO_PROJECT = ''

/** The name of the view of every list's to-dos. It is not a list: nothing is stored in it. */
export const ALL_LISTS_TITLE = '全部'

/** Which due days are listed. `week` is today and the seven days after it, overdue included. */
export type DueFilter = 'any' | 'overdue' | 'today' | 'week' | 'none'
export const DUE_FILTERS: readonly DueFilter[] = ['any', 'overdue', 'today', 'week', 'none']
export const DUE_FILTER_LABELS: Record<DueFilter, string> = {
  any: 'Any time',
  overdue: 'Overdue',
  today: 'Due today',
  week: 'Due within a week',
  none: 'No due date'
}

/** What the person chose and expects to find again after a restart. */
export interface Prefs {
  /** Every list, in the order they were made. Never empty. */
  lists: TodoList[]
  /** The list being shown. */
  list: string
  view: View
  sort: Sort
  /** Projects ticked off in the filter. Hidden ones are stored, so a new project shows by default. */
  hiddenProjects: string[]
  hiddenPriorities: Priority[]
  /** Tags to show: a to-do with any of them is listed. Empty means no tag filter. */
  tags: string[]
  due: DueFilter
  /** Each project's color, given as it first gets to-dos (see core/projectColors.ts). */
  projectColors: ProjectColors
  /** Category ids collapsed in the `全部` grouped overview. */
  collapsedLists: string[]
}

export const DEFAULT_PREFS: Prefs = {
  lists: [{ id: DEFAULT_LIST, title: DEFAULT_TITLE }],
  list: DEFAULT_LIST,
  view: 'open',
  sort: 'priority',
  hiddenProjects: [],
  hiddenPriorities: [],
  tags: [],
  due: 'any',
  projectColors: {},
  collapsedLists: []
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

/** What storage holds, as preferences: anything malformed falls back to its default. */
export function parsePrefs(stored: unknown): Prefs {
  const raw = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>
  const lists = parseLists(raw)
  return {
    lists,
    list: lists.some((list) => list.id === raw.list) ? (raw.list as string) : lists[0].id,
    view: VIEWS.includes(raw.view as View) ? (raw.view as View) : DEFAULT_PREFS.view,
    sort: SORTS.includes(raw.sort as Sort) ? (raw.sort as Sort) : DEFAULT_PREFS.sort,
    hiddenProjects: strings(raw.hiddenProjects),
    hiddenPriorities: strings(raw.hiddenPriorities).filter((p): p is Priority =>
      (PRIORITIES as readonly string[]).includes(p)
    ),
    tags: strings(raw.tags),
    due: DUE_FILTERS.includes(raw.due as DueFilter) ? (raw.due as DueFilter) : DEFAULT_PREFS.due,
    projectColors: parseProjectColors(raw.projectColors),
    collapsedLists: strings(raw.collapsedLists)
  }
}

export function currentList(prefs: Prefs): TodoList {
  return prefs.lists.find((list) => list.id === prefs.list) ?? prefs.lists[0]
}

export function addList(prefs: Prefs, id: string, title: string): Prefs {
  return { ...prefs, lists: [...prefs.lists, { id, title: cleanTitle(title, 'New list') }], list: id }
}

export function renameList(prefs: Prefs, id: string, title: string): Prefs {
  return {
    ...prefs,
    lists: prefs.lists.map((list) => (list.id === id ? { ...list, title: cleanTitle(title, list.title) } : list))
  }
}

/** Sets the project new to-dos in a list start with: a name, NO_PROJECT for none, or null to guess. */
export function setListProject(prefs: Prefs, id: string, project: string | null): Prefs {
  return {
    ...prefs,
    lists: prefs.lists.map((list) => {
      if (list.id !== id) {
        return list
      }
      const { project: _project, ...rest } = list
      return project === null ? rest : { ...rest, project: project.trim() }
    })
  }
}

function looseName(name: string): string {
  return name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
}

export function guessListProject(list: TodoList, choices: readonly string[]): string | undefined {
  const exact = choices.find((name) => name.toLowerCase() === list.title.toLowerCase())
  const loose = looseName(list.title)
  return exact ?? (loose ? choices.find((name) => looseName(name) === loose) : undefined)
}

export function listProject(list: TodoList, choices: readonly string[]): string | undefined {
  if (list.project !== undefined) {
    return list.project || undefined
  }
  return guessListProject(list, choices)
}

export function removeList(prefs: Prefs, id: string): Prefs {
  if (id === DEFAULT_LIST || !prefs.lists.some((list) => list.id === id)) {
    return prefs
  }
  const lists = prefs.lists.filter((list) => list.id !== id)
  return {
    ...prefs,
    lists,
    list: prefs.list === id ? lists[0].id : prefs.list,
    collapsedLists: prefs.collapsedLists.filter((item) => item !== id)
  }
}

/** Safely reassigns all tasks of a deleted category back to the default category. */
export function removeListFallback(todos: readonly Todo[], id: string): Todo[] {
  if (id === DEFAULT_LIST) {
    return [...todos]
  }
  return todos.map((todo) => {
    if (todo.list !== id) {
      return todo
    }
    const { list: _list, ...rest } = todo
    return rest
  })
}

/** Moves a task to a target category if it exists and differs from the task's current category. */
export function moveTodoToCategory(
  todos: readonly Todo[],
  lists: readonly TodoList[],
  id: string,
  targetListId: string
): readonly Todo[] {
  if (!lists.some((list) => list.id === targetListId)) {
    return todos
  }
  const target = todos.find((todo) => todo.id === id)
  if (!target || listOf(target) === targetListId) {
    return todos
  }
  return setList(todos, id, targetListId)
}

/** The fields of a task while it is being written or edited. */
export interface TaskForm {
  /** The task being edited; absent while writing a new one. */
  id?: string
  text: string
  /** A project name, or NO_PROJECT. Ignored while `custom` is on. */
  project: string
  /** Whether the project is a name typed by hand (`customProject`). */
  custom: boolean
  customProject: string
  /** Whether the project was chosen by hand: then switching lists keeps it. */
  picked: boolean
  priority: Priority
  /** Tags as typed: separated by commas or spaces, with or without `#`. */
  tags: string
  /** `YYYY-MM-DD`, or empty for no due day. */
  due: string
  /** Optional category id chosen inside the New / Edit form. */
  list?: string
  /** Optional bound Orca Bot Item. */
  botItem?: BotItemBinding
  preview: boolean
}

export const EMPTY_FORM: TaskForm = {
  text: '',
  project: NO_PROJECT,
  custom: false,
  customProject: '',
  picked: false,
  priority: 'none',
  tags: '',
  due: '',
  preview: false
}

export function withListProject(form: TaskForm, list: TodoList, choices: readonly string[]): TaskForm {
  const project = listProject(list, choices)
  if (form.picked || project === undefined || (!form.custom && form.project === project)) {
    return form
  }
  return { ...form, custom: false, project }
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

export function parseDraft(stored: unknown): TaskForm {
  const raw = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>
  const botItem = parseBotItem(raw.botItem)
  return {
    text: typeof raw.text === 'string' ? raw.text : '',
    project: typeof raw.project === 'string' ? raw.project : NO_PROJECT,
    custom: raw.custom === true,
    customProject: typeof raw.customProject === 'string' ? raw.customProject : '',
    picked: raw.picked === true,
    priority: (PRIORITIES as readonly string[]).includes(raw.priority as string)
      ? (raw.priority as Priority)
      : 'none',
    tags: typeof raw.tags === 'string' ? raw.tags : '',
    due: typeof raw.due === 'string' && DAY.test(raw.due) ? raw.due : '',
    ...(typeof raw.list === 'string' && raw.list ? { list: raw.list } : {}),
    ...(botItem ? { botItem } : {}),
    preview: false
  }
}

export function formOf(todo: Todo): TaskForm {
  return {
    ...EMPTY_FORM,
    id: todo.id,
    text: todo.text,
    project: todo.project ?? NO_PROJECT,
    priority: priorityOf(todo),
    tags: (todo.tags ?? []).join(', '),
    due: todo.due ?? '',
    list: listOf(todo),
    ...(todo.botItem ? { botItem: todo.botItem } : {})
  }
}

type FormFields = Pick<Todo, 'text' | 'project' | 'priority' | 'tags' | 'due' | 'botItem'>

/** The stored fields a form stands for; absent ones are left out rather than stored empty. */
export function fieldsOf(form: TaskForm): FormFields {
  const project = (form.custom ? form.customProject : form.project).trim()
  const tags = cleanTags(form.tags.split(/[\s,]+/))
  return {
    text: form.text.trim(),
    ...(project ? { project } : {}),
    ...(form.priority !== 'none' ? { priority: form.priority } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    ...(DAY.test(form.due) ? { due: form.due } : {}),
    ...(form.botItem ? { botItem: form.botItem } : {})
  }
}

/** State of the Bot Item binding picker (on a row or inside a form). */
export interface BindState {
  /** Filter by local bot name; empty string means all local bots. */
  bot: string
  /** Filter by `#number`, `item:number`, title, or bot name. */
  query: string
  /** Show closed items (`done`, `canceled`) even when `query` is empty. */
  showClosed: boolean
}

export const EMPTY_BIND: BindState = {
  bot: '',
  query: '',
  showClosed: false
}

/** What is open under one task. One task at a time, and one thing under it. */
export type RowAction =
  | { kind: 'menu' | 'delete' | 'jump' | 'move' | 'color' | 'card-color'; id: string }
  | { kind: 'edit'; id: string; form: TaskForm }
  | { kind: 'bind'; id: string; bind: BindState }

export interface Toast {
  tone: 'success' | 'danger' | 'neutral'
  text: string
  /** The list as it was before what the message reports, when that can be taken back. */
  undo?: Todo[]
}

export interface UiState {
  /** Every to-do, of every list. */
  todos: Todo[]
  prefs: Prefs
  search: string
  /** Whether every list's to-dos are shown. New to-dos still go to `prefs.list`. Not saved. */
  allLists: boolean
  /** Whether the list's title is being renamed in place. */
  renaming: boolean
  /** Setting: auto-tick a to-do when its bound Bot Item becomes Done. */
  autoTickOnItemDone: boolean
  /** Local Orca bots and cached Bot Items for binding. */
  bots: LocalBot[]
  botItems: BotItemInfo[]
  botItemsLoaded: boolean
  botItemsLoading: boolean
  /** Whether the search box is showing; the header's search icon opens it. */
  searching: boolean
  /** Local Orca projects. */
  projects: OrcaProject[]
  /** The form for a new task, when the header's + opened it. */
  adding: boolean
  draft: TaskForm
  /** Inline Bot Item picker inside the new-task form or row editor. */
  formBind: { scope: 'add' | 'edit'; bind: BindState } | null
  row: RowAction | null
  popover: 'filter' | 'sort' | 'view' | 'lists' | null
  /** The task form's picker that is open: its field, in the new-task form or the editor. */
  picker: { field: 'project' | 'priority' | 'list'; scope: 'add' | 'edit' } | null
  confirmClear: boolean
  /** The list the list menu is asking about before deleting it. */
  confirmList: string | null
  /** Whether the list menu shows its export and import items. */
  listsMore: boolean
  /** The list whose default project the list menu is showing the choice of. */
  pickingListProject: string | null
  /** Long to-dos shown in full. */
  expanded: string[]
  toast: Toast | null
}

export function initialState(): UiState {
  return {
    todos: [],
    prefs: DEFAULT_PREFS,
    search: '',
    allLists: false,
    renaming: false,
    autoTickOnItemDone: true,
    bots: [],
    botItems: [],
    botItemsLoaded: false,
    botItemsLoading: false,
    searching: false,
    projects: [],
    adding: false,
    draft: EMPTY_FORM,
    formBind: null,
    row: null,
    popover: null,
    picker: null,
    confirmClear: false,
    confirmList: null,
    listsMore: false,
    pickingListProject: null,
    expanded: [],
    toast: null
  }
}

// --- Bot Item helpers ----------------------------------------------------------------------

const CLOSED_STATUSES = new Set(['done', 'canceled'])

export function bindingFromItem(item: BotItemInfo, now: number): BotItemBinding {
  return {
    botName: item.botName,
    itemNumber: item.number,
    uid: item.uid,
    ...(item.botId ? { botId: item.botId } : {}),
    ...(item.chatId ? { chatId: item.chatId } : {}),
    status: item.status,
    title: item.title,
    ...(item.summary ? { summary: item.summary } : {}),
    ...(item.updatedAt !== undefined ? { updatedAt: item.updatedAt } : {}),
    syncedAt: now
  }
}

export function bindTodoItem(todos: readonly Todo[], id: string, item: BotItemInfo, now: number): Todo[] {
  const botItem = bindingFromItem(item, now)
  return todos.map((todo) => (todo.id === id ? { ...todo, botItem } : todo))
}

export function unbindTodoItem(todos: readonly Todo[], id: string): Todo[] {
  return todos.map((todo) => {
    if (todo.id !== id || !todo.botItem) {
      return todo
    }
    const { botItem: _botItem, ...rest } = todo
    return rest
  })
}

export function filterBotItems(
  items: readonly BotItemInfo[],
  bind: BindState
): { open: BotItemInfo[]; closed: BotItemInfo[]; visible: BotItemInfo[] } {
  const botFilter = bind.bot.trim().toLowerCase()
  const rawQuery = bind.query.trim().toLowerCase()
  const numNeedle = rawQuery.replace(/^(?:item:|#)/, '')

  const matched = items.filter((item) => {
    if (botFilter && item.botName.toLowerCase() !== botFilter) {
      return false
    }
    if (!rawQuery) {
      return true
    }
    const numStr = String(item.number)
    return (
      numStr === numNeedle ||
      `#${numStr}`.includes(rawQuery) ||
      `item:${numStr}`.includes(rawQuery) ||
      item.title.toLowerCase().includes(rawQuery) ||
      item.botName.toLowerCase().includes(rawQuery) ||
      (item.summary ?? '').toLowerCase().includes(rawQuery)
    )
  })

  const open = matched.filter((item) => !CLOSED_STATUSES.has(item.status))
  const closed = matched.filter((item) => CLOSED_STATUSES.has(item.status))
  const visible = rawQuery || bind.showClosed ? [...open, ...closed] : open
  return { open, closed, visible }
}

// --- the task list -------------------------------------------------------------------------

export function addTodo(
  todos: readonly Todo[],
  form: TaskForm,
  id: string,
  now: number,
  list: string = DEFAULT_LIST
): Todo[] {
  const fields = fieldsOf(form)
  if (!fields.text) {
    return [...todos]
  }
  const targetList = form.list ?? list
  return [
    ...todos,
    { id, done: false, createdAt: now, ...fields, ...(targetList !== DEFAULT_LIST ? { list: targetList } : {}) }
  ]
}

/** Replaces what a form edits; a field the form leaves empty is removed. The rest of the task stays. */
export function updateTodo(todos: readonly Todo[], id: string, form: TaskForm): Todo[] {
  const fields = fieldsOf(form)
  if (!fields.text) {
    return [...todos]
  }
  return todos.map((todo) => {
    if (todo.id !== id) {
      return todo
    }
    const { text: _text, project: _project, priority: _priority, tags: _tags, due: _due, botItem: _botItem, ...kept } = todo
    if (form.list === undefined) {
      return { ...kept, ...fields }
    }
    const { list: _list, ...withoutList } = kept
    return { ...withoutList, ...fields, ...(form.list !== DEFAULT_LIST ? { list: form.list } : {}) }
  })
}

export function setDone(todos: readonly Todo[], id: string, done: boolean, now: number): Todo[] {
  return todos.map((todo) => (todo.id === id ? withDone(todo, done, now) : todo))
}

export function setArchived(todos: readonly Todo[], ids: readonly string[], at: number | null): Todo[] {
  const chosen = new Set(ids)
  return todos.map((todo) => {
    if (!chosen.has(todo.id)) {
      return todo
    }
    const { archivedAt: _archivedAt, ...rest } = todo
    return at === null ? rest : { ...rest, archivedAt: at }
  })
}

export function setList(todos: readonly Todo[], id: string, list: string): Todo[] {
  return todos.map((todo) => {
    if (todo.id !== id) {
      return todo
    }
    const { list: _list, ...rest } = todo
    return list === DEFAULT_LIST ? rest : { ...rest, list }
  })
}

export function patchTodo(todos: readonly Todo[], id: string, patch: Partial<Todo>): Todo[] {
  return todos.map((todo) => (todo.id === id ? { ...todo, ...patch } : todo))
}

export function removeTodos(todos: readonly Todo[], ids: readonly string[]): Todo[] {
  const gone = new Set(ids)
  return todos.filter((todo) => !gone.has(todo.id))
}

// --- what shows ----------------------------------------------------------------------------

export interface Counts {
  open: number
  done: number
  urgent: number
  overdue: number
  archived: number
}

type Shown = Pick<UiState, 'todos' | 'prefs'> & Partial<Pick<UiState, 'allLists'>>

export function listTodos(state: Shown): Todo[] {
  return state.allLists ? [...state.todos] : state.todos.filter((todo) => listOf(todo) === state.prefs.list)
}

export function shownTitle(state: Shown): string {
  return state.allLists ? ALL_LISTS_TITLE : currentList(state.prefs).title
}

export function countsOf(todos: readonly Todo[], today: string): Counts {
  const live = todos.filter((todo) => todo.archivedAt === undefined)
  const open = live.filter((todo) => !todo.done)
  return {
    open: open.length,
    done: live.length - open.length,
    urgent: open.filter((todo) => priorityOf(todo) === 'urgent').length,
    overdue: open.filter((todo) => todo.due !== undefined && todo.due < today).length,
    archived: todos.length - live.length
  }
}

export interface Progress {
  done: number
  /** Open, with its bound Bot Item actively in progress. */
  working: number
  /** Open, with its bound Bot Item in `needs_you`. */
  needsYou: number
  /** Open, with no active item or planned/waiting. */
  open: number
  total: number
}

export function progressOf(todos: readonly Todo[]): Progress {
  const progress: Progress = { done: 0, working: 0, needsYou: 0, open: 0, total: 0 }
  for (const todo of todos) {
    if (todo.archivedAt !== undefined) {
      continue
    }
    progress.total++
    if (todo.done) {
      progress.done++
    } else if (needsYou(todo)) {
      progress.needsYou++
    } else if (todo.botItem?.status === 'in_progress') {
      progress.working++
    } else {
      progress.open++
    }
  }
  return progress
}

export function projectChoices(state: Pick<UiState, 'todos' | 'projects'>): string[] {
  return [...new Set([...state.projects.map((project) => project.name), ...projectsOf(state.todos)])].sort(
    (a, b) => a.localeCompare(b)
  )
}

export function filterProjects(todos: readonly Todo[]): string[] {
  const names = projectsOf(todos)
  return todos.some((todo) => !todo.project) ? [...names, NO_PROJECT] : names
}

export function isFiltered(state: Shown): boolean {
  const todos = listTodos(state)
  const projects = filterProjects(todos)
  const tags = tagsOf(todos).map((tag) => tag.toLowerCase())
  return (
    state.prefs.hiddenProjects.some((name) => projects.includes(name)) ||
    state.prefs.hiddenPriorities.length > 0 ||
    state.prefs.tags.some((tag) => tags.includes(tag.toLowerCase())) ||
    state.prefs.due !== 'any'
  )
}

function matchesSearch(todo: Todo, query: string): boolean {
  const raw = query.trim().toLowerCase()
  const needle = raw.replace(/^#/, '')
  if (!needle) {
    return true
  }
  const item = todo.botItem
  const itemMatches = item
    ? item.botName.toLowerCase().includes(needle) ||
      String(item.itemNumber) === needle.replace(/^item:/, '') ||
      `#${item.itemNumber}`.includes(raw) ||
      `item:${item.itemNumber}`.includes(raw) ||
      (item.title ?? '').toLowerCase().includes(needle) ||
      (item.summary ?? '').toLowerCase().includes(needle)
    : false
  return (
    todo.text.toLowerCase().includes(needle) ||
    (todo.ref ?? '').toLowerCase() === needle ||
    (todo.project ?? '').toLowerCase().includes(needle) ||
    (todo.tags ?? []).some((tag) => tag.toLowerCase().includes(needle)) ||
    itemMatches
  )
}

function matchesDue(todo: Todo, filter: DueFilter, today: string): boolean {
  if (filter === 'any') {
    return true
  }
  if (filter === 'none') {
    return todo.due === undefined
  }
  if (todo.due === undefined) {
    return false
  }
  const days = daysBetween(today, todo.due)
  return filter === 'overdue' ? days < 0 : filter === 'today' ? days === 0 : days <= 7
}

function sorted(todos: readonly Todo[], sort: Sort): Todo[] {
  if (sort === 'manual') {
    return [...todos]
  }
  if (sort === 'priority') {
    return sortByPriority(todos)
  }
  if (sort === 'due') {
    const byPriority = sortByPriority(todos)
    return byPriority.sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'))
  }
  const direction = sort === 'newest' ? -1 : 1
  return [...todos].sort((a, b) => direction * (a.createdAt - b.createdAt))
}

export function inView(state: Shown): Todo[] {
  const { view } = state.prefs
  return listTodos(state).filter((todo) => {
    if (view === 'archived') {
      return todo.archivedAt !== undefined
    }
    if (todo.archivedAt !== undefined) {
      return false
    }
    return view === 'all' ? true : view === 'done' ? todo.done : !todo.done
  })
}

export function visibleTodos(state: Shown & Pick<UiState, 'search'>, today: string): Todo[] {
  const { prefs } = state
  const tags = prefs.tags.map((tag) => tag.toLowerCase())
  const known = tagsOf(listTodos(state)).map((tag) => tag.toLowerCase())
  const wanted = tags.filter((tag) => known.includes(tag))
  const kept = inView(state).filter(
    (todo) =>
      !prefs.hiddenProjects.includes(todo.project ?? NO_PROJECT) &&
      !prefs.hiddenPriorities.includes(priorityOf(todo)) &&
      (wanted.length === 0 || (todo.tags ?? []).some((tag) => wanted.includes(tag.toLowerCase()))) &&
      matchesDue(todo, prefs.due, today) &&
      matchesSearch(todo, state.search)
  )
  // To-dos whose bound Bot Item is `needs_you` lead the list.
  return [
    ...sorted(kept.filter(needsYou), prefs.sort),
    ...sorted(kept.filter((todo) => !todo.done && !needsYou(todo)), prefs.sort),
    ...sorted(kept.filter((todo) => todo.done), prefs.sort)
  ]
}

export interface CategoryGroup {
  list: TodoList
  todos: Todo[]
  collapsed: boolean
}

/** Groups visible tasks by category for the `全部` overview while keeping `Needs you` pinned above all groups. */
export function groupedVisibleTodos(
  state: Shown & Pick<UiState, 'search'>,
  today: string
): { pinned: Todo[]; groups: CategoryGroup[] } {
  const shown = visibleTodos(state, today)
  const pinned = shown.filter(needsYou)
  const rest = shown.filter((todo) => !needsYou(todo))
  const known = new Set(state.prefs.lists.map((list) => list.id))
  const byList = new Map<string, Todo[]>()
  for (const todo of rest) {
    const id = known.has(listOf(todo)) ? listOf(todo) : DEFAULT_LIST
    const bucket = byList.get(id) ?? []
    bucket.push(todo)
    byList.set(id, bucket)
  }
  const collapsed = new Set(state.prefs.collapsedLists)
  const groups: CategoryGroup[] = []
  for (const list of state.prefs.lists) {
    const bucket = byList.get(list.id)
    if (bucket && bucket.length > 0) {
      groups.push({ list, todos: bucket, collapsed: collapsed.has(list.id) })
    }
  }
  return { pinned, groups }
}

export function moveTodo(
  todos: readonly Todo[],
  shown: readonly Todo[],
  movedId: string,
  targetId: string,
  place: 'before' | 'after'
): Todo[] {
  const moved = shown.find((todo) => todo.id === movedId)
  const target = shown.find((todo) => todo.id === targetId)
  if (!moved || !target || moved.id === target.id || moved.done !== target.done) {
    return [...todos]
  }
  const order = shown.filter((todo) => todo.id !== movedId)
  order.splice(order.findIndex((todo) => todo.id === targetId) + (place === 'after' ? 1 : 0), 0, moved)
  const shownIds = new Set(shown.map((todo) => todo.id))
  const next = order[Symbol.iterator]()
  return todos.map((todo) => (shownIds.has(todo.id) ? (next.next().value as Todo) : todo))
}

export function nudgeTodo(
  todos: readonly Todo[],
  shown: readonly Todo[],
  id: string,
  direction: 'up' | 'down'
): Todo[] {
  const moved = shown.find((todo) => todo.id === id)
  const peers = shown.filter((todo) => todo.done === moved?.done)
  const neighbour = peers[peers.findIndex((todo) => todo.id === id) + (direction === 'up' ? -1 : 1)]
  return moved && neighbour
    ? moveTodo(todos, shown, id, neighbour.id, direction === 'up' ? 'before' : 'after')
    : [...todos]
}

export function toggled<T>(hidden: readonly T[], value: T): T[] {
  return hidden.includes(value) ? hidden.filter((item) => item !== value) : [...hidden, value]
}

// --- local workspaces ----------------------------------------------------------------------

export function workspaceRef(workspace: OrcaWorkspace): WorkspaceRef {
  return { workspaceId: workspace.id }
}

export function workspaceLabel(workspace: OrcaWorkspace): string {
  return workspace.branch && workspace.branch !== workspace.name
    ? `${workspace.name} (${workspace.branch})`
    : workspace.name
}

export function findWorkspace(projects: readonly OrcaProject[], id: string): OrcaWorkspace | undefined {
  return projects.flatMap((project) => project.workspaces).find((w) => w.id === id)
}
