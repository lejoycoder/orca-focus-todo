// The panel's markup, as pure functions from state to HTML strings. Nothing here touches the
// DOM, so every region is unit-tested in Node. Whatever comes from a task or from Orca is
// escaped; controls say what they do with `data-act` (a click) or `data-input` (a value), which
// src/ui/main.ts turns into state changes.
import {
  doneFilterSummary,
  doneTimeBounds,
  formatDoneAt,
  formatDoneAtFull
} from '../core/doneFilter.ts'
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
  sameLocalBot,
  stripBotChatTitlePrefix,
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
  canContinueTodoChat,
  currentList,
  DEFAULT_TITLE,
  DONE_RANGE_LABELS,
  DONE_RANGES,
  doneFilterOf,
  DUE_FILTER_LABELS,
  DUE_FILTERS,
  filterBotChats,
  filterBotItems,
  filterBots,
  groupedVisibleTodos,
  initialSendBot,
  inView,
  isDoneExpanded,
  isDoneFilterActive,
  isFiltered,
  listTodos,
  MAX_TITLE_LENGTH,
  NO_BOT,
  SORT_LABELS,
  SORTS,
  visibleDoneByRange,
  visibleDoneTodos,
  visibleOpenTodos,
  visibleTodos,
  type BindChatState,
  type BindState,
  type DoneRange,
  type SendState,
  type Sort,
  type TaskForm,
  type UiState
} from './state.ts'

const e = escapeHtml

const ICONS = {
  plus: '<path d="M5 12h14M12 5v14"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  filter: '<path d="M3 6h18M7 12h10M10 18h4"/>',
  sort: '<path d="M7 15V5M7 5 4 8M7 5l3 3M17 9v10m0 0-3-3m3 3 3-3"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  circleCheck: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 4.5-5"/>',
  grip: '<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>',
  send: '<path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4 20-7Z"/>',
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

function doneDateInputs(state: UiState, scope: 'popover' | 'bar', now: number): string {
  const bounds = doneTimeBounds(doneFilterOf(state), now)
  const hint =
    bounds.swapped && bounds.from && bounds.to
      ? `<div class="done-range-hint">已按 ${e(bounds.from)} ~ ${e(bounds.to)} 匹配</div>`
      : ''
  return `<div class="done-date-range">
      <input class="field date-sm${state.doneFrom ? '' : ' unset'}" type="date" data-input="done-from" data-scope="${scope}" value="${e(state.doneFrom)}" aria-label="开始日期">
      <span class="done-date-sep" aria-hidden="true">~</span>
      <input class="field date-sm${state.doneTo ? '' : ' unset'}" type="date" data-input="done-to" data-scope="${scope}" value="${e(state.doneTo)}" aria-label="结束日期">
    </div>${hint}`
}

export function filterPopover(state: UiState, now = Date.now()): string {
  const { hiddenBots, hiddenPriorities } = state.prefs
  const todos = listTodos(state)
  const doneActive = isDoneFilterActive(state)
  const showDateInputs = state.doneRange === 'range' || Boolean(state.doneFrom.trim() || state.doneTo.trim())
  const doneGroup = `<div class="menu-head">
      <span class="menu-title">完成时间</span>
      <button class="text-button" type="button" data-act="done-range-clear" ${doneActive ? '' : 'disabled'}>清除</button>
    </div>
    <div class="done-filter-section">
      <div class="done-preset-pills" role="group" aria-label="完成时间筛选">
        ${DONE_RANGES.map(
          (mode) =>
            `<button class="done-preset-pill${state.doneRange === mode ? ' active' : ''}" type="button" data-act="filter-done-range" data-value="${mode}" aria-pressed="${state.doneRange === mode}">${DONE_RANGE_LABELS[mode]}</button>`
        ).join('')}
      </div>
      ${showDateInputs ? doneDateInputs(state, 'popover', now) : ''}
      <label class="done-archived-check">
        <input type="checkbox" data-input="done-include-archived"${state.prefs.includeArchivedDone ? ' checked' : ''}>
        <span>包含已归档任务</span>
      </label>
    </div>
    <div class="menu-rule"></div>`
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
  const resetFooter = isFiltered(state)
    ? `<div class="menu-rule"></div><button class="menu-item filter-reset-btn" type="button" data-act="filter-reset-all">${icon('undo', 'lead')}<span class="grow">重置全部筛选</span></button>`
    : ''
  return `<div class="popover filter-popover" role="menu">${doneGroup}${botGroup}${priorityGroup}${tagGroup}${dueGroup}${resetFooter}</div>`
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

export function listsPopover(state: UiState): string {
  const current = currentList(state.prefs)
  const title = state.allLists ? ALL_LISTS_TITLE : e(current.title)
  const count = state.todos.filter((todo) => (todo.list ?? DEFAULT_LIST) === current.id).length
  const defaultTitle = state.prefs.lists.find((item) => item.id === DEFAULT_LIST)?.title ?? DEFAULT_TITLE
  const archivedCount = listTodos(state).filter((todo) => todo.archivedAt !== undefined).length
  const item = (act: string, name: IconName, label: string, className = '', extra = '') =>
    `<button class="menu-item ${className}" type="button" role="menuitem" data-act="${act}" ${extra}>${icon(name, 'lead')}<span class="grow">${label}</span></button>`
  const manage = state.allLists
    ? ''
    : `${
        state.confirmList === current.id
          ? `<div class="menu-confirm"><span class="grow">Delete "${title}"?${count > 0 ? ` (${count} → ${e(defaultTitle)})` : ''}</span>
          <button class="text-button" type="button" data-act="list-delete-no">Keep</button>
          <button class="text-button danger" type="button" data-act="list-delete-yes" data-value="${e(current.id)}">Delete</button></div>`
          : `${item('list-rename', 'edit', 'Rename category', '', `data-value="${e(current.id)}"`)}
         ${current.id === DEFAULT_LIST ? '' : item('list-delete', 'trash', 'Delete category', 'danger', `data-value="${e(current.id)}"`)}`
      }<div class="menu-rule"></div>`
  const archivedToggle = `<button class="menu-item" type="button" role="menuitemcheckbox" aria-checked="${state.prefs.view === 'archived'}" data-act="tab" data-value="${state.prefs.view === 'archived' ? 'open' : 'archived'}">${icon('archive', 'lead')}<span class="grow">Archived</span><span class="count">${archivedCount}</span></button>`
  const autoTick = `<button class="menu-item" type="button" role="menuitemcheckbox" aria-checked="${state.autoTickOnItemDone}" data-act="auto-tick-toggle" title="Automatically tick a to-do when its bound Bot Item becomes Done">${icon('circleCheck', 'lead')}<span class="grow menu-two"><span>Auto-tick on Item Done</span><span class="menu-sub truncate">${state.autoTickOnItemDone ? 'On' : 'Off'}</span></span></button>`
  const more = state.listsMore
    ? `<div class="menu-sub-items">
        ${state.allLists ? '' : item('export-markdown', 'download', 'Export this list (Markdown)')}
        ${item('export-json', 'download', 'Export a backup (JSON)')}
        ${item('import', 'upload', 'Import a file…')}
      </div>`
    : ''
  return `<div class="popover lists-popover" role="menu">
    <div class="menu-head"><span class="menu-title truncate">${title}</span></div>
    ${manage}
    ${archivedToggle}
    <button class="menu-item" type="button" role="menuitem" data-act="lists-more" aria-expanded="${state.listsMore}">${icon('download', 'lead')}<span class="grow">Export and import</span>${icon('chevron', `caret${state.listsMore ? ' open' : ''}`)}</button>
    ${more}
    <div class="menu-rule"></div>
    ${autoTick}
  </div>`
}

export function sortPopover(state: UiState): string {
  const sortItem = (sort: Sort) =>
    `<button class="menu-item check-item" type="button" role="menuitemradio" aria-checked="${state.prefs.sort === sort}" data-act="sort" data-value="${sort}"><span class="tick">${state.prefs.sort === sort ? icon('check') : ''}</span><span class="grow">${SORT_LABELS[sort]}</span></button>`
  return `<div class="popover sort-popover" role="menu"><div class="menu-head"><span class="menu-title">Sort</span></div>${SORTS.map(sortItem).join('')}</div>`
}

function categoryBar(state: UiState, openCounts: OpenListCounts): string {
  const current = currentList(state.prefs)
  const listsOpen = state.popover === 'lists'
  const allPill = state.allLists
    ? `<span class="cat-pill active has-manage"><button class="cat-pill-main" type="button" role="tab" aria-selected="true" data-act="list-all"><span class="truncate">${ALL_LISTS_TITLE}</span><span class="pill-count">${openCounts.total}</span></button><button class="cat-pill-manage" type="button" data-act="lists-toggle" aria-haspopup="menu" aria-expanded="${listsOpen}" title="全局操作与设置" aria-label="全局操作与设置">${icon('chevron', 'cat-caret')}</button></span>`
    : `<button class="cat-pill" type="button" role="tab" aria-selected="false" data-act="list-all">${ALL_LISTS_TITLE}<span class="pill-count">${openCounts.total}</span></button>`
  const pills = state.prefs.lists
    .map((cat) => {
      const active = !state.allLists && current.id === cat.id
      if (active && state.renaming) {
        return `<input class="cat-rename-input" data-input="title" maxlength="${MAX_TITLE_LENGTH}" aria-label="List name" value="${e(cat.title)}" autocomplete="off" spellcheck="false">`
      }
      if (active) {
        return `<span class="cat-pill active has-manage" data-drop-list="${e(cat.id)}"><button class="cat-pill-main" type="button" role="tab" aria-selected="true" data-act="list-pick" data-value="${e(cat.id)}"><span class="truncate">${e(cat.title)}</span><span class="pill-count">${openCounts.byList.get(cat.id) ?? 0}</span></button><button class="cat-pill-manage" type="button" data-act="lists-toggle" aria-haspopup="menu" aria-expanded="${listsOpen}" title="管理分类「${e(cat.title)}」" aria-label="管理分类「${e(cat.title)}」">${icon('chevron', 'cat-caret')}</button></span>`
      }
      return `<button class="cat-pill" type="button" role="tab" aria-selected="false" data-act="list-pick" data-value="${e(cat.id)}" data-drop-list="${e(cat.id)}"><span class="truncate">${e(cat.title)}</span><span class="pill-count">${openCounts.byList.get(cat.id) ?? 0}</span></button>`
    })
    .join('')
  return `<div class="category-bar-wrap anchor">
    <div class="category-bar" role="tablist" aria-label="Categories">
      ${allPill}
      ${pills}
      <button class="cat-pill cat-add" type="button" data-act="list-new" title="New category" aria-label="New category">${icon('plus')}</button>
    </div>
    ${listsOpen ? listsPopover(state) : ''}
  </div>`
}

export function header(state: UiState, now: number): string {
  const openCounts = openCountsByList(state.todos)
  const doneActive = isDoneFilterActive(state)
  const todayActive = state.doneRange === 'today'
  const needsYouCount =
    state.prefs.view === 'archived' || doneActive ? 0 : visibleOpenTodos(state, dayOf(now)).filter(needsYou).length
  const filtered = isFiltered(state)
  const filterOpen = state.popover === 'filter'
  const sortOpen = state.popover === 'sort'
  const needsYouBadge =
    needsYouCount > 0
      ? `<button class="needs-you-pill" type="button" data-act="jump-needs-you" title="定位到等你拍板任务" aria-label="${needsYouCount} 等你拍板"><span class="truncate">${needsYouCount} 等你拍板</span></button>`
      : ''
  const todayBtnLabel = todayActive ? '退出今天完成筛选' : '只看今天完成的任务'
  return `<div class="header">
    <div class="header-top">
      <div class="header-brand">
        <span class="brand-title">Focus Todo</span>
        ${needsYouBadge}
      </div>
      <div class="header-tools">
        ${iconButton('sort-toggle', 'sort', `Sort: ${SORT_LABELS[state.prefs.sort]}`, `aria-expanded="${sortOpen}"`)}
        ${iconButton('search-toggle', 'search', state.searching ? 'Close search' : 'Search', `aria-expanded="${state.searching}"`)}
        ${iconButton('filter-toggle', 'filter', filtered ? 'Filter (active)' : 'Filter', `aria-expanded="${filterOpen}"${filtered ? ' data-on="true"' : ''}`)}
        <button class="done-today-btn" type="button" data-act="done-today-toggle" aria-pressed="${todayActive}"${todayActive ? ' data-on="true"' : ''} title="${todayBtnLabel}" aria-label="${todayActive ? '退出今天完成筛选' : '今天完成'}">${icon('circleCheck')}<span>今日</span></button>
        ${iconButton('bot-refresh', 'refresh', state.botItemsLoading ? 'Refreshing Bots…' : 'Refresh Bots & Items', state.botItemsLoading ? 'disabled' : '', state.botItemsLoading ? 'spin' : '')}
        <button class="add-primary-btn${state.adding ? ' active' : ''}" type="button" data-act="add-toggle" title="${state.adding ? 'Close' : 'New to-do'}" aria-label="${state.adding ? 'Close' : 'New to-do'}" aria-expanded="${state.adding}">${icon(state.adding ? 'close' : 'plus')}<span>${state.adding ? '关闭' : '新建'}</span></button>
      </div>
      ${sortOpen ? sortPopover(state) : ''}
      ${filterOpen ? filterPopover(state, now) : ''}
    </div>
    ${categoryBar(state, openCounts)}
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
        ${form.botItem.title ? `<span class="grow truncate muted" title="${e(form.botItem.title)}">${e(form.botItem.title)}</span>` : '<span class="grow"></span>'}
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
  const chat = todo.botChat
  return `<div class="popover row-popover" role="menu">
    ${item('bind', 'bot', binding ? 'Change Bot Item…' : 'Bind Bot Item…')}
    ${binding ? item('unbind-item', 'close', 'Unbind Bot Item') : ''}
    ${item('bind-chat', 'chat', chat ? 'Change Bot Chat…' : 'Bind Bot Chat…')}
    ${chat ? item('unbind-chat', 'close', 'Unbind Bot Chat') : ''}
    <div class="menu-rule"></div>
    ${item('edit', 'edit', 'Edit')}
    ${item('card-color-pick', 'palette', 'Card color…')}
    ${state.prefs.lists.length > 1 ? item('move-list', 'move', 'Move to list…') : ''}
    <div class="menu-rule"></div>
    ${item('archive', 'archive', 'Archive')}
    ${item('delete', 'trash', 'Delete', 'danger')}
  </div>`
}

function botChatPicker(state: UiState, todo: Todo, bindChat: BindChatState, now: number): string {
  const unbindBtn = todo.botChat
    ? `<button class="text-button danger" type="button" data-act="unbind-chat" data-id="${e(todo.id)}">Unbind</button>`
    : ''
  const remoteHint = todo.bot?.server
    ? `<div class="muted bind-chat-hint">远程 Bot「${e(todo.bot.name)} · ${e(todo.bot.server)}」暂不支持选择本地对话，以下仅列出本机 Bot 对话。</div>`
    : ''
  const botNames = [...new Set([...state.bots.map((b) => b.name), ...state.botChats.map((c) => c.botName)])]
  const botPills =
    botNames.length > 0
      ? `<div class="bind-bots" role="tablist" aria-label="Filter chats by local bot">
          <button class="bot-pill${bindChat.bot === '' ? ' active' : ''}" type="button" data-act="bind-chat-bot" data-value="" data-id="${e(todo.id)}">All</button>
          ${botNames
            .map(
              (name) =>
                `<button class="bot-pill${bindChat.bot === name ? ' active' : ''}" type="button" data-act="bind-chat-bot" data-value="${e(name)}" data-id="${e(todo.id)}">${e(name)}</button>`
            )
            .join('')}
        </div>`
      : ''

  const visible = filterBotChats(state.botChats, bindChat)
  let body = ''
  if (state.botChatsLoading && !state.botChatsLoaded) {
    body = '<div class="muted bind-empty">Loading local Bot chats…</div>'
  } else if (state.botChats.length === 0) {
    body = '<div class="muted bind-empty">No active local Bot chats found. Click refresh to retry.</div>'
  } else if (visible.length === 0) {
    body = `<div class="muted bind-empty">${bindChat.query.trim() ? 'No Bot chat matches your search.' : 'No active chats for this bot.'}</div>`
  } else {
    body = `<div class="bind-list" role="listbox" aria-label="Bot Chats">${visible
      .map((chat) => {
        const selected =
          todo.botChat !== undefined &&
          !todo.botChat.server &&
          todo.botChat.chatId === chat.id &&
          sameLocalBot({ name: todo.botChat.botName, id: todo.botChat.botId }, { name: chat.botName, id: chat.botId })
        const displayTitle = stripBotChatTitlePrefix(chat.title) || (chat.home ? 'Home' : chat.id)
        const redundantHomeTitle = chat.home === true && displayTitle.toLowerCase() === 'home'
        const age = chat.lastActivityAt !== undefined ? `<span class="chat-age">${e(ageOf(chat.lastActivityAt, now))}</span>` : ''
        return `<button class="bind-option${selected ? ' selected' : ''}" type="button" role="option" aria-selected="${selected}" data-act="bind-chat-pick" data-id="${e(todo.id)}" data-bot-name="${e(chat.botName)}" data-chat-id="${e(chat.id)}" title="${e(`${chat.botName} · ${displayTitle}`)}">
          <span class="bind-num">${e(chat.botName)}</span>
          ${chat.home ? '<span class="chat-home-badge">Home</span>' : ''}
          ${redundantHomeTitle ? '<span class="grow"></span>' : `<span class="grow truncate bind-title">${e(displayTitle)}</span>`}
          ${age}
        </button>`
      })
      .join('')}</div>`
  }

  return `<div class="section bind-section bind-chat-section">
    <div class="bind-head">
      <span class="section-title grow">Bind Bot Chat</span>
      ${iconButton('bot-chats-refresh', 'refresh', 'Refresh Bot Chats', state.botChatsLoading ? 'disabled' : '', state.botChatsLoading ? 'spin' : '')}
      ${unbindBtn}
      ${iconButton('row-close', 'close', 'Close')}
    </div>
    ${remoteHint}
    ${botPills}
    <input class="field bind-search" type="search" data-input="bind-chat-search" data-id="${e(todo.id)}" value="${e(bindChat.query)}" placeholder="搜索对话标题或 Bot…" aria-label="Search Bot Chats" autocomplete="off" spellcheck="false">
    ${body}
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
  const continuable = canContinueTodoChat(todo, send.bot)
  const isExisting = continuable && send.mode === 'existing'
  const boundChatTitle = stripBotChatTitlePrefix(todo.botChat?.title) || '当前对话'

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

  const modeSection = continuable
    ? `<div class="send-mode-row">
        <div class="send-mode-switch" role="radiogroup" aria-label="发送方式">
          <button class="send-mode-btn${isExisting ? ' active' : ''}" type="button" role="radio" aria-checked="${isExisting}" data-act="send-mode" data-id="${e(todo.id)}" data-value="existing" ${send.sending ? 'disabled' : ''}>续发当前对话</button>
          <button class="send-mode-btn${!isExisting ? ' active' : ''}" type="button" role="radio" aria-checked="${!isExisting}" data-act="send-mode" data-id="${e(todo.id)}" data-value="new" ${send.sending ? 'disabled' : ''}>另开新聊天</button>
        </div>
        ${isExisting ? `<div class="send-chat-summary" title="${e(boundChatTitle)}">${icon('chat')}<span class="grow truncate">${e(boundChatTitle)}</span></div>` : ''}
      </div>`
    : ''

  return `<div class="section send-bubble" data-id="${e(todo.id)}">
    ${targetSection}
    ${modeSection}
    <input class="field send-note-input" type="text" data-input="send-note" data-id="${e(todo.id)}" value="${e(send.note)}" placeholder="补充说明（可选，直接回车发送）" aria-label="补充说明" autocomplete="off" ${send.sending ? 'disabled' : ''}>
    <div class="send-bubble-foot">
      <label class="send-open-check">
        <input type="checkbox" data-input="send-open-after" data-id="${e(todo.id)}"${send.openAfterSend ? ' checked' : ''}${send.sending ? ' disabled' : ''}>
        <span>${isExisting ? '发完立即跳到该对话' : '发完立即跳到新聊天'}</span>
      </label>
      <button class="button primary send-submit" type="button" data-act="send-submit" data-id="${e(todo.id)}" ${!send.bot || send.sending ? 'disabled' : ''}>${send.sending ? '发送中…' : isExisting ? '续发 ✈' : '发送 ✈'}</button>
    </div>
  </div>`
}

function botItemTooltip(binding: BotItemBinding): string {
  const headline = binding.title
    ? `${binding.botName} #${binding.itemNumber} · ${binding.title}`
    : `${binding.botName} #${binding.itemNumber}`
  const body = binding.detail?.trim() || binding.summary?.trim()
  return [headline, ...(body ? [body] : []), '点击打开对话'].join('\n')
}

function botItemStrip(todo: Todo): string {
  const binding = todo.botItem
  if (!binding) {
    return ''
  }
  const openLabel = `Open ${binding.botName} #${binding.itemNumber} chat`
  const tooltip = botItemTooltip(binding)
  const status = binding.status
  const summaryHtml =
    binding.summary && (status === 'needs_you' || status === 'waiting' || status === 'canceled')
      ? `<span class="bot-summary summary-${status}">${e(binding.summary)}</span>`
      : binding.autoTicked && todo.done
        ? `<span class="bot-summary summary-done">${icon('circleCheck')}<span>Auto-ticked from ${e(binding.botName)} #${binding.itemNumber}</span></span>`
        : ''
  const unbindHtml =
    todo.archivedAt === undefined
      ? `<button class="bot-unbind" type="button" data-act="unbind-item" data-id="${e(todo.id)}" title="Unbind ${e(binding.botName)} #${binding.itemNumber}" aria-label="Unbind ${e(binding.botName)} #${binding.itemNumber}">${icon('close')}</button>`
      : ''
  return `<div class="bot-item-card${status ? ` card-status-${status}` : ''}${unbindHtml ? ' has-unbind' : ''}">
    <button class="bot-open" type="button" data-act="open-item" data-id="${e(todo.id)}" title="${e(tooltip)}" aria-label="${e(openLabel)}">
      <span class="bot-item-line">
        ${statusBadge(status)}
        <span class="bot-ref">${e(binding.botName)} #${binding.itemNumber}</span>
      </span>
      ${summaryHtml}
    </button>
    ${unbindHtml}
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
  const sameBot = sameLocalBot({ name: item.botName, id: item.botId }, { name: chat.botName, id: chat.botId })
  return sameBot && (Boolean(item.chatId) || !chat.chatId)
}

export const CHAT_TITLE_PREVIEW_CHARS = 12

/** Truncates a Bot chat title to its leading characters for compact card display. */
export function truncateChatTitle(title: string, maxChars = CHAT_TITLE_PREVIEW_CHARS): string {
  const normalized = title.trim().replace(/\s+/g, ' ')
  const chars = Array.from(normalized)
  if (chars.length <= maxChars) {
    return normalized
  }
  return `${chars.slice(0, maxChars).join('').trimEnd()}…`
}

function botChatStrip(todo: Todo): string {
  const chat = todo.botChat
  if (!chat || isBotChatCoveredByItem(todo)) {
    return ''
  }
  const chatTitle = stripBotChatTitlePrefix(chat.title)
  const suffix = chatTitle ? truncateChatTitle(chatTitle) : '新聊天'
  const label = chat.server ? `${chat.botName} (${chat.server}) · ${suffix}` : `${chat.botName} · ${suffix}`
  const tip = chat.server
    ? `远程 Bot ${chat.botName}（${chat.server}）${chatTitle ? `：${chatTitle}` : '新聊天'}`
    : chatTitle
      ? `打开 ${chat.botName} 对话：${chatTitle}`
      : `打开 ${chat.botName} 的新聊天`
  return `<div class="bot-chat-strip">
    <button class="bot-chat-link" type="button" data-act="open-bot-chat" data-id="${e(todo.id)}" title="${e(tip)}" aria-label="${e(tip)}">
      ${icon('chat')}
      <span class="bot-chat-label truncate">${e(label)}</span>
      <span class="bot-chat-arrow" aria-hidden="true">↗</span>
    </button>
  </div>`
}

function sendTooltipOf(todo: Todo): string {
  const target = initialSendBot(todo)
  if (target && canContinueTodoChat(todo, target) && todo.botChat) {
    const chatTitle = stripBotChatTitlePrefix(todo.botChat.title)
    return chatTitle ? `续发到 ${todo.botChat.botName} · ${chatTitle}` : `续发到 ${todo.botChat.botName} 对话`
  }
  if (target) {
    return `发给 ${target.name}`
  }
  return '发给 Bot'
}

const FOLD_LINES = 5
const FOLD_LINE_UNITS = 42

function charVisualUnits(char: string): number {
  const cp = char.codePointAt(0) ?? 0
  if (
    cp >= 0x1100 &&
    (cp <= 0x115f ||
      cp === 0x2329 ||
      cp === 0x232a ||
      (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe10 && cp <= 0xfe19) ||
      (cp >= 0xfe30 && cp <= 0xfe6f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x1f300 && cp <= 0x1faff) ||
      (cp >= 0x20000 && cp <= 0x3fffd))
  ) {
    return 2
  }
  return 1
}

/** Estimates rendered visual line count in a narrow (~360px) sidebar card body, counting CJK/fullwidth chars as 2 units. */
export function estimateVisualLines(text: string): number {
  if (!text) {
    return 0
  }
  let lines = 0
  for (const rawLine of text.split(/\r?\n/)) {
    let units = 0
    for (const ch of rawLine) {
      units += charVisualUnits(ch)
    }
    lines += Math.max(1, Math.ceil(units / FOLD_LINE_UNITS))
  }
  return lines
}

export function isLong(text: string): boolean {
  return estimateVisualLines(text) > FOLD_LINES
}

export function row(
  state: UiState,
  todo: Todo,
  now: number,
  options: { showListChip?: boolean; showArchivedBadge?: boolean; showGrip?: boolean } = {}
): string {
  const action = state.row?.id === todo.id ? state.row : null
  if (action?.kind === 'edit') {
    return `<li class="row editing priority-${priorityOf(todo)}" data-id="${e(todo.id)}">${taskForm(state, action.form, 'edit')}</li>`
  }
  const today = dayOf(now)
  const title = titleOf(todo)
  const priority = priorityOf(todo)
  const archived = todo.archivedAt !== undefined
  const showGrip = options.showGrip ?? !archived
  const progress = taskProgress(todo.text)
  const due = todo.due && !todo.done ? dueStatus(todo.due, today) : null
  const listTitle = state.prefs.lists.find((candidate) => candidate.id === (todo.list ?? DEFAULT_LIST))?.title ?? ''
  const showListChip = options.showListChip ?? state.allLists
  const meta = [
    showListChip
      ? `<span class="meta-item list-chip" title="${e(listTitle)}">${icon('list')}<span class="truncate">${e(listTitle)}</span></span>`
      : '',
    archived && options.showArchivedBadge ? '<span class="meta-item archived-badge">已归档</span>' : '',
    todo.done && todo.doneAt !== undefined
      ? `<span class="meta-item done-time" title="${e(formatDoneAtFull(todo.doneAt))}">${icon('circleCheck')}${e(formatDoneAt(todo.doneAt, now))}</span>`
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
    ...(todo.tags ?? []).map((tag) => `<button class="chip" type="button" data-act="tag" data-value="${e(tag)}" title="Show only #${e(tag)}"><span class="truncate">#${e(tag)}</span></button>`),
    ...linksOf(todo.text).map(
      (link) =>
        `<button class="chip link-chip" type="button" data-act="link" data-href="${e(link.href)}" data-tip="Open ${e(link.href)}">${icon(LINK_ICONS[link.kind])}<span class="truncate">${e(link.label)}</span></button>`
    ),
    `<span class="meta-item">${icon('clock')}${ageOf(todo.createdAt, now)}</span>`
  ].join('')
  const below =
    action?.kind === 'send'
      ? sendBubble(state, todo, action.send)
      : action?.kind === 'bind'
        ? botItemPicker(state, action.bind, todo.botItem, { mode: 'row', id: todo.id })
        : action?.kind === 'bind-chat'
          ? botChatPicker(state, todo, action.bindChat, now)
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
  const sendTip = sendTooltipOf(todo)
  return `<li class="${classes}" data-id="${e(todo.id)}">
    ${showGrip ? `<span class="grip" draggable="true" role="button" tabindex="0" data-drag="${e(todo.id)}" title="Drag to re-order (or focus and press ↑ ↓)" aria-label="Re-order &quot;${e(title)}&quot;: drag, or press the up and down arrow keys">${icon('grip')}</span>` : '<span class="grip-space"></span>'}
    <div class="row-main">
      <div class="row-actions anchor">
        ${archived ? '' : `<button class="icon-button send-trigger${action?.kind === 'send' ? ' active' : ''}" type="button" data-act="send-toggle" data-id="${e(todo.id)}" aria-expanded="${action?.kind === 'send'}" title="${e(sendTip)}" aria-label="${e(sendTip)}">${icon('send')}</button>`}
        ${archived ? '' : iconButton('done', todo.done ? 'undo' : 'check', `${todo.done ? 'Reopen' : 'Mark done'} "${title}"`, `data-id="${e(todo.id)}"`)}
        ${iconButton('menu', 'more', `Actions for "${title}"`, `data-id="${e(todo.id)}" aria-expanded="${action?.kind === 'menu'}"`)}
        ${action?.kind === 'menu' ? menu(state, todo) : ''}
      </div>
      <div class="md${folded ? ' folded' : ''}">${renderMarkdown(todo.text, { boxId: todo.id, readOnly: archived })}</div>
      ${long ? `<button class="text-button fold-toggle" type="button" data-act="fold" data-id="${e(todo.id)}" aria-expanded="${!folded}">${folded ? '展开' : '收起'}</button>` : ''}
      ${botItemStrip(todo)}
      ${botChatStrip(todo)}
      <div class="meta">${meta}</div>
    </div>
    ${below}
  </li>`
}

const EMPTY: Record<'open' | 'all' | 'archived', { title: string; detail: string }> = {
  open: { title: 'All done', detail: 'Nothing is open.' },
  all: { title: 'No to-dos', detail: 'Press + to add one.' },
  archived: { title: 'Nothing archived', detail: 'Done to-dos you put away are kept here.' }
}

function doneSectionParts(state: UiState, doneTodos: readonly Todo[], doneOpen: boolean, now: number): string[] {
  if (doneTodos.length === 0) {
    return []
  }
  const clear = state.confirmClear
    ? `<span class="confirm">Delete ${doneTodos.length} done?
        <button class="text-button" type="button" data-act="clear-no">Keep</button>
        <button class="text-button danger" type="button" data-act="clear-yes">Delete</button></span>`
    : `<button class="text-button" type="button" data-act="archive-done" title="Put the done to-dos listed here away">Archive done</button><button class="text-button" type="button" data-act="clear-ask">Clear done</button>`
  const parts: string[] = [
    `<li class="done-group-head${doneOpen ? '' : ' collapsed'}">
      <button class="cat-group-toggle done-group-toggle" type="button" data-act="done-toggle" aria-expanded="${doneOpen}">
        ${icon('chevron', 'group-caret')}
        <span class="cat-group-title">已完成</span>
        <span class="count">${doneTodos.length}</span>
      </button>
      ${doneOpen ? `<span class="done-group-actions">${clear}</span>` : ''}
    </li>`
  ]
  if (doneOpen) {
    parts.push(...doneTodos.map((todo) => row(state, todo, now)))
  }
  return parts
}

const BAR_DONE_PRESETS: readonly Exclude<DoneRange, 'any'>[] = ['today', 'yesterday', '7d', 'range']

function doneFilterBanner(state: UiState, matchedCount: number, now: number): string {
  const filter = doneFilterOf(state)
  const summary = doneFilterSummary(filter, now)
  const presets = BAR_DONE_PRESETS.map(
    (mode) =>
      `<button class="done-bar-preset${state.doneRange === mode ? ' active' : ''}" type="button" data-act="filter-done-range" data-value="${mode}" aria-pressed="${state.doneRange === mode}">${DONE_RANGE_LABELS[mode]}</button>`
  ).join('')
  return `<div class="done-filter-bar">
    <div class="done-filter-bar-top">
      <span class="done-filter-summary">
        ${icon('circleCheck')}
        <span class="truncate">完成时间：<strong>${e(summary)}</strong></span>
        <span class="count">${matchedCount} 项</span>
      </span>
      <span class="done-filter-bar-actions">
        <button class="done-bar-chip${state.prefs.includeArchivedDone ? ' active' : ''}" type="button" data-act="done-archived-toggle" aria-pressed="${state.prefs.includeArchivedDone}" title="切换是否包含已归档任务">含已归档</button>
        <button class="text-button" type="button" data-act="done-range-clear" title="清除完成时间筛选，恢复常规视图">清除</button>
      </span>
    </div>
    <div class="done-filter-bar-presets" role="group" aria-label="切换完成时间范围">${presets}</div>
    ${state.doneRange === 'range' ? doneDateInputs(state, 'bar', now) : ''}
  </div>`
}

export function list(state: UiState, now: number): string {
  const today = dayOf(now)
  const heading = (text: string, count?: number, extraClass = '', extraAttr = '') =>
    `<li class="group-label${extraClass ? ` ${extraClass}` : ''}"${extraAttr} role="presentation">${text}${count === undefined ? '' : `<span class="count">${count}</span>`}</li>`

  if (state.prefs.view === 'archived') {
    const shown = visibleTodos(state, today)
    const bar = `<div class="archived-bar"><span class="archived-title">Archived<span class="count">${shown.length}</span></span><button class="text-button" type="button" data-act="tab" data-value="open">Back</button></div>`
    if (shown.length > 0) {
      return `${bar}<ul class="rows">${shown.map((todo) => row(state, todo, now)).join('')}</ul>`
    }
    const narrowed = inView(state).length > 0
    return `${bar}<div class="empty">
      ${icon(narrowed ? 'search' : 'circleCheck', 'empty-icon')}
      <div class="empty-title">${narrowed ? 'No match' : EMPTY.archived.title}</div>
      <div class="empty-detail">${narrowed ? 'No to-do matches the search and filters.' : EMPTY.archived.detail}</div>
    </div>`
  }

  if (isDoneFilterActive(state)) {
    const matched = visibleDoneByRange(state, now)
    const banner = doneFilterBanner(state, matched.length, now)
    if (matched.length > 0) {
      return `${banner}<ul class="rows">${matched.map((todo) => row(state, todo, now, { showArchivedBadge: true, showGrip: false })).join('')}</ul>`
    }
    return `${banner}<div class="empty">
      ${icon('circleCheck', 'empty-icon')}
      <div class="empty-title">该时间段暂无已完成任务</div>
      <div class="empty-detail">${state.prefs.includeArchivedDone ? '可切换其他时间范围或清除筛选。' : '可尝试开启「含已归档」或调整时间范围。'}</div>
    </div>`
  }

  const doneTodos = visibleDoneTodos(state, today)
  const doneOpen = isDoneExpanded(state, doneTodos.length)
  const doneParts = doneSectionParts(state, doneTodos, doneOpen, now)
  const openParts: string[] = []

  if (state.allLists) {
    const { pinned, groups } = groupedVisibleTodos({ ...state, prefs: { ...state.prefs, view: 'open' } }, today)
    if (pinned.length > 0) {
      openParts.push(heading('Needs you', pinned.length, 'group-needs-you', ' data-section="needs-you"'))
      openParts.push(...pinned.map((todo) => row(state, todo, now, { showListChip: true })))
    }
    for (const group of groups) {
      openParts.push(
        `<li class="cat-group-head${group.collapsed ? ' collapsed' : ''}" data-list-id="${e(group.list.id)}">
          <button class="cat-group-toggle" type="button" data-act="group-toggle" data-value="${e(group.list.id)}" aria-expanded="${!group.collapsed}">
            ${icon('chevron', 'group-caret')}
            <span class="cat-group-title truncate">${e(group.list.title)}</span>
          </button>
        </li>`
      )
      if (!group.collapsed) {
        openParts.push(...group.todos.map((todo) => row(state, todo, now, { showListChip: false })))
      }
    }
  } else {
    const shown = visibleOpenTodos(state, today)
    if (shown.length > 0) {
      const waiting = shown.filter(needsYou).length
      const rows = shown.map((todo) => row(state, todo, now))
      if (waiting === 0) {
        openParts.push(...rows)
      } else {
        openParts.push(heading('Needs you', waiting, 'group-needs-you', ' data-section="needs-you"'))
        openParts.push(...rows.slice(0, waiting))
        if (rows.length > waiting) {
          openParts.push(heading('Everything else'))
          openParts.push(...rows.slice(waiting))
        }
      }
    }
  }

  if (openParts.length > 0) {
    return `<ul class="rows">${openParts.join('')}${doneParts.join('')}</ul>`
  }

  if (doneParts.length > 0) {
    if (doneOpen) {
      return `<ul class="rows">${doneParts.join('')}</ul>`
    }
    return `<div class="empty">
      ${icon('circleCheck', 'empty-icon')}
      <div class="empty-title">${EMPTY.open.title}</div>
      <div class="empty-detail">${EMPTY.open.detail}</div>
    </div><ul class="rows rows-done-only">${doneParts.join('')}</ul>`
  }

  const live = listTodos(state).filter((todo) => todo.archivedAt === undefined)
  const narrowed = live.length > 0
  const empty = narrowed ? null : EMPTY.all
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
