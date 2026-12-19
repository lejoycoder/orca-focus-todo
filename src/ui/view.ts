// The panel's markup, as pure functions from state to HTML strings. Nothing here touches the
// DOM, so every region is unit-tested in Node. Whatever comes from a task or from Orca is
// escaped; controls say what they do with `data-act` (a click) or `data-input` (a value), which
// src/ui/main.ts turns into state changes.
import { linksOf, type LinkKind } from '../core/links.ts'
import { escapeHtml, renderMarkdown } from '../core/markdownHtml.ts'
import { HUE_LABELS, HUES } from '../core/palette.ts'
import type { SlashCommand } from '../core/slash.ts'
import {
  BOT_ITEM_STATUS_LABELS,
  dayOf,
  dueLabel,
  dueStatus,
  needsYou,
  PRIORITY_LABELS,
  priorityOf,
  tagsOf,
  taskProgress,
  titleOf
} from '../core/todos.ts'
import { DEFAULT_LIST, PRIORITIES, type BotItemBinding, type Priority, type Todo } from '../core/types.ts'
import {
  ALL_LISTS_TITLE,
  botChoicesWithCurrent,
  botDisplayLabel,
  botOptionKey,
  countsOf,
  currentList,
  DEFAULT_TITLE,
  DUE_FILTER_LABELS,
  DUE_FILTERS,
  filterBotItems,
  filterBots,
  groupedVisibleTodos,
  inView,
  isFiltered,
  listTodos,
  MAX_TITLE_LENGTH,
  NO_BOT,
  progressOf,
  shownTitle,
  SORT_LABELS,
  SORTS,
  visibleTodos,
  type BindState,
  type Progress,
  type SendState,
  type Sort,
  type TaskForm,
  type UiState,
  type View
} from './state.ts'

const e = escapeHtml

const ICONS = {
  plus: '<path d="M5 12h14M12 5v14"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  filter: '<path d="M3 6h18M7 12h10M10 18h4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  circleCheck: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 4.5-5"/>',
  grip: '<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  flag: '<path d="M5 21V4M5 4h11l-1.5 4L16 12H5"/>',
  bot: '<rect x="4" y="8" width="16" height="11" rx="2.5"/><path d="M12 8V4.5M9 13v1.5M15 13v1.5M2 13v2M22 13v2"/>',
  chat: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z"/>',
  edit: '<path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17v3ZM14 7l3 3"/>',
  trash:
    '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-12M9 7V4h6v3"/>',
  undo: '<path d="M4 9h10a5 5 0 0 1 0 10H9M4 9l4-4M4 9l4 4"/>',
  calendar: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>',
  tag: '<path d="M4 4h7l9 9-7 7-9-9Z"/><circle cx="8.5" cy="8.5" r="1"/>',
  archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  upload: '<path d="M12 16V5M7 10l5-5 5 5M5 20h14"/>',
  move: '<path d="M4 12h14M13 7l5 5-5 5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5V12l3 2"/>',
  pr: '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M6 8.5v7M18 15.5V9a3 3 0 0 0-3-3h-4M13 3.5 10.5 6 13 8.5"/>',
  issue: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="1.5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  palette:
    '<path d="M12 3a9 9 0 0 0 0 18c1.1 0 1.8-.9 1.8-1.9 0-.5-.2-.9-.5-1.3-.3-.3-.5-.8-.5-1.3 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4c0-4.2-4-7.7-9-7.7Z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7.5" r="1"/>'
} as const

const LINK_ICONS: Record<LinkKind, IconName> = { issue: 'issue', pr: 'pr', link: 'link' }

export type IconName = keyof typeof ICONS

export function icon(name: IconName, className = ''): string {
  return `<svg class="icon ${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`
}

function iconButton(act: string, name: IconName, label: string, extra = '', iconClass = ''): string {
  return `<button class="icon-button" type="button" data-act="${act}" title="${e(label)}" aria-label="${e(label)}" ${extra}>${icon(name, iconClass)}</button>`
}

export function ageOf(createdAt: number, now: number): string {
  const minutes = Math.floor((now - createdAt) / 60_000)
  if (minutes < 1) {
    return 'now'
  }
  if (minutes < 60) {
    return `${minutes}m ago`
  }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) {
    return `${hours}h ago`
  }
  const days = Math.floor(hours / 24)
  return days < 30 ? `${days}d ago` : new Date(createdAt).toLocaleDateString()
}

// --- header --------------------------------------------------------------------------------

function checkItem(act: string, value: string, label: string, on: boolean, lead = ''): string {
  return `<button class="menu-item check-item" type="button" role="menuitemcheckbox" aria-checked="${on}" data-act="${act}" data-value="${e(value)}">
    <span class="tick">${on ? icon('check') : ''}</span>${lead}<span class="grow truncate">${e(label)}</span>
  </button>`
}

function priorityDot(priority: Priority, className = ''): string {
  return `<span class="dot priority-${priority} ${className}" aria-hidden="true"></span>`
}

function filterGroup(title: string, group: string, allOn: boolean, noneOn: boolean, items: string): string {
  return `<div class="menu-head">
      <span class="menu-title">${title}</span>
      <button class="text-button" type="button" data-act="filter-all" data-value="${group}" ${allOn ? 'disabled' : ''}>Select all</button>
      <button class="text-button" type="button" data-act="filter-none" data-value="${group}" ${noneOn ? 'disabled' : ''}>Clear</button>
    </div>${items}`
}

export function filterPopover(state: UiState): string {
  const { hiddenBots, hiddenPriorities } = state.prefs
  const todos = listTodos(state)
  const bots = filterBots(todos)
  const shownBots = bots.filter((name) => !hiddenBots.includes(name))
  const botGroup =
    bots.length === 0
      ? ''
      : filterGroup(
          'Bot',
          'bots',
          shownBots.length === bots.length,
          shownBots.length === 0,
          bots
            .map((name) =>
              checkItem(
                'filter-bot',
                name,
                name === NO_BOT ? '未绑定 Bot' : name,
                !hiddenBots.includes(name),
                icon('bot', 'lead')
              )
            )
            .join('')
        ) + '<div class="menu-rule"></div>'
  const priorityGroup = filterGroup(
    'Priority',
    'priorities',
    hiddenPriorities.length === 0,
    hiddenPriorities.length === PRIORITIES.length,
    PRIORITIES.map((priority) =>
      checkItem(
        'filter-priority',
        priority,
        PRIORITY_LABELS[priority],
        !hiddenPriorities.includes(priority),
        priorityDot(priority)
      )
    ).join('')
  )
  const tags = tagsOf(todos)
  const wanted = state.prefs.tags.map((tag) => tag.toLowerCase())
  const tagGroup =
    tags.length === 0
      ? ''
      : `<div class="menu-rule"></div><div class="menu-head"><span class="menu-title">Tags</span>
          <button class="text-button" type="button" data-act="filter-tags-clear" ${wanted.length === 0 ? 'disabled' : ''}>Clear</button></div>${tags
            .map((tag) =>
              checkItem('filter-tag', tag, `#${tag}`, wanted.includes(tag.toLowerCase()), icon('tag', 'lead'))
            )
            .join('')}`
  const dueGroup = `<div class="menu-rule"></div><div class="menu-head"><span class="menu-title">Due</span></div>${DUE_FILTERS.map(
    (due) =>
      `<button class="menu-item check-item" type="button" role="menuitemradio" aria-checked="${state.prefs.due === due}" data-act="filter-due" data-value="${due}"><span class="tick">${state.prefs.due === due ? icon('check') : ''}</span>${icon('calendar', 'lead')}<span class="grow">${DUE_FILTER_LABELS[due]}</span></button>`
  ).join('')}`
  return `<div class="popover filter-popover" role="menu">${botGroup}${priorityGroup}${tagGroup}${dueGroup}</div>`
}

interface OpenListCounts {
  total: number
  byList: Map<string, number>
}

function openCountsByList(todos: readonly Todo[]): OpenListCounts {
  const byList = new Map<string, number>()
  let total = 0
  for (const todo of todos) {
    if (todo.done || todo.archivedAt !== undefined) {
      continue
    }
    total += 1
    const listId = todo.list ?? DEFAULT_LIST
    byList.set(listId, (byList.get(listId) ?? 0) + 1)
  }
  return { total, byList }
}

export function listsPopover(state: UiState, openCounts = openCountsByList(state.todos)): string {
  const current = currentList(state.prefs)
  const all = (id: string) => state.todos.filter((todo) => (todo.list ?? DEFAULT_LIST) === id).length
  const shown = (id: string) => !state.allLists && id === current.id
  const allLists =
    state.prefs.lists.length > 1
      ? `<button class="menu-item check-item" type="button" role="menuitemradio" aria-checked="${state.allLists}" data-act="list-all" data-value=""><span class="tick">${state.allLists ? icon('check') : ''}</span><span class="grow truncate">${ALL_LISTS_TITLE}</span><span class="count">${openCounts.total}</span></button><div class="menu-rule"></div>`
      : ''
  const defaultTitle = state.prefs.lists.find((item) => item.id === DEFAULT_LIST)?.title ?? DEFAULT_TITLE
  const lists = state.prefs.lists
    .map((list) => {
      const title = e(list.title)
      if (state.confirmList === list.id) {
        const count = all(list.id)
        return `<div class="menu-confirm"><span class="grow">Delete "${title}"?${count > 0 ? ` (${count} → ${e(defaultTitle)})` : ''}</span>
            <button class="text-button" type="button" data-act="list-delete-no">Keep</button>
            <button class="text-button danger" type="button" data-act="list-delete-yes" data-value="${e(list.id)}">Delete</button></div>`
      }
      return `<div class="list-row">
        <button class="menu-item check-item" type="button" role="menuitemradio" aria-checked="${shown(list.id)}" data-act="list-pick" data-value="${e(list.id)}"><span class="tick">${shown(list.id) ? icon('check') : ''}</span><span class="grow truncate">${title}</span><span class="count">${openCounts.byList.get(list.id) ?? 0}</span></button>
        <span class="list-row-actions">
          ${iconButton('list-rename', 'edit', `Rename "${list.title}"`, `data-value="${e(list.id)}"`)}
          ${list.id === DEFAULT_LIST ? '' : iconButton('list-delete', 'trash', `Delete "${list.title}"`, `data-value="${e(list.id)}"`)}
        </span>
      </div>`
    })
    .join('')
  const item = (act: string, name: IconName, label: string, className = '') =>
    `<button class="menu-item ${className}" type="button" role="menuitem" data-act="${act}">${icon(name, 'lead')}<span class="grow">${label}</span></button>`
  const autoTick = `<button class="menu-item" type="button" role="menuitemcheckbox" aria-checked="${state.autoTickOnItemDone}" data-act="auto-tick-toggle" title="Automatically tick a to-do when its bound Bot Item becomes Done">${icon('circleCheck', 'lead')}<span class="grow menu-two"><span>Auto-tick on Item Done</span><span class="menu-sub truncate">${state.autoTickOnItemDone ? 'On' : 'Off'}</span></span></button>`
  const more = state.listsMore
    ? `<div class="menu-sub-items">
        ${state.allLists ? '' : item('export-markdown', 'download', 'Export this list (Markdown)')}
        ${item('export-json', 'download', 'Export a backup (JSON)')}
        ${state.allLists ? '' : item('import', 'upload', 'Import a file…')}
      </div>`
    : ''
  return `<div class="popover lists-popover" role="menu">
    <div class="menu-head"><span class="menu-title">Lists</span></div>
    ${allLists}
    ${lists}
    ${item('list-new', 'plus', 'New list')}
    <div class="menu-rule"></div>
    <button class="menu-item" type="button" role="menuitem" data-act="lists-more" aria-expanded="${state.listsMore}">${icon('download', 'lead')}<span class="grow">Export and import</span>${icon('chevron', `caret${state.listsMore ? ' open' : ''}`)}</button>
    ${more}
    <div class="menu-rule"></div>
    ${autoTick}
  </div>`
}

const PROGRESS_PARTS = [
  { key: 'done', label: 'done' },
  { key: 'working', label: 'in progress' },
  { key: 'needsYou', label: 'need you' },
  { key: 'open', label: 'to do' }
] as const

function progressBar(progress: Progress): string {
  if (progress.total === 0) {
    return ''
  }
  const parts = PROGRESS_PARTS.filter((part) => progress[part.key] > 0)
  const words = (part: (typeof PROGRESS_PARTS)[number]) =>
    `${progress[part.key]} ${part.key === 'needsYou' && progress.needsYou === 1 ? 'needs you' : part.label}`
  const percent = Math.round((progress.done / progress.total) * 100)
  const summaryText = `${progress.done} of ${progress.total} done, ${percent}%: ${parts.map(words).join(', ')}`
  return `<div class="list-progress">
    <div class="progress-track" role="img" aria-label="${e(summaryText)}">${parts
      .map((part) => `<span class="progress-part part-${part.key}" style="flex-grow:${progress[part.key]}" data-tip="${e(words(part))}"></span>`)
      .join('')}</div>
    <div class="progress-legend" aria-hidden="true"><span class="legend-item"><span class="legend-dot part-done"></span>${progress.done} of ${progress.total} done · ${percent}%</span><span class="grow"></span>${parts
      .filter((part) => part.key !== 'done')
      .map((part) => `<span class="legend-item"><span class="legend-dot part-${part.key}"></span>${words(part)}</span>`)
      .join('')}</div>
  </div>`
}

function categoryBar(state: UiState, openCounts: OpenListCounts): string {
  const current = currentList(state.prefs)
  const pills = state.prefs.lists
    .map((cat) => {
      const active = !state.allLists && current.id === cat.id
      return `<button class="cat-pill${active ? ' active' : ''}" type="button" role="tab" aria-selected="${active}" data-act="list-pick" data-value="${e(cat.id)}" data-drop-list="${e(cat.id)}"><span class="truncate">${e(cat.title)}</span><span class="pill-count">${openCounts.byList.get(cat.id) ?? 0}</span></button>`
    })
    .join('')
  return `<div class="category-bar" role="tablist" aria-label="Categories">
    <button class="cat-pill${state.allLists ? ' active' : ''}" type="button" role="tab" aria-selected="${state.allLists}" data-act="list-all">${ALL_LISTS_TITLE}<span class="pill-count">${openCounts.total}</span></button>
    ${pills}
    <button class="cat-pill cat-add" type="button" data-act="list-new" title="New category" aria-label="New category">${icon('plus')}</button>
  </div>`
}

export function header(state: UiState, now: number): string {
  const scopedTodos = listTodos(state)
  const counts = countsOf(scopedTodos, dayOf(now))
  const openCounts = openCountsByList(state.todos)
  const subtitle = [
    `${counts.open} open`,
    counts.urgent > 0 ? `${counts.urgent} urgent` : '',
    counts.overdue > 0 ? `<span class="overdue">${counts.overdue} overdue</span>` : ''
  ]
    .filter(Boolean)
    .join(' · ')
  const filtered = isFiltered(state)
  const filterOpen = state.popover === 'filter'
  const listsOpen = state.popover === 'lists'
  const title = shownTitle(state)
  const unnamed = state.prefs.lists.length === 1 && title === DEFAULT_TITLE
  const rename = state.allLists
    ? ''
    : `<button class="title-edit${unnamed ? ' unnamed' : ''}" type="button" data-act="title-edit" title="Rename" aria-label="Rename the list, now &quot;${e(title)}&quot;">${icon('edit')}</button>`
  return `<div class="header">
    <div class="grow">
      ${
        state.renaming
          ? `<input class="title-input" data-input="title" maxlength="${MAX_TITLE_LENGTH}" aria-label="List name" value="${e(title)}" autocomplete="off" spellcheck="false">`
          : `<div class="title-row anchor">
              <button class="title" type="button" data-act="lists-toggle" aria-expanded="${listsOpen}" title="Categories and settings"><span class="truncate">${e(title)}</span>${icon('chevron', 'title-caret')}</button>
              ${rename}
              ${listsOpen ? listsPopover(state, openCounts) : ''}
            </div>`
      }
      <div class="subtitle">${subtitle}</div>
    </div>
    ${iconButton('bot-refresh', 'refresh', state.botItemsLoading ? 'Refreshing Bots…' : 'Refresh Bots & Items', state.botItemsLoading ? 'disabled' : '', state.botItemsLoading ? 'spin' : '')}
    ${iconButton('search-toggle', 'search', state.searching ? 'Close search' : 'Search', `aria-expanded="${state.searching}"`)}
    <div class="anchor">
      ${iconButton('filter-toggle', 'filter', filtered ? 'Filter (active)' : 'Filter', `aria-expanded="${filterOpen}" ${filtered ? 'data-on="true"' : ''}`)}
      ${filterOpen ? filterPopover(state) : ''}
    </div>
    ${iconButton('add-toggle', state.adding ? 'close' : 'plus', state.adding ? 'Close' : 'New to-do')}
    ${categoryBar(state, openCounts)}
    ${progressBar(progressOf(scopedTodos))}
  </div>`
}

// --- summary line --------------------------------------------------------------------------

const VIEW_LABELS: Record<View, string> = { open: 'Open', done: 'Done', all: 'All', archived: 'Archived' }

export function summary(state: UiState, now: number): string {
  const today = dayOf(now)
  const shown = visibleTodos(state, today)
  const archived = state.prefs.view === 'archived'
  const doneShown = archived ? 0 : shown.filter((todo) => todo.done).length
  const sortOpen = state.popover === 'sort'
  const sortItem = (sort: Sort) =>
    `<button class="menu-item check-item" type="button" role="menuitemradio" aria-checked="${state.prefs.sort === sort}" data-act="sort" data-value="${sort}"><span class="tick">${state.prefs.sort === sort ? icon('check') : ''}</span><span class="grow">${SORT_LABELS[sort]}</span></button>`
  const clear = state.confirmClear
    ? `<span class="confirm">Delete ${doneShown} done?
        <button class="text-button" type="button" data-act="clear-no">Keep</button>
        <button class="text-button danger" type="button" data-act="clear-yes">Delete</button></span>`
    : doneShown > 0
      ? `<button class="text-button" type="button" data-act="archive-done" title="Put the done to-dos listed here away">Archive done</button><button class="text-button" type="button" data-act="clear-ask">Clear done</button>`
      : ''
  const counts = countsOf(listTodos(state), today)
  const viewOpen = state.popover === 'view'
  const viewItem = (view: View, count: number) =>
    `<button class="menu-item check-item" type="button" role="menuitemradio" aria-checked="${state.prefs.view === view}" data-act="tab" data-value="${view}"><span class="tick">${state.prefs.view === view ? icon('check') : ''}</span><span class="grow">${VIEW_LABELS[view]}</span><span class="count">${count}</span></button>`
  return `<div class="summary">
    <div class="anchor">
      <button class="view-button" type="button" data-act="view-toggle" aria-expanded="${viewOpen}" aria-label="Show ${VIEW_LABELS[state.prefs.view]} to-dos, ${shown.length} listed">${VIEW_LABELS[state.prefs.view]}<span class="count">${shown.length}</span>${icon('chevron')}</button>
      ${viewOpen ? `<div class="popover view-popover" role="menu">${viewItem('open', counts.open)}${viewItem('done', counts.done)}${viewItem('all', counts.open + counts.done)}<div class="menu-rule"></div>${viewItem('archived', counts.archived)}</div>` : ''}
    </div>
    <span class="grow"></span>
    ${clear}
    <div class="anchor">
      <button class="text-button sort-button" type="button" data-act="sort-toggle" aria-expanded="${sortOpen}">${SORT_LABELS[state.prefs.sort]}${icon('chevron')}</button>
      ${sortOpen ? `<div class="popover sort-popover" role="menu">${SORTS.map(sortItem).join('')}</div>` : ''}
    </div>
  </div>`
}

// --- Bot Item picker (reused on cards and inside New/Edit forms) ---------------------------

function statusBadge(status: BotItemBinding['status']): string {
  const key = status ?? 'unknown'
  const label = status ? BOT_ITEM_STATUS_LABELS[status] : 'Bound'
  return `<span class="bot-badge status-${key}">${label}</span>`
}

function botItemPicker(
  state: UiState,
  bind: BindState,
  current: BotItemBinding | undefined,
  target: { mode: 'row'; id: string } | { mode: 'form'; scope: 'add' | 'edit' }
): string {
  const scopeAttr = target.mode === 'form' ? `data-scope="${target.scope}"` : `data-id="${e(target.id)}"`
  const botAct = target.mode === 'form' ? 'form-bind-bot' : 'bind-bot'
  const pickAct = target.mode === 'form' ? 'form-bind-pick' : 'bind-pick'
  const toggleClosedAct = target.mode === 'form' ? 'form-bind-toggle-closed' : 'bind-toggle-closed'
  const inputName = target.mode === 'form' ? 'form-bind-search' : 'bind-search'
  const unbindBtn =
    current && target.mode === 'row'
      ? `<button class="text-button danger" type="button" data-act="unbind-item" data-id="${e(target.id)}">Unbind</button>`
      : current && target.mode === 'form'
        ? `<button class="text-button danger" type="button" data-act="form-bind-clear" data-scope="${target.scope}">Unbind</button>`
        : ''
  const closeAct = target.mode === 'form' ? 'form-bind-close' : 'row-close'

  const botNames = [...new Set([...state.bots.map((b) => b.name), ...state.botItems.map((i) => i.botName)])]
  const botPills =
    botNames.length > 0
      ? `<div class="bind-bots" role="tablist" aria-label="Filter by bot">
          <button class="bot-pill${bind.bot === '' ? ' active' : ''}" type="button" data-act="${botAct}" data-value="" ${scopeAttr}>All</button>
          ${botNames
            .map(
              (name) =>
                `<button class="bot-pill${bind.bot === name ? ' active' : ''}" type="button" data-act="${botAct}" data-value="${e(name)}" ${scopeAttr}>${e(name)}</button>`
            )
            .join('')}
        </div>`
      : ''

  const { closed, visible } = filterBotItems(state.botItems, bind)
  let body = ''
  if (state.botItemsLoading && !state.botItemsLoaded) {
    body = '<div class="muted bind-empty">Loading local Bot Items…</div>'
  } else if (state.botItems.length === 0) {
    body = '<div class="muted bind-empty">No local Bot Items found. Click refresh to retry.</div>'
  } else if (visible.length === 0) {
    body = `<div class="muted bind-empty">${
      bind.query.trim()
        ? 'No Bot Item matches your search.'
        : closed.length > 0
          ? `No open items. ${closed.length} closed.`
          : 'No items for this bot.'
    }</div>`
  } else {
    body = `<div class="bind-list" role="listbox" aria-label="Bot Items">${visible
      .map((item) => {
        const selected =
          current !== undefined &&
          ((current.uid && current.uid === item.uid) ||
            (current.botName.toLowerCase() === item.botName.toLowerCase() && current.itemNumber === item.number))
        return `<button class="bind-option${selected ? ' selected' : ''}" type="button" role="option" aria-selected="${selected}" data-act="${pickAct}" ${scopeAttr} data-uid="${e(item.uid)}">
          ${statusBadge(item.status)}
          <span class="bind-num">${e(item.botName)} #${item.number}</span>
          <span class="grow truncate bind-title">${e(item.title)}</span>
        </button>`
      })
      .join('')}</div>`
  }

  const closedToggle =
    !bind.query.trim() && closed.length > 0
      ? `<button class="text-button bind-closed-toggle" type="button" data-act="${toggleClosedAct}" ${scopeAttr}>${
          bind.showClosed ? `Hide closed (${closed.length})` : `Show closed (${closed.length})`
        }</button>`
      : ''

  return `<div class="section bind-section">
    <div class="bind-head">
      <span class="section-title grow">Bind Bot Item</span>
      ${iconButton('bot-refresh', 'refresh', 'Refresh Bot Items', state.botItemsLoading ? 'disabled' : '', state.botItemsLoading ? 'spin' : '')}
      ${unbindBtn}
      ${iconButton(closeAct, 'close', 'Close', target.mode === 'form' ? `data-scope="${target.scope}"` : '')}
    </div>
    ${botPills}
    <input class="field bind-search" type="search" data-input="${inputName}" ${scopeAttr} value="${e(bind.query)}" placeholder="Search #number or title…" aria-label="Search Bot Items" autocomplete="off" spellcheck="false">
    ${body}
    ${closedToggle}
  </div>`
}

// --- the task form -------------------------------------------------------------------------

export const NO_BOT_CHOICE = 'none'
export const BOT_PREFIX = 'b:'

function picker(
  state: UiState,
  field: 'bot' | 'priority' | 'list',
  scope: 'add' | 'edit',
  current: { lead: string; label: string },
  choices: { value: string; lead: string; label: string; selected: boolean }[],
  emptyHint = ''
): string {
  const open = state.picker?.field === field && state.picker.scope === scope
  const name = field === 'bot' ? '绑定 Bot' : field === 'list' ? 'List' : 'Priority'
  const listHtml = open
    ? `<div class="popover picker-popover" role="listbox" aria-label="${name}">${choices
        .map(
          (choice) =>
            `<button class="menu-item check-item" type="button" role="option" aria-selected="${choice.selected}" data-act="pick-${field}" data-scope="${scope}" data-value="${e(choice.value)}"><span class="tick">${choice.selected ? icon('check') : ''}</span>${choice.lead}<span class="grow truncate">${e(choice.label)}</span></button>`
        )
        .join('')}${emptyHint ? `<div class="picker-hint muted">${e(emptyHint)}</div>` : ''}</div>`
    : ''
  return `<div class="picker anchor grow">
      <button class="field select picker-button" type="button" data-act="picker-toggle" data-value="${field}" data-scope="${scope}" aria-haspopup="listbox" aria-expanded="${open}" aria-label="${name}: ${e(current.label)}">${current.lead}<span class="grow truncate">${e(current.label)}</span>${icon('chevron', 'caret')}</button>
      ${listHtml}
    </div>`
}

const TEXT_PLACEHOLDER =
  'Title, e.g. Fix the login redirect&#10;Details or a checklist. Type / for formatting.'

export function taskForm(state: UiState, form: TaskForm, scope: 'add' | 'edit'): string {
  const ready = form.text.trim().length > 0
  const body = form.preview
    ? `<div class="preview md">${form.text.trim() ? renderMarkdown(form.text, { readOnly: true }) : '<span class="muted">Nothing to preview.</span>'}</div>`
    : `<textarea class="field textarea" rows="3" data-input="text" data-scope="${scope}" placeholder="${TEXT_PLACEHOLDER}" aria-label="${scope === 'add' ? 'New to-do' : 'Edit to-do'}">${e(form.text)}</textarea>`
  const selectedListId = form.list && state.prefs.lists.some((item) => item.id === form.list) ? form.list : currentList(state.prefs).id
  const into = state.prefs.lists.find((item) => item.id === selectedListId) ?? currentList(state.prefs)
  const target =
    state.prefs.lists.length > 1
      ? `<div class="form-row">${picker(
          state,
          'list',
          scope,
          { lead: icon('list', 'lead'), label: into.title },
          state.prefs.lists.map((item) => ({ value: item.id, lead: icon('list', 'lead'), label: item.title, selected: item.id === into.id }))
        )}</div>`
      : ''
  const bots = botChoicesWithCurrent(state.availableBots, form.bot)
  const currentBotKey = form.bot ? botOptionKey(form.bot).toLowerCase() : ''
  const bindOpen = state.formBind?.scope === scope
  const formBotBar = form.botItem
    ? `<div class="form-bot-row">
        ${statusBadge(form.botItem.status)}
        <span class="bot-ref-plain">${e(form.botItem.botName)} #${form.botItem.itemNumber}</span>
        ${form.botItem.title ? `<span class="grow truncate muted">${e(form.botItem.title)}</span>` : '<span class="grow"></span>'}
        <button class="text-button" type="button" data-act="form-bind-toggle" data-scope="${scope}">Change</button>
        <button class="icon-button tiny-btn" type="button" data-act="form-bind-clear" data-scope="${scope}" title="Unbind Bot Item" aria-label="Unbind Bot Item">${icon('close')}</button>
      </div>`
    : `<div class="form-bot-row">
        <button class="text-button" type="button" data-act="form-bind-toggle" data-scope="${scope}">${icon('bot')}<span>Bind Bot Item…</span></button>
      </div>`
  return `<div class="form" data-scope="${scope}">
    ${body}
    ${target}
    <div class="form-row">
      ${picker(
        state,
        'bot',
        scope,
        { lead: icon('bot', 'lead'), label: form.bot ? botDisplayLabel(form.bot) : '暂不绑定' },
        [
          { value: NO_BOT_CHOICE, lead: icon('bot', 'lead'), label: '暂不绑定', selected: !form.bot },
          ...bots.map((bot) => {
            const key = botOptionKey(bot)
            return {
              value: BOT_PREFIX + key,
              lead: icon('bot', 'lead'),
              label: botDisplayLabel(bot),
              selected: currentBotKey === key.toLowerCase()
            }
          })
        ],
        bots.length === 0 ? '暂无可用 Bot' : ''
      )}
      ${picker(
        state,
        'priority',
        scope,
        { lead: priorityDot(form.priority, 'lead'), label: PRIORITY_LABELS[form.priority] },
        (['none', 'urgent', 'high', 'medium', 'low'] as Priority[]).map((p) => ({
          value: p,
          lead: priorityDot(p, 'lead'),
          label: PRIORITY_LABELS[p],
          selected: form.priority === p
        }))
      )}
    </div>
    <div class="form-row">
      <label class="input-wrap grow">${icon('tag', 'lead')}
        <input class="field" data-input="tags" data-scope="${scope}" placeholder="Tags, e.g. bug, idea" aria-label="Tags" autocomplete="off" spellcheck="false" value="${e(form.tags)}">
      </label>
      <label class="input-wrap date-wrap">${icon('calendar', 'lead')}
        <input class="field date${form.due ? '' : ' unset'}" type="date" data-input="due" data-scope="${scope}" aria-label="Due day" value="${e(form.due)}">
      </label>
    </div>
    ${formBotBar}
    ${bindOpen && state.formBind ? botItemPicker(state, state.formBind.bind, form.botItem, { mode: 'form', scope }) : ''}
    <div class="form-actions">
      <button class="text-button" type="button" data-act="form-preview" data-scope="${scope}">${form.preview ? 'Write' : 'Preview'}</button>
      <span class="grow"></span>
      <span class="hint">⌘↵</span>
      <button class="button ghost" type="button" data-act="form-cancel" data-scope="${scope}">Cancel</button>
      <button class="button primary" type="button" data-act="form-submit" data-scope="${scope}" ${ready ? '' : 'disabled'}>${scope === 'add' ? 'Add' : 'Save'}</button>
    </div>
  </div>`
}

export function slashMenu(commands: readonly SlashCommand[], active: number): string {
  if (commands.length === 0) {
    return `<div class="slash-empty">No match</div>`
  }
  return commands
    .map(
      (command, index) =>
        `<button class="menu-item slash-item" type="button" role="option" aria-selected="${index === active}" data-slash="${index}"><span class="glyph">${e(command.glyph)}</span><span class="grow">${e(command.label)}</span><span class="slash-hint">${e(command.hint)}</span></button>`
    )
    .join('')
}

export function composer(state: UiState): string {
  return state.adding ? `<div class="composer">${taskForm(state, state.draft, 'add')}</div>` : ''
}

// --- task rows -----------------------------------------------------------------------------

function menu(state: UiState, todo: Todo): string {
  const item = (act: string, name: IconName, label: string, className = '', extra = '') =>
    `<button class="menu-item ${className}" type="button" role="menuitem" data-act="${act}" data-id="${e(todo.id)}" ${extra}>${icon(name, 'lead')}<span class="grow">${label}</span></button>`
  if (todo.archivedAt !== undefined) {
    return `<div class="popover row-popover" role="menu">
      ${item('restore', 'undo', 'Restore')}
      <div class="menu-rule"></div>
      ${item('delete', 'trash', 'Delete', 'danger')}
    </div>`
  }
  const binding = todo.botItem
  return `<div class="popover row-popover" role="menu">
    ${item('bind', 'bot', binding ? 'Change Bot Item…' : 'Bind Bot Item…')}
    ${binding ? item('unbind-item', 'close', 'Unbind Bot Item') : ''}
    <div class="menu-rule"></div>
    ${item('edit', 'edit', 'Edit')}
    ${item('card-color-pick', 'palette', 'Card color…')}
    <div class="menu-rule"></div>
    ${item('move-up', 'up', 'Move up')}
    ${item('move-down', 'down', 'Move down')}
    ${state.prefs.lists.length > 1 ? item('move-list', 'move', 'Move to list…') : ''}
    <div class="menu-rule"></div>
    ${item('archive', 'archive', 'Archive')}
    ${item('delete', 'trash', 'Delete', 'danger')}
  </div>`
}

function cardColorSection(todo: Todo): string {
  const swatch = (value: string, label: string, on: boolean, inner: string) =>
    `<button class="swatch" type="button" role="radio" aria-checked="${on}" data-act="card-color" data-id="${e(todo.id)}" data-value="${value}" data-tip="${label}" aria-label="${label}">${inner}</button>`
  return `<div class="section">
    <div class="section-title">Card color</div>
    <div class="swatches" role="radiogroup" aria-label="Card color">${swatch('', 'Default', todo.color === undefined, '<span class="dot card-default"></span>')}${HUES.map((hue) =>
      swatch(hue, HUE_LABELS[hue], todo.color === hue, `<span class="dot pc-${hue}"></span>`)
    ).join('')}</div>
  </div>`
}

function moveSection(state: UiState, todo: Todo): string {
  const own = todo.list ?? DEFAULT_LIST
  return `<div class="section">
    <div class="section-title">Move to list</div>
    <div class="choices">${state.prefs.lists
      .filter((item) => item.id !== own)
      .map(
        (item) =>
          `<button class="choice" type="button" data-act="move-to" data-id="${e(todo.id)}" data-value="${e(item.id)}">${icon('list', 'lead')}<span class="grow truncate">${e(item.title)}</span></button>`
      )
      .join('')}</div>
  </div>`
}

function deleteSection(todo: Todo): string {
  return `<div class="section confirm-row">
    <span class="grow">Delete this to-do?</span>
    <button class="button ghost" type="button" data-act="row-close">Keep</button>
    <button class="button danger" type="button" data-act="delete-yes" data-id="${e(todo.id)}">Delete</button>
  </div>`
}

function sendBubble(state: UiState, todo: Todo, send: SendState): string {
  const choices = botChoicesWithCurrent(state.availableBots, send.bot ?? todo.bot)
  const selectedKey = send.bot ? botOptionKey(send.bot).toLowerCase() : ''

  const targetSection =
    !send.picking && send.bot
      ? `<div class="send-bubble-head">
          <span class="send-target-locked grow">
            <span class="muted">发给</span>
            <span class="send-bot-pill">${icon('bot')}<span class="truncate">${e(botDisplayLabel(send.bot))}</span></span>
          </span>
          <button class="text-button" type="button" data-act="send-switch-bot" data-id="${e(todo.id)}" ${send.sending ? 'disabled' : ''}>临时换人</button>
          ${iconButton('row-close', 'close', '关闭')}
        </div>`
      : `<div class="send-bubble-head">
          <span class="section-title grow">选择目标 Bot</span>
          ${iconButton('bot-refresh', 'refresh', '刷新 Bot 列表', state.botItemsLoading ? 'disabled' : '', state.botItemsLoading ? 'spin' : '')}
          ${iconButton('row-close', 'close', '关闭')}
        </div>
        ${
          choices.length === 0
            ? '<div class="muted send-empty">暂无可用 Bot，请检查 Orca 状态后刷新。</div>'
            : `<div class="send-bot-list" role="radiogroup" aria-label="选择目标 Bot">${choices
                .map((bot) => {
                  const key = botOptionKey(bot)
                  const active = key.toLowerCase() === selectedKey
                  return `<button class="bot-pill send-bot-opt${active ? ' active' : ''}" type="button" role="radio" aria-checked="${active}" data-act="send-pick-bot" data-id="${e(todo.id)}" data-value="${e(key)}" ${send.sending ? 'disabled' : ''}>${icon('bot')}<span class="truncate">${e(botDisplayLabel(bot))}</span></button>`
                })
                .join('')}</div>`
        }`

  return `<div class="section send-bubble" data-id="${e(todo.id)}">
    ${targetSection}
    <input class="field send-note-input" type="text" data-input="send-note" data-id="${e(todo.id)}" value="${e(send.note)}" placeholder="补充说明（可选，直接回车发送）" aria-label="补充说明" autocomplete="off" ${send.sending ? 'disabled' : ''}>
    <div class="send-bubble-foot">
      <label class="send-open-check">
        <input type="checkbox" data-input="send-open-after" data-id="${e(todo.id)}"${send.openAfterSend ? ' checked' : ''}${send.sending ? ' disabled' : ''}>
        <span>发完立即跳到新聊天</span>
      </label>
      <button class="button primary send-submit" type="button" data-act="send-submit" data-id="${e(todo.id)}" ${!send.bot || send.sending ? 'disabled' : ''}>${send.sending ? '发送中…' : '发送 ✈'}</button>
    </div>
  </div>`
}

function refTip(ref: string): string {
  return `${ref} is this to-do's address. Click to copy it.`
}

function botItemStrip(todo: Todo): string {
  const binding = todo.botItem
  if (!binding) {
    return ''
  }
  const openLabel = `Open ${binding.botName} #${binding.itemNumber} chat`
  const status = binding.status
  const summaryHtml =
    binding.summary && (status === 'needs_you' || status === 'waiting' || status === 'canceled')
      ? `<div class="bot-summary summary-${status}">${e(binding.summary)}</div>`
      : binding.autoTicked && todo.done
        ? `<div class="bot-summary summary-done">${icon('circleCheck')}<span>Auto-ticked from ${e(binding.botName)} #${binding.itemNumber}</span></div>`
        : ''
  return `<div class="bot-item-card${status ? ` card-status-${status}` : ''}">
    <div class="bot-item-line">
      <button class="bot-open grow" type="button" data-act="open-item" data-id="${e(todo.id)}" title="${e(openLabel)}" aria-label="${e(openLabel)}">
        ${statusBadge(status)}
        <span class="bot-ref">${e(binding.botName)} #${binding.itemNumber}</span>
        ${binding.title ? `<span class="bot-title grow truncate" title="${e(binding.title)}">${e(binding.title)}</span>` : '<span class="grow"></span>'}
      </button>
      ${todo.archivedAt === undefined ? `<button class="bot-unbind" type="button" data-act="unbind-item" data-id="${e(todo.id)}" title="Unbind ${e(binding.botName)} #${binding.itemNumber}" aria-label="Unbind ${e(binding.botName)} #${binding.itemNumber}">${icon('close')}</button>` : ''}
    </div>
    ${summaryHtml}
  </div>`
}

function isBotChatCoveredByItem(todo: Todo): boolean {
  const item = todo.botItem
  const chat = todo.botChat
  if (!item || !chat || chat.server) {
    return false
  }
  if (item.chatId && chat.chatId) {
    return item.chatId === chat.chatId
  }
  const sameBot =
    item.botId && chat.botId
      ? item.botId === chat.botId
      : item.botName.toLowerCase() === chat.botName.toLowerCase()
  return sameBot && (Boolean(item.chatId) || !chat.chatId)
}

function botChatStrip(todo: Todo): string {
  const chat = todo.botChat
  if (!chat || isBotChatCoveredByItem(todo)) {
    return ''
  }
  const label = chat.server ? `${chat.botName} (${chat.server}) · 新聊天` : `${chat.botName} · 新聊天`
  const tip = chat.server
    ? `远程 Bot ${chat.botName}（${chat.server}）新聊天`
    : `打开 ${chat.botName} 的新聊天${chat.title ? `：${chat.title}` : ''}`
  return `<div class="bot-chat-strip">
    <button class="bot-chat-link" type="button" data-act="open-bot-chat" data-id="${e(todo.id)}" title="${e(tip)}" aria-label="${e(tip)}">
      ${icon('chat')}
      <span class="bot-chat-label truncate">${e(label)}</span>
      <span class="bot-chat-arrow" aria-hidden="true">↗</span>
    </button>
  </div>`
}

const FOLD_LINES = 8
const FOLD_CHARS = 480

export function isLong(text: string): boolean {
  return text.split('\n').length > FOLD_LINES || text.length > FOLD_CHARS
}

export function row(state: UiState, todo: Todo, now: number, options: { showListChip?: boolean } = {}): string {
  const action = state.row?.id === todo.id ? state.row : null
  if (action?.kind === 'edit') {
    return `<li class="row editing priority-${priorityOf(todo)}" data-id="${e(todo.id)}">${taskForm(state, action.form, 'edit')}</li>`
  }
  const today = dayOf(now)
  const title = titleOf(todo)
  const priority = priorityOf(todo)
  const archived = todo.archivedAt !== undefined
  const progress = taskProgress(todo.text)
  const due = todo.due && !todo.done ? dueStatus(todo.due, today) : null
  const listTitle = state.prefs.lists.find((candidate) => candidate.id === (todo.list ?? DEFAULT_LIST))?.title ?? ''
  const showListChip = options.showListChip ?? state.allLists
  const meta = [
    showListChip
      ? `<button class="meta-item list-chip" type="button" data-act="list-pick" data-value="${e(todo.list ?? DEFAULT_LIST)}" data-tip="${e(listTitle)}" aria-label="${e(listTitle)}">${icon('list')}<span class="truncate">${e(listTitle)}</span></button>`
      : '',
    priority === 'none'
      ? ''
      : `<span class="meta-item priority-text priority-${priority}">${icon('flag')}${PRIORITY_LABELS[priority]}</span>`,
    todo.due
      ? `<span class="meta-item due${due ? ` due-${due}` : ''}">${icon('calendar')}${todo.done ? e(todo.due) : dueLabel(todo.due, today)}</span>`
      : '',
    progress.total > 0
      ? `<span class="meta-item progress" title="${progress.done} of ${progress.total} done"><span class="bar"><span style="width:${Math.round((progress.done / progress.total) * 100)}%"></span></span>${progress.done}/${progress.total}</span>`
      : '',
    todo.bot
      ? `<span class="meta-item bot-chip" title="绑定 Bot：${e(botDisplayLabel(todo.bot))}">${icon('bot')}<span class="truncate">${e(todo.bot.name)}${todo.bot.server ? `<span class="bot-server"> · ${e(todo.bot.server)}</span>` : ''}</span></span>`
      : '',
    ...(todo.tags ?? []).map((tag) => `<button class="chip" type="button" data-act="tag" data-value="${e(tag)}" title="Show only #${e(tag)}">#${e(tag)}</button>`),
    ...linksOf(todo.text).map(
      (link) =>
        `<button class="chip link-chip" type="button" data-act="link" data-href="${e(link.href)}" data-tip="Open ${e(link.href)}">${icon(LINK_ICONS[link.kind])}<span class="truncate">${e(link.label)}</span></button>`
    ),
    `<span class="meta-item">${icon('clock')}${ageOf(todo.createdAt, now)}</span>`,
    todo.ref
      ? `<button class="meta-item ref" type="button" data-act="copy-ref" data-value="${e(todo.ref)}" data-tip="${e(refTip(todo.ref))}" aria-label="Copy the address ${e(todo.ref)}">${e(todo.ref)}</button>`
      : ''
  ].join('')
  const below =
    action?.kind === 'send'
      ? sendBubble(state, todo, action.send)
      : action?.kind === 'bind'
        ? botItemPicker(state, action.bind, todo.botItem, { mode: 'row', id: todo.id })
        : action?.kind === 'move'
          ? moveSection(state, todo)
          : action?.kind === 'card-color'
            ? cardColorSection(todo)
            : action?.kind === 'delete'
              ? deleteSection(todo)
              : ''
  const long = isLong(todo.text)
  const folded = long && !state.expanded.includes(todo.id)
  const classes = ['row', `priority-${priority}`, todo.color ? `cc-${todo.color}` : '', todo.done ? 'done' : '', archived ? 'archived' : '', action ? 'active' : '']
    .filter(Boolean)
    .join(' ')
  const sendLabel = todo.bot ? `发给 ${todo.bot.name} ✈` : '发给 Bot ✈'
  return `<li class="${classes}" data-id="${e(todo.id)}">
    ${archived ? '<span class="grip-space"></span>' : `<span class="grip" draggable="true" role="button" tabindex="0" data-drag="${e(todo.id)}" title="Drag to re-order (or focus and press ↑ ↓)" aria-label="Re-order &quot;${e(title)}&quot;: drag, or press the up and down arrow keys">${icon('grip')}</span>`}
    <div class="row-main">
      <div class="row-actions anchor">
        ${archived ? '' : `<button class="send-trigger${action?.kind === 'send' ? ' active' : ''}" type="button" data-act="send-toggle" data-id="${e(todo.id)}" aria-expanded="${action?.kind === 'send'}" title="${e(sendLabel)}"><span class="truncate">${e(sendLabel)}</span></button>`}
        ${archived ? '' : iconButton('done', todo.done ? 'undo' : 'check', `${todo.done ? 'Reopen' : 'Mark done'} "${title}"`, `data-id="${e(todo.id)}"`)}
        ${iconButton('menu', 'more', `Actions for "${title}"`, `data-id="${e(todo.id)}" aria-expanded="${action?.kind === 'menu'}"`)}
        ${action?.kind === 'menu' ? menu(state, todo) : ''}
      </div>
      <div class="md${folded ? ' folded' : ''}">${renderMarkdown(todo.text, { boxId: todo.id, readOnly: archived })}</div>
      ${long ? `<button class="text-button fold-toggle" type="button" data-act="fold" data-id="${e(todo.id)}">${folded ? 'Show more' : 'Show less'}</button>` : ''}
      ${botItemStrip(todo)}
      ${botChatStrip(todo)}
      <div class="meta">${meta}</div>
    </div>
    ${below}
  </li>`
}

const EMPTY: Record<View, { title: string; detail: string }> = {
  open: { title: 'All done', detail: 'Nothing is open.' },
  done: { title: 'Nothing done yet', detail: 'To-dos you finish are listed here.' },
  all: { title: 'No to-dos', detail: 'Press + to add one.' },
  archived: { title: 'Nothing archived', detail: 'Done to-dos you put away are kept here.' }
}

export function list(state: UiState, now: number): string {
  const today = dayOf(now)
  const heading = (text: string, count?: number) =>
    `<li class="group-label" role="presentation">${text}${count === undefined ? '' : `<span class="count">${count}</span>`}</li>`

  if (state.allLists) {
    const { pinned, groups } = groupedVisibleTodos(state, today)
    if (pinned.length > 0 || groups.length > 0) {
      const parts: string[] = []
      if (pinned.length > 0) {
        parts.push(heading('Needs you', pinned.length))
        parts.push(...pinned.map((todo) => row(state, todo, now, { showListChip: true })))
      }
      for (const group of groups) {
        parts.push(
          `<li class="cat-group-head${group.collapsed ? ' collapsed' : ''}" data-list-id="${e(group.list.id)}">
            <button class="cat-group-toggle" type="button" data-act="group-toggle" data-value="${e(group.list.id)}" aria-expanded="${!group.collapsed}">
              ${icon('chevron', 'group-caret')}
              <span class="cat-group-title truncate">${e(group.list.title)}</span>
              <span class="count">${group.todos.length}</span>
            </button>
          </li>`
        )
        if (!group.collapsed) {
          parts.push(...group.todos.map((todo) => row(state, todo, now, { showListChip: false })))
        }
      }
      return `<ul class="rows">${parts.join('')}</ul>`
    }
  } else {
    const shown = visibleTodos(state, today)
    if (shown.length > 0) {
      const waiting = shown.filter(needsYou).length
      const rows = shown.map((todo) => row(state, todo, now))
      return waiting === 0
        ? `<ul class="rows">${rows.join('')}</ul>`
        : `<ul class="rows">${heading('Needs you', waiting)}${rows.slice(0, waiting).join('')}${
            rows.length > waiting ? heading('Everything else') : ''
          }${rows.slice(waiting).join('')}</ul>`
    }
  }
  const narrowed = inView(state).length > 0
  const nothing = listTodos(state).filter((todo) => todo.archivedAt === undefined).length === 0
  const empty = narrowed ? null : nothing && state.prefs.view !== 'archived' ? EMPTY.all : EMPTY[state.prefs.view]
  return `<div class="empty">
    ${icon(empty ? 'circleCheck' : 'search', 'empty-icon')}
    <div class="empty-title">${empty ? empty.title : 'No match'}</div>
    <div class="empty-detail">${empty ? empty.detail : 'No to-do matches the search and filters.'}</div>
  </div>`
}

export function toast(state: UiState): string {
  if (!state.toast) {
    return ''
  }
  const undo = state.toast.undo ? `<button class="text-button toast-undo" type="button" data-act="undo">Undo</button>` : ''
  return `<div class="toast ${state.toast.tone}" role="status"><span class="grow">${e(state.toast.text)}</span>${undo}${iconButton('toast-close', 'close', 'Dismiss')}</div>`
}
