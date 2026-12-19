// The view is pure: each region is a string, checked here without a browser.
import { assert, test } from 'orca/testing'
import { matchSlash } from '../core/slash.ts'
import { dayOf } from '../core/todos.ts'
import { addDays } from '../core/transfer.ts'
import type { Todo } from '../core/types.ts'
import type { AvailableBot } from '../worker/botItems.ts'
import { DEFAULT_PREFS, EMPTY_FORM, formOf, initialState, startSendBubble, type UiState } from './state.ts'
import { ageOf, composer, filterPopover, header, isLong, list, listsPopover, slashMenu, summary, toast } from './view.ts'

const NOW = 10 * 24 * 60 * 60_000
const minutes = (n: number) => NOW - n * 60_000
const seed: Todo[] = [
  { id: 'a', text: 'Write docs', done: false, createdAt: minutes(5), project: 'orca', bot: { name: 'CEO', id: 'b-ceo' } },
  { id: 'b', text: 'Ship it', done: true, createdAt: minutes(90), bot: { name: '小星', id: 'b-star' } },
  {
    id: 'c',
    text: 'Fix **login**\n- [ ] repro',
    done: false,
    createdAt: minutes(3000),
    project: 'web',
    bot: { name: '小星', id: 'b-star' },
    priority: 'urgent'
  },
  { id: 'd', text: '<img src=x onerror=alert(1)>', done: false, createdAt: minutes(0) }
]
const availableBots: AvailableBot[] = [
  { id: 'b-ceo', name: 'CEO', agent: 'antigravity', paused: false },
  { id: 'b-star', name: '小星', agent: 'antigravity', paused: false },
  { id: 'b-remote', name: '副机管家', agent: 'pi', paused: false, server: 'office-laptop' }
]

function stateOf(patch: Partial<UiState> = {}): UiState {
  return { ...initialState(), todos: seed, availableBots, ...patch }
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

  const filtered = header(stateOf({ prefs: { ...DEFAULT_PREFS, hiddenBots: ['小星'] }, popover: 'filter', adding: true }), NOW)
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
  // Removed legacy simple-todo and project-coupling mechanisms must not appear in UI.
  assert.ok(!html.includes('skill-toggle'))
  assert.ok(!html.includes('copy-inbox'))
  assert.ok(!html.includes('Let agents add to-dos'))
  assert.ok(!html.includes('list-project-edit'))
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

test('de-projectized UI: form binds Bot (with remote source), cards show Bot badge & botChat backlink, filter filters by Bot, and Scheme B bubble works', () => {
  // 1. Composer has Bot picker instead of Project picker / customProject input.
  const formHtml = composer(
    stateOf({
      adding: true,
      draft: { ...EMPTY_FORM, text: '核对激光标定', bot: { name: '小星', id: 'b-star' } },
      picker: { field: 'bot', scope: 'add' }
    })
  )
  assert.ok(formHtml.includes('data-act="picker-toggle" data-value="bot" data-scope="add"'))
  assert.ok(formHtml.includes('data-act="pick-bot"'))
  assert.ok(formHtml.includes('暂不绑定'))
  assert.ok(formHtml.includes('副机管家 (office-laptop)'))
  assert.ok(!formHtml.includes('data-value="project"'))
  assert.ok(!formHtml.includes('customProject'))

  // Empty bot catalog degrades gracefully without crashing.
  const emptyBotForm = composer(
    stateOf({
      availableBots: [],
      adding: true,
      draft: EMPTY_FORM,
      picker: { field: 'bot', scope: 'add' }
    })
  )
  assert.ok(emptyBotForm.includes('暂不绑定'))
  assert.ok(emptyBotForm.includes('暂无可用 Bot'))

  // 2. Card hides legacy project dot/label & row menu omits Open project / Project color, while showing Bot chip, send button & botChat backlink.
  const todosWithChat: Todo[] = [
    {
      id: 'x1',
      text: '已发送任务',
      done: false,
      createdAt: NOW,
      project: 'legacy-hidden',
      bot: { name: '小星', id: 'b-star' },
      botChat: { botName: '小星', botId: 'b-star', chatId: 'c-new-1', sentAt: NOW },
      botItem: { botName: 'CEO', itemNumber: 290, status: 'in_progress', title: 'Bot binding' }
    },
    {
      id: 'x2',
      text: '未绑任务',
      done: false,
      createdAt: NOW
    }
  ]
  const listHtml = list(stateOf({ todos: todosWithChat }), NOW)
  assert.ok(!listHtml.includes('meta-item project'))
  assert.ok(!listHtml.includes('legacy-hidden'))
  assert.ok(listHtml.includes('meta-item bot-chip'))
  assert.ok(listHtml.includes('发给 小星 ✈'))
  assert.ok(listHtml.includes('发给 Bot ✈'))
  assert.ok(listHtml.includes('data-act="open-bot-chat" data-id="x1"'))
  assert.ok(listHtml.includes('小星 · 新聊天'))
  assert.ok(listHtml.includes('data-act="open-item" data-id="x1"'))

  const menuHtml = list(stateOf({ todos: todosWithChat, row: { kind: 'menu', id: 'x1' } }), NOW)
  assert.ok(!menuHtml.includes('Open project'))
  assert.ok(!menuHtml.includes('Project color'))
  assert.ok(!menuHtml.includes('data-act="jump"'))
  assert.ok(!menuHtml.includes('data-act="color-pick"'))

  // 3. Scheme B dispatch bubble: bound locked state with 临时换人 + note input + openAfterSend checkbox.
  const lockedBubble = list(
    stateOf({
      todos: todosWithChat,
      row: {
        kind: 'send',
        id: 'x1',
        send: startSendBubble(todosWithChat[0], availableBots, { sendOpenAfter: true })
      }
    }),
    NOW
  )
  assert.ok(lockedBubble.includes('class="section send-bubble"'))
  assert.ok(lockedBubble.includes('data-act="send-switch-bot" data-id="x1"'))
  assert.ok(lockedBubble.includes('临时换人'))
  assert.ok(lockedBubble.includes('data-input="send-note" data-id="x1"'))
  assert.ok(lockedBubble.includes('data-input="send-open-after" data-id="x1" checked'))
  assert.ok(lockedBubble.includes('发完立即跳到新聊天'))
  assert.ok(lockedBubble.includes('data-act="send-submit" data-id="x1"'))

  // Picking state (unbound or after clicking 临时换人) shows selectable local & remote bots.
  const pickingBubble = list(
    stateOf({
      todos: todosWithChat,
      row: {
        kind: 'send',
        id: 'x2',
        send: startSendBubble(todosWithChat[1], availableBots, { sendOpenAfter: false, lastSendBot: '小星' })
      }
    }),
    NOW
  )
  assert.ok(pickingBubble.includes('data-act="send-pick-bot"'))
  assert.ok(pickingBubble.includes('副机管家 (office-laptop)'))
  assert.ok(!pickingBubble.includes('data-input="send-open-after" data-id="x2" checked'))
})

test('card deduplicates botChat strip when botItem points to the same chat, and keeps it otherwise', () => {
  const todos: Todo[] = [
    {
      id: 'dedup-same-chat',
      text: 'Auto-bound same chat',
      done: false,
      createdAt: NOW,
      bot: { name: '小星', id: 'b-star' },
      botChat: { botName: '小星', botId: 'b-star', chatId: 'c-same', sentAt: NOW },
      botItem: { botName: '小星', botId: 'b-star', itemNumber: 42, chatId: 'c-same', status: 'in_progress', title: 'Same chat item' }
    },
    {
      id: 'dedup-same-bot-jumpable',
      text: 'Same bot without botChat chatId',
      done: false,
      createdAt: NOW,
      botChat: { botName: '小星', botId: 'b-star', sentAt: NOW },
      botItem: { botName: '小星', botId: 'b-star', itemNumber: 43, chatId: 'c-43', status: 'in_progress', title: 'Jumpable item' }
    },
    {
      id: 'keep-no-item',
      text: 'Pending chat without item',
      done: false,
      createdAt: NOW,
      bot: { name: '小星', id: 'b-star' },
      botChat: { botName: '小星', botId: 'b-star', chatId: 'c-pending', sentAt: NOW }
    },
    {
      id: 'keep-unbound',
      text: 'Manually unbound chat',
      done: false,
      createdAt: NOW,
      botChat: { botName: '小星', botId: 'b-star', chatId: 'c-unbound', sentAt: NOW, autoBindSuppressed: true }
    },
    {
      id: 'keep-diff-chat',
      text: 'Same bot different chat',
      done: false,
      createdAt: NOW,
      botChat: { botName: '小星', botId: 'b-star', chatId: 'c-new', sentAt: NOW },
      botItem: { botName: '小星', botId: 'b-star', itemNumber: 44, chatId: 'c-old', status: 'in_progress', title: 'Old chat item' }
    },
    {
      id: 'keep-diff-bot',
      text: 'Different bot',
      done: false,
      createdAt: NOW,
      botChat: { botName: '小星', botId: 'b-star', chatId: 'c-star', sentAt: NOW },
      botItem: { botName: 'CEO', botId: 'b-ceo', itemNumber: 290, chatId: 'c-ceo', status: 'in_progress', title: 'CEO item' }
    },
    {
      id: 'keep-remote',
      text: 'Remote chat with local item',
      done: false,
      createdAt: NOW,
      botChat: { botName: '副机管家', server: 'office-laptop', sentAt: NOW },
      botItem: { botName: '副机管家', itemNumber: 7, chatId: 'c-local', status: 'in_progress', title: 'Local item' }
    }
  ]

  const html = list(stateOf({ todos, prefs: { ...DEFAULT_PREFS, sort: 'manual' } }), NOW)
  // Deduplicated cards keep open-item and hide open-bot-chat.
  assert.ok(html.includes('data-act="open-item" data-id="dedup-same-chat"'))
  assert.ok(!html.includes('data-act="open-bot-chat" data-id="dedup-same-chat"'))
  assert.ok(html.includes('data-act="open-item" data-id="dedup-same-bot-jumpable"'))
  assert.ok(!html.includes('data-act="open-bot-chat" data-id="dedup-same-bot-jumpable"'))

  // Non-duplicate cards show open-bot-chat.
  assert.ok(html.includes('data-act="open-bot-chat" data-id="keep-no-item"'))
  assert.ok(html.includes('data-act="open-bot-chat" data-id="keep-unbound"'))
  assert.ok(html.includes('data-act="open-bot-chat" data-id="keep-diff-chat"'))
  assert.ok(html.includes('data-act="open-item" data-id="keep-diff-chat"'))
  assert.ok(html.includes('data-act="open-bot-chat" data-id="keep-diff-bot"'))
  assert.ok(html.includes('data-act="open-bot-chat" data-id="keep-remote"'))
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

test('core UI regions (filter by Bot, summary, progress, folding, slash, toast) stay intact', () => {
  const filterHtml = filterPopover(stateOf({ prefs: { ...DEFAULT_PREFS, hiddenBots: ['小星'], hiddenPriorities: ['low'] } }))
  assert.equal(count(filterHtml, 'data-act="filter-bot"'), 3)
  assert.ok(filterHtml.includes('未绑定 Bot'))
  assert.ok(!filterHtml.includes('data-act="filter-project"'))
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
