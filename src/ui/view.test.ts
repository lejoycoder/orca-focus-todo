// The view is pure: each region is a string, checked here without a browser.
import { assert, test } from 'orca/testing'
import { matchSlash } from '../core/slash.ts'
import type { Todo } from '../core/types.ts'
import type { AvailableBot } from '../worker/botItems.ts'
import {
  DEFAULT_PREFS,
  EMPTY_FORM,
  formOf,
  initialState,
  setSendBubbleMode,
  startBindChat,
  startSendBubble,
  type UiState
} from './state.ts'
import {
  ageOf,
  composer,
  estimateVisualLines,
  filterPopover,
  header,
  isLong,
  list,
  listsPopover,
  slashMenu,
  toast,
  truncateChatTitle
} from './view.ts'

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

test('the slim 2-layer header shows Focus Todo brand, toolbar, conditional Needs you pill, and omits progress bar, duplicate dropdown, and open subtitle', () => {
  const plain = header(stateOf(), NOW)
  assert.ok(plain.includes('<span class="brand-title">Focus Todo</span>'))
  // No old duplicate left title dropdown, no N open subtitle, no Layer 3 progress bar.
  assert.ok(!plain.includes('class="title"'))
  assert.ok(!plain.includes('class="subtitle"'))
  assert.ok(!plain.includes('3 open'))
  assert.ok(!plain.includes('1 urgent'))
  assert.ok(!plain.includes('list-progress'))
  assert.ok(!plain.includes('progress-track'))
  assert.ok(!plain.includes('done ·'))
  // No Needs you pill when none exist in current view.
  assert.ok(!plain.includes('等你拍板'))
  assert.ok(!plain.includes('data-act="jump-needs-you"'))
  // Right-side toolbar order: sort -> search -> filter -> refresh -> + 新建.
  const sortIdx = plain.indexOf('data-act="sort-toggle"')
  const searchIdx = plain.indexOf('data-act="search-toggle"')
  const filterIdx = plain.indexOf('data-act="filter-toggle"')
  const refreshIdx = plain.indexOf('data-act="bot-refresh"')
  const addIdx = plain.indexOf('data-act="add-toggle"')
  assert.ok(sortIdx > 0 && searchIdx > sortIdx && filterIdx > searchIdx && refreshIdx > filterIdx && addIdx > refreshIdx)
  assert.ok(plain.includes('aria-label="New to-do"'))
  assert.ok(plain.includes('新建'))
  assert.ok(!plain.includes('data-on="true"'))

  // Active filter lights the filter dot; sort popover opens inside header.
  const filtered = header(stateOf({ prefs: { ...DEFAULT_PREFS, hiddenBots: ['小星'] }, popover: 'filter', adding: true }), NOW)
  assert.ok(filtered.includes('data-on="true"'))
  assert.ok(filtered.includes('class="popover filter-popover"'))

  // Conditional amber Needs you pill appears only when current view has Needs you open todos.
  const withNeedsYou: Todo[] = [
    ...seed,
    {
      id: 'ny1',
      text: 'Approve PR #7',
      done: false,
      createdAt: NOW,
      botItem: { botName: 'CEO', itemNumber: 300, status: 'needs_you', title: 'Header slimming' }
    }
  ]
  const alerted = header(stateOf({ todos: withNeedsYou }), NOW)
  assert.ok(alerted.includes('data-act="jump-needs-you"'))
  assert.ok(alerted.includes('1 等你拍板'))
  // When filtered out or in another category with no Needs you, the pill disappears.
  const otherCat = header(
    stateOf({
      todos: withNeedsYou,
      prefs: { ...DEFAULT_PREFS, lists: [...DEFAULT_PREFS.lists, { id: 'life', title: '生活' }], list: 'life' }
    }),
    NOW
  )
  assert.ok(!otherCat.includes('等你拍板'))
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

test('a card shows compact Bot Item badge + Bot #num without redundant title, wraps summary inside open-item with full tooltip, and keeps unbind sibling', () => {
  const fullDetail = '背景：360px 侧边栏需要保持紧凑。\n问题：Approve PR #1 with full details?'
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
        summary: 'Approve PR #1?',
        detail: fullDetail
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
        summary: 'Wait for 23:30 cron',
        detail: 'Wait for 23:30 cron'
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
  // Needs you pinned under Needs you group heading with jump anchor.
  assert.ok(html.startsWith('<ul class="rows"><li class="group-label group-needs-you" data-section="needs-you" role="presentation">Needs you<span class="count">1</span></li>'))
  assert.ok(html.indexOf('data-id="n1"') < html.indexOf('Everything else'))
  // Whole clickable Bot Item block: open-item button wraps both .bot-item-line (badge + Bot #num only, no redundant title)
  // and .bot-summary, while unbind-item stays a sibling button outside open-item.
  const cardMatch = html.match(
    /<div class="bot-item-card card-status-needs_you has-unbind">\s*(<button\b[^>]*data-act="open-item" data-id="n1"[^>]*>[\s\S]*?<\/button>)\s*(<button\b[^>]*data-act="unbind-item" data-id="n1"[^>]*>[\s\S]*?<\/button>)\s*<\/div>/
  )
  assert.ok(cardMatch, 'expected .bot-item-card to have whole-block open-item button followed by sibling unbind-item button')
  const [, openBtnHtml, unbindBtnHtml] = cardMatch
  assert.ok(openBtnHtml.includes('type="button"'))
  assert.ok(openBtnHtml.includes('aria-label="Open CEO #276 chat"'))
  assert.ok(
    openBtnHtml.includes(`title="CEO #276 · Focus Todo &lt;MVP&gt;\n${fullDetail}\n点击打开对话"`)
  )
  assert.ok(openBtnHtml.includes('bot-badge status-needs_you">Needs you</span>'))
  assert.ok(openBtnHtml.includes('<span class="bot-ref">CEO #276</span>'))
  // Redundant .bot-title is omitted from the first line (full title lives in the tooltip).
  assert.ok(!openBtnHtml.includes('class="bot-title'))
  assert.ok(!openBtnHtml.includes('>Focus Todo &lt;MVP&gt;<'))
  // .bot-summary is inside open-item so clicking the summary text jumps straight to chat.
  assert.ok(openBtnHtml.includes('<span class="bot-summary summary-needs_you">Approve PR #1?</span>'))
  assert.ok(!openBtnHtml.includes('unbind-item'))
  assert.ok(unbindBtnHtml.includes('type="button"'))
  assert.ok(unbindBtnHtml.includes('data-act="unbind-item" data-id="n1"'))

  // When detail equals summary, tooltip does not duplicate the text.
  assert.ok(html.includes('title="小星 #42 · Wait run\nWait for 23:30 cron\n点击打开对话"'))
  assert.equal(count(html, 'Wait for 23:30 cron'), 2) // once in title tooltip, once in .bot-summary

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
  assert.ok(html.includes('<span class="bot-summary summary-waiting">Wait for 23:30 cron</span>'))
  // Auto-ticked completion hint stays inside open-item with icon + label.
  assert.ok(html.includes('bot-badge status-done">Done</span>'))
  assert.ok(html.includes('class="bot-summary summary-done"'))
  assert.ok(html.includes('Auto-ticked from Turtle #9'))
  assert.ok(html.includes('title="Turtle #9 · Shipped build\n点击打开对话"'))
  // Archived bound card omits unbind button and .has-unbind class while keeping open-item clickable.
  const archivedHtml = list(
    stateOf({
      todos: [
        {
          id: 'arch-item',
          text: 'Archived bound',
          done: true,
          archivedAt: NOW,
          createdAt: NOW,
          botItem: { botName: 'CEO', itemNumber: 77, status: 'canceled', title: 'Old item', summary: 'No longer needed' }
        }
      ],
      prefs: { ...DEFAULT_PREFS, view: 'archived' }
    }),
    NOW
  )
  assert.ok(archivedHtml.includes('<div class="bot-item-card card-status-canceled">'))
  assert.ok(archivedHtml.includes('data-act="open-item" data-id="arch-item"'))
  assert.ok(!archivedHtml.includes('data-act="unbind-item"'))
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
  // Compact pure paper-plane icon send button (no bulky text capsule) with dynamic tooltips.
  assert.ok(!listHtml.includes('发给 小星 ✈'))
  assert.ok(!listHtml.includes('发给 Bot ✈'))
  assert.ok(listHtml.includes('class="icon-button send-trigger"'))
  assert.ok(listHtml.includes('title="续发到 小星 对话"'))
  assert.ok(listHtml.includes('aria-label="续发到 小星 对话"'))
  assert.ok(listHtml.includes('title="发给 Bot"'))
  assert.ok(listHtml.includes('aria-label="发给 Bot"'))
  assert.ok(listHtml.includes('data-act="open-bot-chat" data-id="x1"'))
  assert.ok(listHtml.includes('小星 · 新聊天'))
  assert.ok(listHtml.includes('data-act="open-item" data-id="x1"'))

  const menuHtml = list(stateOf({ todos: todosWithChat, row: { kind: 'menu', id: 'x1' } }), NOW)
  assert.ok(!menuHtml.includes('Open project'))
  assert.ok(!menuHtml.includes('Project color'))
  assert.ok(!menuHtml.includes('data-act="jump"'))
  assert.ok(!menuHtml.includes('data-act="color-pick"'))

  // 3. Scheme B dispatch bubble: bound local chat defaults to continue mode with 续发当前对话 / 另开新聊天 switch,
  // 临时换人 + note input + openAfterSend checkbox.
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
  assert.ok(lockedBubble.includes('data-act="send-mode" data-id="x1" data-value="existing"'))
  assert.ok(lockedBubble.includes('data-act="send-mode" data-id="x1" data-value="new"'))
  assert.ok(lockedBubble.includes('续发当前对话'))
  assert.ok(lockedBubble.includes('另开新聊天'))
  assert.ok(lockedBubble.includes('data-input="send-note" data-id="x1"'))
  assert.ok(lockedBubble.includes('data-input="send-open-after" data-id="x1" checked'))
  assert.ok(lockedBubble.includes('发完立即跳到该对话'))
  assert.ok(lockedBubble.includes('data-act="send-submit" data-id="x1"'))

  // Picking state (unbound or after clicking 临时换人) shows selectable local & remote bots and new-chat label.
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
  assert.ok(!pickingBubble.includes('data-act="send-mode"'))
  assert.ok(pickingBubble.includes('发完立即跳到新聊天'))
  assert.ok(!pickingBubble.includes('data-input="send-open-after" data-id="x2" checked'))
})

test('card send icon uses dynamic tooltips, row menu removes Move up/down and adds Bind/Change/Unbind Bot Chat while preserving drag grip', () => {
  const todos: Todo[] = [
    {
      id: 'with-chat-title',
      text: '有对话标题的任务',
      done: false,
      createdAt: NOW,
      bot: { name: '小星', id: 'b-star' },
      botChat: { botName: '小星', botId: 'b-star', chatId: 'c-1', title: '激光切割样本匹配', sentAt: NOW }
    },
    {
      id: 'with-chat-notitle',
      text: '无对话标题的任务',
      done: false,
      createdAt: NOW,
      bot: { name: 'CEO', id: 'b-ceo' },
      botChat: { botName: 'CEO', botId: 'b-ceo', chatId: 'c-2', sentAt: NOW }
    },
    {
      id: 'with-bot-only',
      text: '仅绑 Bot 的任务',
      done: false,
      createdAt: NOW,
      bot: { name: '小星', id: 'b-star' }
    },
    {
      id: 'unbound',
      text: '未绑任务',
      done: false,
      createdAt: NOW
    }
  ]

  const html = list(stateOf({ todos, prefs: { ...DEFAULT_PREFS, sort: 'manual' } }), NOW)
  // Dynamic tooltips on the compact paper-plane icon button.
  assert.ok(html.includes('title="续发到 小星 · 激光切割样本匹配" aria-label="续发到 小星 · 激光切割样本匹配"'))
  assert.ok(html.includes('title="续发到 CEO 对话" aria-label="续发到 CEO 对话"'))
  assert.ok(html.includes('title="发给 小星" aria-label="发给 小星"'))
  assert.ok(html.includes('title="发给 Bot" aria-label="发给 Bot"'))
  // Bot chat backlink shows title when available, and falls back to 新聊天 when missing.
  assert.ok(html.includes('小星 · 激光切割样本匹配'))
  assert.ok(html.includes('title="打开 小星 对话：激光切割样本匹配"'))
  assert.ok(html.includes('CEO · 新聊天'))
  // Left drag grip stays present and keyboard-focusable.
  assert.ok(html.includes('class="grip" draggable="true" role="button" tabindex="0" data-drag="with-chat-title"'))

  // Slim row menu on unbound todo: no Move up / Move down, no consecutive rules, offers Bind Bot Chat…
  const unboundMenu = list(stateOf({ todos, row: { kind: 'menu', id: 'unbound' } }), NOW)
  assert.ok(!unboundMenu.includes('Move up'))
  assert.ok(!unboundMenu.includes('Move down'))
  assert.ok(!unboundMenu.includes('data-act="move-up"'))
  assert.ok(!unboundMenu.includes('data-act="move-down"'))
  assert.ok(!unboundMenu.includes('<div class="menu-rule"></div>\n    <div class="menu-rule"></div>'))
  assert.ok(unboundMenu.includes('data-act="bind-chat" data-id="unbound"'))
  assert.ok(unboundMenu.includes('Bind Bot Chat…'))
  assert.ok(!unboundMenu.includes('data-act="unbind-chat"'))

  // Row menu on chat-bound todo offers Change Bot Chat… and Unbind Bot Chat.
  const boundMenu = list(stateOf({ todos, row: { kind: 'menu', id: 'with-chat-title' } }), NOW)
  assert.ok(boundMenu.includes('data-act="bind-chat" data-id="with-chat-title"'))
  assert.ok(boundMenu.includes('Change Bot Chat…'))
  assert.ok(boundMenu.includes('data-act="unbind-chat" data-id="with-chat-title"'))
  assert.ok(boundMenu.includes('Unbind Bot Chat'))

  // Switching send bubble to new mode updates checkbox & button text while preserving mode toggle.
  const newModeSend = setSendBubbleMode(
    todos[0],
    startSendBubble(todos[0], availableBots, { sendOpenAfter: true }),
    'new'
  )
  const newModeHtml = list(
    stateOf({ todos, row: { kind: 'send', id: 'with-chat-title', send: newModeSend } }),
    NOW
  )
  assert.ok(newModeHtml.includes('data-act="send-mode" data-id="with-chat-title" data-value="new"'))
  assert.ok(newModeHtml.includes('发完立即跳到新聊天'))
  assert.ok(newModeHtml.includes('>发送 ✈</button>'))

  // Historical same-named Bot with mismatched todo.bot.id vs botChat.botId keeps tooltip and send bubble in sync.
  const legacyTodo: Todo = {
    id: 'legacy-id-mismatch',
    text: '历史同名不同 ID',
    done: false,
    createdAt: NOW,
    bot: { name: '小星', id: 'b-star-new' },
    botChat: { botName: '小星', botId: 'b-star-old', chatId: 'c-old-inst', title: '旧实例对话', sentAt: NOW }
  }
  const legacyBubble = list(
    stateOf({
      todos: [legacyTodo],
      row: {
        kind: 'send',
        id: 'legacy-id-mismatch',
        send: startSendBubble(legacyTodo, availableBots, { sendOpenAfter: true })
      }
    }),
    NOW
  )
  assert.ok(legacyBubble.includes('title="续发到 小星 · 旧实例对话"'))
  assert.ok(legacyBubble.includes('data-act="send-mode" data-id="legacy-id-mismatch" data-value="existing"'))
  assert.ok(legacyBubble.includes('发完立即跳到该对话'))
  assert.ok(legacyBubble.includes('>续发 ✈</button>'))
})

test('Bot Chat binding picker renders local bot filter pills, search box, Home badge, activity age, and remote bot hint', () => {
  const todos: Todo[] = [
    {
      id: 't1',
      text: '本地任务',
      done: false,
      createdAt: NOW,
      bot: { name: '小星', id: 'b-star' },
      botChat: { botName: '小星', botId: 'b-star', chatId: 'c-star-1', title: '激光切割样本匹配', sentAt: NOW }
    },
    {
      id: 't-remote',
      text: '副机任务',
      done: false,
      createdAt: NOW,
      bot: { name: '副机管家', id: 'b-remote', server: 'office-laptop' }
    }
  ]
  const localBots = [
    { id: 'b-star', name: '小星' },
    { id: 'b-ceo', name: 'CEO' }
  ]
  const botChats = [
    { id: 'c-star-1', botId: 'b-star', botName: '小星', title: '激光切割样本匹配', lastActivityAt: minutes(5), home: false },
    { id: 'c-star-home', botId: 'b-star', botName: '小星', title: 'Home', lastActivityAt: minutes(60), home: true },
    { id: 'c-ceo-1', botId: 'b-ceo', botName: 'CEO', title: 'Item 302', lastActivityAt: minutes(10), home: false }
  ]

  const pickerHtml = list(
    stateOf({
      todos,
      bots: localBots,
      botChats,
      botChatsLoaded: true,
      row: { kind: 'bind-chat', id: 't1', bindChat: startBindChat(todos[0], localBots) }
    }),
    NOW
  )
  assert.ok(pickerHtml.includes('class="section bind-section bind-chat-section"'))
  assert.ok(pickerHtml.includes('Bind Bot Chat'))
  assert.ok(pickerHtml.includes('data-act="bind-chat-bot" data-value=""'))
  assert.ok(pickerHtml.includes('data-act="bind-chat-bot" data-value="小星"'))
  assert.ok(pickerHtml.includes('data-input="bind-chat-search"'))
  assert.ok(pickerHtml.includes('data-act="bind-chat-pick" data-id="t1" data-bot-name="小星" data-chat-id="c-star-1"'))
  assert.ok(pickerHtml.includes('aria-selected="true"'))
  assert.ok(pickerHtml.includes('chat-home-badge">Home</span>'))
  assert.ok(pickerHtml.includes('5m ago'))
  // Filtered to 小星 by default, so CEO chat is not listed until All/CEO is picked.
  assert.ok(!pickerHtml.includes('data-chat-id="c-ceo-1"'))

  // Remote-bot task shows a clear local-only hint.
  const remotePickerHtml = list(
    stateOf({
      todos,
      bots: localBots,
      botChats,
      botChatsLoaded: true,
      row: { kind: 'bind-chat', id: 't-remote', bindChat: startBindChat(todos[1], localBots) }
    }),
    NOW
  )
  assert.ok(remotePickerHtml.includes('远程 Bot'))
  assert.ok(remotePickerHtml.includes('副机管家'))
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

test('core UI regions (filter by Bot, folding, slash, toast) stay intact and Open N header is removed', () => {
  const filterHtml = filterPopover(stateOf({ prefs: { ...DEFAULT_PREFS, hiddenBots: ['小星'], hiddenPriorities: ['low'] } }))
  assert.equal(count(filterHtml, 'data-act="filter-bot"'), 3)
  assert.ok(filterHtml.includes('未绑定 Bot'))
  assert.ok(!filterHtml.includes('data-act="filter-project"'))
  assert.equal(count(filterHtml, 'data-act="filter-priority"'), 5)
  assert.equal(isLong('short'), false)
  assert.equal(isLong('x'.repeat(600)), true)
  assert.equal(count(slashMenu(matchSlash('list'), 1), 'class="menu-item slash-item"'), 3)
  assert.ok(toast(stateOf({ toast: { tone: 'neutral', text: 'Deleted.', undo: [] } })).includes('data-act="undo">Undo</button>'))
})

test('list omits redundant Open N header, renders collapsible Done section at bottom, and hides card TODO-N ref badges', () => {
  const todos: Todo[] = [
    { id: 'r1', ref: 'TODO-12', text: 'Active task', done: false, createdAt: NOW },
    { id: 'r2', ref: 'ZLM-1', text: 'Completed task', done: true, doneAt: NOW, createdAt: NOW }
  ]

  // Collapsed Done section by default: open rows directly under list, no Open N heading, Done header collapsed at bottom.
  const collapsed = list(stateOf({ todos, doneExpanded: false }), NOW)
  assert.ok(!collapsed.includes('data-act="view-toggle"'))
  assert.ok(!collapsed.includes('Open<span class="count">'))
  assert.ok(collapsed.includes('data-id="r1"'))
  assert.ok(collapsed.includes('data-act="done-toggle" aria-expanded="false"'))
  assert.ok(collapsed.includes('已完成'))
  assert.ok(!collapsed.includes('data-id="r2"'))
  // Card metadata never renders TODO-N / ZLM-1 ref copy badges.
  assert.ok(!collapsed.includes('TODO-12'))
  assert.ok(!collapsed.includes('data-act="copy-ref"'))
  assert.ok(!collapsed.includes('meta-item ref'))

  // Expanded Done section shows completed rows + Archive done / Clear done actions, still without ref badges.
  const expanded = list(stateOf({ todos, doneExpanded: true }), NOW)
  assert.ok(expanded.includes('data-act="done-toggle" aria-expanded="true"'))
  assert.ok(expanded.includes('data-id="r2"'))
  assert.ok(expanded.includes('data-act="archive-done"'))
  assert.ok(expanded.includes('data-act="clear-ask"'))
  assert.ok(!expanded.includes('ZLM-1'))
  assert.ok(!expanded.includes('data-act="copy-ref"'))

  // Searching a completed task (e.g. by ref 'ZLM-1') while Done is collapsed auto-expands Done and skips the misleading All done empty state.
  const searchedDone = list(stateOf({ todos, doneExpanded: false, search: 'ZLM-1' }), NOW)
  assert.ok(searchedDone.includes('data-act="done-toggle" aria-expanded="true"'))
  assert.ok(searchedDone.includes('data-id="r2"'))
  assert.ok(!searchedDone.includes('All done'))
})

test('top-bar sort menu shows active sort tooltip and checked radio options', () => {
  const closed = header(stateOf({ prefs: { ...DEFAULT_PREFS, sort: 'due' } }), NOW)
  assert.ok(closed.includes('data-act="sort-toggle"'))
  assert.ok(closed.includes('title="Sort: Due date"'))
  assert.ok(!closed.includes('class="popover sort-popover"'))

  const opened = header(stateOf({ prefs: { ...DEFAULT_PREFS, sort: 'due' }, popover: 'sort' }), NOW)
  assert.ok(opened.includes('class="popover sort-popover"'))
  assert.ok(opened.includes('data-act="sort" data-value="due"'))
  assert.ok(opened.includes('role="menuitemradio" aria-checked="true" data-act="sort" data-value="due"'))
  assert.ok(opened.includes('role="menuitemradio" aria-checked="false" data-act="sort" data-value="manual"'))
  assert.ok(opened.includes('role="menuitemradio" aria-checked="false" data-act="sort" data-value="priority"'))
})

test('selected category pill exposes management menu; 全部 exposes global-only menu (Archived, Export/Import, Auto-tick) without rename/delete', () => {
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
    { id: 'd', text: 'Work done', done: true, createdAt: NOW, list: 'work' },
    { id: 'arch1', text: 'Default archived', done: true, archivedAt: NOW, createdAt: NOW },
    { id: 'arch2', text: 'Work archived', done: true, archivedAt: NOW, createdAt: NOW, list: 'work' }
  ]

  // Active non-全部 category pill ('work') has a manage trigger (data-act="lists-toggle");
  // unselected pills ('default', 'life') are direct list-pick buttons without manage triggers.
  const workHeader = header(stateOf({ todos, prefs, allLists: false }), NOW)
  assert.equal(count(workHeader, 'data-act="lists-toggle"'), 1)
  assert.ok(workHeader.includes('class="cat-pill active has-manage" data-drop-list="work"'))
  assert.ok(workHeader.includes('<button class="cat-pill" type="button" role="tab" aria-selected="false" data-act="list-pick" data-value="default" data-drop-list="default">'))
  assert.ok(workHeader.includes('<button class="cat-pill" type="button" role="tab" aria-selected="false" data-act="list-pick" data-value="life" data-drop-list="life">'))

  // Opening management menu on non-default category shows Rename, Delete, Archived (category count), Export/Import, and Auto-tick.
  const workMenu = header(stateOf({ todos, prefs, allLists: false, popover: 'lists', listsMore: true }), NOW)
  assert.ok(workMenu.includes('class="popover lists-popover"'))
  assert.ok(workMenu.includes('data-act="list-rename" data-value="work"'))
  assert.ok(workMenu.includes('data-act="list-delete" data-value="work"'))
  assert.ok(workMenu.includes('data-act="tab" data-value="archived"'))
  assert.ok(workMenu.includes('>Archived</span><span class="count">1</span>'))
  assert.ok(workMenu.includes('data-act="export-markdown"'))
  assert.ok(workMenu.includes('data-act="export-json"'))
  assert.ok(workMenu.includes('data-act="import"'))
  assert.ok(workMenu.includes('data-act="auto-tick-toggle"'))
  // Compact management menu does not duplicate the full list-switching list.
  assert.ok(!workMenu.includes('class="list-row"'))

  // Default category management menu allows Rename but never Delete.
  const defaultMenu = header(stateOf({ todos, prefs: { ...prefs, list: 'default' }, allLists: false, popover: 'lists' }), NOW)
  assert.ok(defaultMenu.includes('data-act="list-rename" data-value="default"'))
  assert.ok(!defaultMenu.includes('data-act="list-delete"'))

  // Active 全部 pill renders its own ▾ trigger (data-act="lists-toggle") and opens a global-only menu:
  // Archived (cross-category count), Export and import (JSON backup + import, no single-list Markdown), Auto-tick,
  // and NEVER Rename category or Delete category.
  const allHeader = header(stateOf({ todos, prefs, allLists: true, popover: 'lists', listsMore: true }), NOW)
  assert.equal(count(allHeader, 'data-act="lists-toggle"'), 1)
  assert.ok(allHeader.includes('class="cat-pill active has-manage"><button class="cat-pill-main" type="button" role="tab" aria-selected="true" data-act="list-all"'))
  assert.ok(allHeader.includes('class="popover lists-popover"'))
  assert.ok(allHeader.includes('data-act="tab" data-value="archived"'))
  assert.ok(allHeader.includes('>Archived</span><span class="count">2</span>'))
  assert.ok(allHeader.includes('data-act="lists-more"'))
  assert.ok(allHeader.includes('data-act="export-json"'))
  assert.ok(allHeader.includes('data-act="import"'))
  assert.ok(!allHeader.includes('data-act="export-markdown"'))
  assert.ok(allHeader.includes('data-act="auto-tick-toggle"'))
  assert.ok(!allHeader.includes('data-act="list-delete"'))
  assert.ok(!allHeader.includes('data-act="list-rename"'))

  // Archived view under 全部 shows cross-category archived tasks.
  const allArchived = list(stateOf({ todos, prefs: { ...prefs, view: 'archived' }, allLists: true }), NOW)
  assert.ok(allArchived.includes('data-id="arch1"'))
  assert.ok(allArchived.includes('data-id="arch2"'))

  // Inline renaming renders the title input right inside the category bar.
  const renamingHeader = header(stateOf({ todos, prefs, allLists: false, renaming: true }), NOW)
  assert.ok(renamingHeader.includes('class="cat-rename-input" data-input="title"'))
  assert.ok(renamingHeader.includes('value="工作"'))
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
  assert.ok(html.includes('data-drop-list="work"'))
  assert.ok(html.includes('data-act="list-pick" data-value="work"'))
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

test('全部 view renders Needs you pinned above collapsible category groups without duplicate group counts or clickable card list-pick chips', () => {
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
    { id: 'l1', text: 'Life task', done: false, createdAt: NOW, list: 'life' },
    { id: 'done1', text: 'Finished life task', done: true, doneAt: NOW, createdAt: NOW, list: 'life' }
  ]
  const html = list(stateOf({ todos, prefs, allLists: true, doneExpanded: true }), NOW)
  // Needs you pinned above all category groups even though 'work' is collapsed.
  assert.ok(html.includes('Needs you<span class="count">1</span>'))
  assert.ok(html.includes('data-id="n1"'))
  assert.ok(html.indexOf('data-id="n1"') < html.indexOf('data-act="group-toggle"'))
  // Category group headers render collapse toggle + title, with NO duplicate count badge.
  const groupHeaders = [...html.matchAll(/<li class="cat-group-head[^"]*"[^>]*>[\s\S]*?<\/li>/g)].map((m) => m[0])
  assert.equal(groupHeaders.length, 3)
  assert.ok(groupHeaders.every((gh) => !gh.includes('class="count"')))
  assert.ok(html.includes('data-act="group-toggle" data-value="default" aria-expanded="true"'))
  assert.ok(html.includes('data-act="group-toggle" data-value="work" aria-expanded="false"'))
  assert.ok(html.includes('data-act="group-toggle" data-value="life" aria-expanded="true"'))
  // Expanded groups render their tasks; collapsed group ('work') hides w1.
  assert.ok(html.includes('data-id="d1"'))
  assert.ok(html.includes('data-id="l1"'))
  assert.ok(!html.includes('data-id="w1"'))
  // Pinned Needs you card and expanded Done card show read-only category spans (no clickable list-pick).
  assert.ok(html.includes('<span class="meta-item list-chip" title="工作">'))
  assert.ok(html.includes('<span class="meta-item list-chip" title="生活">'))
  assert.ok(!html.includes('data-act="list-pick"'))
  // Bottom Done section keeps its own done count.
  assert.ok(html.includes('<span class="cat-group-title">已完成</span>'))
  assert.ok(html.includes('data-id="done1"'))
})

test('truncateChatTitle keeps short titles intact and truncates long Chinese, unbroken English, and emoji titles cleanly', () => {
  // Short titles and exact boundary titles are not truncated.
  assert.equal(truncateChatTitle('短标题'), '短标题')
  assert.equal(truncateChatTitle('激光切割样本匹配'), '激光切割样本匹配')
  assert.equal(truncateChatTitle('正好十二个字符的对话标题'), '正好十二个字符的对话标题')
  assert.equal(truncateChatTitle('  带首尾空格  '), '带首尾空格')

  // Overlong Chinese title keeps the leading 12 characters + ellipsis.
  assert.equal(
    truncateChatTitle('激光切割项目样本匹配有问题，调用了没有的过程函数'),
    '激光切割项目样本匹配有问…'
  )

  // Trailing whitespace before ellipsis is trimmed cleanly.
  assert.equal(
    truncateChatTitle('focus-todo: 激光切割项目样本匹配有问题，调用了没有的过程函数'),
    'focus-todo:…'
  )

  // Overlong unbroken English title truncates cleanly without needing spaces.
  assert.equal(
    truncateChatTitle('SuperLongUnbrokenEnglishChatTitleWithoutAnySpaces'),
    'SuperLongUnb…'
  )

  // Surrogate-pair emoji characters are counted by code point and never split.
  assert.equal(
    truncateChatTitle('🚀🔥激光切割项目样本匹配有问题测试'),
    '🚀🔥激光切割项目样本匹配…'
  )
})

test('botChatStrip truncates long Chinese, unbroken English, and remote chat titles in visible label while preserving full title on hover', () => {
  const longZh = '激光切割项目样本匹配有问题，调用了没有的过程函数导致运行时异常'
  const longEn = 'SuperLongUnbrokenEnglishChatTitleWithoutAnySpacesOrBreaks2026'
  const longRemote = '自动化产线联调与视觉标定参数回传排查记录超长标题'
  const shortTitle = '短标题测试'

  const todos: Todo[] = [
    {
      id: 'chat-long-zh',
      text: '中文长对话标题任务',
      done: false,
      createdAt: NOW,
      bot: { name: '小星', id: 'b-star' },
      botChat: { botName: '小星', botId: 'b-star', chatId: 'c-zh', title: longZh, sentAt: NOW }
    },
    {
      id: 'chat-long-en',
      text: '英文无空格长对话标题任务',
      done: false,
      createdAt: NOW,
      bot: { name: 'CEO', id: 'b-ceo' },
      botChat: { botName: 'CEO', botId: 'b-ceo', chatId: 'c-en', title: longEn, sentAt: NOW }
    },
    {
      id: 'chat-remote-long',
      text: '远程长对话标题任务',
      done: false,
      createdAt: NOW,
      bot: { name: '副机管家', id: 'b-remote', server: 'office-laptop' },
      botChat: { botName: '副机管家', botId: 'b-remote', server: 'office-laptop', chatId: 'c-rm', title: longRemote, sentAt: NOW }
    },
    {
      id: 'chat-short',
      text: '短对话标题任务',
      done: false,
      createdAt: NOW,
      bot: { name: '小星', id: 'b-star' },
      botChat: { botName: '小星', botId: 'b-star', chatId: 'c-sh', title: shortTitle, sentAt: NOW }
    }
  ]

  const html = list(stateOf({ todos, prefs: { ...DEFAULT_PREFS, sort: 'manual' } }), NOW)

  // Long Chinese chat title is truncated in visible label, full title preserved in hover title & aria-label.
  assert.ok(html.includes('<span class="bot-chat-label truncate">小星 · 激光切割项目样本匹配有问…</span>'))
  assert.ok(!html.includes(`<span class="bot-chat-label truncate">小星 · ${longZh}</span>`))
  assert.ok(html.includes(`title="打开 小星 对话：${longZh}" aria-label="打开 小星 对话：${longZh}"`))

  // Long unbroken English chat title is truncated in visible label, full title preserved in hover title & aria-label.
  assert.ok(html.includes('<span class="bot-chat-label truncate">CEO · SuperLongUnb…</span>'))
  assert.ok(!html.includes(`<span class="bot-chat-label truncate">CEO · ${longEn}</span>`))
  assert.ok(html.includes(`title="打开 CEO 对话：${longEn}" aria-label="打开 CEO 对话：${longEn}"`))

  // Remote Bot keeps bot name + server prefix and truncates the chat title, full title in hover tooltip.
  assert.ok(html.includes('<span class="bot-chat-label truncate">副机管家 (office-laptop) · 自动化产线联调与视觉标定…</span>'))
  assert.ok(html.includes(`title="远程 Bot 副机管家（office-laptop）：${longRemote}"`))

  // Short chat title is never truncated.
  assert.ok(html.includes('<span class="bot-chat-label truncate">小星 · 短标题测试</span>'))
  assert.ok(html.includes(`title="打开 小星 对话：${shortTitle}"`))
})

test('botChatStrip, send tooltip, send bubble, and botChatPicker strip legacy focus-todo: / todo: prefixes so 12-char truncation shows real title', () => {
  const todos: Todo[] = [
    {
      id: 'legacy-prefix-zh',
      text: '历史带前缀任务',
      done: false,
      createdAt: NOW,
      bot: { name: '小星', id: 'b-star' },
      botChat: {
        botName: '小星',
        botId: 'b-star',
        chatId: 'c-legacy',
        title: 'focus-todo: 激光切割项目样本匹配有问题，调用了没有的过程函数',
        sentAt: NOW
      }
    },
    {
      id: 'todo-prefix-short',
      text: '短前缀任务',
      done: false,
      createdAt: NOW,
      bot: { name: 'CEO', id: 'b-ceo' },
      botChat: {
        botName: 'CEO',
        botId: 'b-ceo',
        chatId: 'c-todo',
        title: 'todo: 完成时间筛选',
        sentAt: NOW
      }
    }
  ]

  const html = list(stateOf({ todos, prefs: { ...DEFAULT_PREFS, sort: 'manual' } }), NOW)
  // Card backlink truncates the REAL title directly (not wasted on `focus-todo:`).
  assert.ok(html.includes('<span class="bot-chat-label truncate">小星 · 激光切割项目样本匹配有问…</span>'))
  assert.ok(!html.includes('focus-todo:'))
  assert.ok(html.includes('title="打开 小星 对话：激光切割项目样本匹配有问题，调用了没有的过程函数"'))
  assert.ok(html.includes('title="续发到 小星 · 激光切割项目样本匹配有问题，调用了没有的过程函数"'))
  assert.ok(html.includes('<span class="bot-chat-label truncate">CEO · 完成时间筛选</span>'))
  assert.ok(!html.includes('todo: 完成时间筛选'))

  // Send bubble summary also strips prefix.
  const bubbleHtml = list(
    stateOf({
      todos,
      row: {
        kind: 'send',
        id: 'todo-prefix-short',
        send: startSendBubble(todos[1], availableBots, { sendOpenAfter: true })
      }
    }),
    NOW
  )
  assert.ok(bubbleHtml.includes('class="send-chat-summary" title="完成时间筛选"'))
  assert.ok(!bubbleHtml.includes('todo: 完成时间筛选'))

  // Bot chat picker strips legacy prefix if present on raw chat list.
  const pickerHtml = list(
    stateOf({
      todos,
      bots: [{ id: 'b-star', name: '小星' }],
      botChats: [
        { id: 'c-legacy', botId: 'b-star', botName: '小星', title: 'FOCUS-TODO: 样本排查记录', lastActivityAt: NOW }
      ],
      botChatsLoaded: true,
      row: { kind: 'bind-chat', id: 'legacy-prefix-zh', bindChat: { bot: '', query: '' } }
    }),
    NOW
  )
  assert.ok(pickerHtml.includes('样本排查记录'))
  assert.ok(!pickerHtml.includes('FOCUS-TODO:'))
})

test('header quick Today-done toggle, filter popover completion-time section, and focused done list with doneAt and archived badge', () => {
  const localMs = (year: number, month: number, day: number, hour = 0, minute = 0) =>
    new Date(year, month - 1, day, hour, minute, 0, 0).getTime()
  const now = localMs(2026, 12, 20, 15, 0)

  const todos: Todo[] = [
    { id: 'open-1', text: '仍在进行中的任务', done: false, createdAt: localMs(2026, 12, 19, 9, 0) },
    {
      id: 'done-today-1',
      text: '今天上午完成的任务',
      done: true,
      doneAt: localMs(2026, 12, 20, 10, 15),
      createdAt: localMs(2026, 12, 18, 9, 0)
    },
    {
      id: 'done-today-arch',
      text: '今天已归档的任务',
      done: true,
      doneAt: localMs(2026, 12, 20, 13, 40),
      archivedAt: localMs(2026, 12, 20, 14, 0),
      createdAt: localMs(2026, 12, 18, 9, 0)
    },
    {
      id: 'done-yesterday',
      text: '昨天完成的任务',
      done: true,
      doneAt: localMs(2026, 12, 19, 18, 20),
      createdAt: localMs(2026, 12, 17, 9, 0)
    },
    {
      id: 'done-legacy',
      text: '历史无完成时间条目',
      done: true,
      createdAt: localMs(2026, 12, 1, 9, 0)
    }
  ]

  // 1. Header contains compact quick Today-done button next to filter, inactive by default and highlighted when doneRange === 'today'.
  const normalHeader = header(stateOf({ todos }), now)
  assert.ok(normalHeader.includes('data-act="done-today-toggle"'))
  assert.ok(normalHeader.includes('aria-pressed="false"'))
  assert.ok(!normalHeader.includes('data-on="true"'))

  const todayHeader = header(stateOf({ todos, doneRange: 'today' }), now)
  assert.ok(todayHeader.includes('data-act="done-today-toggle" aria-pressed="true" data-on="true"'))
  // Filter icon also lights up when completion-time filter is active.
  assert.ok(todayHeader.includes('data-act="filter-toggle" title="Filter (active)" aria-label="Filter (active)" aria-expanded="false" data-on="true"'))

  // 2. Filter popover renders completion-time preset pills, include-archived checkbox, and custom date inputs when range is chosen.
  const popDefault = filterPopover(stateOf({ todos, popover: 'filter' }))
  assert.ok(popDefault.includes('完成时间'))
  assert.ok(popDefault.includes('data-act="filter-done-range" data-value="any"'))
  assert.ok(popDefault.includes('data-act="filter-done-range" data-value="today"'))
  assert.ok(popDefault.includes('data-act="filter-done-range" data-value="yesterday"'))
  assert.ok(popDefault.includes('data-act="filter-done-range" data-value="7d"'))
  assert.ok(popDefault.includes('data-act="filter-done-range" data-value="range"'))
  assert.ok(popDefault.includes('data-input="done-include-archived" checked'))
  assert.ok(!popDefault.includes('data-input="done-from"'))

  const popCustom = filterPopover(
    stateOf({ todos, popover: 'filter', doneRange: 'range', doneFrom: '2026-12-20', doneTo: '2026-12-14' }),
    now
  )
  assert.ok(popCustom.includes('data-input="done-from" data-scope="popover" value="2026-12-20"'))
  assert.ok(popCustom.includes('data-input="done-to" data-scope="popover" value="2026-12-14"'))
  assert.ok(popCustom.includes('2026-12-14 ~ 2026-12-20'))
  assert.ok(popCustom.includes('data-act="filter-reset-all"'))

  // 3. Focused completion-time list hides open tasks, shows status bar, sorts doneAt desc, renders short doneAt & archived badge.
  const todayList = list(stateOf({ todos, doneRange: 'today' }), now)
  assert.ok(todayList.includes('class="done-filter-bar"'))
  assert.ok(todayList.includes('完成时间：'))
  assert.ok(todayList.includes('今天'))
  assert.ok(todayList.includes('2 项'))
  assert.ok(todayList.includes('data-act="done-archived-toggle" aria-pressed="true"'))
  assert.ok(todayList.includes('data-act="done-range-clear"'))
  // Open task, yesterday task, and legacy no-doneAt task are hidden.
  assert.ok(!todayList.includes('data-id="open-1"'))
  assert.ok(!todayList.includes('data-id="done-yesterday"'))
  assert.ok(!todayList.includes('data-id="done-legacy"'))
  // Sorted newest doneAt first: done-today-arch (13:40) before done-today-1 (10:15).
  assert.ok(todayList.indexOf('data-id="done-today-arch"') < todayList.indexOf('data-id="done-today-1"'))
  // Short doneAt label + full tooltip + 已归档 badge on archived card.
  assert.ok(todayList.includes('今天 13:40 完成'))
  assert.ok(todayList.includes('今天 10:15 完成'))
  assert.ok(todayList.includes('title="完成于 2026-12-20 10:15"'))
  assert.ok(todayList.includes('class="meta-item archived-badge">已归档</span>'))

  // 4. Custom range list shows normalized range in status bar + inline date inputs + non-today date format.
  const customList = list(
    stateOf({ todos, doneRange: 'range', doneFrom: '2026-12-19', doneTo: '2026-12-19' }),
    now
  )
  assert.ok(customList.includes('2026-12-19 ~ 2026-12-19'))
  assert.ok(customList.includes('1 项'))
  assert.ok(customList.includes('data-input="done-from" data-scope="bar" value="2026-12-19"'))
  assert.ok(customList.includes('12-19 18:20 完成'))
  assert.ok(customList.includes('title="完成于 2026-12-19 18:20"'))

  // 5. Normal view (doneRange === 'any') keeps bottom collapsible Done section and gracefully shows doneAt on expanded done cards.
  const normalExpanded = list(stateOf({ todos, doneExpanded: true }), now)
  assert.ok(!normalExpanded.includes('class="done-filter-bar"'))
  assert.ok(normalExpanded.includes('data-id="open-1"'))
  assert.ok(normalExpanded.includes('data-id="done-today-1"'))
  assert.ok(normalExpanded.includes('data-id="done-legacy"'))
  assert.ok(normalExpanded.includes('今天 10:15 完成'))
  assert.ok(normalExpanded.includes('12-19 18:20 完成'))
})

test('narrow-sidebar CJK-aware visual line estimation folds cards > 5 lines with 展开/收起 and keeps short cards unfolded', () => {
  assert.equal(estimateVisualLines(''), 0)
  assert.equal(isLong(''), false)

  // Short Chinese & English <= 5 visual lines stay unfolded.
  assert.equal(estimateVisualLines('修复激光标定漂移'), 1)
  assert.equal(isLong('修复激光标定漂移'), false)
  assert.equal(estimateVisualLines('行1\n行2\n行3\n行4\n行5'), 5)
  assert.equal(isLong('行1\n行2\n行3\n行4\n行5'), false)
  assert.equal(estimateVisualLines('汉'.repeat(100)), 5)
  assert.equal(isLong('汉'.repeat(100)), false)
  assert.equal(estimateVisualLines('a'.repeat(200)), 5)
  assert.equal(isLong('a'.repeat(200)), false)

  // > 5 lines (including blank lines or CRLF) or single long CJK/ASCII paragraph folds.
  assert.equal(estimateVisualLines('1\n2\n3\n4\n5\n6'), 6)
  assert.equal(isLong('1\n2\n3\n4\n5\n6'), true)
  assert.equal(estimateVisualLines('1\r\n2\r\n3\r\n4\r\n5\r\n6'), 6)
  assert.equal(estimateVisualLines('第一段\n\n第二段\n\n第三段\n第四行'), 6)
  assert.equal(isLong('第一段\n\n第二段\n\n第三段\n第四行'), true)
  assert.ok(estimateVisualLines('测'.repeat(115)) > 5)
  assert.equal(isLong('测'.repeat(115)), true)
  assert.ok(estimateVisualLines('a'.repeat(230)) > 5)
  assert.equal(isLong('a'.repeat(230)), true)

  const todos: Todo[] = [
    { id: 'short-1', text: '常规短任务\n第二行说明', done: false, createdAt: NOW },
    {
      id: 'long-multi',
      text: '长待办标题\n- [ ] 检查步骤一\n- [ ] 检查步骤二\n- [ ] 检查步骤三\n- [ ] 检查步骤四\n- [ ] 检查步骤五',
      done: false,
      createdAt: NOW
    },
    {
      id: 'long-zh-para',
      text: '排查激光切割产线在连续运行四小时后出现的振镜温漂问题，需要对比标定前后各工位样本偏移量，确认补偿系数是否正确下发到下位机并记录每次温度采样数据以便后续回归验证和产线验收使用，确保白班与夜班切换时无需人工重新标定。',
      done: false,
      createdAt: NOW
    }
  ]

  const rowChunk = (html: string, id: string) =>
    html.split('<li class="row').find((part) => part.includes(`data-id="${id}"`)) ?? ''

  const collapsed = list(stateOf({ todos, prefs: { ...DEFAULT_PREFS, sort: 'manual' } }), NOW)
  // Short card has no fold button and no .folded class.
  const shortRow = rowChunk(collapsed, 'short-1')
  assert.ok(shortRow.includes('<div class="md">'))
  assert.ok(!shortRow.includes('md folded'))
  assert.ok(!shortRow.includes('data-act="fold"'))

  // Multi-line long card (> 5 lines) folds by default with 展开 button & aria-expanded="false", and keeps checkboxes interactive.
  const multiRow = rowChunk(collapsed, 'long-multi')
  assert.ok(multiRow.includes('<div class="md folded">'))
  assert.ok(multiRow.includes('type="checkbox" data-act="box" data-box="0" data-id="long-multi"'))
  assert.ok(!multiRow.includes('disabled'))
  assert.ok(multiRow.includes('data-act="fold" data-id="long-multi" aria-expanded="false">展开</button>'))
  assert.ok(!multiRow.includes('Show more'))

  // Single long Chinese paragraph (~112+ chars) also folds by default.
  const paraRow = rowChunk(collapsed, 'long-zh-para')
  assert.ok(paraRow.includes('<div class="md folded">'))
  assert.ok(paraRow.includes('data-act="fold" data-id="long-zh-para" aria-expanded="false">展开</button>'))

  // Expanded state removes .folded and switches button to 收起 with aria-expanded="true".
  const expanded = list(
    stateOf({ todos, prefs: { ...DEFAULT_PREFS, sort: 'manual' }, expanded: ['long-multi'] }),
    NOW
  )
  const expandedMulti = rowChunk(expanded, 'long-multi')
  assert.ok(expandedMulti.includes('<div class="md">'))
  assert.ok(!expandedMulti.includes('md folded'))
  assert.ok(expandedMulti.includes('data-act="fold" data-id="long-multi" aria-expanded="true">收起</button>'))
  assert.ok(!expandedMulti.includes('Show less'))
})
