import { assert, test } from 'orca/testing'
import type { Todo } from '../core/types.ts'
import type { OrcaCli } from './cli.ts'
import {
  applyBotItems,
  buildBotSendPayload,
  extractSendMeta,
  fetchBotChats,
  fetchBotItems,
  formatContinueChatError,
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

test('applyBotItems auto-binds unbound local botChat by chatId with active priority, closed fallback, stability, suppression, remote guard, and autoTick synergy', () => {
  const catalog: BotItemInfo[] = [
    // Chat c-multi has planned, in_progress (older & newer), waiting, and done -> should pick newest in_progress (#22).
    { uid: 'u-20', number: 20, botId: 'b-star', botName: '小星', chatId: 'c-multi', title: 'Planned work', status: 'planned', updatedAt: 500 },
    { uid: 'u-21', number: 21, botId: 'b-star', botName: '小星', chatId: 'c-multi', title: 'Older active', status: 'in_progress', updatedAt: 100 },
    { uid: 'u-22', number: 22, botId: 'b-star', botName: '小星', chatId: 'c-multi', title: 'Newer active', status: 'in_progress', updatedAt: 200 },
    { uid: 'u-23', number: 23, botId: 'b-star', botName: '小星', chatId: 'c-multi', title: 'Waiting work', status: 'waiting', updatedAt: 900 },
    { uid: 'u-24', number: 24, botId: 'b-star', botName: '小星', chatId: 'c-multi', title: 'Done work', status: 'done', updatedAt: 999 },
    // Chat c-needs has needs_you vs in_progress -> needs_you wins and triggers becameNeedsYou.
    { uid: 'u-30', number: 30, botId: 'b-ceo', botName: 'CEO', chatId: 'c-needs', title: 'Working', status: 'in_progress', updatedAt: 900 },
    { uid: 'u-31', number: 31, botId: 'b-ceo', botName: 'CEO', chatId: 'c-needs', title: 'Need decision', status: 'needs_you', summary: 'Approve?', updatedAt: 100 },
    // Chat c-closed has only closed items (done older, canceled newer) -> newest updatedAt (#41) wins.
    { uid: 'u-40', number: 40, botId: 'b-star', botName: '小星', chatId: 'c-closed', title: 'Old done', status: 'done', updatedAt: 100 },
    { uid: 'u-41', number: 41, botId: 'b-star', botName: '小星', chatId: 'c-closed', title: 'Newer canceled', status: 'canceled', summary: 'Dropped', updatedAt: 300 },
    // Chat c-done has a single done item -> auto-ticks when autoTickOnItemDone is true.
    { uid: 'u-50', number: 50, botId: 'b-star', botName: '小星', chatId: 'c-done', title: 'Finished fast', status: 'done', updatedAt: 400 },
    // Chat c-suppressed / c-remote / c-mismatch items
    { uid: 'u-60', number: 60, botId: 'b-star', botName: '小星', chatId: 'c-suppressed', title: 'Do not rebind', status: 'in_progress', updatedAt: 400 },
    { uid: 'u-70', number: 70, botId: 'b-remote', botName: '副机管家', chatId: 'c-remote', title: 'Same id locally', status: 'in_progress', updatedAt: 400 }
  ]

  const list: Todo[] = [
    todo('multi', { botChat: { botName: '小星', botId: 'b-star', chatId: 'c-multi', sentAt: 10 } }),
    todo('needs', { botChat: { botName: 'CEO', chatId: 'c-needs', sentAt: 10 } }),
    todo('closed', { botChat: { botName: '小星', chatId: 'c-closed', sentAt: 10 } }),
    todo('done-synergy', { botChat: { botName: '小星', chatId: 'c-done', sentAt: 10 } }),
    todo('suppressed', { botChat: { botName: '小星', chatId: 'c-suppressed', sentAt: 10, autoBindSuppressed: true } }),
    todo('remote', { botChat: { botName: '副机管家', botId: 'b-remote', server: 'office-laptop', chatId: 'c-remote', sentAt: 10 } }),
    todo('no-match', { botChat: { botName: '小星', chatId: 'c-none', sentAt: 10 } }),
    todo('bot-mismatch', { botChat: { botName: 'CEO', chatId: 'c-multi', sentAt: 10 } }),
    todo('archived', { archivedAt: 1, botChat: { botName: '小星', chatId: 'c-multi', sentAt: 10 } })
  ]

  const applied = applyBotItems(list, catalog, { autoTickOnItemDone: true, now: 1000 })
  assert.equal(applied.todos[0].botItem?.itemNumber, 22)
  assert.equal(applied.todos[0].botItem?.chatId, 'c-multi')
  assert.equal(applied.todos[1].botItem?.itemNumber, 31)
  assert.equal(applied.todos[1].botItem?.status, 'needs_you')
  assert.deepEqual(applied.becameNeedsYou.map((t) => t.id), ['needs'])
  assert.equal(applied.todos[2].botItem?.itemNumber, 41)
  assert.equal(applied.todos[2].botItem?.status, 'canceled')
  assert.equal(applied.todos[3].botItem?.itemNumber, 50)
  assert.equal(applied.todos[3].done, true)
  assert.equal(applied.todos[3].botItem?.autoTicked, true)
  assert.deepEqual(applied.autoTicked.map((t) => t.id), ['done-synergy'])
  // Guarded todos stay unbound.
  assert.equal(applied.todos[4].botItem, undefined)
  assert.equal(applied.todos[5].botItem, undefined)
  assert.equal(applied.todos[6].botItem, undefined)
  assert.equal(applied.todos[7].botItem, undefined)
  assert.equal(applied.todos[8].botItem, undefined)

  // Stability: once auto-bound to #22, a later poll adding a needs_you item in c-multi must NOT jump away from #22.
  const laterCatalog: BotItemInfo[] = [
    ...catalog,
    { uid: 'u-29', number: 29, botId: 'b-star', botName: '小星', chatId: 'c-multi', title: 'Later urgent', status: 'needs_you', updatedAt: 2000 }
  ]
  const second = applyBotItems(applied.todos, laterCatalog, { autoTickOnItemDone: true, now: 2000 })
  assert.equal(second.todos, applied.todos)
  assert.equal(second.todos[0].botItem?.itemNumber, 22)

  // Resending a new chat clears autoBindSuppressed and allows auto-binding again.
  const resent = [
    todo('suppressed', { botChat: { botName: '小星', chatId: 'c-suppressed', sentAt: 3000 } })
  ]
  const afterResend = applyBotItems(resent, catalog, { autoTickOnItemDone: true, now: 3100 })
  assert.equal(afterResend.todos[0].botItem?.itemNumber, 60)

  // With autoTickOnItemDone OFF, auto-binding a done item binds without ticking.
  const noTick = applyBotItems([list[3]], catalog, { autoTickOnItemDone: false, now: 1000 })
  assert.equal(noTick.todos[0].botItem?.itemNumber, 50)
  assert.equal(noTick.todos[0].done, false)
  assert.deepEqual(noTick.autoTicked, [])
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

test('buildBotSendPayload lifts short single-line text into subject with undefined body and preserves symbols/URLs verbatim', () => {
  // 46-char Chinese repro sample with metadata fields that must not leak into subject or body.
  const reproText = '排查一下为什么每次在侧边栏发给小星时，我输入的一整段待办文字都会在对方聊天消息里重复出现两遍'
  assert.equal(reproText.length, 46)
  const reproTodo: Todo = {
    id: 't-repro',
    ref: 'TODO-3',
    text: `  ${reproText}  `,
    done: false,
    createdAt: 1,
    priority: 'urgent',
    tags: ['laser', 'qa'],
    due: '2026-12-31'
  }
  assert.deepEqual(buildBotSendPayload({ todo: reproTodo, mode: 'new' }), {
    subject: reproText,
    body: undefined,
    chatTitle: reproText,
    matchNeedle: reproText,
    isGenericSubject: false
  })

  // Literal "待办任务" takes the lifted branch with isGenericSubject: false and no body.
  assert.deepEqual(buildBotSendPayload({ todo: { id: 't-lit', text: '待办任务', done: false, createdAt: 1 }, mode: 'new' }), {
    subject: '待办任务',
    body: undefined,
    chatTitle: '待办任务',
    matchNeedle: '待办任务',
    isGenericSubject: false
  })

  // Preserves `_`, backticks, `*`, `~`, and URLs verbatim in subject (unlike titleOf).
  const codeText = '检查 `src/worker_main.ts` 的 *auto_sync* 和 https://a.co/x_y'
  assert.ok(codeText.length <= 60)
  const codeTodo: Todo = { id: 't-code', text: codeText, done: false, createdAt: 1 }
  const codePayload = buildBotSendPayload({ todo: codeTodo, mode: 'new' })
  assert.equal(codePayload.subject, codeText)
  assert.equal(codePayload.body, undefined)
  assert.equal(codePayload.matchNeedle, codeText)
  assert.equal(codePayload.chatTitle, '检查 src/workermain.ts 的 autosync 和 https://a.co/xy')

  // Short single-line + note puts ONLY the note in body (zero repeat of task text).
  const withNote = buildBotSendPayload({ todo: reproTodo, note: '  先看下日志  ', mode: 'new' })
  assert.equal(withNote.subject, reproText)
  assert.equal(withNote.body, '补充说明：先看下日志')
  assert.equal(withNote.matchNeedle, reproText)

  // Blank note is ignored so body stays undefined.
  assert.equal(buildBotSendPayload({ todo: reproTodo, note: '   ', mode: 'existing' }).body, undefined)
})

test('buildBotSendPayload lifts multi-line heading (stripping # prefix) into subject and puts only remaining lines (+ note) in body', () => {
  const multiTodo: Todo = {
    id: 't-multi',
    ref: 'TODO-7',
    text: '## 排查 `bot_send` 重复问题\r\n- [ ] 检查 subject\r\n- [ ] 检查 body-file',
    done: false,
    createdAt: 1
  }
  const withoutNote = buildBotSendPayload({ todo: multiTodo, note: '   ', mode: 'new' })
  assert.deepEqual(withoutNote, {
    subject: '排查 `bot_send` 重复问题',
    body: '- [ ] 检查 subject\r\n- [ ] 检查 body-file',
    chatTitle: '排查 botsend 重复问题',
    matchNeedle: '排查 `bot_send` 重复问题',
    isGenericSubject: false
  })

  const withNote = buildBotSendPayload({ todo: multiTodo, note: '  优先查单行场景  ', mode: 'new' })
  assert.equal(withNote.subject, '排查 `bot_send` 重复问题')
  assert.equal(withNote.body, '- [ ] 检查 subject\r\n- [ ] 检查 body-file\n\n补充说明：优先查单行场景')
  assert.ok(!withNote.body.includes('排查 `bot_send` 重复问题'))

  // Preserves leading horizontal indentation (e.g. 4-space Markdown code block) and original CRLF after lifted heading,
  // stripping only leading/trailing pure blank lines.
  const indentedCodeTodo: Todo = {
    id: 't-indented-code',
    text: '\r\n# 对比日志\r\n\r\n    const offset = -5\r\n    console.log(offset)\r\n  \r\n',
    done: false,
    createdAt: 1
  }
  const indentedPayload = buildBotSendPayload({ todo: indentedCodeTodo, mode: 'new' })
  assert.equal(indentedPayload.subject, '对比日志')
  assert.equal(indentedPayload.body, '    const offset = -5\r\n    console.log(offset)')

  // Fallback branch preserves original CRLF line endings and content indentation (stripping only leading/trailing blank lines).
  const crlfChecklistTodo: Todo = {
    id: 't-crlf-fallback',
    text: '\r\n- [ ] 检查光路\r\n    - [ ] 子项缩进\r\n- [ ] 记录温漂\r\n',
    done: false,
    createdAt: 1
  }
  const crlfFallback = buildBotSendPayload({ todo: crlfChecklistTodo, note: '先跑 1 号机', mode: 'new' })
  assert.equal(crlfFallback.subject, '待办任务')
  assert.equal(crlfFallback.body, '- [ ] 检查光路\r\n    - [ ] 子项缩进\r\n- [ ] 记录温漂\n\n补充说明：先跑 1 号机')
})

test('buildBotSendPayload falls back to generic subject with full body for >60-char lines, lists, quotes, code fences, and dash-prefixed text', () => {
  // Single-line > 60 chars (new vs existing mode, with & without note), plus exact 60-char lift boundary.
  const exact60 = '测'.repeat(60)
  assert.equal(buildBotSendPayload({ todo: { id: 't-60', text: exact60, done: false, createdAt: 1 }, mode: 'new' }).subject, exact60)
  assert.equal(buildBotSendPayload({ todo: { id: 't-60', text: exact60, done: false, createdAt: 1 }, mode: 'new' }).body, undefined)

  const longText = '排查现场产线激光切割机在连续运行超过四小时后出现振镜零点漂移导致切缝偏移超过允许公差的问题，并输出完整温漂分析报告与补偿建议清单'
  assert.ok(longText.length > 60)
  const longTodo: Todo = { id: 't-long', text: longText, done: false, createdAt: 1 }

  const longNew = buildBotSendPayload({ todo: longTodo, mode: 'new' })
  assert.equal(longNew.subject, '待办任务')
  assert.equal(longNew.body, longText)
  assert.equal(longNew.chatTitle, `${longText.slice(0, 57)}...`)
  assert.equal(longNew.matchNeedle, longText)
  assert.equal(longNew.isGenericSubject, true)

  const longExisting = buildBotSendPayload({ todo: longTodo, note: '加测 3mm 铝板', mode: 'existing' })
  assert.equal(longExisting.subject, '续发待办')
  assert.equal(longExisting.body, `${longText}\n\n补充说明：加测 3mm 铝板`)
  assert.equal(longExisting.chatTitle, `${longText.slice(0, 57)}...`)
  assert.equal(longExisting.isGenericSubject, true)
  assert.equal(longExisting.matchNeedle, `${longText} 补充说明：加测 3mm 铝板`)

  // Multi-line with >60-char first line also falls back without truncating first line.
  const longFirstMulti = `${longText}\n第二行补充细节`
  const longMultiRes = buildBotSendPayload({
    todo: { id: 't-long-multi', text: longFirstMulti, done: false, createdAt: 1 },
    mode: 'new'
  })
  assert.equal(longMultiRes.subject, '待办任务')
  assert.equal(longMultiRes.body, longFirstMulti)

  // Structural first lines and dash-prefixed text stay intact in body.
  const structuralSamples = [
    '- [ ] 检查光路\n- [ ] 记录温漂',
    '-\n第二项',
    '*\n第二项',
    '+\n第二项',
    '1. 拉取日志\n2. 对比基准',
    '1.\n2. 第二项',
    '1)\n2) 第二项',
    '> 客户反馈切缝偏大 0.1mm\n需要复核参数',
    '>客户反馈\n请核查',
    '```ts\nconst offset = -5\n```',
    '~~~sh\necho hi\n~~~',
    '-5度补偿参数核对',
    '# -5度补偿参数核对',
    '# ',
    '###',
    '# \n正文内容'
  ]
  for (const sample of structuralSamples) {
    const res = buildBotSendPayload({
      todo: { id: 't-struct', text: sample, done: false, createdAt: 1 },
      mode: 'new'
    })
    assert.equal(res.subject, '待办任务', `expected fallback subject for: ${sample}`)
    assert.equal(res.body, sample, `expected untouched body for: ${sample}`)
    assert.equal(res.isGenericSubject, true, `expected isGenericSubject for: ${sample}`)
    assert.ok(res.matchNeedle.length > 0)
    assert.ok(!res.matchNeedle.includes('\n'))
  }

  // Empty/whitespace text falls back cleanly to Focus Todo.
  const emptyRes = buildBotSendPayload({ todo: { id: 't-empty', text: '   ', done: false, createdAt: 1 }, mode: 'new' })
  assert.deepEqual(emptyRes, {
    subject: 'Focus Todo',
    body: undefined,
    chatTitle: 'Focus Todo',
    matchNeedle: 'Focus Todo',
    isGenericSubject: false
  })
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

test('matchNewBotChat uses explicit isGenericSubject + bodyNeedle evidence, rejects ambiguity and pre-send stale chats, and handles literal 待办任务', () => {
  const sendStartedAt = 30_000
  const needle = '排查现场产线激光切割机在连续运行超过四小时后出现振镜零点漂移导致切缝偏移'
  const before = new Set(['c-home', 'c-old'])

  // 1. beforeIds present + concurrent generic chats: matches our bodyNeedle even when another generic chat is newer.
  const concurrentChats = parseBotChats({
    chats: [
      { id: 'c-home', title: 'Home', lastActivityAt: 30_900, home: true },
      { id: 'c-old', title: 'todo: 待办任务', lastActivityAt: 20_000, lastAsked: `Subject: 待办任务\n\n${needle}`, home: false },
      {
        id: 'c-other-concurrent',
        title: 'todo: 待办任务',
        lastActivityAt: 30_800,
        lastAsked: '──── From: todo (handoff) ──── Subject: 待办任务\n\n另一条完全不同的并发长任务说明内容',
        home: false
      },
      {
        id: 'c-target',
        title: 'todo: 待办任务',
        lastActivityAt: 30_400,
        lastAsked: `──── From: todo (handoff) ──── Subject: 待办任务\n\n${needle}超过公差`,
        home: false
      }
    ]
  })
  assert.equal(
    matchNewBotChat(concurrentChats, before, '待办任务', { sendStartedAt, bodyNeedle: needle, isGenericSubject: true })?.id,
    'c-target'
  )

  // 2. beforeIds present + concurrent generic chat does NOT match bodyNeedle yet -> returns undefined (no misbind).
  const onlyOtherConcurrent = concurrentChats.filter((c) => c.id !== 'c-target')
  assert.equal(
    matchNewBotChat(onlyOtherConcurrent, before, '待办任务', { sendStartedAt, bodyNeedle: needle, isGenericSubject: true }),
    undefined
  )

  // 3. Two concurrent tasks sharing the same 40-char template prefix:
  //    (a) Full matchNeedle distinguishes differing tails even when unrelated chat is newer.
  const sharedPrefix40 = '【产线温漂排查模板-2026Q4-标准流程】请核对以下设备参数并输出完整分析报告：'
  assert.ok(sharedPrefix40.length >= 40)
  const payloadA = buildBotSendPayload({
    todo: { id: 't-a', text: `${sharedPrefix40}设备 A 振镜零点偏移 +0.12mm，请输出温漂补偿曲线`, done: false, createdAt: 1 },
    mode: 'new'
  })
  assert.equal(payloadA.isGenericSubject, true)
  const sharedPrefixChats = parseBotChats({
    chats: [
      { id: 'c-home', title: 'Home', lastActivityAt: 30_900, home: true },
      {
        id: 'c-device-b-newer',
        title: 'todo: 待办任务',
        lastActivityAt: 30_800,
        lastAsked: `──── From: todo (handoff) ──── Subject: 待办任务\n\n${sharedPrefix40}设备 B 激光功率衰减 8%，请核对电源`,
        home: false
      },
      {
        id: 'c-device-a-target',
        title: 'todo: 待办任务',
        lastActivityAt: 30_400,
        lastAsked: `──── From: todo (handoff) ──── Subject: 待办任务\n\n${sharedPrefix40}设备 A 振镜零点偏移 +0.12mm，请输出温漂补偿曲线`,
        home: false
      }
    ]
  })
  assert.equal(
    matchNewBotChat(sharedPrefixChats, before, payloadA.subject, {
      sendStartedAt,
      bodyNeedle: payloadA.matchNeedle,
      isGenericSubject: payloadA.isGenericSubject
    })?.id,
    'c-device-a-target'
  )

  //    (b) Truncated lastAsked (lacking the full bodyNeedle — whether cut inside shared prefix or past it,
  //        with or without ellipsis) is ALWAYS rejected so an unrelated chat is never misbound or renamed.
  const onlyTruncatedUnrelated = parseBotChats({
    chats: [
      {
        id: 'c-unrelated-B',
        title: 'todo: 待办任务',
        lastActivityAt: 30_800,
        lastAsked: `──── From: todo (handoff) ──── Subject: 待办任务\n\n${sharedPrefix40}…`,
        home: false
      }
    ]
  })
  assert.equal(
    matchNewBotChat(onlyTruncatedUnrelated, before, payloadA.subject, {
      sendStartedAt,
      bodyNeedle: payloadA.matchNeedle,
      isGenericSubject: payloadA.isGenericSubject
    }),
    undefined
  )

  const truncatedPastDiverge = parseBotChats({
    chats: [
      {
        id: 'c-trunc-a',
        title: 'todo: 待办任务',
        lastActivityAt: 30_400,
        lastAsked: `──── From: todo (handoff) ──── Subject: 待办任务\n\n${sharedPrefix40}设备 A 振镜…`,
        home: false
      }
    ]
  })
  assert.equal(
    matchNewBotChat(truncatedPastDiverge, before, payloadA.subject, {
      sendStartedAt,
      bodyNeedle: payloadA.matchNeedle,
      isGenericSubject: payloadA.isGenericSubject
    }),
    undefined
  )

  //    (c) Ambiguous concurrent matches (2 candidates both containing full bodyNeedle) -> returns undefined (never picks [0]).
  const ambiguousChats = parseBotChats({
    chats: [
      {
        id: 'c-ambig-1',
        title: 'todo: 待办任务',
        lastActivityAt: 30_400,
        lastAsked: `──── From: todo (handoff) ──── Subject: 待办任务\n\n${payloadA.body}`,
        home: false
      },
      {
        id: 'c-ambig-2',
        title: 'todo: 待办任务',
        lastActivityAt: 30_800,
        lastAsked: `──── From: todo (handoff) ──── Subject: 待办任务\n\n${payloadA.body}`,
        home: false
      }
    ]
  })
  assert.equal(
    matchNewBotChat(ambiguousChats, before, payloadA.subject, {
      sendStartedAt,
      bodyNeedle: payloadA.matchNeedle,
      isGenericSubject: payloadA.isGenericSubject
    }),
    undefined
  )

  // 4. beforeIds missing + isGenericSubject: requires lastActivityAt >= sendStartedAt (rejects chat active 200ms before send).
  const staleBeforeSend = parseBotChats({
    chats: [
      {
        id: 'c-pre-send-200ms',
        title: 'todo: 待办任务',
        lastActivityAt: sendStartedAt - 200,
        lastAsked: `Subject: 待办任务\n\n${needle}`,
        home: false
      },
      {
        id: 'c-recent-wrong-body',
        title: 'todo: 待办任务',
        lastActivityAt: sendStartedAt + 500,
        lastAsked: 'Subject: 待办任务\n\n别的并发任务',
        home: false
      }
    ]
  })
  assert.equal(
    matchNewBotChat(staleBeforeSend, undefined, '待办任务', { sendStartedAt, bodyNeedle: needle, isGenericSubject: true }),
    undefined
  )
  // Without bodyNeedle, never blind-matches a generic subject when beforeIds is missing.
  assert.equal(matchNewBotChat(staleBeforeSend, undefined, '待办任务', { sendStartedAt, isGenericSubject: true }), undefined)

  // 5. beforeIds missing + isGenericSubject + lastActivityAt >= sendStartedAt matching bodyNeedle -> hits accurately.
  const multilineNeedle = '- [ ] 检查光路 - [ ] 记录温漂'
  const freshMultiline = [
    ...staleBeforeSend,
    {
      id: 'c-fresh-multiline',
      title: 'todo: 待办任务',
      lastActivityAt: sendStartedAt + 100,
      lastAsked: '──── From: todo (handoff) ──── Subject: 待办任务\n\n- [ ] 检查光路\n- [ ] 记录温漂',
      home: false
    }
  ]
  assert.equal(
    matchNewBotChat(freshMultiline, undefined, '待办任务', {
      sendStartedAt,
      bodyNeedle: multilineNeedle,
      isGenericSubject: true
    })?.id,
    'c-fresh-multiline'
  )

  // 6. Literal user text "待办任务" (lifted, body === undefined, isGenericSubject === false):
  //    (a) Prefers exact title match over newer unrelated chat whose lastAsked merely mentions 待办任务.
  const literalPayload = buildBotSendPayload({
    todo: { id: 't-literal', text: '待办任务', done: false, createdAt: 1 },
    mode: 'new'
  })
  assert.equal(literalPayload.isGenericSubject, false)
  const literalChats = parseBotChats({
    chats: [
      {
        id: 'c-unrelated-mentions',
        title: '普通讨论',
        lastActivityAt: 30_800,
        lastAsked: '请帮我整理一下本周的待办任务安排',
        home: false
      },
      {
        id: 'c-literal-target',
        title: 'todo: 待办任务',
        lastActivityAt: 30_400,
        home: false
      }
    ]
  })
  assert.equal(
    matchNewBotChat(literalChats, before, literalPayload.subject, {
      sendStartedAt,
      bodyNeedle: literalPayload.matchNeedle,
      isGenericSubject: literalPayload.isGenericSubject
    })?.id,
    'c-literal-target'
  )

  //    (b) Two concurrent chats both titled "todo: 待办任务" (e.g. lifted vs concurrent generic fallback) -> ambiguous -> returns undefined.
  const literalAmbiguousChats = parseBotChats({
    chats: [
      {
        id: 'c-literal-target',
        title: 'todo: 待办任务',
        lastActivityAt: 30_400,
        lastAsked: '──── From: todo (handoff) ──── Subject: 待办任务',
        home: false
      },
      {
        id: 'c-other-generic-newer',
        title: 'todo: 待办任务',
        lastActivityAt: 30_800,
        lastAsked: '──── From: todo (handoff) ──── Subject: 待办任务\n\n另一条超长无关待办正文',
        home: false
      }
    ]
  })
  assert.equal(
    matchNewBotChat(literalAmbiguousChats, before, literalPayload.subject, {
      sendStartedAt,
      bodyNeedle: literalPayload.matchNeedle,
      isGenericSubject: literalPayload.isGenericSubject
    }),
    undefined
  )
  //    (c) Literal "待办任务" still untitled ("New session", exact header) vs concurrent generic-other
  //        titled "todo: 待办任务" with longer body -> both Score 2 -> tie returns undefined (never misbinds generic-other).
  const literalVsGenericOther = parseBotChats({
    chats: [
      {
        id: 'c-literal-untitled',
        title: 'New session',
        lastActivityAt: 30_400,
        lastAsked: '──── From: TODO (todo) (handoff) ──── Subject: 待办任务',
        home: false
      },
      {
        id: 'generic-other',
        title: 'todo: 待办任务',
        lastActivityAt: 30_800,
        lastAsked: '──── From: TODO (todo) (handoff) ──── Subject: 待办任务 另一条超长退化待办正文',
        home: false
      }
    ]
  })
  assert.equal(
    matchNewBotChat(literalVsGenericOther, before, literalPayload.subject, {
      sendStartedAt,
      bodyNeedle: literalPayload.matchNeedle,
      isGenericSubject: literalPayload.isGenericSubject
    }),
    undefined
  )
})

test('matchNewBotChat ranks exact subject (title or exact header field, 2) > substring (1) without prefix-header ties', () => {
  const before = new Set(['c-home'])
  const sendStartedAt = 40_000
  const longerHeaderChat = {
    id: 'c-longer-header',
    title: 'New session',
    lastActivityAt: 40_800,
    lastAsked: '──── From: TODO (todo) (handoff) ──── Subject: 部署 API 服务',
    home: false
  }

  // 1. Exact title (Score 2) uniquely beats longer header prefix substring (Score 1).
  const exactTitleVsLonger = parseBotChats({
    chats: [
      { id: 'c-exact-title', title: 'todo: 部署 API', lastActivityAt: 40_400, home: false },
      longerHeaderChat
    ]
  })
  assert.equal(
    matchNewBotChat(exactTitleVsLonger, before, '部署 API', { sendStartedAt })?.id,
    'c-exact-title'
  )

  // 2. Two exact title candidates (Score 2 tie) still return undefined for ambiguity protection.
  const exactTitleTie = parseBotChats({
    chats: [
      { id: 'c-tie-1', title: 'todo: 部署 API', lastActivityAt: 40_400, home: false },
      { id: 'c-tie-2', title: 'todo: 部署 API', lastActivityAt: 40_800, home: false }
    ]
  })
  assert.equal(matchNewBotChat(exactTitleTie, before, '部署 API', { sendStartedAt }), undefined)

  // 3. Exact header field (Score 2) beats longer header prefix substring (Score 1) across real Orca lastAsked formats.
  const exactHeaderSamples = [
    {
      id: 'c-hdr-end',
      lastAsked: '──── From: TODO (todo) (handoff) ──── Subject: 部署 API'
    },
    {
      id: 'c-hdr-payload',
      lastAsked: '──── From: TODO (todo) (handoff) ──── Subject: 部署 API [Payload: 42]'
    },
    {
      id: 'c-hdr-note',
      lastAsked: '──── From: TODO (todo) (handoff) ──── Subject: 部署 API 补充说明：先发预发'
    },
    {
      id: 'c-hdr-newline',
      lastAsked: '──── From: TODO (todo) (handoff) ──── Subject: 部署 API\n\n- [ ] 检查回滚'
    }
  ]
  for (const sample of exactHeaderSamples) {
    const chats = parseBotChats({
      chats: [
        { id: sample.id, lastActivityAt: 40_400, lastAsked: sample.lastAsked, home: false },
        longerHeaderChat
      ]
    })
    assert.equal(
      matchNewBotChat(chats, before, '部署 API', { sendStartedAt })?.id,
      sample.id,
      `expected exact header match for ${sample.id}`
    )
  }

  // Folded whitespace header followed directly by distinct bodyNeedle also counts as Score 2.
  const foldedBodyChats = parseBotChats({
    chats: [
      {
        id: 'c-hdr-body',
        lastActivityAt: 40_400,
        lastAsked: '──── From: TODO (todo) (handoff) ──── Subject: 部署 API - [ ] 检查回滚',
        home: false
      },
      longerHeaderChat
    ]
  })
  assert.equal(
    matchNewBotChat(foldedBodyChats, before, '部署 API', { sendStartedAt, bodyNeedle: '- [ ] 检查回滚' })?.id,
    'c-hdr-body'
  )

  // 4. Concurrent exact title and exact header field for the same subject both score 2 -> ambiguity protection returns undefined.
  const titleTiesHeader = parseBotChats({
    chats: [
      { id: 'c-exact-title', title: 'todo: 部署 API', lastActivityAt: 40_400, home: false },
      {
        id: 'c-exact-header',
        title: 'New session',
        lastActivityAt: 40_800,
        lastAsked: '──── From: TODO (todo) (handoff) ──── Subject: 部署 API',
        home: false
      }
    ]
  })
  assert.equal(matchNewBotChat(titleTiesHeader, before, '部署 API', { sendStartedAt }), undefined)

  // 5. Two exact header candidates (Score 2 tie) return undefined for ambiguity protection.
  const headerTie = parseBotChats({
    chats: [
      {
        id: 'c-hdr-1',
        lastActivityAt: 40_400,
        lastAsked: '──── From: TODO (todo) (handoff) ──── Subject: 部署 API',
        home: false
      },
      {
        id: 'c-hdr-2',
        lastActivityAt: 40_800,
        lastAsked: '──── From: TODO (todo) (handoff) ──── Subject: 部署 API',
        home: false
      }
    ]
  })
  assert.equal(matchNewBotChat(headerTie, before, '部署 API', { sendStartedAt }), undefined)
})

test('fetchBotChats lists local bots active chats, excludes closed chats and remote bots, isolates failures, and sorts newest first', async () => {
  const calls: string[][] = []
  const logs: string[] = []
  const cli: OrcaCli = async (args) => {
    calls.push([...args])
    if (args[0] === 'bot' && args[1] === 'list') {
      return {
        bots: [
          { id: 'b-star', name: '小星', agent: 'antigravity', paused: false },
          { id: 'b-ceo', name: 'CEO', agent: 'antigravity', paused: false },
          { id: 'b-broken', name: 'BrokenBot', agent: 'claude', paused: false },
          { id: 'b-remote', name: '副机管家', agent: 'pi', paused: false, server: { name: 'office-laptop' } }
        ]
      }
    }
    if (args[0] === 'bot' && args[1] === 'chats') {
      const bot = args[args.indexOf('--bot') + 1]
      if (bot === 'BrokenBot') {
        throw new Error('chats timed out')
      }
      if (bot === '小星') {
        return {
          bot: '小星',
          chats: [
            { id: 'c-star-old', title: '旧讨论', lastActivityAt: 100, home: false, closed: false },
            { id: 'c-star-closed', title: '已关闭对话', lastActivityAt: 9999, home: false, closed: true },
            { id: 'c-star-new', title: '激光切割样本匹配', lastActivityAt: 500, home: false }
          ]
        }
      }
      if (bot === 'CEO') {
        return {
          bot: 'CEO',
          chats: [{ id: 'c-ceo-home', title: 'Home', lastActivityAt: 300, home: true }]
        }
      }
    }
    return {}
  }

  const all = await fetchBotChats(cli, {}, (msg) => logs.push(msg))
  assert.deepEqual(all.bots.map((b) => b.name), ['小星', 'CEO', 'BrokenBot'])
  // Remote bot was never queried.
  assert.ok(!calls.some((c) => c.includes('副机管家')))
  // BrokenBot error was isolated and logged.
  assert.ok(logs.some((msg) => msg.includes('BrokenBot') && msg.includes('chats timed out')))
  // Closed chat filtered out; remaining active chats sorted by lastActivityAt desc.
  assert.deepEqual(
    all.chats.map((c) => ({ id: c.id, botName: c.botName, botId: c.botId, title: c.title, home: c.home })),
    [
      { id: 'c-star-new', botName: '小星', botId: 'b-star', title: '激光切割样本匹配', home: false },
      { id: 'c-ceo-home', botName: 'CEO', botId: 'b-ceo', title: 'Home', home: true },
      { id: 'c-star-old', botName: '小星', botId: 'b-star', title: '旧讨论', home: false }
    ]
  )

  // Filtering by a specific local bot queries only that bot.
  calls.length = 0
  const onlyCeo = await fetchBotChats(cli, { botName: 'CEO' }, () => undefined)
  assert.deepEqual(onlyCeo.chats.map((c) => c.id), ['c-ceo-home'])
  assert.ok(!calls.some((c) => c.includes('小星')))

  // Asking for a remote bot returns empty chats without querying CLI chats.
  calls.length = 0
  const remoteOnly = await fetchBotChats(cli, { botName: '副机管家' }, () => undefined)
  assert.deepEqual(remoteOnly.chats, [])
  assert.ok(!calls.some((c) => c[0] === 'bot' && c[1] === 'chats'))
})

test('formatContinueChatError gives an actionable new-chat hint when target chat is closed or missing', () => {
  const closedErr = new Error('Chat c-123 is closed')
  assert.match(formatContinueChatError(closedErr), /已关闭|不可用/)
  assert.match(formatContinueChatError(closedErr), /另开新聊天/)

  const notFoundErr = Object.assign(new Error('chat not found'), { code: 'chat_not_found' })
  assert.match(formatContinueChatError(notFoundErr), /另开新聊天/)

  const genericErr = new Error('network timeout')
  assert.equal(formatContinueChatError(genericErr), 'network timeout')
})

test('matchNewBotChat matches pure subject, todo:, focus-todo:, and subject: prefixes; fetchBotChats and applyBotItems strip legacy prefixes', async () => {
  const sendStartedAt = 20_000
  const pure = [{ id: 'c-pure', title: '排查振镜漂移', lastActivityAt: 20_100, home: false }]
  const todoPrefixed = [{ id: 'c-todo', title: 'todo: 排查振镜漂移', lastActivityAt: 20_100, home: false }]
  const legacyPrefixed = [{ id: 'c-legacy', title: 'FOCUS-TODO: 排查振镜漂移', lastActivityAt: 20_100, home: false }]
  const subjectPrefixed = [{ id: 'c-subj', title: 'subject: 排查振镜漂移', lastActivityAt: 20_100, home: false }]
  const askedTodo = [{ id: 'c-asked', title: 'Untitled', lastAsked: 'todo: 排查振镜漂移', lastActivityAt: 20_100, home: false }]

  assert.equal(matchNewBotChat(pure, undefined, '排查振镜漂移', { sendStartedAt })?.id, 'c-pure')
  assert.equal(matchNewBotChat(todoPrefixed, undefined, '排查振镜漂移', { sendStartedAt })?.id, 'c-todo')
  assert.equal(matchNewBotChat(legacyPrefixed, undefined, '排查振镜漂移', { sendStartedAt })?.id, 'c-legacy')
  assert.equal(matchNewBotChat(subjectPrefixed, undefined, '排查振镜漂移', { sendStartedAt })?.id, 'c-subj')
  assert.equal(matchNewBotChat(askedTodo, undefined, '排查振镜漂移', { sendStartedAt })?.id, 'c-asked')

  // extractSendMeta strips legacy prefixes from returned chat titles.
  assert.deepEqual(extractSendMeta({ messageId: 'm1', chat: { id: 'c1', title: 'focus-todo: 核对参数' } }), {
    messageId: 'm1',
    chatId: 'c1',
    title: '核对参数'
  })
  assert.deepEqual(extractSendMeta({ messageId: 'm2', chat: { id: 'c2', title: 'todo: 核对参数' } }), {
    messageId: 'm2',
    chatId: 'c2',
    title: '核对参数'
  })

  // fetchBotChats strips legacy prefixes from chat titles for manual binding picker.
  const cli: OrcaCli = async (args) => {
    if (args[0] === 'bot' && args[1] === 'list') {
      return { bots: [{ id: 'b-star', name: '小星' }] }
    }
    if (args[0] === 'bot' && args[1] === 'chats') {
      return {
        bot: '小星',
        chats: [
          { id: 'c1', title: 'focus-todo: 激光切割样本匹配', lastActivityAt: 300 },
          { id: 'c2', title: 'todo: 每日复盘', lastActivityAt: 200 },
          { id: 'c3', title: 'focus-todo:   ', lastActivityAt: 100 }
        ]
      }
    }
    return {}
  }
  const fetched = await fetchBotChats(cli, {}, () => undefined)
  assert.equal(fetched.chats[0].title, '激光切割样本匹配')
  assert.equal(fetched.chats[1].title, '每日复盘')
  assert.equal(fetched.chats[2].title, undefined)

  // applyBotItems cleans legacy prefixes on existing todo.botChat.title during refresh sync and settles on next poll.
  const legacyTodos: Todo[] = [
    todo('t1', {
      botChat: { botName: '小星', botId: 'b-star', chatId: 'c-1', title: 'focus-todo: 激光切割样本匹配', sentAt: 10 }
    }),
    todo('t2', {
      botChat: { botName: 'CEO', botId: 'b-ceo', chatId: 'c-2', title: 'todo: ', sentAt: 10 }
    })
  ]
  const firstSync = applyBotItems(legacyTodos, [], { autoTickOnItemDone: true, now: 500 })
  assert.notEqual(firstSync.todos, legacyTodos)
  assert.equal(firstSync.todos[0].botChat?.title, '激光切割样本匹配')
  assert.equal(firstSync.todos[1].botChat?.title, undefined)
  const secondSync = applyBotItems(firstSync.todos, [], { autoTickOnItemDone: true, now: 600 })
  assert.equal(secondSync.todos, firstSync.todos)
})

test('parseBotItem prioritizes decisions[0].question -> gist -> text -> wait for needs_you summary and preserves full detail up to 800 chars', () => {
  const fullQuestionText = [
    'Item 312 背景说明：窄栏（360px）下长任务卡片与 Needs you 提示块目前容易无限拉高，影响一屏扫视多个待办。',
    '方案 A：正文超过 5 行默认折叠到 4.5~5 行，提供「展开/收起」按钮；Bot Item 省略冗余标题，摘要严格限 2 行，完整问题放 Tooltip，整块可点直达对话。',
    '方案 B：仅截断 Bot Item 摘要，正文仍保持 8 行折叠。'
  ].join('\n')
  assert.ok(fullQuestionText.length > 180)

  // 1. decisions[0].question wins for summary; full question.text (with newlines, >180 chars) preserved in detail.
  const withDecision = parseBotItem({
    uid: 'u-312',
    number: 312,
    owner: { botId: 'b-ceo', name: 'CEO' },
    title: 'Focus Todo 卡片紧凑化优化',
    status: 'needs_you',
    question: {
      gist: '请确认卡片紧凑化方案',
      text: fullQuestionText,
      decisions: [{ question: '是否按推荐的方案 A（正文 5 行折叠 + Needs you 2 行截断整块可点）落地？' }]
    },
    updatedAt: 1000
  })
  assert.equal(
    withDecision?.summary,
    '是否按推荐的方案 A（正文 5 行折叠 + Needs you 2 行截断整块可点）落地？'
  )
  assert.equal(withDecision?.detail, fullQuestionText)

  // 2. Without decisions, falls back to question.gist for summary while keeping full text in detail.
  const withGist = parseBotItem({
    uid: 'u-313',
    number: 313,
    owner: { name: 'CEO' },
    title: 'Gist fallback',
    status: 'needs_you',
    question: {
      gist: '请确认发版窗口',
      text: '本周五 18:00 还是下周一 10:00 发布 v1.2？\n详见变更清单。',
      decisions: []
    }
  })
  assert.equal(withGist?.summary, '请确认发版窗口')
  assert.equal(withGist?.detail, '本周五 18:00 还是下周一 10:00 发布 v1.2？\n详见变更清单。')

  // 3. Without question.text, stitches gist + decisions into readable detail without duplication.
  const stitched = parseBotItem({
    uid: 'u-314',
    number: 314,
    owner: { name: 'CEO' },
    title: 'Stitched detail',
    status: 'needs_you',
    question: {
      gist: '发版前确认',
      decisions: [{ question: '是否允许自动合并 PR #11？' }]
    }
  })
  assert.equal(stitched?.summary, '是否允许自动合并 PR #11？')
  assert.equal(stitched?.detail, '发版前确认\n是否允许自动合并 PR #11？')

  // 4. Waiting / canceled > 180 chars truncate summary at 180 while keeping full detail (capped at 800).
  const longWait = '等待现场产线联调回归结果：'.repeat(20) // 260 chars
  const waitingLong = parseBotItem({
    uid: 'u-315',
    number: 315,
    owner: { name: '小星' },
    title: '长等待说明',
    status: 'waiting',
    wait: { text: longWait }
  })
  assert.equal(waitingLong?.summary?.length, 180)
  assert.ok(waitingLong?.summary?.endsWith('…'))
  assert.equal(waitingLong?.detail, longWait)

  const overlongCanceled = '原因：'.repeat(350) // 1050 chars -> detail capped at 800
  const canceledLong = parseBotItem({
    uid: 'u-316',
    number: 316,
    owner: { name: 'CEO' },
    title: '超长关闭说明',
    status: 'canceled',
    closeNote: overlongCanceled
  })
  assert.equal(canceledLong?.detail?.length, 800)
  assert.ok(canceledLong?.detail?.endsWith('…'))
})

test('applyBotItems persists optional detail onto bound todos and settles on repeat polls', () => {
  const legacy: Todo[] = [
    todo('t1', {
      botItem: {
        botName: 'CEO',
        itemNumber: 312,
        uid: 'u-312',
        status: 'needs_you',
        title: '卡片紧凑化',
        summary: '是否按方案 A 落地？',
        updatedAt: 100
      }
    })
  ]
  const catalog: BotItemInfo[] = [
    {
      uid: 'u-312',
      number: 312,
      botName: 'CEO',
      title: '卡片紧凑化',
      status: 'needs_you',
      summary: '是否按方案 A 落地？',
      detail: '背景说明...\n\n是否按方案 A 落地？',
      updatedAt: 100
    }
  ]

  const first = applyBotItems(legacy, catalog, { autoTickOnItemDone: true, now: 500 })
  assert.notEqual(first.todos, legacy)
  assert.equal(first.todos[0].botItem?.detail, '背景说明...\n\n是否按方案 A 落地？')
  // Status was already needs_you, so no duplicate needs_you alert on detail backfill.
  assert.deepEqual(first.becameNeedsYou, [])

  const second = applyBotItems(first.todos, catalog, { autoTickOnItemDone: true, now: 600 })
  assert.equal(second.todos, first.todos)
})
