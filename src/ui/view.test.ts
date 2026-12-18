// The view is pure: each region is a string, checked here without a browser.
import { assert, test } from 'orca/testing'
import { matchSlash } from '../core/slash.ts'
import { dayOf } from '../core/todos.ts'
import { addDays } from '../core/transfer.ts'
import type { Todo } from '../core/types.ts'
import type { OrcaProject } from '../protocol.ts'
import { DEFAULT_PREFS, EMPTY_FORM, formOf, initialState, type UiState } from './state.ts'
import { ageOf, composer, filterPopover, header, isLong, list, listsPopover, slashMenu, summary, toast } from './view.ts'

const NOW = 10 * 24 * 60 * 60_000
const minutes = (n: number) => NOW - n * 60_000
const seed: Todo[] = [
  { id: 'a', text: 'Write docs', done: false, createdAt: minutes(5), project: 'orca' },
  { id: 'b', text: 'Ship it', done: true, createdAt: minutes(90), project: 'web' },
  { id: 'c', text: 'Fix **login**\n- [ ] repro', done: false, createdAt: minutes(3000), project: 'web', priority: 'urgent' },
  { id: 'd', text: '<img src=x onerror=alert(1)>', done: false, createdAt: minutes(0) }
]
const projects: OrcaProject[] = [
  {
    name: 'web',
    workspaces: [
      { id: 'web-main', kind: 'worktree', name: 'web', branch: 'main' },
      { id: 'web-fix', kind: 'worktree', name: 'fix-login', branch: 'fix-login' }
    ]
  }
]

function stateOf(patch: Partial<UiState> = {}): UiState {
  return { ...initialState(), todos: seed, projects, ...patch }
}
const count = (html: string, needle: string) => html.split(needle).length - 1

test('ages are short', () => {
  assert.equal(ageOf(minutes(0), NOW), 'now')
  assert.equal(ageOf(minutes(5), NOW), '5m ago')
  assert.equal(ageOf(minutes(90), NOW), '1h ago')
  assert.equal(ageOf(minutes(3000), NOW), '2d ago')
})

test('the header shows Focus Todo, refresh button, counts, and lights the filter when active', () => {
  const plain = header(stateOf(), NOW)
  assert.ok(plain.includes('3 open · 1 urgent'))
  assert.ok(plain.includes('<span class="truncate">Focus Todo</span>'))
  assert.ok(plain.includes('data-act="bot-refresh"'))
  assert.ok(plain.includes('aria-label="New to-do"'))
  assert.ok(plain.includes('data-act="search-toggle"'))
  assert.ok(!plain.includes('data-on="true"'))

  const filtered = header(stateOf({ prefs: { ...DEFAULT_PREFS, hiddenProjects: ['web'] }, popover: 'filter', adding: true }), NOW)
  assert.ok(filtered.includes('data-on="true"'))
  assert.ok(filtered.includes('class="popover filter-popover"'))

  const late: Todo[] = [...seed, { id: 'o', text: 'Late', done: false, createdAt: NOW, due: addDays(dayOf(NOW), -3) }]
  assert.ok(header(stateOf({ todos: late }), NOW).includes('<span class="overdue">1 overdue</span>'))
})

test('the list menu has no agent skill, inbox, or Obsidian vault controls, and offers auto-tick toggle', () => {
  const prefs = { ...DEFAULT_PREFS, lists: [...DEFAULT_PREFS.lists, { id: 'work', title: 'Work' }], list: 'default' }
  const html = listsPopover(stateOf({ prefs, listsMore: true }))
  assert.ok(!html.includes('vault-edit'))
  assert.ok(!html.includes('Obsidian vault'))
  assert.ok(html.includes('data-act="auto-tick-toggle"'))
  assert.ok(html.includes('data-act="export-markdown"'))
  assert.ok(html.includes('data-act="export-json"'))
  assert.ok(html.includes('data-act="import"'))
  // Removed legacy simple-todo mechanisms must not appear in UI.
  assert.ok(!html.includes('skill-toggle'))
  assert.ok(!html.includes('copy-inbox'))
  assert.ok(!html.includes('Let agents add to-dos'))
})

test('a card shows its bound Bot Item badge, jumpable Bot #num pill, title, summary, and unbind button', () => {
  const todos: Todo[] = [
    {
      id: 'n1',
      text: 'Review release',
      done: false,
      createdAt: NOW,
      botItem: {
        botName: 'CEO',
        itemNumber: 276,
        uid: 'u-276',
        botId: 'b-ceo',
        chatId: 'c-276',
        status: 'needs_you',
        title: 'Focus Todo <MVP>',
        summary: 'Approve PR #1?'
      }
    },
    {
      id: 'w1',
      text: 'Nightly check',
      done: false,
      createdAt: NOW,
      botItem: {
        botName: '小星',
        itemNumber: 42,
        uid: 'u-42',
        status: 'waiting',
        title: 'Wait run',
        summary: 'Wait for 23:30 cron'
      }
    },
    {
      id: 'd1',
      text: 'Auto completed',
      done: true,
      doneAt: NOW,
      createdAt: NOW,
      botItem: {
        botName: 'Turtle',
        itemNumber: 9,
        uid: 'u-9',
        status: 'done',
        title: 'Shipped build',
        autoTicked: true
      }
    }
  ]

  const html = list(stateOf({ todos, prefs: { ...DEFAULT_PREFS, view: 'all' } }), NOW)
  // Needs you pinned under Needs you group heading.
  assert.ok(html.startsWith('<ul class="rows"><li class="group-label" role="presentation">Needs you<span class="count">1</span></li>'))
  assert.ok(html.indexOf('data-id="n1"') < html.indexOf('Everything else'))
  // Status badge, Bot #num, and title are unified inside one open-item button; unbind-item stays a sibling button.
  const openBtnMatch = html.match(/<div class="bot-item-line">\s*(<button\b[^>]*data-act="open-item" data-id="n1"[^>]*>[\s\S]*?<\/button>)\s*(<button\b[^>]*data-act="unbind-item" data-id="n1"[^>]*>[\s\S]*?<\/button>)\s*<\/div>/)
  assert.ok(openBtnMatch, 'expected .bot-item-line to have open-item button followed by sibling unbind-item button')
  const [, openBtnHtml, unbindBtnHtml] = openBtnMatch
  assert.ok(openBtnHtml.includes('type="button"'))
  assert.ok(openBtnHtml.includes('title="Open CEO #276 chat"'))
  assert.ok(openBtnHtml.includes('aria-label="Open CEO #276 chat"'))
  assert.ok(openBtnHtml.includes('bot-badge status-needs_you">Needs you</span>'))
  assert.ok(openBtnHtml.includes('CEO #276'))
  assert.ok(openBtnHtml.includes('Focus Todo &lt;MVP&gt;'))
  assert.ok(!openBtnHtml.includes('unbind-item'))
  assert.ok(unbindBtnHtml.includes('type="button"'))
  assert.ok(unbindBtnHtml.includes('data-act="unbind-item" data-id="n1"'))
  assert.ok(html.includes('Approve PR #1?'))
  // Row menu for a bound to-do offers Change/Unbind.
  const menuHtml = list(stateOf({ todos, prefs: { ...DEFAULT_PREFS, view: 'all' }, row: { kind: 'menu', id: 'n1' } }), NOW)
  assert.ok(menuHtml.includes('data-act="bind" data-id="n1"'))
  assert.ok(menuHtml.includes('Change Bot Item…'))
  assert.ok(menuHtml.includes('data-act="unbind-item" data-id="n1"'))
  // Regression guard: removed copy-item-ref action stays absent from both card and row menu.
  assert.ok(!html.includes('copy-item-ref'))
  assert.ok(!menuHtml.includes('copy-item-ref'))
  assert.ok(!menuHtml.includes('Copy item:'))
  // Waiting summary.
  assert.ok(html.includes('bot-badge status-waiting">Waiting</span>'))
  assert.ok(html.includes('Wait for 23:30 cron'))
  // Auto-ticked completion hint.
  assert.ok(html.includes('bot-badge status-done">Done</span>'))
  assert.ok(html.includes('Auto-ticked from Turtle #9'))
  // No legacy Send-to-agent button.
  assert.ok(!html.includes('data-act="send"'))
  assert.ok(!html.includes('copy-handoff'))
})

test('the Bot Item binding picker renders bot filter pills, search input, and open items first', () => {
  const html = list(
    stateOf({
      bots: [
        { id: 'b1', name: 'CEO' },
        { id: 'b2', name: '小星' }
      ],
      botItems: [
        { uid: 'u-280', number: 280, botName: 'CEO', title: 'Approve PR', status: 'needs_you', updatedAt: 20 },
        { uid: 'u-276', number: 276, botName: 'CEO', title: 'Focus Todo', status: 'in_progress', updatedAt: 10 },
        { uid: 'u-10', number: 10, botName: '小星', title: 'Done work', status: 'done', updatedAt: 5 }
      ],
      botItemsLoaded: true,
      row: { kind: 'bind', id: 'a', bind: { bot: '', query: '', showClosed: false } }
    }),
    NOW
  )
  assert.ok(html.includes('class="section bind-section"'))
  assert.ok(html.includes('data-act="bind-bot" data-value=""'))
  assert.ok(html.includes('data-act="bind-bot" data-value="CEO"'))
  assert.ok(html.includes('data-act="bind-bot" data-value="小星"'))
  assert.ok(html.includes('data-input="bind-search"'))
  assert.ok(html.includes('data-act="bind-pick" data-id="a" data-uid="u-280"'))
  assert.ok(html.includes('data-act="bind-pick" data-id="a" data-uid="u-276"'))
  // Closed item is hidden behind the closed toggle by default.
  assert.ok(!html.includes('data-uid="u-10"'))
  assert.ok(html.includes('data-act="bind-toggle-closed"'))
})

test('the composer and editor support binding a Bot Item and retain all core fields', () => {
  const form = composer(
    stateOf({
      adding: true,
      draft: {
        ...EMPTY_FORM,
        text: 'Task with item',
        botItem: { botName: 'CEO', itemNumber: 276, uid: 'u-276', status: 'in_progress', title: 'Focus Todo' }
      }
    })
  )
  assert.ok(form.includes('CEO #276'))
  assert.ok(form.includes('data-act="form-bind-clear"'))
  assert.ok(form.includes('data-act="form-bind-toggle"'))

  const editing = list(stateOf({ row: { kind: 'edit', id: 'c', form: formOf(seed[2]) } }), NOW)
  assert.ok(editing.includes('<li class="row editing priority-urgent" data-id="c">'))
  assert.ok(editing.includes('data-act="form-bind-toggle" data-scope="edit"'))
})

test('core UI regions (filter, summary, progress, folding, slash, toast) stay intact', () => {
  const filterHtml = filterPopover(stateOf({ prefs: { ...DEFAULT_PREFS, hiddenProjects: ['web'], hiddenPriorities: ['low'] } }))
  assert.equal(count(filterHtml, 'data-act="filter-project"'), 3)
  assert.equal(count(filterHtml, 'data-act="filter-priority"'), 5)
  assert.ok(summary(stateOf({ popover: 'view' }), NOW).includes('class="popover view-popover"'))
  assert.equal(isLong('short'), false)
  assert.equal(isLong('x'.repeat(600)), true)
  assert.equal(count(slashMenu(matchSlash('list'), 1), 'class="menu-item slash-item"'), 3)
  assert.ok(toast(stateOf({ toast: { tone: 'neutral', text: 'Deleted.', undo: [] } })).includes('data-act="undo">Undo</button>'))
})

test('top category pill bar renders 全部 + category pills with open counts, drop targets, and quick add', () => {
  const prefs = {
    ...DEFAULT_PREFS,
    lists: [
      { id: 'default', title: '默认' },
      { id: 'work', title: '工作' },
      { id: 'life', title: '生活' }
    ],
    list: 'work'
  }
  const todos: Todo[] = [
    { id: 'a', text: 'Default open', done: false, createdAt: NOW },
    { id: 'b', text: 'Work open 1', done: false, createdAt: NOW, list: 'work' },
    { id: 'c', text: 'Work open 2', done: false, createdAt: NOW, list: 'work' },
    { id: 'd', text: 'Work done', done: true, createdAt: NOW, list: 'work' }
  ]
  const html = header(stateOf({ todos, prefs, allLists: false }), NOW)
  assert.ok(html.includes('class="category-bar"'))
  assert.ok(html.includes('data-act="list-all"'))
  assert.ok(html.includes('>全部<span class="pill-count">3</span>'))
  assert.ok(html.includes('data-act="list-pick" data-value="default" data-drop-list="default"'))
  assert.ok(html.includes('<span class="truncate">默认</span><span class="pill-count">1</span>'))
  assert.ok(html.includes('data-act="list-pick" data-value="work" data-drop-list="work"'))
  assert.ok(html.includes('<span class="truncate">工作</span><span class="pill-count">2</span>'))
  assert.ok(html.includes('data-act="list-pick" data-value="life" data-drop-list="life"'))
  assert.ok(html.includes('<span class="truncate">生活</span><span class="pill-count">0</span>'))
  assert.ok(html.includes('data-act="list-new"'))

  // Category delete confirm explains tasks move to default instead of being deleted.
  const confirmHtml = listsPopover(stateOf({ todos, prefs, confirmList: 'work' }))
  assert.ok(confirmHtml.includes('默认'))
  assert.ok(!confirmHtml.includes('and its'))

  // New and Edit forms both offer the category picker when multiple categories exist.
  const addHtml = composer(stateOf({ todos, prefs, adding: true, draft: { ...EMPTY_FORM, list: 'work' } }))
  assert.ok(addHtml.includes('data-act="picker-toggle" data-value="list" data-scope="add"'))
  const editHtml = list(stateOf({ todos, prefs, row: { kind: 'edit', id: 'b', form: formOf(todos[1]) } }), NOW)
  assert.ok(editHtml.includes('data-act="picker-toggle" data-value="list" data-scope="edit"'))
})

test('全部 view renders Needs you pinned above collapsible category groups', () => {
  const prefs = {
    ...DEFAULT_PREFS,
    lists: [
      { id: 'default', title: '默认' },
      { id: 'work', title: '工作' },
      { id: 'life', title: '生活' }
    ],
    list: 'default',
    collapsedLists: ['work']
  }
  const todos: Todo[] = [
    { id: 'd1', text: 'Default task', done: false, createdAt: NOW },
    { id: 'w1', text: 'Hidden work task', done: false, createdAt: NOW, list: 'work' },
    {
      id: 'n1',
      text: 'Urgent bot approval',
      done: false,
      createdAt: NOW,
      list: 'work',
      botItem: { botName: 'CEO', itemNumber: 280, status: 'needs_you', title: 'Approve PR' }
    },
    { id: 'l1', text: 'Life task', done: false, createdAt: NOW, list: 'life' }
  ]
  const html = list(stateOf({ todos, prefs, allLists: true }), NOW)
  // Needs you pinned above all category groups even though 'work' is collapsed.
  assert.ok(html.includes('Needs you<span class="count">1</span>'))
  assert.ok(html.includes('data-id="n1"'))
  assert.ok(html.indexOf('data-id="n1"') < html.indexOf('data-act="group-toggle"'))
  // Category group headers with collapse toggle and counts.
  assert.ok(html.includes('data-act="group-toggle" data-value="default" aria-expanded="true"'))
  assert.ok(html.includes('data-act="group-toggle" data-value="work" aria-expanded="false"'))
  assert.ok(html.includes('data-act="group-toggle" data-value="life" aria-expanded="true"'))
  // Expanded groups render their tasks; collapsed group ('work') hides w1.
  assert.ok(html.includes('data-id="d1"'))
  assert.ok(html.includes('data-id="l1"'))
  assert.ok(!html.includes('data-id="w1"'))
})
