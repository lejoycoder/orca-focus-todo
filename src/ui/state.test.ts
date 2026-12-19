import { assert, test } from 'orca/testing'
import type { Todo } from '../core/types.ts'
import type { AvailableBot, BotItemInfo } from '../worker/botItems.ts'
import {
  addList,
  addTodo,
  bindTodoItem,
  botDisplayLabel,
  botOptionKey,
  cleanTitle,
  countsOf,
  currentList,
  DEFAULT_PREFS,
  EMPTY_FORM,
  fieldsOf,
  filterBotItems,
  filterBots,
  formOf,
  groupedVisibleTodos,
  initialState,
  isFiltered,
  moveTodo,
  moveTodoToCategory,
  NO_BOT,
  nudgeTodo,
  parseDraft,
  parsePrefs,
  patchTodo,
  progressOf,
  removeList,
  removeListFallback,
  removeTodos,
  renameList,
  setArchived,
  setDone,
  setList,
  shownTitle,
  startSendBubble,
  toggled,
  unbindTodoItem,
  updateTodo,
  visibleDoneTodos,
  visibleOpenTodos,
  visibleTodos,
  type UiState
} from './state.ts'

const seed: Todo[] = [
  { id: 'a', text: 'Write docs', done: false, createdAt: 1, project: 'orca', bot: { name: 'CEO', id: 'b-ceo' } },
  { id: 'b', text: 'Ship it', done: true, createdAt: 2, bot: { name: 'CEO', id: 'b-ceo' } },
  {
    id: 'c',
    text: 'Fix the **login** bug',
    done: false,
    createdAt: 3,
    bot: { name: '小星', id: 'b-star' },
    priority: 'urgent'
  },
  { id: 'd', text: 'Buy milk', done: false, createdAt: 4 }
]

const availableBots: AvailableBot[] = [
  { id: 'b-ceo', name: 'CEO', agent: 'antigravity', paused: false },
  { id: 'b-star', name: '小星', agent: 'antigravity', paused: false },
  { id: 'b-remote', name: '副机管家', agent: 'pi', paused: false, server: 'office-laptop' }
]

const sampleItems: BotItemInfo[] = [
  { uid: 'u-280', number: 280, botName: 'CEO', title: 'Approve release', status: 'needs_you', summary: 'Ship now?', updatedAt: 300 },
  { uid: 'u-276', number: 276, botId: 'b-ceo', botName: 'CEO', chatId: 'c-276', title: 'Focus Todo MVP', status: 'in_progress', updatedAt: 200 },
  { uid: 'u-42', number: 42, botName: '小星', title: 'Laser calibration', status: 'waiting', summary: 'Wait for machine', updatedAt: 150 },
  { uid: 'u-10', number: 10, botName: 'CEO', title: 'Old shipped item', status: 'done', updatedAt: 100 }
]

function stateOf(patch: Partial<UiState> = {}): UiState {
  return { ...initialState(), todos: seed, ...patch }
}
const ids = (todos: readonly Todo[]) => todos.map((todo) => todo.id)
const TODAY = '2026-03-04'

test('parsePrefs and parseDraft fall back on anything malformed and persist Bot filter + send prefs', () => {
  assert.deepEqual(parsePrefs(null), DEFAULT_PREFS)
  assert.deepEqual(
    parsePrefs({
      view: 'nope',
      sort: 'newest',
      hiddenBots: ['小星', 3],
      hiddenPriorities: ['low', 'bogus'],
      tags: ['bug', 1],
      due: 'week',
      sendOpenAfter: false,
      lastSendBot: 'office-laptop::副机管家'
    }),
    {
      ...DEFAULT_PREFS,
      sort: 'newest',
      hiddenBots: ['小星'],
      hiddenPriorities: ['low'],
      tags: ['bug'],
      due: 'week',
      sendOpenAfter: false,
      lastSendBot: 'office-laptop::副机管家'
    }
  )
  assert.equal(parsePrefs({ view: 'archived', sort: 'due', due: 'bogus' }).view, 'archived')
  assert.equal(parsePrefs({ sort: 'due' }).sort, 'due')
  assert.equal(parsePrefs({ due: 'bogus' }).due, 'any')
  assert.equal(parsePrefs({}).sendOpenAfter, true)
  assert.equal(cleanTitle('x'.repeat(60)).length, 40)
  assert.deepEqual(parseDraft('x'), EMPTY_FORM)
  assert.deepEqual(
    parseDraft({
      text: 'Half',
      priority: 'low',
      preview: true,
      tags: 'a b',
      due: '2026-03-05',
      bot: { name: '副机管家', id: 'b-remote', server: 'office-laptop' },
      botItem: { botName: 'CEO', itemNumber: 276, uid: 'u-276', status: 'in_progress' }
    }),
    {
      ...EMPTY_FORM,
      text: 'Half',
      priority: 'low',
      tags: 'a b',
      due: '2026-03-05',
      bot: { name: '副机管家', id: 'b-remote', server: 'office-laptop' },
      botItem: { botName: 'CEO', itemNumber: 276, uid: 'u-276', status: 'in_progress' }
    }
  )
  assert.equal(parseDraft({ due: 'tomorrow' }).due, '')
})

test('lists: the old single title becomes the first list, and lists can be added, renamed and removed', () => {
  assert.deepEqual(parsePrefs({ title: '  My   list ' }).lists, [{ id: 'default', title: 'My list' }])
  assert.deepEqual(parsePrefs({ title: 7 }).lists, [{ id: 'default', title: 'Focus Todo' }])
  const stored = parsePrefs({ lists: [{ id: 'work', title: 'Work' }, { id: 'work', title: 'Twice' }, { title: 'no id' }], list: 'work' })
  assert.deepEqual(stored.lists, [{ id: 'default', title: 'Focus Todo' }, { id: 'work', title: 'Work' }])
  assert.equal(stored.list, 'work')
  assert.equal(parsePrefs({ list: 'gone' }).list, 'default')

  const added = addList(DEFAULT_PREFS, 'home', '  ')
  assert.deepEqual(added.lists[1], { id: 'home', title: 'New list' })
  assert.equal(added.list, 'home')
  assert.equal(currentList(renameList(added, 'home', 'Home')).title, 'Home')
  assert.equal(currentList(renameList(added, 'home', '  ')).title, 'New list')
  const removed = removeList(added, 'home')
  assert.deepEqual(removed.lists, DEFAULT_PREFS.lists)
  assert.equal(removed.list, 'default')
  assert.equal(removeList(added, 'default'), added)
})

test('a form stands for trimmed fields, binds Bot, preserves bound botItem, and keeps legacy project on edit', () => {
  assert.deepEqual(fieldsOf({ ...EMPTY_FORM, text: '  Do it  ' }), { text: 'Do it' })
  const binding = { botName: 'CEO', itemNumber: 276, uid: 'u-276', status: 'in_progress' as const }
  const bot = { name: '小星', id: 'b-star' }
  assert.deepEqual(fieldsOf({ ...EMPTY_FORM, text: 'x', bot, priority: 'high', botItem: binding }), {
    text: 'x',
    bot,
    priority: 'high',
    botItem: binding
  })

  // Editing a legacy task with `project` preserves the historical `project` field untouched while updating `bot`.
  const editedLegacy = updateTodo(seed, 'a', { ...formOf(seed[0]), text: 'Updated docs', bot: { name: '小星', id: 'b-star' } })
  assert.equal(editedLegacy[0].project, 'orca')
  assert.deepEqual(editedLegacy[0].bot, { name: '小星', id: 'b-star' })
})

test('startSendBubble locks bound Bot by default and preselects lastSendBot when unbound', () => {
  assert.equal(botOptionKey({ name: '小星' }), '小星')
  assert.equal(botOptionKey({ name: '副机管家', server: 'office-laptop' }), 'office-laptop::副机管家')
  assert.equal(botDisplayLabel({ name: '副机管家', server: 'office-laptop' }), '副机管家 (office-laptop)')

  // Bound task locks to todo.bot without opening picker.
  const locked = startSendBubble(seed[2], availableBots, { sendOpenAfter: true })
  assert.equal(locked.picking, false)
  assert.deepEqual(locked.bot, { name: '小星', id: 'b-star' })
  assert.equal(locked.openAfterSend, true)

  // Unbound task opens picker and preselects lastSendBot (including remote bot).
  const unbound = startSendBubble(seed[3], availableBots, {
    sendOpenAfter: false,
    lastSendBot: 'office-laptop::副机管家'
  })
  assert.equal(unbound.picking, true)
  assert.deepEqual(unbound.bot, { name: '副机管家', id: 'b-remote', server: 'office-laptop' })
  assert.equal(unbound.openAfterSend, false)

  // Gracefully handles empty availableBots without crashing.
  const empty = startSendBubble(seed[3], [], { sendOpenAfter: true })
  assert.equal(empty.picking, true)
  assert.equal(empty.bot, undefined)
})

test('binds and unbinds Bot Items on a to-do and filters picker items by bot, query and open/closed', () => {
  const bound = bindTodoItem(seed, 'a', sampleItems[1], 900)
  assert.deepEqual(bound[0].botItem, {
    botName: 'CEO',
    itemNumber: 276,
    uid: 'u-276',
    botId: 'b-ceo',
    chatId: 'c-276',
    status: 'in_progress',
    title: 'Focus Todo MVP',
    updatedAt: 200,
    syncedAt: 900
  })
  const unbound = unbindTodoItem(bound, 'a')
  assert.equal(unbound[0].botItem, undefined)

  // Default picker shows open items first, hiding closed until toggled or searched.
  const defaultView = filterBotItems(sampleItems, { bot: '', query: '', showClosed: false })
  assert.deepEqual(defaultView.visible.map((i) => i.number), [280, 276, 42])
  assert.equal(defaultView.closed.length, 1)

  // Searching by number or title includes closed items too.
  assert.deepEqual(filterBotItems(sampleItems, { bot: '', query: '#10', showClosed: false }).visible.map((i) => i.number), [10])
  assert.deepEqual(filterBotItems(sampleItems, { bot: '', query: 'item:276', showClosed: false }).visible.map((i) => i.number), [276])
  assert.deepEqual(filterBotItems(sampleItems, { bot: '小星', query: '', showClosed: false }).visible.map((i) => i.number), [42])
  assert.deepEqual(filterBotItems(sampleItems, { bot: 'CEO', query: '', showClosed: true }).visible.map((i) => i.number), [280, 276, 10])
})

test('unbindTodoItem and Edit-form unbind set botChat.autoBindSuppressed only for matching local chat/bot', () => {
  const todos: Todo[] = [
    {
      id: 'same-chat',
      text: 'Same chat',
      done: false,
      createdAt: 1,
      botChat: { botName: '小星', botId: 'b-star', chatId: 'c-1', sentAt: 10 },
      botItem: { botName: '小星', botId: 'b-star', itemNumber: 42, chatId: 'c-1', status: 'in_progress' }
    },
    {
      id: 'same-bot-no-chatid',
      text: 'Same bot without item chatId',
      done: false,
      createdAt: 2,
      botChat: { botName: '小星', botId: 'b-star', chatId: 'c-2', sentAt: 10 },
      botItem: { botName: '小星', itemNumber: 43, status: 'in_progress' }
    },
    {
      id: 'diff-chat',
      text: 'Different chat same bot',
      done: false,
      createdAt: 3,
      botChat: { botName: '小星', botId: 'b-star', chatId: 'c-3', sentAt: 10 },
      botItem: { botName: '小星', botId: 'b-star', itemNumber: 44, chatId: 'c-other', status: 'in_progress' }
    },
    {
      id: 'diff-bot',
      text: 'Different bot',
      done: false,
      createdAt: 4,
      botChat: { botName: '小星', botId: 'b-star', chatId: 'c-4', sentAt: 10 },
      botItem: { botName: 'CEO', botId: 'b-ceo', itemNumber: 290, chatId: 'c-ceo', status: 'in_progress' }
    },
    {
      id: 'remote-chat',
      text: 'Remote chat',
      done: false,
      createdAt: 5,
      botChat: { botName: '副机管家', server: 'office-laptop', sentAt: 10 },
      botItem: { botName: '副机管家', itemNumber: 9, status: 'in_progress' }
    }
  ]

  const u1 = unbindTodoItem(todos, 'same-chat')
  assert.equal(u1[0].botItem, undefined)
  assert.equal(u1[0].botChat?.autoBindSuppressed, true)

  const u2 = unbindTodoItem(todos, 'same-bot-no-chatid')
  assert.equal(u2[1].botItem, undefined)
  assert.equal(u2[1].botChat?.autoBindSuppressed, true)

  const u3 = unbindTodoItem(todos, 'diff-chat')
  assert.equal(u3[2].botItem, undefined)
  assert.equal(u3[2].botChat?.autoBindSuppressed, undefined)

  const u4 = unbindTodoItem(todos, 'diff-bot')
  assert.equal(u4[3].botItem, undefined)
  assert.equal(u4[3].botChat?.autoBindSuppressed, undefined)

  const u5 = unbindTodoItem(todos, 'remote-chat')
  assert.equal(u5[4].botItem, undefined)
  assert.equal(u5[4].botChat?.autoBindSuppressed, undefined)

  // Clearing botItem via Edit form also suppresses auto-bind for the matching chat.
  const editForm = { ...formOf(todos[0]) }
  delete editForm.botItem
  const edited = updateTodo(todos, 'same-chat', editForm)
  assert.equal(edited[0].botItem, undefined)
  assert.equal(edited[0].botChat?.autoBindSuppressed, true)
})

test('adds, edits, patches and removes tasks', () => {
  assert.deepEqual(addTodo([], { ...EMPTY_FORM, text: ' ' }, 'n', 9), [])
  assert.deepEqual(addTodo([], { ...EMPTY_FORM, text: 'New', priority: 'low' }, 'n', 9), [
    { id: 'n', done: false, createdAt: 9, text: 'New', priority: 'low' }
  ])
  const edited = updateTodo(seed, 'c', { ...formOf(seed[2]), text: 'Fixed', bot: undefined, priority: 'none' })
  assert.deepEqual(edited[2], { id: 'c', done: false, createdAt: 3, text: 'Fixed' })
  assert.deepEqual(updateTodo(seed, 'c', { ...EMPTY_FORM, text: '' }), seed)
  assert.equal(patchTodo(seed, 'a', { done: true })[0].done, true)
  assert.deepEqual(ids(removeTodos(seed, ['a', 'd'])), ['b', 'c'])
})

test('counts open, done, urgent, overdue, archived and Bot Item progress', () => {
  assert.deepEqual(countsOf(seed, TODAY), { open: 3, done: 1, urgent: 1, overdue: 0, archived: 0 })
  const todos: Todo[] = [
    ...seed,
    { id: 'w', text: 'Working', done: false, createdAt: 5, botItem: { botName: 'CEO', itemNumber: 276, status: 'in_progress' } },
    { id: 'n', text: 'Needs me', done: false, createdAt: 6, botItem: { botName: 'CEO', itemNumber: 280, status: 'needs_you' } },
    { id: 'x', text: 'Put away', done: true, createdAt: 7, archivedAt: 8 }
  ]
  assert.deepEqual(progressOf(todos), { done: 1, working: 1, needsYou: 1, open: 3, total: 6 })
  assert.deepEqual(progressOf([]), { done: 0, working: 0, needsYou: 0, open: 0, total: 0 })
})

test('pins open to-dos whose bound Bot Item is needs_you to the top, and searches bound items', () => {
  const todos: Todo[] = [
    ...seed,
    { id: 'e', text: 'Waiting on my approval', done: false, createdAt: 5, botItem: { botName: 'CEO', itemNumber: 280, status: 'needs_you', title: 'Approve release' } }
  ]
  assert.deepEqual(ids(visibleTodos(stateOf({ todos }), TODAY)), ['e', 'c', 'a', 'd'])
  // Once no longer needs_you, it returns to normal order.
  const resumed = todos.map((t) => (t.id === 'e' ? { ...t, botItem: { ...t.botItem!, status: 'in_progress' as const } } : t))
  assert.deepEqual(ids(visibleTodos(stateOf({ todos: resumed }), TODAY)), ['c', 'a', 'd', 'e'])
  // Searching by item number, bot name, or bound todo.bot finds matching tasks.
  assert.deepEqual(ids(visibleTodos(stateOf({ todos, search: 'item:280' }), TODAY)), ['e'])
  assert.deepEqual(ids(visibleTodos(stateOf({ todos, search: 'CEO' }), TODAY)), ['e', 'a'])
  assert.deepEqual(ids(visibleTodos(stateOf({ todos, search: '小星' }), TODAY)), ['c'])
})

test('lists the tab, filters by Bot, sorts, moves, nudges and All lists', () => {
  assert.deepEqual(ids(visibleTodos(stateOf(), TODAY)), ['c', 'a', 'd'])
  assert.deepEqual(ids(visibleTodos(stateOf({ prefs: { ...DEFAULT_PREFS, view: 'done' } }), TODAY)), ['b'])
  assert.deepEqual(ids(visibleTodos(stateOf({ prefs: { ...DEFAULT_PREFS, view: 'all' } }), TODAY)), ['c', 'a', 'd', 'b'])
  assert.deepEqual(ids(visibleTodos(stateOf({ prefs: { ...DEFAULT_PREFS, sort: 'newest' } }), TODAY)), ['d', 'c', 'a'])
  assert.deepEqual(ids(visibleTodos(stateOf({ prefs: { ...DEFAULT_PREFS, sort: 'oldest' } }), TODAY)), ['a', 'c', 'd'])

  assert.deepEqual(filterBots(seed), ['CEO', '小星', NO_BOT])
  assert.equal(isFiltered(stateOf()), false)
  assert.equal(isFiltered(stateOf({ prefs: { ...DEFAULT_PREFS, hiddenBots: ['小星'] } })), true)
  assert.deepEqual(ids(visibleTodos(stateOf({ prefs: { ...DEFAULT_PREFS, hiddenBots: ['小星'] } }), TODAY)), ['a', 'd'])
  assert.deepEqual(ids(visibleTodos(stateOf({ prefs: { ...DEFAULT_PREFS, hiddenBots: [NO_BOT] } }), TODAY)), ['c', 'a'])
  assert.deepEqual(toggled(['a'], 'b'), ['a', 'b'])
  assert.deepEqual(toggled(['a', 'b'], 'a'), ['b'])

  const list: Todo[] = ['a', 'b', 'c', 'd', 'e'].map((id, index) => ({ id, text: id, done: id === 'b', createdAt: index }))
  const open = list.filter((todo) => !todo.done)
  assert.deepEqual(ids(moveTodo(list, open, 'e', 'a', 'before')), ['e', 'b', 'a', 'c', 'd'])
  assert.deepEqual(ids(nudgeTodo(open, open, 'e', 'up')), ['a', 'c', 'e', 'd'])

  const done = setDone(seed, 'a', true, 50)
  assert.equal(done[0].doneAt, 50)
  assert.equal(setArchived(seed, ['b'], 70)[1].archivedAt, 70)
  assert.equal(setList(seed, 'a', 'work')[0].list, 'work')

  const prefs = { ...DEFAULT_PREFS, lists: [...DEFAULT_PREFS.lists, { id: 'work', title: 'Work' }], list: 'work' }
  const all = stateOf({ todos: [...seed, { id: 'w', text: 'Work thing', done: false, createdAt: 9, list: 'work' }], prefs, allLists: true })
  assert.deepEqual(ids(visibleTodos(all, TODAY)), ['c', 'a', 'd', 'w'])
  assert.equal(shownTitle(all), '全部')
})

test('top-level categories: collapsedLists persistence, safe deletion fallback, form category editing, drag move, and grouped All view', () => {
  const parsed = parsePrefs({
    lists: [{ id: 'default', title: '默认' }, { id: 'work', title: '工作' }, { id: 'life', title: '生活' }],
    list: 'work',
    collapsedLists: ['work', 123]
  })
  assert.deepEqual(parsed.collapsedLists, ['work'])

  // Deleting a category moves its todos safely back to default and cleans collapsedLists; default cannot be removed.
  const todos: Todo[] = [
    { id: 't1', text: 'Work task', done: false, createdAt: 1, list: 'work' },
    { id: 't2', text: 'Life task', done: false, createdAt: 2, list: 'life' },
    {
      id: 't3',
      text: 'Needs me in work',
      done: false,
      createdAt: 3,
      list: 'work',
      botItem: { botName: 'CEO', itemNumber: 280, status: 'needs_you', title: 'Approve' }
    }
  ]
  assert.equal(removeList(parsed, 'default'), parsed)
  const afterRemovePrefs = removeList(parsed, 'work')
  assert.deepEqual(afterRemovePrefs.lists.map((l) => l.id), ['default', 'life'])
  assert.equal(afterRemovePrefs.list, 'default')
  assert.deepEqual(afterRemovePrefs.collapsedLists, [])
  const afterFallback = removeListFallback(todos, 'work')
  assert.equal(afterFallback.length, 3)
  assert.equal(afterFallback[0].list, undefined)
  assert.equal(afterFallback[1].list, 'life')
  assert.equal(afterFallback[2].list, undefined)

  // Grouped All view keeps Needs you pinned at the top even when its category is collapsed.
  const grouped = groupedVisibleTodos(stateOf({ todos, prefs: parsed, allLists: true }), TODAY)
  assert.deepEqual(ids(grouped.pinned), ['t3'])
  assert.deepEqual(
    grouped.groups.map((g) => ({ id: g.list.id, ids: ids(g.todos), collapsed: g.collapsed })),
    [
      { id: 'work', ids: ['t1'], collapsed: true },
      { id: 'life', ids: ['t2'], collapsed: false }
    ]
  )

  // Form category support for add and edit.
  const added = addTodo([], { ...EMPTY_FORM, text: 'Cat task', list: 'life' }, 'n1', 10, 'default')
  assert.equal(added[0].list, 'life')
  const edited = updateTodo(added, 'n1', { ...formOf(added[0]), list: 'default' })
  assert.equal(edited[0].list, undefined)

  // Dragging a card onto a category pill moves it cleanly and ignores invalid/same category.
  const moved = moveTodoToCategory(todos, parsed.lists, 't1', 'life')
  assert.equal(moved[0].list, 'life')
  assert.equal(moveTodoToCategory(todos, parsed.lists, 't1', 'work'), todos)
  assert.equal(moveTodoToCategory(todos, parsed.lists, 't1', 'missing'), todos)
})

test('visibleOpenTodos and visibleDoneTodos split live tasks cleanly while keeping ref search compatible', () => {
  const todos: Todo[] = [
    { id: 'o1', ref: 'TODO-12', text: 'Open task', done: false, createdAt: 1 },
    { id: 'd1', ref: 'ZLM-1', text: 'Done task', done: true, doneAt: 5, createdAt: 2 },
    { id: 'a1', ref: 'TODO-99', text: 'Archived task', done: true, archivedAt: 6, createdAt: 3 }
  ]
  assert.deepEqual(ids(visibleOpenTodos(stateOf({ todos }), TODAY)), ['o1'])
  assert.deepEqual(ids(visibleDoneTodos(stateOf({ todos }), TODAY)), ['d1'])
  // Hidden on cards, but still searchable by ref.
  assert.deepEqual(ids(visibleOpenTodos(stateOf({ todos, search: 'TODO-12' }), TODAY)), ['o1'])
  assert.deepEqual(ids(visibleDoneTodos(stateOf({ todos, search: 'zlm-1' }), TODAY)), ['d1'])
})
