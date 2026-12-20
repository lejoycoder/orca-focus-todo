// What the panel knows and the pure rules over it: which tasks show, in what order, what a
// form stands for, how Bots & Bot Items are filtered and bound, and Scheme B send bubble state.
// No DOM and no Orca here, so every rule is unit-tested in Node.
import {
  DONE_RANGE_LABELS,
  DONE_RANGES,
  matchesDoneFilter,
  type DoneFilter,
  type DoneRange
} from '../core/doneFilter.ts'
import { cleanTitle, DEFAULT_TITLE, MAX_TITLE_LENGTH, parseLists } from '../core/store.ts'
import {
  botsOf,
  cleanTags,
  dayOf,
  daysBetween,
  listOf,
  needsYou,
  parseBot,
  parseBotItem,
  priorityOf,
  sameLocalBot,
  sortByPriority,
  stripBotChatTitlePrefix,
  tagsOf,
  withDone
} from '../core/todos.ts'
import {
  DEFAULT_LIST,
  PRIORITIES,
  type BotBinding,
  type BotChatLink,
  type BotItemBinding,
  type Priority,
  type Todo,
  type TodoList
} from '../core/types.ts'
import type { AvailableBot, BotChatInfo, BotItemInfo, LocalBot } from '../worker/botItems.ts'

export { cleanTitle, DEFAULT_TITLE, DONE_RANGE_LABELS, DONE_RANGES, MAX_TITLE_LENGTH, type DoneFilter, type DoneRange, type TodoList }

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

/** The filter's name for tasks without a bound Bot. */
export const NO_BOT = ''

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
  /** Bots ticked off in the filter. Hidden ones are stored, so a newly bound Bot shows by default. */
  hiddenBots: string[]
  hiddenPriorities: Priority[]
  /** Tags to show: a to-do with any of them is listed. Empty means no tag filter. */
  tags: string[]
  due: DueFilter
  /** Category ids collapsed in the `全部` grouped overview. */
  collapsedLists: string[]
  /** Scheme B send bubble preference: jump to the newly opened chat right after sending. */
  sendOpenAfter: boolean
  /** Option key (`name` or `server::name`) of the last Bot picked in the Scheme B send bubble. */
  lastSendBot?: string
  /** Whether archived completed to-dos are included when filtering by completion time (default true). */
  includeArchivedDone: boolean
}

export const DEFAULT_PREFS: Prefs = {
  lists: [{ id: DEFAULT_LIST, title: DEFAULT_TITLE }],
  list: DEFAULT_LIST,
  view: 'open',
  sort: 'priority',
  hiddenBots: [],
  hiddenPriorities: [],
  tags: [],
  due: 'any',
  collapsedLists: [],
  sendOpenAfter: true,
  includeArchivedDone: true
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

/** What storage holds, as preferences: anything malformed falls back to its default. */
export function parsePrefs(stored: unknown): Prefs {
  const raw = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>
  const lists = parseLists(raw)
  const lastSendBot = typeof raw.lastSendBot === 'string' && raw.lastSendBot.trim() ? raw.lastSendBot.trim() : undefined
  return {
    lists,
    list: lists.some((list) => list.id === raw.list) ? (raw.list as string) : lists[0].id,
    view: VIEWS.includes(raw.view as View) ? (raw.view as View) : DEFAULT_PREFS.view,
    sort: SORTS.includes(raw.sort as Sort) ? (raw.sort as Sort) : DEFAULT_PREFS.sort,
    hiddenBots: strings(raw.hiddenBots),
    hiddenPriorities: strings(raw.hiddenPriorities).filter((p): p is Priority =>
      (PRIORITIES as readonly string[]).includes(p)
    ),
    tags: strings(raw.tags),
    due: DUE_FILTERS.includes(raw.due as DueFilter) ? (raw.due as DueFilter) : DEFAULT_PREFS.due,
    collapsedLists: strings(raw.collapsedLists),
    sendOpenAfter: typeof raw.sendOpenAfter === 'boolean' ? raw.sendOpenAfter : DEFAULT_PREFS.sendOpenAfter,
    ...(lastSendBot ? { lastSendBot } : {}),
    includeArchivedDone:
      typeof raw.includeArchivedDone === 'boolean' ? raw.includeArchivedDone : DEFAULT_PREFS.includeArchivedDone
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

// --- Bot helpers & Scheme B send bubble ----------------------------------------------------

export function botOptionKey(bot: Pick<BotBinding, 'name' | 'server'>): string {
  return bot.server ? `${bot.server}::${bot.name}` : bot.name
}

export function botDisplayLabel(bot: Pick<BotBinding, 'name' | 'server'>): string {
  return bot.server ? `${bot.name} (${bot.server})` : bot.name
}

export function bindingFromAvailableBot(bot: AvailableBot): BotBinding {
  return {
    name: bot.name,
    ...(bot.id ? { id: bot.id } : {}),
    ...(bot.server ? { server: bot.server } : {})
  }
}

export function botChoicesWithCurrent(
  availableBots: readonly AvailableBot[],
  current?: BotBinding
): BotBinding[] {
  const result = availableBots.map(bindingFromAvailableBot)
  if (current) {
    const key = botOptionKey(current).toLowerCase()
    if (!result.some((b) => botOptionKey(b).toLowerCase() === key)) {
      result.push(current)
    }
  }
  return result
}

export type SendMode = 'existing' | 'new'

export interface SendState {
  /** Selected target Bot (locked to todo.bot when bound, or preselected when unbound). */
  bot?: BotBinding
  /** Whether the Bot selector list is expanded (false when locked to bound todo.bot). */
  picking: boolean
  /** `'existing'` continues the bound local `todo.botChat`; `'new'` opens a brand-new chat. */
  mode: SendMode
  /** Optional single-line extra instructions. */
  note: string
  /** Whether to immediately open the chat after sending. */
  openAfterSend: boolean
  /** Whether a send request is currently in flight. */
  sending: boolean
}

/** Whether `todo` has a local bound chat that `bot` can continue sending into. */
export function canContinueTodoChat(todo: Todo, bot?: BotBinding): boolean {
  const chat = todo.botChat
  if (!chat?.chatId || chat.server || !bot) {
    return false
  }
  return sameLocalBot(bot, { name: chat.botName, id: chat.botId })
}

/** Resolves the default locked Bot target for sending a to-do (matching `canContinueTodoChat` identity rules). */
export function initialSendBot(todo: Todo): BotBinding | undefined {
  const localChat = todo.botChat?.chatId && !todo.botChat.server ? todo.botChat : undefined
  if (localChat) {
    const chatBot: BotBinding = { name: localChat.botName, ...(localChat.botId ? { id: localChat.botId } : {}) }
    return todo.bot && sameLocalBot(todo.bot, chatBot)
      ? { ...todo.bot, ...(todo.bot.id ? {} : localChat.botId ? { id: localChat.botId } : {}) }
      : chatBot
  }
  return todo.bot
}

export function startSendBubble(
  todo: Todo,
  availableBots: readonly AvailableBot[],
  prefs: Pick<Prefs, 'sendOpenAfter' | 'lastSendBot'>
): SendState {
  const lockedBot = initialSendBot(todo)
  if (lockedBot) {
    return {
      bot: lockedBot,
      picking: false,
      mode: canContinueTodoChat(todo, lockedBot) ? 'existing' : 'new',
      note: '',
      openAfterSend: prefs.sendOpenAfter,
      sending: false
    }
  }
  const lastKey = prefs.lastSendBot?.trim().toLowerCase()
  const matched = lastKey
    ? availableBots.find(
        (b) => botOptionKey(b).toLowerCase() === lastKey || b.name.toLowerCase() === lastKey
      )
    : undefined
  const picked = matched ?? availableBots[0]
  return {
    ...(picked ? { bot: bindingFromAvailableBot(picked) } : {}),
    picking: true,
    mode: 'new',
    note: '',
    openAfterSend: prefs.sendOpenAfter,
    sending: false
  }
}

export function setSendBubbleBot(todo: Todo, send: SendState, bot: BotBinding): SendState {
  return {
    ...send,
    bot,
    mode: canContinueTodoChat(todo, bot) ? send.mode : 'new'
  }
}

export function setSendBubbleMode(todo: Todo, send: SendState, mode: SendMode): SendState {
  return {
    ...send,
    mode: mode === 'existing' && canContinueTodoChat(todo, send.bot) ? 'existing' : 'new'
  }
}

/** The fields of a task while it is being written or edited. */
export interface TaskForm {
  /** The task being edited; absent while writing a new one. */
  id?: string
  text: string
  /** Optional target Bot bound at creation/edit time. */
  bot?: BotBinding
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
  priority: 'none',
  tags: '',
  due: '',
  preview: false
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

export function parseDraft(stored: unknown): TaskForm {
  const raw = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>
  const bot = parseBot(raw.bot)
  const botItem = parseBotItem(raw.botItem)
  return {
    text: typeof raw.text === 'string' ? raw.text : '',
    ...(bot ? { bot } : {}),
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
    ...(todo.bot ? { bot: todo.bot } : {}),
    priority: priorityOf(todo),
    tags: (todo.tags ?? []).join(', '),
    due: todo.due ?? '',
    list: listOf(todo),
    ...(todo.botItem ? { botItem: todo.botItem } : {})
  }
}

type FormFields = Pick<Todo, 'text' | 'bot' | 'priority' | 'tags' | 'due' | 'botItem'>

/** The stored fields a form stands for; absent ones are left out rather than stored empty. */
export function fieldsOf(form: TaskForm): FormFields {
  const bot = parseBot(form.bot)
  const tags = cleanTags(form.tags.split(/[\s,]+/))
  return {
    text: form.text.trim(),
    ...(bot ? { bot } : {}),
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

/** State of the Bot Chat binding picker on a row. */
export interface BindChatState {
  /** Filter by local bot name; empty string means all local bots. */
  bot: string
  /** Filter by chat title, bot name, lastAsked, or chat id. */
  query: string
}

export function startBindChat(todo: Todo, localBots: readonly LocalBot[]): BindChatState {
  const candidate =
    (todo.botChat && !todo.botChat.server ? todo.botChat.botName : undefined) ??
    (todo.bot && !todo.bot.server ? todo.bot.name : undefined) ??
    ''
  if (!candidate) {
    return { bot: '', query: '' }
  }
  if (localBots.length === 0) {
    return { bot: candidate, query: '' }
  }
  const matched = localBots.find((b) => b.name.toLowerCase() === candidate.toLowerCase())
  return { bot: matched?.name ?? '', query: '' }
}

/** What is open under one task. One task at a time, and one thing under it. */
export type RowAction =
  | { kind: 'menu' | 'delete' | 'move' | 'card-color'; id: string }
  | { kind: 'edit'; id: string; form: TaskForm }
  | { kind: 'bind'; id: string; bind: BindState }
  | { kind: 'bind-chat'; id: string; bindChat: BindChatState }
  | { kind: 'send'; id: string; send: SendState }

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
  /** Session-only completion-time filter mode; defaults to `'any'` on reopen so open tasks are never hidden unexpectedly. */
  doneRange: DoneRange
  /** Optional custom range start day (`YYYY-MM-DD`, local time) when `doneRange === 'range'`. */
  doneFrom: string
  /** Optional custom range end day (`YYYY-MM-DD`, local time) when `doneRange === 'range'`. */
  doneTo: string
  /** Whether every list's to-dos are shown. New to-dos still go to `prefs.list`. Not saved. */
  allLists: boolean
  /** Whether the list's title is being renamed in place. */
  renaming: boolean
  /** Setting: auto-tick a to-do when its bound Bot Item becomes Done. */
  autoTickOnItemDone: boolean
  /** Local Orca bots (for Bot Item binding/filtering). */
  bots: LocalBot[]
  /** All available Orca bots (local + paired remote) for Bot binding & Scheme B send. */
  availableBots: AvailableBot[]
  botItems: BotItemInfo[]
  botItemsLoaded: boolean
  botItemsLoading: boolean
  /** Active local Bot chats for manual Bot Chat binding. */
  botChats: BotChatInfo[]
  botChatsLoaded: boolean
  botChatsLoading: boolean
  /** Whether the search box is showing; the header's search icon opens it. */
  searching: boolean
  /** The form for a new task, when the header's + opened it. */
  adding: boolean
  draft: TaskForm
  /** Inline Bot Item picker inside the new-task form or row editor. */
  formBind: { scope: 'add' | 'edit'; bind: BindState } | null
  row: RowAction | null
  popover: 'filter' | 'sort' | 'lists' | null
  /** The task form's picker that is open: its field, in the new-task form or the editor. */
  picker: { field: 'bot' | 'priority' | 'list'; scope: 'add' | 'edit' } | null
  /** Whether the bottom Done / 已完成 collapsible section is expanded. */
  doneExpanded: boolean
  confirmClear: boolean
  /** The list the list menu is asking about before deleting it. */
  confirmList: string | null
  /** Whether the list menu shows its export and import items. */
  listsMore: boolean
  /** Long to-dos shown in full. */
  expanded: string[]
  toast: Toast | null
}

export function initialState(): UiState {
  return {
    todos: [],
    prefs: DEFAULT_PREFS,
    search: '',
    doneRange: 'any',
    doneFrom: '',
    doneTo: '',
    allLists: false,
    renaming: false,
    autoTickOnItemDone: true,
    bots: [],
    availableBots: [],
    botItems: [],
    botItemsLoaded: false,
    botItemsLoading: false,
    botChats: [],
    botChatsLoaded: false,
    botChatsLoading: false,
    searching: false,
    adding: false,
    draft: EMPTY_FORM,
    formBind: null,
    row: null,
    popover: null,
    picker: null,
    doneExpanded: false,
    confirmClear: false,
    confirmList: null,
    listsMore: false,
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
    ...(item.detail ? { detail: item.detail } : {}),
    ...(item.updatedAt !== undefined ? { updatedAt: item.updatedAt } : {}),
    syncedAt: now
  }
}

export function bindTodoItem(todos: readonly Todo[], id: string, item: BotItemInfo, now: number): Todo[] {
  const botItem = bindingFromItem(item, now)
  return todos.map((todo) => (todo.id === id ? { ...todo, botItem } : todo))
}

function botItemMatchesLocalChat(botItem: BotItemBinding, botChat: BotChatLink): boolean {
  if (botChat.server) {
    return false
  }
  if (botItem.chatId && botChat.chatId) {
    return botItem.chatId === botChat.chatId
  }
  return sameLocalBot({ name: botItem.botName, id: botItem.botId }, { name: botChat.botName, id: botChat.botId })
}

export function unbindTodoItem(todos: readonly Todo[], id: string): Todo[] {
  return todos.map((todo) => {
    if (todo.id !== id || !todo.botItem) {
      return todo
    }
    const { botItem, ...rest } = todo
    if (rest.botChat && botItemMatchesLocalChat(botItem, rest.botChat)) {
      return { ...rest, botChat: { ...rest.botChat, autoBindSuppressed: true } }
    }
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

export function bindTodoChat(todos: readonly Todo[], id: string, chat: BotChatInfo, now: number): Todo[] {
  const title = stripBotChatTitlePrefix(chat.title) || (chat.home ? 'Home' : undefined)
  const botChat: BotChatLink = {
    botName: chat.botName,
    ...(chat.botId ? { botId: chat.botId } : {}),
    chatId: chat.id,
    ...(title ? { title } : {}),
    sentAt: now
  }
  const bot: BotBinding = {
    name: chat.botName,
    ...(chat.botId ? { id: chat.botId } : {})
  }
  return todos.map((todo) => {
    if (todo.id !== id) {
      return todo
    }
    const keepBotItem =
      todo.botItem !== undefined &&
      todo.botItem.chatId === chat.id &&
      sameLocalBot({ name: todo.botItem.botName, id: todo.botItem.botId }, bot)
    if (keepBotItem || !todo.botItem) {
      return { ...todo, bot, botChat }
    }
    const { botItem: _staleBotItem, ...rest } = todo
    return { ...rest, bot, botChat }
  })
}

export function unbindTodoChat(todos: readonly Todo[], id: string): Todo[] {
  return todos.map((todo) => {
    if (todo.id !== id || !todo.botChat) {
      return todo
    }
    const { botChat: _botChat, ...rest } = todo
    return rest
  })
}

export function filterBotChats(chats: readonly BotChatInfo[], bindChat: BindChatState): BotChatInfo[] {
  const botFilter = bindChat.bot.trim().toLowerCase()
  const query = bindChat.query.trim().toLowerCase()
  return chats.filter((chat) => {
    if (botFilter && chat.botName.toLowerCase() !== botFilter) {
      return false
    }
    if (!query) {
      return true
    }
    return (
      (chat.title ?? '').toLowerCase().includes(query) ||
      chat.botName.toLowerCase().includes(query) ||
      (chat.lastAsked ?? '').toLowerCase().includes(query) ||
      chat.id.toLowerCase().includes(query) ||
      (chat.home === true && 'home'.includes(query))
    )
  })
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

/** Replaces what a form edits; a field the form leaves empty is removed. Legacy `project` & `botChat` stay intact. */
export function updateTodo(todos: readonly Todo[], id: string, form: TaskForm): Todo[] {
  const fields = fieldsOf(form)
  if (!fields.text) {
    return [...todos]
  }
  return todos.map((todo) => {
    if (todo.id !== id) {
      return todo
    }
    const { text: _text, bot: _bot, priority: _priority, tags: _tags, due: _due, botItem: prevBotItem, ...kept } = todo
    const nextBotChat =
      prevBotItem && !fields.botItem && kept.botChat && botItemMatchesLocalChat(prevBotItem, kept.botChat)
        ? { ...kept.botChat, autoBindSuppressed: true }
        : kept.botChat
    const base = nextBotChat ? { ...kept, botChat: nextBotChat } : kept
    if (form.list === undefined) {
      return { ...base, ...fields }
    }
    const { list: _list, ...withoutList } = base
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

type Shown = Pick<UiState, 'todos' | 'prefs'> & Partial<Pick<UiState, 'allLists' | 'doneRange' | 'doneFrom' | 'doneTo'>>

export function doneFilterOf(state: Pick<UiState, 'prefs'> & Partial<Pick<UiState, 'doneRange' | 'doneFrom' | 'doneTo'>>): DoneFilter {
  return {
    mode: state.doneRange ?? 'any',
    from: state.doneFrom ?? '',
    to: state.doneTo ?? '',
    includeArchived: state.prefs.includeArchivedDone
  }
}

export function isDoneFilterActive(state: Partial<Pick<UiState, 'doneRange'>>): boolean {
  return (state.doneRange ?? 'any') !== 'any'
}

export function listTodos(state: Shown): Todo[] {
  return state.allLists ? [...state.todos] : state.todos.filter((todo) => listOf(todo) === state.prefs.list)
}

export function filterBots(todos: readonly Todo[]): string[] {
  const names = botsOf(todos)
  return todos.some((todo) => !todo.bot?.name) ? [...names, NO_BOT] : names
}

export function isFiltered(state: Shown): boolean {
  const todos = listTodos(state)
  const bots = filterBots(todos)
  const tags = tagsOf(todos).map((tag) => tag.toLowerCase())
  return (
    isDoneFilterActive(state) ||
    state.prefs.hiddenBots.some((name) => bots.includes(name)) ||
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
  const botMatches =
    (todo.bot?.name ?? '').toLowerCase().includes(needle) ||
    (todo.bot?.server ?? '').toLowerCase().includes(needle) ||
    (todo.botChat?.botName ?? '').toLowerCase().includes(needle) ||
    (todo.botChat?.title ?? '').toLowerCase().includes(needle)
  return (
    todo.text.toLowerCase().includes(needle) ||
    (todo.ref ?? '').toLowerCase() === needle ||
    (todo.tags ?? []).some((tag) => tag.toLowerCase().includes(needle)) ||
    botMatches ||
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

function filterMatching(
  state: Shown & Pick<UiState, 'search'>,
  todos: readonly Todo[],
  today: string
): Todo[] {
  const { prefs } = state
  const tags = prefs.tags.map((tag) => tag.toLowerCase())
  const known = tagsOf(listTodos(state)).map((tag) => tag.toLowerCase())
  const wanted = tags.filter((tag) => known.includes(tag))
  return todos.filter(
    (todo) =>
      !prefs.hiddenBots.includes(todo.bot?.name ?? NO_BOT) &&
      !prefs.hiddenPriorities.includes(priorityOf(todo)) &&
      (wanted.length === 0 || (todo.tags ?? []).some((tag) => wanted.includes(tag.toLowerCase()))) &&
      matchesDue(todo, prefs.due, today) &&
      matchesSearch(todo, state.search)
  )
}

export function visibleOpenTodos(state: Shown & Pick<UiState, 'search'>, today: string): Todo[] {
  const open = listTodos(state).filter((todo) => todo.archivedAt === undefined && !todo.done)
  const kept = filterMatching(state, open, today)
  return [
    ...sorted(kept.filter(needsYou), state.prefs.sort),
    ...sorted(kept.filter((todo) => !needsYou(todo)), state.prefs.sort)
  ]
}

export function visibleDoneTodos(state: Shown & Pick<UiState, 'search'>, today: string): Todo[] {
  const done = listTodos(state).filter((todo) => todo.archivedAt === undefined && todo.done)
  return sorted(filterMatching(state, done, today), state.prefs.sort)
}

/**
 * Completed tasks matching the active completion-time filter (`doneRange !== 'any'`),
 * stacked with current category/Bot/priority/tag/due/search filters and sorted by `doneAt` descending.
 */
export function visibleDoneByRange(state: Shown & Pick<UiState, 'search'>, now: number): Todo[] {
  const filter = doneFilterOf(state)
  const scoped = listTodos(state).filter((todo) => matchesDoneFilter(todo, filter, now))
  return filterMatching(state, scoped, dayOf(now)).sort(
    (a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0) || b.createdAt - a.createdAt
  )
}

/** Whether the bottom Done section should be expanded (explicit toggle, legacy 'all'/'done' view, or active search hits). */
export function isDoneExpanded(
  state: Pick<UiState, 'doneExpanded' | 'prefs'> & Partial<Pick<UiState, 'search'>>,
  matchedDoneCount = 0
): boolean {
  return (
    state.doneExpanded ||
    state.prefs.view === 'all' ||
    state.prefs.view === 'done' ||
    (Boolean(state.search?.trim()) && matchedDoneCount > 0)
  )
}

export function visibleTodos(state: Shown & Pick<UiState, 'search'>, today: string): Todo[] {
  const kept = filterMatching(state, inView(state), today)
  // To-dos whose bound Bot Item is `needs_you` lead the list.
  return [
    ...sorted(kept.filter(needsYou), state.prefs.sort),
    ...sorted(kept.filter((todo) => !todo.done && !needsYou(todo)), state.prefs.sort),
    ...sorted(kept.filter((todo) => todo.done), state.prefs.sort)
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
