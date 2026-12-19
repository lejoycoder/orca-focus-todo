import { assert, test } from 'orca/testing'
import type { Todo } from '../core/types.ts'
import type { OrcaCli } from './cli.ts'
import {
  applyBotItems,
  buildBotSendBody,
  extractSendMeta,
  fetchBotItems,
  matchNewBotChat,
  parseAvailableBots,
  parseBotChats,
  parseBotItem,
  parseLocalBots,
  type BotItemInfo
} from './botItems.ts'

const todo = (id: string, extra: Partial<Todo> = {}): Todo => ({
  id,
  text: `Task ${id}`,
  done: false,
  createdAt: 1,
  ...extra
})

test('parseLocalBots keeps local bots and skips remote paired-server bots', () => {
  const bots = parseLocalBots({
    bots: [
      { id: 'b1', name: 'CEO', agent: 'antigravity', paused: false },
      { id: 'b2', name: '小星', agent: 'antigravity', paused: true },
      { id: 'b3', name: '副机管家', agent: 'pi', paused: false, server: { name: 'office-laptop', on: 'office-laptop' } },
      { id: 'b4', name: '', agent: 'claude' },
      null
    ]
  })
  assert.deepEqual(bots, [
    { id: 'b1', name: 'CEO', agent: 'antigravity', paused: false },
    { id: 'b2', name: '小星', agent: 'antigravity', paused: true }
  ])
})

test('parseBotItem extracts status and context summary for needs_you, waiting and canceled', () => {
  const waiting = parseBotItem({
    uid: 'u-75',
    number: 75,
    owner: { botId: 'b1', name: 'CEO' },
    title: '每日复盘',
    status: 'waiting',
    wait: { text: '等明晚 23:30 定时任务运行', at: 100 },
    chat: { id: 'c1', title: 'Daily' },
    updatedAt: 200
  })
  assert.deepEqual(waiting, {
    uid: 'u-75',
    number: 75,
    botId: 'b1',
    botName: 'CEO',
    title: '每日复盘',
    status: 'waiting',
    summary: '等明晚 23:30 定时任务运行',
    chatId: 'c1',
    chatTitle: 'Daily',
    updatedAt: 200
  })

  const needsYouObj = parseBotItem(
    {
      uid: 'u-99',
      number: 99,
      title: 'Deploy release',
      status: 'needs_you',
      question: { questions: [{ prompt: '批准立即发布?' }] },
      updatedAt: 300
    },
    'Turtle'
  )
  assert.equal(needsYouObj?.botName, 'Turtle')
  assert.equal(needsYouObj?.summary, '批准立即发布?')

  const canceled = parseBotItem({
    uid: 'u-211',
    number: 211,
    owner: { name: 'CEO' },
    title: 'Old MVP',
    status: 'canceled',
    closeNote: 'Owner 已决定不再使用该插件。',
    updatedAt: 400,
    closedAt: 400
  })
  assert.equal(canceled?.summary, 'Owner 已决定不再使用该插件。')
  assert.equal(canceled?.closedAt, 400)

  // Malformed items are dropped.
  assert.equal(parseBotItem({ uid: 'u', number: 0, title: 'x', status: 'planned' }), null)
  assert.equal(parseBotItem({ uid: 'u', number: 1, title: 'x', status: 'bogus' }), null)
})

test('fetchBotItems skips remote bots, isolates single-bot failures, and falls back to item show for older bound items', async () => {
  const calls: string[][] = []
  const logs: string[] = []
  const cli: OrcaCli = async (args) => {
    calls.push([...args])
    if (args[0] === 'bot' && args[1] === 'list') {
      return {
        bots: [
          { id: 'b1', name: 'CEO', agent: 'antigravity', paused: false },
          { id: 'b2', name: 'BrokenBot', agent: 'claude', paused: false },
          { id: 'b3', name: '副机管家', agent: 'pi', paused: false, server: { name: 'office-laptop' } }
        ]
      }
    }
    if (args[0] === 'bot' && args[1] === 'item' && args[2] === 'list') {
      const bot = args[args.indexOf('--bot') + 1]
      if (bot === 'BrokenBot') {
        throw new Error('bot timed out')
      }
      return {
        botId: 'b1',
        botName: 'CEO',
        items: [
          { uid: 'u-276', number: 276, owner: { name: 'CEO' }, title: 'Focus Todo', status: 'in_progress', updatedAt: 200 },
          { uid: 'u-280', number: 280, owner: { name: 'CEO' }, title: 'Approve PR', status: 'needs_you', question: 'Ready?', updatedAt: 100 }
        ]
      }
    }
    if (args[0] === 'bot' && args[1] === 'item' && args[2] === 'show') {
      if (args[3] === 'u-old') {
        return {
          item: { uid: 'u-old', number: 12, owner: { name: 'CEO' }, title: 'Old task', status: 'done', updatedAt: 50, closedAt: 50 }
        }
      }
      throw new Error('not found')
    }
    return {}
  }

  const bound = [
    todo('t1', { botItem: { botName: 'CEO', itemNumber: 12, uid: 'u-old', status: 'in_progress' } }),
    todo('t2', { botItem: { botName: 'CEO', itemNumber: 999, uid: 'u-missing', status: 'planned' } })
  ]

  const result = await fetchBotItems(cli, bound, (msg) => logs.push(msg))
  assert.deepEqual(result.bots.map((b) => b.name), ['CEO', 'BrokenBot'])
  // Remote bot was never queried.
  assert.ok(!calls.some((args) => args.includes('副机管家')))
  // BrokenBot failure was logged without breaking CEO items or fallback show.
  assert.ok(logs.some((msg) => msg.includes('BrokenBot') && msg.includes('bot timed out')))
  // Sorted with needs_you first, then in_progress, then done.
  assert.deepEqual(result.items.map((item) => item.number), [280, 276, 12])
  assert.ok(calls.some((args) => args[0] === 'bot' && args[1] === 'item' && args[2] === 'show' && args[3] === 'u-old'))
})

test('applyBotItems updates status, flags first transition to needs_you, and honours autoTickOnItemDone', () => {
  const catalog: BotItemInfo[] = [
    { uid: 'u-1', number: 1, botName: 'CEO', title: 'Need input', status: 'needs_you', summary: 'Pick option A or B?', updatedAt: 10 },
    { uid: 'u-2', number: 2, botName: 'CEO', title: 'Already asking', status: 'needs_you', summary: 'Still waiting', updatedAt: 11 },
    { uid: 'u-3', number: 3, botName: '小星', title: 'Ship build', status: 'done', updatedAt: 12 }
  ]

  const list: Todo[] = [
    todo('a', { botItem: { botName: 'CEO', itemNumber: 1, uid: 'u-1', status: 'in_progress', title: 'Need input' } }),
    todo('b', { botItem: { botName: 'CEO', itemNumber: 2, uid: 'u-2', status: 'needs_you', title: 'Already asking', summary: 'Still waiting', updatedAt: 11 } }),
    todo('c', { botItem: { botName: '小星', itemNumber: 3, uid: 'u-3', status: 'in_progress', title: 'Ship build' } }),
    todo('d', { done: false })
  ]

  // With autoTickOnItemDone ON: item #3 auto-ticks the to-do and marks autoTicked.
  const on = applyBotItems(list, catalog, { autoTickOnItemDone: true, now: 500 })
  assert.deepEqual(on.becameNeedsYou.map((t) => t.id), ['a'])
  assert.deepEqual(on.autoTicked.map((t) => t.id), ['c'])
  assert.equal(on.todos[0].botItem?.status, 'needs_you')
  assert.equal(on.todos[0].botItem?.summary, 'Pick option A or B?')
  assert.equal(on.todos[2].done, true)
  assert.equal(on.todos[2].doneAt, 500)
  assert.equal(on.todos[2].botItem?.autoTicked, true)

  // A second poll with unchanged catalog returns the exact same array and no duplicate notifications.
  const repeat = applyBotItems(on.todos, catalog, { autoTickOnItemDone: true, now: 600 })
  assert.equal(repeat.todos, on.todos)
  assert.deepEqual(repeat.becameNeedsYou, [])
  assert.deepEqual(repeat.autoTicked, [])

  // With autoTickOnItemDone OFF: item #3 updates badge to done without ticking the to-do.
  const off = applyBotItems(list, catalog, { autoTickOnItemDone: false, now: 500 })
  assert.equal(off.todos[2].done, false)
  assert.equal(off.todos[2].botItem?.status, 'done')
  assert.equal(off.todos[2].botItem?.autoTicked, undefined)
  assert.deepEqual(off.autoTicked, [])

  // Manually reopening a to-do whose bound item was ALREADY done does not auto-tick it again.
  const reopened = [todo('c', { done: false, botItem: { botName: '小星', itemNumber: 3, uid: 'u-3', status: 'done', title: 'Ship build', updatedAt: 12 } })]
  const afterReopen = applyBotItems(reopened, catalog, { autoTickOnItemDone: true, now: 700 })
  assert.equal(afterReopen.todos[0].done, false)
  assert.deepEqual(afterReopen.autoTicked, [])
})

test('applyBotItems backfills botId and chatId onto legacy bound to-dos and settles on next poll', () => {
  const legacy: Todo[] = [
    todo('a', {
      botItem: { botName: 'CEO', itemNumber: 276, uid: 'u-276', status: 'in_progress', title: 'Focus Todo', updatedAt: 10 }
    })
  ]
  const catalog: BotItemInfo[] = [
    {
      uid: 'u-276',
      number: 276,
      botId: 'b-ceo',
      botName: 'CEO',
      chatId: 'chat-276',
      title: 'Focus Todo',
      status: 'in_progress',
      updatedAt: 10
    }
  ]

  const first = applyBotItems(legacy, catalog, { autoTickOnItemDone: true, now: 100 })
  assert.notEqual(first.todos, legacy)
  assert.equal(first.todos[0].botItem?.botId, 'b-ceo')
  assert.equal(first.todos[0].botItem?.chatId, 'chat-276')

  const second = applyBotItems(first.todos, catalog, { autoTickOnItemDone: true, now: 200 })
  assert.equal(second.todos, first.todos)
})

test('parseAvailableBots returns local and remote bots with server metadata while parseLocalBots skips remote', () => {
  const raw = {
    bots: [
      { id: 'b1', name: 'CEO', agent: 'antigravity', paused: false },
      { id: 'b2', name: '副机管家', agent: 'pi', paused: false, server: { name: 'office-laptop', on: 'office-laptop' } },
      { id: 'b3', name: 'LabBot', server: 'lab-pc' }
    ]
  }
  assert.deepEqual(parseAvailableBots(raw), [
    { id: 'b1', name: 'CEO', agent: 'antigravity', paused: false },
    { id: 'b2', name: '副机管家', agent: 'pi', paused: false, server: 'office-laptop' },
    { id: 'b3', name: 'LabBot', server: 'lab-pc' }
  ])
  assert.deepEqual(parseLocalBots(raw).map((b) => b.name), ['CEO'])
})

test('buildBotSendBody formats task, metadata, optional note, ref, and done command hint', () => {
  const body = buildBotSendBody({
    todo: {
      id: 't-1',
      ref: 'TODO-7',
      text: '完成激光标定\n- [ ] 检查光路',
      done: false,
      createdAt: 1,
      priority: 'high',
      tags: ['laser', 'qa'],
      due: '2026-12-31'
    },
    categoryTitle: '工作',
    note: '优先查振镜温漂'
  })
  assert.ok(body.includes('完成激光标定'))
  assert.ok(body.includes('工作'))
  assert.ok(body.includes('#laser'))
  assert.ok(body.includes('2026-12-31'))
  assert.ok(body.includes('优先查振镜温漂'))
  assert.ok(body.includes('TODO-7'))
  assert.ok(body.includes('focus-todo done TODO-7'))
})

test('parseBotChats, extractSendMeta, and matchNewBotChat resolve new chats reliably', () => {
  assert.deepEqual(extractSendMeta({ messageId: 'msg-1', next: 'wait' }), { messageId: 'msg-1' })
  assert.deepEqual(extractSendMeta({ messageId: 'msg-2', chat: { id: 'c-direct', title: 'Direct' } }), {
    messageId: 'msg-2',
    chatId: 'c-direct',
    title: 'Direct'
  })

  const chats = parseBotChats({
    chats: [
      { id: 'c-home', title: 'Home', lastActivityAt: 9999, home: true },
      { id: 'c-old', title: 'Old chat', lastActivityAt: 100, home: false },
      { id: 'c-other', title: 'Other new', lastActivityAt: 500, home: false },
      {
        id: 'c-match',
        title: 'focus-todo: 完成激光标定',
        lastActivityAt: 400,
        lastAsked: '──── From: FOCUS-TODO (focus-todo) (handoff) ──── Subject: 完成激光标定 ...',
        home: false
      }
    ]
  })
  const before = new Set(['c-home', 'c-old'])
  // Title / Subject match beats higher lastActivityAt.
  assert.equal(matchNewBotChat(chats, before, '完成激光标定')?.id, 'c-match')
  // Falls back to latest lastActivityAt among newly added non-home chats when title does not match.
  assert.equal(matchNewBotChat(chats, before, 'Unmatched subject')?.id, 'c-other')
  // Never picks Home or pre-existing chats.
  assert.equal(matchNewBotChat(chats.slice(0, 2), before, 'Home'), undefined)
})

test('matchNewBotChat refuses blind fallback when beforeIds is unavailable, requiring strong match and recent lastActivityAt', () => {
  const sendStartedAt = 10_000
  const chats = parseBotChats({
    chats: [
      { id: 'c-home', title: 'Home', lastActivityAt: 10_500, home: true },
      { id: 'c-unrelated-recent', title: 'Other unrelated chat', lastActivityAt: 10_400, home: false },
      {
        id: 'c-old-same-subject',
        title: 'focus-todo: 排查激光振镜漂移',
        lastActivityAt: 8_500,
        lastAsked: 'Subject: 排查激光振镜漂移',
        home: false
      }
    ]
  })

  // Without reliable beforeIds, never fall back to the latest unrelated non-home chat, and reject stale subject matches.
  assert.equal(matchNewBotChat(chats, undefined, '排查激光振镜漂移', { sendStartedAt }), undefined)

  // A fresh strong match (within sendStartedAt - 1000) is accepted.
  const withFreshMatch = [
    ...chats,
    {
      id: 'c-fresh-match',
      title: 'focus-todo: 排查激光振镜漂移',
      lastActivityAt: 9_200,
      home: false
    }
  ]
  assert.equal(matchNewBotChat(withFreshMatch, undefined, '排查激光振镜漂移', { sendStartedAt })?.id, 'c-fresh-match')

  // Summary / lastAsked strong match with recent timestamp is also accepted.
  const withAskedMatch = [
    ...chats,
    {
      id: 'c-asked-match',
      title: 'New session',
      lastAsked: '──── From: FOCUS-TODO (focus-todo) (handoff) ──── Subject: 排查激光振镜漂移',
      lastActivityAt: 10_100,
      home: false
    }
  ]
  assert.equal(matchNewBotChat(withAskedMatch, undefined, '排查激光振镜漂移', { sendStartedAt })?.id, 'c-asked-match')
})
