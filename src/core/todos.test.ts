import { assert, test } from 'orca/testing'
import {
  botsOf,
  cleanTags,
  dayOf,
  daysBetween,
  dueLabel,
  dueStatus,
  listOf,
  needsYou,
  parseBot,
  parseBotChat,
  parseTodos,
  projectsOf,
  sortByPriority,
  statusBarOf,
  stripBotChatTitlePrefix,
  stripChatIdPrefix,
  summaryOf,
  tagsOf,
  taskProgress,
  titleOf,
  withDone
} from './todos.ts'
import type { Todo } from './types.ts'

const todo = (id: string, extra: Partial<Todo> = {}): Todo => ({
  id,
  text: `Task ${id}`,
  done: false,
  createdAt: 0,
  ...extra
})

test('parseTodos keeps well-formed tasks and drops the rest', () => {
  assert.deepEqual(parseTodos('nope'), [])
  assert.deepEqual(
    parseTodos([
      { id: 'a', text: 'A', done: true, createdAt: 5, project: 'orca', priority: 'urgent' },
      { id: 'b', text: 'B', priority: 'bogus', project: '' },
      { text: 'no id' },
      null
    ]),
    [
      { id: 'a', text: 'A', done: true, createdAt: 5, project: 'orca', priority: 'urgent' },
      { id: 'b', text: 'B', done: false, createdAt: 0 }
    ]
  )
})

test('sortByPriority puts the most pressing first, then the oldest', () => {
  const sorted = sortByPriority([
    todo('plain', { createdAt: 1 }),
    todo('low', { priority: 'low' }),
    todo('urgent-new', { priority: 'urgent', createdAt: 9 }),
    todo('high', { priority: 'high' }),
    todo('urgent-old', { priority: 'urgent', createdAt: 2 }),
    todo('medium', { priority: 'medium' })
  ])
  assert.deepEqual(
    sorted.map((t) => t.id),
    ['urgent-old', 'urgent-new', 'high', 'medium', 'low', 'plain']
  )
})

test('projectsOf lists each tag once, sorted', () => {
  const list = [todo('a', { project: 'web' }), todo('b'), todo('c', { project: 'api' }), todo('d', { project: 'web' })]
  assert.deepEqual(projectsOf(list), ['api', 'web'])
})

test('titleOf is the first line without Markdown markers', () => {
  assert.equal(titleOf(todo('a', { text: '\n## **Release** `v2`\n- tag' })), 'Release v2')
  assert.equal(titleOf(todo('a', { text: '- [ ] buy milk' })), 'buy milk')
  assert.equal(titleOf(todo('a', { text: 'x'.repeat(80) })).length, 60)
})

test('statusBarOf stays visible with 0 open tasks and flags urgent ones', () => {
  assert.deepEqual(statusBarOf([]), {
    visible: true,
    text: '0',
    tone: 'neutral',
    tooltip: 'Focus Todo — 0 open (click to toggle)'
  })
  assert.deepEqual(statusBarOf([todo('a', { done: true }), todo('b', { archivedAt: 5 })]), {
    visible: true,
    text: '0',
    tone: 'neutral',
    tooltip: 'Focus Todo — 0 open (click to toggle)'
  })
  assert.deepEqual(statusBarOf([todo('a'), todo('b', { done: true })]), {
    visible: true,
    text: '1 to-do',
    tone: 'neutral',
    tooltip: 'Next: Task a — click to toggle Focus Todo'
  })
  assert.deepEqual(statusBarOf([todo('a'), todo('b', { priority: 'urgent' })]), {
    visible: true,
    text: '2 to-dos, 1 urgent',
    tone: 'danger',
    tooltip: 'Next: Task b — click to toggle Focus Todo'
  })
})

test('keeps a card color from the palette, and drops any other', () => {
  const parsed = parseTodos([
    { id: 'a', text: 'A', done: false, createdAt: 1, color: 'violet' },
    { id: 'b', text: 'B', done: false, createdAt: 1, color: 'red' }
  ])
  assert.deepEqual(parsed.map((t) => t.color), ['violet', undefined])
})

test('a to-do needs the person when its bound bot item is needs_you', () => {
  const binding = { botName: 'CEO', itemNumber: 276, uid: 'uid-276', title: 'Focus Todo' }
  assert.equal(needsYou(todo('a')), false)
  assert.equal(needsYou(todo('a', { botItem: { ...binding, status: 'in_progress' } })), false)
  assert.equal(needsYou(todo('a', { botItem: { ...binding, status: 'waiting' } })), false)
  assert.equal(needsYou(todo('a', { botItem: { ...binding, status: 'planned' } })), false)
  assert.equal(needsYou(todo('a', { botItem: { ...binding, status: 'done' } })), false)
  assert.equal(needsYou(todo('a', { botItem: { ...binding, status: 'canceled' } })), false)
  assert.equal(needsYou(todo('a', { botItem: { ...binding, status: 'needs_you' } })), true)
  // Done or archived to-dos never count as needing you.
  assert.equal(needsYou(todo('a', { done: true, botItem: { ...binding, status: 'needs_you' } })), false)
  assert.equal(needsYou(todo('a', { archivedAt: 1, botItem: { ...binding, status: 'needs_you' } })), false)

  // The status bar counts needs_you bound items, in warning tone, and names the first.
  assert.deepEqual(statusBarOf([todo('a'), todo('b', { botItem: { ...binding, status: 'needs_you' } })]), {
    visible: true,
    text: '2 to-dos, 1 needs you',
    tone: 'warning',
    tooltip: 'Needs you: Task b — click to toggle Focus Todo'
  })
  const two = [
    todo('b', { botItem: { ...binding, status: 'needs_you' } }),
    todo('c', { priority: 'urgent', botItem: { ...binding, itemNumber: 277, status: 'needs_you' } })
  ]
  assert.deepEqual(statusBarOf(two), {
    visible: true,
    text: '2 to-dos, 2 need you, 1 urgent',
    tone: 'danger',
    tooltip: 'Needs you: Task c — click to toggle Focus Todo'
  })
})

test('summaryOf lists open tasks, most pressing first, with bound Bot instead of project', () => {
  assert.equal(summaryOf([]), 'No open to-dos.')
  assert.equal(
    summaryOf([
      todo('a', { project: 'web', bot: { name: '小星', id: 'b-star' } }),
      todo('b', { priority: 'high', bot: { name: '副机管家', server: 'office-laptop' } }),
      todo('c', { done: true }),
      todo('d', { project: 'legacy-only' })
    ]),
    '- [High] Task b (副机管家 · office-laptop)\n- Task a (小星)\n- Task d'
  )
  const many = Array.from({ length: 12 }, (_, i) => todo(String(i), { createdAt: i }))
  assert.ok(summaryOf(many).endsWith('...and 2 more'))
})

test('parseBot, parseBotChat, botsOf, and parseTodos whitelist fields while preserving legacy project', () => {
  assert.deepEqual(
    parseBot({ name: '  副机管家 ', id: ' b-remote ', server: ' office-laptop ', extra: 'ignored' }),
    { name: '副机管家', id: 'b-remote', server: 'office-laptop' }
  )
  assert.equal(parseBot({ name: '   ' }), undefined)
  assert.equal(parseBot(null), undefined)

  assert.deepEqual(
    parseBotChat({
      botName: ' 小星 ',
      botId: ' b-star ',
      chatId: ' chat-1 ',
      title: ' focus-todo: 激光标定 ',
      sentAt: 1700000000000,
      server: '  ',
      messageId: ' msg-1 ',
      bogus: 123
    }),
    {
      botName: '小星',
      botId: 'b-star',
      chatId: 'chat-1',
      title: 'focus-todo: 激光标定',
      sentAt: 1700000000000,
      messageId: 'msg-1'
    }
  )
  assert.equal(parseBotChat({ botName: '小星', sentAt: Number.NaN }), undefined)
  assert.equal(parseBotChat({ botName: '', sentAt: 100 }), undefined)

  // autoBindSuppressed is whitelisted only when strictly true; false/malformed/omitted stay omitted for legacy compatibility.
  assert.deepEqual(
    parseBotChat({ botName: '小星', chatId: 'c-1', sentAt: 100, autoBindSuppressed: true }),
    { botName: '小星', chatId: 'c-1', sentAt: 100, autoBindSuppressed: true }
  )
  assert.deepEqual(
    parseBotChat({ botName: '小星', chatId: 'c-1', sentAt: 100, autoBindSuppressed: false }),
    { botName: '小星', chatId: 'c-1', sentAt: 100 }
  )
  assert.deepEqual(
    parseBotChat({ botName: '小星', chatId: 'c-1', sentAt: 100, autoBindSuppressed: 'yes' }),
    { botName: '小星', chatId: 'c-1', sentAt: 100 }
  )

  const parsed = parseTodos([
    {
      id: 't1',
      text: 'Legacy + bot + botChat',
      done: false,
      createdAt: 10,
      project: 'legacy-proj',
      bot: { name: '小星', id: 'b-star', unknown: true },
      botChat: { botName: '小星', chatId: 'c-1', sentAt: 20, extra: 'drop' },
      botItem: { botName: '小星', itemNumber: 42 }
    },
    {
      id: 't2',
      text: 'Bad bot fields dropped',
      done: false,
      createdAt: 11,
      bot: { name: '' },
      botChat: { botName: 'CEO' }
    }
  ])
  assert.deepEqual(parsed, [
    {
      id: 't1',
      text: 'Legacy + bot + botChat',
      done: false,
      createdAt: 10,
      project: 'legacy-proj',
      bot: { name: '小星', id: 'b-star' },
      botChat: { botName: '小星', chatId: 'c-1', sentAt: 20 },
      botItem: { botName: '小星', itemNumber: 42 }
    },
    {
      id: 't2',
      text: 'Bad bot fields dropped',
      done: false,
      createdAt: 11
    }
  ])

  assert.deepEqual(
    botsOf([
      todo('a', { bot: { name: '小星' } }),
      todo('b'),
      todo('c', { bot: { name: 'CEO' } }),
      todo('d', { bot: { name: '小星' } })
    ]),
    ['CEO', '小星']
  )
})

test('parseTodos keeps the newer fields and valid botItem bindings', () => {
  const full = {
    id: 'a',
    text: 'A',
    done: true,
    createdAt: 1,
    tags: ['#bug', 'bug', ' two words ', 7, ''],
    due: '2026-03-04',
    doneAt: 9,
    archivedAt: 10,
    list: 'work',
    botItem: {
      botName: 'CEO',
      itemNumber: 276,
      uid: 'uid-276',
      botId: 'b-ceo',
      chatId: 'chat-276',
      status: 'needs_you',
      title: 'Focus Todo',
      summary: 'Approve plan?',
      detail: 'Full context line 1\nFull context line 2',
      updatedAt: 100,
      syncedAt: 101,
      autoTicked: true
    }
  }
  assert.deepEqual(parseTodos([full]), [{ ...full, tags: ['bug', 'two-words'] }])
  // Legacy botItem without detail stays compatible and blank detail is omitted.
  assert.deepEqual(
    parseTodos([{ id: 'legacy-item', text: 'L', botItem: { botName: 'CEO', itemNumber: 1, summary: 'Hi', detail: '   ' } }])[0]
      .botItem,
    { botName: 'CEO', itemNumber: 1, summary: 'Hi' }
  )
  assert.deepEqual(
    parseTodos([
      {
        id: 'b',
        text: 'B',
        due: 'soon',
        tags: [],
        list: 'default',
        botItem: { botName: '', itemNumber: 0 },
        doneAt: 'x'
      }
    ]),
    [{ id: 'b', text: 'B', done: false, createdAt: 0 }]
  )
  assert.deepEqual(
    parseTodos([{ id: 'c', text: 'C', botItem: { botName: '小星', itemNumber: 42, status: 'bogus' } }])[0].botItem,
    { botName: '小星', itemNumber: 42 }
  )
})

test('parseTodos reads a leftover agent mention as plain text', () => {
  assert.equal(parseTodos([{ id: 'a', text: 'Ask [@Fix login](agent:env-1/term_a) first' }])[0].text, 'Ask @Fix login first')
})

test('cleanTags and tagsOf tidy and collect tags', () => {
  assert.deepEqual(cleanTags(['#a', 'A', ' b c ', '##d', '']), ['a', 'b-c', 'd'])
  assert.deepEqual(tagsOf([todo('1', { tags: ['idea', 'Bug'] }), todo('2', { tags: ['bug'] }), todo('3')]), ['Bug', 'idea'])
})

test('withDone records and clears when a task was finished', () => {
  assert.deepEqual(withDone(todo('a'), true, 50), { ...todo('a'), done: true, doneAt: 50 })
  assert.deepEqual(withDone({ ...todo('a'), done: true, doneAt: 50 }, false, 60), todo('a'))
  const autoDone = todo('x', {
    done: true,
    doneAt: 50,
    botItem: { botName: 'CEO', itemNumber: 276, status: 'done', autoTicked: true }
  })
  assert.deepEqual(withDone(autoDone, false, 60).botItem, { botName: 'CEO', itemNumber: 276, status: 'done' })
  assert.equal(listOf(todo('a')), 'default')
  assert.equal(listOf(todo('a', { list: 'work' })), 'work')
})

test('days: local day, distance, status and label', () => {
  assert.equal(dayOf(new Date(2026, 2, 4, 23, 59).getTime()), '2026-03-04')
  assert.equal(daysBetween('2026-03-04', '2026-03-06'), 2)
  assert.equal(daysBetween('2026-03-04', '2026-02-28'), -4)
  // Across a clock change the count is still whole days.
  assert.equal(daysBetween('2026-03-07', '2026-03-09'), 2)
  const today = '2026-03-04' // a Wednesday
  assert.equal(dueStatus('2026-03-03', today), 'overdue')
  assert.equal(dueStatus(today, today), 'today')
  assert.equal(dueStatus('2026-03-11', today), 'soon')
  assert.equal(dueStatus('2026-03-12', today), 'later')
  assert.equal(dueLabel('2026-03-01', today), '3d overdue')
  assert.equal(dueLabel(today, today), 'Today')
  assert.equal(dueLabel('2026-03-05', today), 'Tomorrow')
  assert.equal(dueLabel('2026-03-07', today), 'Sat')
  assert.equal(dueLabel('2026-03-20', today), 'Mar 20')
  assert.equal(dueLabel('2027-01-02', today), 'Jan 2, 2027')
})

test('taskProgress counts task boxes outside code blocks', () => {
  assert.deepEqual(taskProgress('Title\n- [x] a\n- [ ] b\n1. [X] c\n```\n- [ ] no\n```\n- plain'), { done: 2, total: 3 })
  assert.deepEqual(taskProgress('no boxes'), { done: 0, total: 0 })
})

test('the status bar ignores archived tasks and flags overdue ones', () => {
  const list = [todo('a', { due: '2026-03-01' }), todo('b', { archivedAt: 5 }), todo('c', { done: true })]
  assert.equal(statusBarOf(list, '2026-03-04').text, '1 to-do, 1 overdue')
  assert.equal(statusBarOf(list, '2026-03-04').tone, 'danger')
  assert.equal(statusBarOf(list).text, '1 to-do')
  assert.equal(summaryOf([todo('b', { archivedAt: 5 })]), 'No open to-dos.')
})

test('stripBotChatTitlePrefix strips focus-todo:/todo: prefixes case-insensitively and stripChatIdPrefix strips chat: prefix', () => {
  assert.equal(stripBotChatTitlePrefix('focus-todo: 激光切割样本匹配'), '激光切割样本匹配')
  assert.equal(stripBotChatTitlePrefix('FOCUS-TODO: 排查振镜漂移'), '排查振镜漂移')
  assert.equal(stripBotChatTitlePrefix('  Focus-Todo:   Trimmed  '), 'Trimmed')
  assert.equal(stripBotChatTitlePrefix('todo: 每日巡检'), '每日巡检')
  assert.equal(stripBotChatTitlePrefix('TODO:Fix login'), 'Fix login')
  assert.equal(stripBotChatTitlePrefix('激光切割样本匹配'), '激光切割样本匹配')
  assert.equal(stripBotChatTitlePrefix('my-todo: keep this'), 'my-todo: keep this')
  assert.equal(stripBotChatTitlePrefix('focus-todo:   '), undefined)
  assert.equal(stripBotChatTitlePrefix('todo:'), undefined)
  assert.equal(stripBotChatTitlePrefix('   '), undefined)
  assert.equal(stripBotChatTitlePrefix(undefined), undefined)

  assert.equal(stripChatIdPrefix('chat:550e8400-e29b-41d4-a716-446655440000'), '550e8400-e29b-41d4-a716-446655440000')
  assert.equal(stripChatIdPrefix('CHAT:abc-123'), 'abc-123')
  assert.equal(stripChatIdPrefix('550e8400-e29b-41d4-a716-446655440000'), '550e8400-e29b-41d4-a716-446655440000')
  assert.equal(stripChatIdPrefix('  chat:  '), undefined)
  assert.equal(stripChatIdPrefix(undefined), undefined)
})
