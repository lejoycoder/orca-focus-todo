// Pure functions over the task list, shared by the panel and the worker.
import { isHue } from './palette.ts'
import {
  BOT_ITEM_STATUSES,
  DEFAULT_LIST,
  PRIORITIES,
  type BotBinding,
  type BotChatLink,
  type BotItemBinding,
  type BotItemStatus,
  type Priority,
  type Todo
} from './types.ts'

export const BOT_ITEM_STATUS_LABELS: Record<BotItemStatus, string> = {
  needs_you: 'Needs you',
  in_progress: 'In progress',
  waiting: 'Waiting',
  planned: 'Planned',
  done: 'Done',
  canceled: 'Canceled'
}

/** Whether an open to-do waits on the person because its bound Bot Item is `needs_you`. */
export function needsYou(todo: Todo): boolean {
  return !todo.done && todo.archivedAt === undefined && todo.botItem?.status === 'needs_you'
}

const MAX_TITLE_LENGTH = 60

export const PRIORITY_LABELS: Record<Priority, string> = {
  urgent: 'Urgent',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  none: 'No priority'
}

export function priorityOf(todo: Todo): Priority {
  return todo.priority ?? 'none'
}

function isPriority(value: unknown): value is Priority {
  return typeof value === 'string' && (PRIORITIES as readonly string[]).includes(value)
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
/** A to-do's address, such as `WEB-12`. */
export const REF = /^([A-Z0-9]{1,4})-([1-9]\d{0,8})$/

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

const BOT_CHAT_TITLE_PREFIX = /^(?:focus-todo|todo):\s*/i
const CHAT_ID_PREFIX = /^chat:/i

/** Strips legacy `focus-todo: ` / `todo: ` sender prefixes (case-insensitive) from a Bot chat title. */
export function stripBotChatTitlePrefix(title: string | undefined): string | undefined {
  if (typeof title !== 'string') {
    return undefined
  }
  const cleaned = title.trim().replace(BOT_CHAT_TITLE_PREFIX, '').trim()
  return cleaned || undefined
}

/** Strips a leading `chat:` prefix (case-insensitive) from an Orca chat ID for `orca chat rename --session`. */
export function stripChatIdPrefix(chatId: string | undefined): string | undefined {
  if (typeof chatId !== 'string') {
    return undefined
  }
  const cleaned = chatId.trim().replace(CHAT_ID_PREFIX, '').trim()
  return cleaned || undefined
}

export function parseBot(value: unknown): BotBinding | undefined {
  if (!value || typeof value !== 'object') {
    return undefined
  }
  const raw = value as Record<string, unknown>
  const name = nonEmptyString(raw.name)
  if (!name) {
    return undefined
  }
  const id = nonEmptyString(raw.id)
  const server = nonEmptyString(raw.server)
  return {
    name,
    ...(id ? { id } : {}),
    ...(server ? { server } : {})
  }
}

/** Whether two local Bot references identify the same Bot (`id` when both present, else case-insensitive name). */
export function sameLocalBot(
  a: { name: string; id?: string; server?: string },
  b: { name: string; id?: string; server?: string }
): boolean {
  if (a.server || b.server) {
    return false
  }
  if (a.id && b.id) {
    return a.id === b.id
  }
  return a.name.toLowerCase() === b.name.toLowerCase()
}

export function parseBotChat(value: unknown): BotChatLink | undefined {
  if (!value || typeof value !== 'object') {
    return undefined
  }
  const raw = value as Record<string, unknown>
  const botName = nonEmptyString(raw.botName)
  const sentAt = typeof raw.sentAt === 'number' && Number.isFinite(raw.sentAt) ? raw.sentAt : undefined
  if (!botName || sentAt === undefined) {
    return undefined
  }
  const botId = nonEmptyString(raw.botId)
  const chatId = nonEmptyString(raw.chatId)
  const title = nonEmptyString(raw.title)
  const server = nonEmptyString(raw.server)
  const messageId = nonEmptyString(raw.messageId)
  return {
    botName,
    ...(botId ? { botId } : {}),
    ...(chatId ? { chatId } : {}),
    ...(title ? { title } : {}),
    sentAt,
    ...(server ? { server } : {}),
    ...(messageId ? { messageId } : {}),
    ...(raw.autoBindSuppressed === true ? { autoBindSuppressed: true } : {})
  }
}

export function parseBotItem(value: unknown): BotItemBinding | undefined {
  if (!value || typeof value !== 'object') {
    return undefined
  }
  const raw = value as Record<string, unknown>
  const botName = typeof raw.botName === 'string' ? raw.botName.trim() : ''
  const itemNumber = typeof raw.itemNumber === 'number' && Number.isInteger(raw.itemNumber) && raw.itemNumber > 0 ? raw.itemNumber : 0
  if (!botName || !itemNumber) {
    return undefined
  }
  const word = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
  const uid = word(raw.uid)
  const botId = word(raw.botId)
  const chatId = word(raw.chatId)
  const status =
    typeof raw.status === 'string' && (BOT_ITEM_STATUSES as readonly string[]).includes(raw.status)
      ? (raw.status as BotItemStatus)
      : undefined
  const title = word(raw.title)
  const summary = word(raw.summary)
  const detail = word(raw.detail)
  const updatedAt = typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : undefined
  const syncedAt = typeof raw.syncedAt === 'number' && Number.isFinite(raw.syncedAt) ? raw.syncedAt : undefined
  return {
    botName,
    itemNumber,
    ...(uid ? { uid } : {}),
    ...(botId ? { botId } : {}),
    ...(chatId ? { chatId } : {}),
    ...(status ? { status } : {}),
    ...(title ? { title } : {}),
    ...(summary ? { summary } : {}),
    ...(detail ? { detail } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
    ...(syncedAt !== undefined ? { syncedAt } : {}),
    ...(raw.autoTicked === true ? { autoTicked: true } : {})
  }
}

/** Tags as stored: no `#`, no blanks, no repeats, in the order given. */
export function cleanTags(tags: readonly unknown[]): string[] {
  const seen = new Set<string>()
  const clean: string[] = []
  for (const tag of tags) {
    const name = typeof tag === 'string' ? tag.trim().replace(/^#+/, '').replace(/[\s,]+/g, '-') : ''
    if (name && !seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase())
      clean.push(name)
    }
  }
  return clean
}

/** What storage holds, as a task list: anything malformed is dropped rather than trusted. */
export function parseTodos(stored: unknown): Todo[] {
  if (!Array.isArray(stored)) {
    return []
  }
  const todos: Todo[] = []
  for (const item of stored) {
    if (!item || typeof item !== 'object') {
      continue
    }
    const raw = item as Record<string, unknown>
    if (typeof raw.id !== 'string' || typeof raw.text !== 'string') {
      continue
    }
    const tags = Array.isArray(raw.tags) ? cleanTags(raw.tags) : []
    const bot = parseBot(raw.bot)
    const botChat = parseBotChat(raw.botChat)
    const botItem = parseBotItem(raw.botItem)
    todos.push({
      id: raw.id,
      ...(typeof raw.ref === 'string' && REF.test(raw.ref) ? { ref: raw.ref } : {}),
      // An "@" mention feature from legacy simple-todo wrote `[@Title](agent:...)`: read as `@Title`.
      text: raw.text.replace(/\[@([^\]\n]+)\]\(agent:[^)\s]*\)/g, '@$1'),
      done: raw.done === true,
      createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0,
      ...(typeof raw.project === 'string' && raw.project ? { project: raw.project } : {}),
      ...(bot ? { bot } : {}),
      ...(botChat ? { botChat } : {}),
      ...(isPriority(raw.priority) && raw.priority !== 'none' ? { priority: raw.priority } : {}),
      ...(tags.length > 0 ? { tags } : {}),
      ...(typeof raw.due === 'string' && DAY.test(raw.due) ? { due: raw.due } : {}),
      ...(typeof raw.doneAt === 'number' ? { doneAt: raw.doneAt } : {}),
      ...(typeof raw.archivedAt === 'number' ? { archivedAt: raw.archivedAt } : {}),
      ...(typeof raw.list === 'string' && raw.list && raw.list !== DEFAULT_LIST ? { list: raw.list } : {}),
      ...(botItem ? { botItem } : {}),
      ...(isHue(raw.color) ? { color: raw.color } : {})
    })
  }
  return todos
}

export function listOf(todo: Todo): string {
  return todo.list ?? DEFAULT_LIST
}

/** Marks a task done or open again, keeping when it was finished. */
export function withDone(todo: Todo, done: boolean, now: number): Todo {
  const { doneAt: _doneAt, ...rest } = todo
  if (done) {
    return { ...rest, done: true, doneAt: now }
  }
  if (rest.botItem?.autoTicked) {
    const { autoTicked: _autoTicked, ...botItem } = rest.botItem
    return { ...rest, done: false, botItem }
  }
  return { ...rest, done: false }
}

// --- days ----------------------------------------------------------------------------------

/** The local day of a moment, as `YYYY-MM-DD`. */
export function dayOf(time: number): string {
  const date = new Date(time)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Whole days from `from` to `to` (both `YYYY-MM-DD`); negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  const at = (day: string) => {
    const [year, month, date] = day.split('-').map(Number)
    return Date.UTC(year, month - 1, date)
  }
  return Math.round((at(to) - at(from)) / 86_400_000)
}

export type DueStatus = 'overdue' | 'today' | 'soon' | 'later'

/** How pressing a due day is, seen from `today`. `soon` is within a week. */
export function dueStatus(due: string, today: string): DueStatus {
  const days = daysBetween(today, due)
  return days < 0 ? 'overdue' : days === 0 ? 'today' : days <= 7 ? 'soon' : 'later'
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** A due day as people say it: "Today", "Tomorrow", "Fri", "Mar 3", "2d overdue". */
export function dueLabel(due: string, today: string): string {
  const days = daysBetween(today, due)
  if (days < 0) {
    return `${-days}d overdue`
  }
  if (days === 0) {
    return 'Today'
  }
  if (days === 1) {
    return 'Tomorrow'
  }
  const [year, month, date] = due.split('-').map(Number)
  if (days <= 6) {
    return WEEKDAYS[new Date(year, month - 1, date).getDay()]
  }
  const sameYear = due.slice(0, 4) === today.slice(0, 4)
  return `${MONTHS[month - 1]} ${date}${sameYear ? '' : `, ${year}`}`
}

// --- task boxes ----------------------------------------------------------------------------

/** How many of a task's `- [ ]` boxes are ticked. Boxes inside a code block do not count. */
export function taskProgress(text: string): { done: number; total: number } {
  let done = 0
  let total = 0
  let fenced = false
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced
      continue
    }
    const box = fenced ? null : /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]/.exec(line)
    if (box) {
      total++
      if (box[1] !== ' ') {
        done++
      }
    }
  }
  return { done, total }
}

/** Every tag in use, sorted. */
export function tagsOf(todos: readonly Todo[]): string[] {
  const names = new Map<string, string>()
  for (const todo of todos) {
    for (const tag of todo.tags ?? []) {
      if (!names.has(tag.toLowerCase())) {
        names.set(tag.toLowerCase(), tag)
      }
    }
  }
  return [...names.values()].sort((a, b) => a.localeCompare(b))
}

/** Most pressing first, then oldest first. */
export function sortByPriority(todos: readonly Todo[]): Todo[] {
  const rank = (todo: Todo) => PRIORITIES.indexOf(priorityOf(todo))
  return [...todos].sort((a, b) => rank(a) - rank(b) || a.createdAt - b.createdAt)
}

/** The names tasks are tagged with, sorted. */
export function projectsOf(todos: readonly Todo[]): string[] {
  const names = new Set<string>()
  for (const todo of todos) {
    if (todo.project) {
      names.add(todo.project)
    }
  }
  return [...names].sort((a, b) => a.localeCompare(b))
}

/** Bound Bot names across tasks, sorted uniquely. */
export function botsOf(todos: readonly Todo[]): string[] {
  const names = new Set<string>()
  for (const todo of todos) {
    if (todo.bot?.name) {
      names.add(todo.bot.name)
    }
  }
  return [...names].sort((a, b) => a.localeCompare(b, 'en'))
}

/** A one-line plain name for a task: its first line of text, without Markdown markers. */
export function titleOf(todo: Todo): string {
  const firstLine =
    todo.text
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? ''
  const plain = firstLine
    .replace(/^(#{1,6}\s+|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+|>\s+)/, '')
    .replace(/[*_`~]/g, '')
    .trim()
  return plain.length > MAX_TITLE_LENGTH ? `${plain.slice(0, MAX_TITLE_LENGTH - 3)}...` : plain
}

export interface StatusBarState {
  visible: boolean
  text: string
  tone: 'neutral' | 'warning' | 'danger'
  tooltip: string
}

/** What the status bar item shows. Stays visible even when nothing is open so clicking toggles the panel. Archived tasks never count. */
export function statusBarOf(todos: readonly Todo[], today?: string): StatusBarState {
  const open = todos.filter((todo) => !todo.done && todo.archivedAt === undefined)
  const urgent = open.filter((todo) => priorityOf(todo) === 'urgent').length
  const overdue = today ? open.filter((todo) => todo.due && todo.due < today).length : 0
  const waiting = open.filter(needsYou)
  if (open.length === 0) {
    return {
      visible: true,
      text: '0',
      tone: 'neutral',
      tooltip: 'Focus Todo — 0 open (click to toggle)'
    }
  }
  const parts = [`${open.length} ${open.length === 1 ? 'to-do' : 'to-dos'}`]
  if (waiting.length > 0) {
    parts.push(`${waiting.length} ${waiting.length === 1 ? 'needs' : 'need'} you`)
  }
  if (urgent > 0) {
    parts.push(`${urgent} urgent`)
  }
  if (overdue > 0) {
    parts.push(`${overdue} overdue`)
  }
  const headline =
    waiting.length > 0 ? `Needs you: ${titleOf(sortByPriority(waiting)[0])}` : `Next: ${titleOf(sortByPriority(open)[0])}`
  return {
    visible: true,
    text: parts.join(', '),
    tone: urgent > 0 || overdue > 0 ? 'danger' : waiting.length > 0 ? 'warning' : 'neutral',
    tooltip: `${headline} — click to toggle Focus Todo`
  }
}

const SUMMARY_LIMIT = 10

/** The open tasks as plain text, most pressing first, for the palette command. */
export function summaryOf(todos: readonly Todo[]): string {
  const open = sortByPriority(todos.filter((todo) => !todo.done && todo.archivedAt === undefined))
  if (open.length === 0) {
    return 'No open to-dos.'
  }
  const lines = open.slice(0, SUMMARY_LIMIT).map((todo) => {
    const priority = priorityOf(todo)
    const flag = priority === 'none' ? '' : `[${PRIORITY_LABELS[priority]}] `
    const bot = todo.bot ? ` (${todo.bot.name}${todo.bot.server ? ` · ${todo.bot.server}` : ''})` : ''
    const item = todo.botItem ? ` [${todo.botItem.botName} #${todo.botItem.itemNumber}]` : ''
    return `- ${flag}${titleOf(todo)}${bot}${item}`
  })
  if (open.length > SUMMARY_LIMIT) {
    lines.push(`...and ${open.length - SUMMARY_LIMIT} more`)
  }
  return lines.join('\n')
}
