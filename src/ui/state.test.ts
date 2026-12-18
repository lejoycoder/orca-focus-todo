import { assert, test } from 'orca/testing'
import type { Todo } from '../core/types.ts'
import type { OrcaProject } from '../protocol.ts'
import type { BotItemInfo } from '../worker/botItems.ts'
import {
  addList,
  addTodo,
  bindTodoItem,
  cleanTitle,
  countsOf,
  currentList,
  DEFAULT_PREFS,
  EMPTY_FORM,
  fieldsOf,
  filterBotItems,
  filterProjects,
  formOf,
  groupedVisibleTodos,
  guessListProject,
  initialState,
  isFiltered,
  listProject,
  moveTodo,
  moveTodoToCategory,
  NO_PROJECT,
  nudgeTodo,
  parseDraft,
  parsePrefs,
  patchTodo,
  progressOf,
  projectChoices,
  removeList,
  removeListFallback,
  removeTodos,
  renameList,
  setArchived,
  setDone,
  setList,
  setListProject,
  shownTitle,
  toggled,
  unbindTodoItem,
  updateTodo,
  visibleTodos,
  withListProject,
  type UiState
} from './state.ts'

const seed: Todo[] = [
  { id: 'a', text: 'Write docs', done: false, createdAt: 1, project: 'orca' },
  { id: 'b', text: 'Ship it', done: true, createdAt: 2, project: 'orca' },
  { id: 'c', text: 'Fix the **login** bug', done: false, createdAt: 3, project: 'web', priority: 'urgent' },
  { id: 'd', text: 'Buy milk', done: false, createdAt: 4 }
]

const projects: OrcaProject[] = [
  { name: 'api', workspaces: [{ id: 'api-main', kind: 'worktree', name: 'api', branch: 'main' }] },
  {
    name: 'web',
    workspaces: [
      { id: 'web-main', kind: 'worktree', name: 'web', branch: 'main' },
      { id: 'web-fix', kind: 'worktree', name: 'fix-login', branch: 'fix-login' }
    ]
  }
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

test('parsePrefs and parseDraft fall back on anything malformed', () => {
  assert.deepEqual(parsePrefs(null), DEFAULT_PREFS)
  assert.deepEqual(
    parsePrefs({ view: 'nope', sort: 'newest', hiddenProjects: ['web', 3], hiddenPriorities: ['low', 'bogus'], tags: ['bug', 1], due: 'week' }),
    { ...DEFAULT_PREFS, sort: 'newest', hiddenProjects: ['web'], hiddenPriorities: ['low'], tags: ['bug'], due: 'week' }
  )
  assert.equal(parsePrefs({ view: 'archived', sort: 'due', due: 'bogus' }).view, 'archived')
  assert.equal(parsePrefs({ sort: 'due' }).sort, 'due')
  assert.equal(parsePrefs({ due: 'bogus' }).due, 'any')
  assert.equal(cleanTitle('x'.repeat(60)).length, 40)
  assert.deepEqual(parseDraft('x'), EMPTY_FORM)
  assert.deepEqual(
    parseDraft({
      text: 'Half',
      priority: 'low',
      preview: true,
      custom: true,
      customProject: 'x',
      tags: 'a b',
      due: '2026-03-05',
      botItem: { botName: 'CEO', itemNumber: 276, uid: 'u-276', status: 'in_progress' }
    }),
    {
      ...EMPTY_FORM,
      text: 'Half',
      priority: 'low',
      custom: true,
      customProject: 'x',
      tags: 'a b',
      due: '2026-03-05',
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

test('a list\'s default project: set, none, or guessed from its name', () => {
  const stored = parsePrefs({ lists: [{ id: 'web', title: 'Web', project: ' web ' }, { id: 'misc', title: 'Misc', project: '' }, { id: 'x', title: 'X', project: 3 }] })
  assert.deepEqual(stored.lists.slice(1), [{ id: 'web', title: 'Web', project: 'web' }, { id: 'misc', title: 'Misc', project: '' }, { id: 'x', title: 'X' }])

  const choices = ['orca', 'smb-cms', 'smbcms-old', 'web app']
  const list = (title: string, project?: string) => ({ id: 'l', title, ...(project !== undefined ? { project } : {}) })
  assert.equal(guessListProject(list('smbCMS'), choices), 'smb-cms')
  assert.equal(guessListProject(list('Web-App'), choices), 'web app')
  assert.equal(guessListProject(list('ORCA'), choices), 'orca')
  assert.equal(guessListProject(list('Errands'), choices), undefined)
  assert.equal(listProject(list('smbCMS', 'orca'), choices), 'orca')
  assert.equal(listProject(list('smbCMS', NO_PROJECT), choices), undefined)

  const prefs = addList(DEFAULT_PREFS, 'w', 'Work')
  assert.equal(currentList(setListProject(prefs, 'w', 'orca')).project, 'orca')
  assert.equal(currentList(setListProject(prefs, 'w', NO_PROJECT)).project, '')
  assert.ok(!('project' in currentList(setListProject(setListProject(prefs, 'w', 'orca'), 'w', null))))
})

test('a new to-do starts in the list\'s project, unless one was picked by hand', () => {
  const choices = ['orca', 'smb-cms']
  const smb = { id: 's', title: 'smbCMS' }
  const draft = { ...EMPTY_FORM, text: 'half', project: 'orca' }
  assert.deepEqual(withListProject(draft, smb, choices), { ...draft, project: 'smb-cms' })
  const picked = { ...draft, picked: true }
  assert.equal(withListProject(picked, smb, choices), picked)
  assert.equal(withListProject(draft, { id: 'e', title: 'Errands' }, choices), draft)
})

test('a form stands for trimmed fields and preserves bound botItem', () => {
  assert.deepEqual(fieldsOf({ ...EMPTY_FORM, text: '  Do it  ' }), { text: 'Do it' })
  const binding = { botName: 'CEO', itemNumber: 276, uid: 'u-276', status: 'in_progress' as const }
  assert.deepEqual(fieldsOf({ ...EMPTY_FORM, text: 'x', project: 'web', priority: 'high', botItem: binding }), {
    text: 'x',
    project: 'web',
    priority: 'high',
    botItem: binding
  })
  assert.deepEqual(fieldsOf({ ...EMPTY_FORM, text: 'x', project: 'web', custom: true, customProject: ' errands ' }), {
    text: 'x',
    project: 'errands'
  })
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

test('adds, edits, patches and removes tasks', () => {
  assert.deepEqual(addTodo([], { ...EMPTY_FORM, text: ' ' }, 'n', 9), [])
  assert.deepEqual(addTodo([], { ...EMPTY_FORM, text: 'New', priority: 'low' }, 'n', 9), [
    { id: 'n', done: false, createdAt: 9, text: 'New', priority: 'low' }
  ])
  const edited = updateTodo(seed, 'c', { ...formOf(seed[2]), text: 'Fixed', project: NO_PROJECT, priority: 'none' })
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
  // Searching by item number or bot name finds the bound to-do.
  assert.deepEqual(ids(visibleTodos(stateOf({ todos, search: 'item:280' }), TODAY)), ['e'])
  assert.deepEqual(ids(visibleTodos(stateOf({ todos, search: 'CEO' }), TODAY)), ['e'])
})

test('lists the tab, filters, sorts, moves, nudges and All lists', () => {
  assert.deepEqual(ids(visibleTodos(stateOf(), TODAY)), ['c', 'a', 'd'])
  assert.deepEqual(ids(visibleTodos(stateOf({ prefs: { ...DEFAULT_PREFS, view: 'done' } }), TODAY)), ['b'])
  assert.deepEqual(ids(visibleTodos(stateOf({ prefs: { ...DEFAULT_PREFS, view: 'all' } }), TODAY)), ['c', 'a', 'd', 'b'])
  assert.deepEqual(ids(visibleTodos(stateOf({ prefs: { ...DEFAULT_PREFS, sort: 'newest' } }), TODAY)), ['d', 'c', 'a'])
  assert.deepEqual(ids(visibleTodos(stateOf({ prefs: { ...DEFAULT_PREFS, sort: 'oldest' } }), TODAY)), ['a', 'c', 'd'])

  assert.deepEqual(filterProjects(seed), ['orca', 'web', NO_PROJECT])
  assert.equal(isFiltered(stateOf()), false)
  assert.equal(isFiltered(stateOf({ prefs: { ...DEFAULT_PREFS, hiddenProjects: ['web'] } })), true)
  assert.deepEqual(projectChoices({ todos: seed, projects }), ['api', 'orca', 'web'])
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
