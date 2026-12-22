// Runs src/worker.ts's activate(orca) with the orca object Orca passes, over a mock host.
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { atom, Button, h, update } from 'orca'
import { assert, mockHost, mount, mountWorker, test } from 'orca/testing'
import { diffTodos } from './core/listChange.ts'
import { emptyStore } from './core/store.ts'
import type { Todo } from './core/types.ts'
import { bindTodoChat, unbindTodoChat } from './ui/state.ts'
import { createWorker, groupProjects, type WorkerOptions } from './worker.ts'
import type { OrcaCli } from './worker/cli.ts'
import { readStoreFile, updateStoreFile } from './worker/store.ts'

async function withStoreDir(run: (storeDir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'focus-todo-worker-test-'))
  try {
    await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function waitFor(check: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (check()) {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  assert.ok(check(), `Condition not met within ${timeoutMs}ms`)
}

let cliCalls: string[][] = []
const cli: OrcaCli = async (args) => {
  cliCalls.push([...args])
  if (args[0] === 'bot' && args[1] === 'list') {
    return {
      bots: [
        { id: 'b-ceo', name: 'CEO', agent: 'antigravity', paused: false },
        { id: 'b-remote', name: '副机管家', agent: 'pi', paused: false, server: { name: 'office-laptop' } }
      ]
    }
  }
  if (args[0] === 'bot' && args[1] === 'item' && args[2] === 'list') {
    return {
      botId: 'b-ceo',
      botName: 'CEO',
      items: [
        { uid: 'u-276', number: 276, owner: { name: 'CEO' }, title: 'Focus Todo', status: 'in_progress', updatedAt: 10 }
      ]
    }
  }
  return {}
}

const quiet = (storeDir: string, extra: Partial<WorkerOptions> = {}): WorkerOptions => ({
  timers: false,
  watch: false,
  storeDir,
  chatFocusDelayMs: 0,
  ...extra
})

const todos: Record<string, string | number | boolean>[] = [
  { id: 'a', text: 'Write docs', done: false, createdAt: 1, priority: 'urgent' },
  { id: 'b', text: 'Ship it', done: true, createdAt: 2 }
]

const workspaces = [
  { id: 'w2', kind: 'worktree', name: 'fix-login', project: 'web', path: '/w/web-fix', branch: 'fix-login', hostId: null },
  { id: 'w1', kind: 'worktree', name: 'web', project: 'web', path: '/w/web', branch: 'main', hostId: null },
  { id: 'f1', kind: 'folder', name: 'notes', project: null, path: '/w/notes', branch: null, hostId: null }
]

function lastBar(host: ReturnType<typeof mockHost>): unknown {
  return host.callsOf('statusBar.update').at(-1)
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

test('groupProjects groups workspaces by the project Orca names', () => {
  assert.deepEqual(groupProjects(workspaces as Parameters<typeof groupProjects>[0]), [
    { name: 'notes', workspaces: [{ id: 'f1', kind: 'folder', name: 'notes', branch: null }] },
    {
      name: 'web',
      workspaces: [
        { id: 'w2', kind: 'worktree', name: 'fix-login', branch: 'fix-login' },
        { id: 'w1', kind: 'worktree', name: 'web', branch: 'main' }
      ]
    }
  ])
})

test('shows open tasks in the status bar and follows the stored list', async () => {
  await withStoreDir(async (storeDir) => {
    const host = mockHost({ storage: { todos } })
  const handle = createWorker(cli, quiet(storeDir))
  const worker = await mountWorker(handle, { host })
  try {
    await handle.look()
    await settle()
    assert.deepEqual(lastBar(host), {
      id: 'open',
      visible: true,
      text: '1 to-do, 1 urgent',
      tone: 'danger',
      tooltip: 'Next: Write docs — click to toggle Focus Todo'
    })

    const stored = atom<unknown>('todos', [], { persist: 'storage' })
    const panel = await mount(() => h(Button, { onPress: () => update(stored, () => []) }, 'Clear'), { host })
    await panel.press({ text: 'Clear' })
    await settle()
    assert.deepEqual(lastBar(host), {
      id: 'open',
      visible: true,
      text: '0',
      tone: 'neutral',
      tooltip: 'Focus Todo — 0 open (click to toggle)'
    })
    assert.deepEqual(worker.refusals, [])
    await panel.unmount()
  } finally {
    await worker.deactivate()
  }
  })
})

test('the command summarises open tasks', async () => {
  await withStoreDir(async (storeDir) => {
    const worker = await mountWorker(createWorker(cli, quiet(storeDir)), { host: mockHost({ storage: { todos } }) })
    assert.equal(await worker.command('focus-todo.summary'), '- [Urgent] Write docs')
    await worker.deactivate()
  })
})

test('lists and opens local Orca projects without remote paired-server calls', async () => {
  await withStoreDir(async (storeDir) => {
    cliCalls = []
    const host = mockHost({
      results: {
        'workspace.list': { workspaces, truncated: false },
        'workspace.open': { opened: true }
      }
    })
    const worker = await mountWorker(createWorker(cli, quiet(storeDir)), { host })
    const listed = await worker.request('projects.list')
    assert.ok(listed.ok)
    assert.deepEqual(listed.projects.map((p) => p.name), ['notes', 'web'])
    assert.deepEqual(await worker.request('workspace.open', { workspaceId: 'w1' }), { ok: true })
    assert.deepEqual(host.callsOf('workspace.open'), [{ workspaceId: 'w1' }])
    assert.deepEqual(cliCalls, [])
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  })
})

test('the quick-add command opens the Focus Todo panel and tells it to show the form', async () => {
  await withStoreDir(async (storeDir) => {
    cliCalls = []
    const listing: OrcaCli = async (args) => {
      cliCalls.push([...args])
      return args[1] === 'list'
        ? { plugins: [{ pluginKey: 'local.orca-focus-todo', isDev: true }, { pluginKey: 'csavur.simple-todo' }] }
        : {}
    }
    const worker = await mountWorker(createWorker(listing, quiet(storeDir)), { host: mockHost() })
    assert.deepEqual(await worker.request('compose.take'), { pending: false })
    assert.equal(await worker.command('focus-todo.quickAdd'), '')
    assert.deepEqual(worker.posts, [{ event: 'compose', payload: {} }])
    assert.deepEqual(cliCalls.at(-1), ['plugin', 'open', 'local.orca-focus-todo', '--panel=focus-todo'])
    assert.deepEqual(await worker.request('compose.take'), { pending: true })
    assert.deepEqual(await worker.request('compose.take'), { pending: false })
    await worker.deactivate()
  })
})

test('focus-todo.toggle collapses the right sidebar when visible and opens the panel without composing when hidden', async () => {
  await withStoreDir(async (storeDir) => {
    const calls: string[][] = []
    const toggleCli: OrcaCli = async (args) => {
      calls.push([...args])
      return args[0] === 'plugin' && args[1] === 'list'
        ? { plugins: [{ pluginKey: 'local.orca-focus-todo', isDev: true }] }
        : {}
    }
    const host = mockHost({
      results: {
        'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'web', terminals: [] },
        'commands.run': { ran: true }
      }
    })
    const worker = await mountWorker(createWorker(toggleCli, quiet(storeDir)), { host })

    // Initially no panel is visible -> toggle opens the panel without triggering compose.
    assert.equal(await worker.command('focus-todo.toggle'), '')
    assert.deepEqual(calls.at(-1), ['plugin', 'open', 'local.orca-focus-todo', '--panel=focus-todo'])
    assert.deepEqual(worker.posts, [])
    assert.deepEqual(await worker.request('compose.take'), { pending: false })
    assert.deepEqual(host.callsOf('commands.run'), [])

    // Panel reports visible -> toggle collapses the right sidebar.
    assert.deepEqual(await worker.request('panel.visibility', { visible: true }), { ok: true })
    assert.equal(await worker.command('focus-todo.toggle'), '')
    assert.deepEqual(host.callsOf('commands.run'), [{ action: 'sidebar.right.toggle' }])

    // Local visibility state was cleared by collapsing, so toggling again opens the panel.
    assert.equal(await worker.command('focus-todo.toggle'), '')
    assert.equal(calls.filter((c) => c[0] === 'plugin' && c[1] === 'open').length, 2)

    // Panel reports visible then hidden -> toggle opens instead of collapsing.
    await worker.request('panel.visibility', { visible: true })
    await worker.request('panel.visibility', { visible: false })
    assert.equal(await worker.command('focus-todo.toggle'), '')
    assert.equal(host.callsOf('commands.run').length, 1)
    assert.equal(calls.filter((c) => c[0] === 'plugin' && c[1] === 'open').length, 3)
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  })
})

test('toggle and quickAdd recover from no_workspace using fallbackWorkspace, last focused workspace, or bot home', async () => {
  await withStoreDir(async (storeDir) => {
    const allWorkspaces = [
      { id: 'w-web', kind: 'worktree', name: 'web', project: 'web', path: 'D:\\Codes\\web', branch: 'main', hostId: 'local' },
      { id: 'b-ceo', kind: 'folder', name: 'CEO', project: null, path: 'C:\\Users\\me\\.orca\\bots\\one', branch: null, hostId: null },
      { id: 'b-shirley', kind: 'folder', name: 'shirley-home', project: null, path: 'C:\\Users\\me\\.orca\\bots\\shirley', branch: null, hostId: 'local' }
    ]

    // Case 1: explicit fallbackWorkspace setting wins over remembered workspace, even if panel was still marked visible before entering full-page view.
    let openAttempts = 0
    const retryCli: OrcaCli = async (args) => {
      if (args[0] === 'plugin' && args[1] === 'list') {
        return { plugins: [{ pluginKey: 'local.orca-focus-todo', isDev: true }] }
      }
      if (args[0] === 'bot' && args[1] === 'list') {
        return { bots: [{ id: 'bot-s', name: 'Shirley' }, { id: 'bot-c', name: 'CEO' }] }
      }
      if (args[0] === 'plugin' && args[1] === 'open') {
        openAttempts++
        if (openAttempts === 1) {
          throw Object.assign(new Error('No workspace is open.'), { code: 'no_workspace' })
        }
        return { opened: true }
      }
      return {}
    }
    const host1 = mockHost({
      settings: { fallbackWorkspace: 'Shirley' },
      results: {
        'workspace.readContext': null,
        'workspace.list': { workspaces: allWorkspaces, truncated: false },
        'workspace.open': { opened: true },
        'commands.run': { ran: true }
      }
    })
    const worker1 = await mountWorker(createWorker(retryCli, quiet(join(storeDir, 'c1'))), { host: host1 })
    await worker1.request('panel.visibility', { visible: true })
    await worker1.emit('workspace.changed', { context: { workspaceId: 'w-web', branch: 'main', displayName: 'web', terminals: [] } })
    await worker1.emit('workspace.changed', { context: null })
    assert.equal(await worker1.command('focus-todo.toggle'), '')
    // Did NOT try to collapse sidebar while in full-page no-workspace state.
    assert.deepEqual(host1.callsOf('commands.run'), [])
    assert.deepEqual(host1.callsOf('workspace.open'), [{ workspaceId: 'b-shirley' }])
    assert.equal(openAttempts, 2)
    assert.deepEqual(worker1.refusals, [])
    await worker1.deactivate()

    // Case 2: empty fallbackWorkspace uses last remembered workspace from workspace.changed (also works for quickAdd).
    openAttempts = 0
    const host2 = mockHost({
      settings: { fallbackWorkspace: '' },
      results: {
        'workspace.readContext': { workspaceId: 'w-web', branch: 'main', displayName: 'web', terminals: [] },
        'workspace.list': { workspaces: allWorkspaces, truncated: false },
        'workspace.open': { opened: true }
      }
    })
    const worker2 = await mountWorker(createWorker(retryCli, quiet(join(storeDir, 'c2'))), { host: host2 })
    await settle()
    await worker2.emit('workspace.changed', { context: null })
    assert.equal(await worker2.command('focus-todo.quickAdd'), '')
    assert.deepEqual(host2.callsOf('workspace.open'), [{ workspaceId: 'w-web' }])
    assert.deepEqual(await worker2.request('compose.take'), { pending: true })
    assert.equal(openAttempts, 2)
    await worker2.deactivate()

    // Case 3: no workspaces at all returns a friendly message instead of throwing.
    const alwaysNoWorkspace: OrcaCli = async (args) => {
      if (args[0] === 'plugin' && args[1] === 'list') {
        return { plugins: [{ pluginKey: 'local.orca-focus-todo', isDev: true }] }
      }
      if (args[0] === 'plugin' && args[1] === 'open') {
        throw Object.assign(new Error('No workspace is open.'), { code: 'no_workspace' })
      }
      return {}
    }
    const host3 = mockHost({
      results: {
        'workspace.readContext': null,
        'workspace.list': { workspaces: [], truncated: false }
      }
    })
    const worker3 = await mountWorker(createWorker(alwaysNoWorkspace, quiet(join(storeDir, 'c3'))), { host: host3 })
    const message = await worker3.command('focus-todo.toggle')
    assert.equal(typeof message, 'string')
    assert.match(message as string, /workspace/i)
    await worker3.deactivate()
  })
})

test('botItems.open jumps directly via chatId, resolves missing chatId via cache or item show, and falls back to Bot Home workspace', async () => {
  await withStoreDir(async (storeDir) => {
    const calls: string[][] = []
    let failChatOpen = false
    let showChatId: string | null = 'chat-276'
    const jumpCli: OrcaCli = async (args) => {
      calls.push([...args])
      if (args[0] === 'bot' && args[1] === 'list') {
        return { bots: [{ id: 'b-ceo', name: 'CEO' }] }
      }
      if (args[0] === 'bot' && args[1] === 'item' && args[2] === 'list') {
        return {
          botId: 'b-ceo',
          botName: 'CEO',
          items: [
            {
              uid: 'u-cached',
              number: 100,
              owner: { botId: 'b-ceo', name: 'CEO' },
              title: 'Cached item',
              status: 'in_progress',
              chat: { id: 'chat-cached', title: 'Home' },
              updatedAt: 10
            }
          ]
        }
      }
      if (args[0] === 'bot' && args[1] === 'item' && args[2] === 'show') {
        return {
          item: {
            uid: 'u-276',
            number: 276,
            owner: { botId: 'b-ceo', name: 'CEO' },
            title: 'Focus Todo',
            status: 'in_progress',
            chat: showChatId ? { id: showChatId, title: 'Task chat' } : null,
            updatedAt: 20
          }
        }
      }
      if (args[0] === 'bot' && args[1] === 'chats' && args[2] === 'open') {
        if (failChatOpen) {
          throw new Error('chat not found')
        }
        return { opened: true }
      }
      return {}
    }

    const botWorkspaces = [
      { id: 'ws-ceo', kind: 'folder', name: 'CEO', project: null, path: 'C:\\Users\\me\\.orca\\bots\\one', branch: null, hostId: 'local' }
    ]
    const legacyBound: Todo[] = [
      {
        id: 't1',
        text: 'Legacy bound task',
        done: false,
        createdAt: 1,
        botItem: { botName: 'CEO', itemNumber: 276, uid: 'u-276', status: 'in_progress', title: 'Focus Todo' }
      }
    ]

    const host = mockHost({
      storage: { todos: legacyBound as never },
      results: {
        'workspace.list': { workspaces: botWorkspaces, truncated: false },
        'workspace.open': { opened: true }
      }
    })
    const worker = await mountWorker(createWorker(jumpCli, quiet(storeDir)), { host })

    // 1. Direct chatId passed -> activates Bot Home workspace first, then two-phase chat focus without item show.
    assert.deepEqual(
      await worker.request('botItems.open', { botName: 'CEO', itemNumber: 276, chatId: 'chat-direct' }),
      { ok: true, target: 'chat' }
    )
    assert.deepEqual(calls, [
      ['bot', 'chats', 'open', 'chat-direct', '--bot', 'CEO', '--focus'],
      ['bot', 'chats', 'open', 'chat-direct', '--bot', 'CEO', '--focus']
    ])

    // 2. Missing chatId, uncached -> calls item show, backfills chatId/botId onto bound todo, then opens chat twice.
    calls.length = 0
    assert.deepEqual(
      await worker.request('botItems.open', { botName: 'CEO', itemNumber: 276, uid: 'u-276' }),
      { ok: true, target: 'chat' }
    )
    assert.deepEqual(calls, [
      ['bot', 'item', 'show', 'u-276'],
      ['bot', 'chats', 'open', 'chat-276', '--bot', 'CEO', '--focus'],
      ['bot', 'chats', 'open', 'chat-276', '--bot', 'CEO', '--focus']
    ])
    const backfilled = host.data().storage.todos as unknown as Todo[]
    assert.equal(backfilled[0].botItem?.chatId, 'chat-276')
    assert.equal(backfilled[0].botItem?.botId, 'b-ceo')

    // 3. Cached item resolves chatId from catalogCache without calling item show.
    await worker.request('botItems.refresh')
    calls.length = 0
    assert.deepEqual(
      await worker.request('botItems.open', { botName: 'CEO', itemNumber: 100, uid: 'u-cached' }),
      { ok: true, target: 'chat' }
    )
    assert.deepEqual(calls, [
      ['bot', 'chats', 'open', 'chat-cached', '--bot', 'CEO', '--focus'],
      ['bot', 'chats', 'open', 'chat-cached', '--bot', 'CEO', '--focus']
    ])

    // 4. When chats open fails, falls back to the already-opened Bot Home workspace.
    const opensBeforeFallback = host.callsOf('workspace.open').length
    failChatOpen = true
    assert.deepEqual(
      await worker.request('botItems.open', { botName: 'CEO', itemNumber: 276, chatId: 'chat-gone' }),
      { ok: true, target: 'workspace' }
    )
    assert.equal(host.callsOf('workspace.open').length, opensBeforeFallback + 1)
    assert.deepEqual(host.callsOf('workspace.open').at(-1), { workspaceId: 'ws-ceo' })

    // 5. When item has no chat AND no Bot Home workspace matches, returns { ok: false, error }.
    showChatId = null
    const missing = await worker.request('botItems.open', { botName: 'GhostBot', itemNumber: 9 })
    assert.equal(missing.ok, false)
    if (!missing.ok) {
      assert.match(missing.error, /GhostBot #9/)
    }
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  })
})

test('botItems.open activates Bot Home before two-phase chat focus, tolerates 2nd-pass or workspace errors, and degrades cleanly', async () => {
  await withStoreDir(async (storeDir) => {
    const timeline: string[] = []
    const chatTimestamps: number[] = []
    let failWorkspaceOpen = false
    let chatOpenBehavior: 'ok' | 'fail-second' | 'fail-first' = 'ok'
    let chatOpenCount = 0

    const botWorkspaces = [
      { id: 'ws-ceo', kind: 'folder', name: 'CEO', project: null, path: 'C:\\Users\\lejoy\\.orca\\bots\\one', branch: null, hostId: 'local' }
    ]

    const sequencedCli: OrcaCli = async (args) => {
      if (args[0] === 'bot' && args[1] === 'chats' && args[2] === 'open') {
        chatOpenCount++
        chatTimestamps.push(Date.now())
        timeline.push(`cli:chats.open#${chatOpenCount}:${args[3]}`)
        if (chatOpenBehavior === 'fail-first' && chatOpenCount === 1) {
          throw new Error('chat closed or missing')
        }
        if (chatOpenBehavior === 'fail-second' && chatOpenCount === 2) {
          throw new Error('transient refocus failure')
        }
        return { ok: true, focused: true }
      }
      return {}
    }

    const host = mockHost({
      results: {
        'workspace.list': { workspaces: botWorkspaces, truncated: false },
        'workspace.open': (params: { workspaceId: string }) => {
          timeline.push(`host:workspace.open:${params.workspaceId}`)
          if (failWorkspaceOpen) {
            throw new Error('workspace busy')
          }
          return { opened: true }
        }
      }
    })

    // 1. Exact sequence: workspace.open -> 1st bot chats open --focus -> delay -> 2nd bot chats open --focus.
    const worker = await mountWorker(createWorker(sequencedCli, quiet(storeDir, { chatFocusDelayMs: 30 })), { host })
    try {
      assert.deepEqual(
        await worker.request('botItems.open', { botName: 'CEO', itemNumber: 75, chatId: 'chat-75' }),
        { ok: true, target: 'chat' }
      )
      assert.deepEqual(timeline, [
        'host:workspace.open:ws-ceo',
        'cli:chats.open#1:chat-75',
        'cli:chats.open#2:chat-75'
      ])
      assert.equal(chatTimestamps.length, 2)
      assert.ok(chatTimestamps[1] - chatTimestamps[0] >= 20, `expected delay between focus calls, got ${chatTimestamps[1] - chatTimestamps[0]}ms`)

      // 2. 2nd best-effort re-focus failure does not break success return.
      timeline.length = 0
      chatOpenCount = 0
      chatOpenBehavior = 'fail-second'
      assert.deepEqual(
        await worker.request('botItems.open', { botName: 'CEO', itemNumber: 75, chatId: 'chat-75' }),
        { ok: true, target: 'chat' }
      )
      assert.deepEqual(timeline, [
        'host:workspace.open:ws-ceo',
        'cli:chats.open#1:chat-75',
        'cli:chats.open#2:chat-75'
      ])

      // 3. workspace.open failure is logged and does not block bot chats open.
      timeline.length = 0
      chatOpenCount = 0
      failWorkspaceOpen = true
      chatOpenBehavior = 'ok'
      assert.deepEqual(
        await worker.request('botItems.open', { botName: 'CEO', itemNumber: 75, chatId: 'chat-75' }),
        { ok: true, target: 'chat' }
      )
      assert.deepEqual(timeline, [
        'host:workspace.open:ws-ceo',
        'cli:chats.open#1:chat-75',
        'cli:chats.open#2:chat-75'
      ])

      // 4. 1st bot chats open failure degrades to { ok: true, target: 'workspace' } when workspace.open succeeded.
      timeline.length = 0
      chatOpenCount = 0
      failWorkspaceOpen = false
      chatOpenBehavior = 'fail-first'
      assert.deepEqual(
        await worker.request('botItems.open', { botName: 'CEO', itemNumber: 75, chatId: 'chat-75' }),
        { ok: true, target: 'workspace' }
      )
      assert.deepEqual(timeline, [
        'host:workspace.open:ws-ceo',
        'cli:chats.open#1:chat-75'
      ])

      // 5. Both workspace.open AND bot chats open failing returns { ok: false, error }.
      timeline.length = 0
      chatOpenCount = 0
      failWorkspaceOpen = true
      chatOpenBehavior = 'fail-first'
      const bothFailed = await worker.request('botItems.open', { botName: 'CEO', itemNumber: 75, chatId: 'chat-75' })
      assert.equal(bothFailed.ok, false)
      if (!bothFailed.ok) {
        assert.match(bothFailed.error, /CEO #75/)
        assert.match(bothFailed.error, /chat closed or missing/)
      }

      assert.deepEqual(worker.refusals, [])
    } finally {
      await worker.deactivate()
    }
  })
})

test('polls local Bot Items, notifies once on needs_you, updates status bar, and auto-ticks on done', async () => {
  await withStoreDir(async (storeDir) => {
    let itemStatus = 'needs_you'
    let question: string | null = 'Approve PR #1?'
    const pollingCli: OrcaCli = async (args) => {
      if (args[0] === 'bot' && args[1] === 'list') {
        return {
          bots: [
            { id: 'b-ceo', name: 'CEO', agent: 'antigravity', paused: false },
            { id: 'b-remote', name: '副机管家', agent: 'pi', paused: false, server: { name: 'office-laptop' } }
          ]
        }
      }
      if (args[0] === 'bot' && args[1] === 'item' && args[2] === 'list') {
        return {
          botId: 'b-ceo',
          botName: 'CEO',
          items: [
            {
              uid: 'u-276',
              number: 276,
              owner: { name: 'CEO' },
              title: 'Focus Todo',
              status: itemStatus,
              question,
              updatedAt: itemStatus === 'done' ? 20 : 10
            }
          ]
        }
      }
      return {}
    }

    const bound: Todo[] = [
      {
        id: 't1',
        text: 'Finish Focus Todo',
        done: false,
        createdAt: 1,
        botItem: { botName: 'CEO', itemNumber: 276, uid: 'u-276', status: 'in_progress', title: 'Focus Todo' }
      }
    ]
    const host = mockHost({ storage: { todos: bound as never }, settings: { autoTickOnItemDone: true } })
    const handle = createWorker(pollingCli, quiet(storeDir))
    const worker = await mountWorker(handle, { host })

    await handle.look()
    await settle()
    let stored = host.data().storage.todos as unknown as Todo[]
    assert.equal(stored[0].botItem?.status, 'needs_you')
    assert.equal(stored[0].botItem?.summary, 'Approve PR #1?')
    assert.equal(stored[0].done, false)
    // Desktop notification fired once for first transition to needs_you.
    assert.deepEqual(host.callsOf('notifications.show'), [
      { title: 'Bot item needs you', body: 'CEO #276: Approve PR #1?' }
    ])
    // Status bar reflects needs_you count.
    assert.deepEqual(lastBar(host), {
      id: 'open',
      visible: true,
      text: '1 to-do, 1 needs you',
      tone: 'warning',
      tooltip: 'Needs you: Finish Focus Todo — click to toggle Focus Todo'
    })

    // Polling again while still needs_you does not spam another notification.
    await handle.look()
    assert.equal(host.callsOf('notifications.show').length, 1)

    // Item becomes done: autoTickOnItemDone=true ticks the to-do and marks autoTicked.
    itemStatus = 'done'
    question = null
    const refreshed = await worker.request('botItems.refresh')
    assert.ok(refreshed.ok)
    assert.deepEqual(refreshed.bots.map((b) => b.name), ['CEO'])
    stored = host.data().storage.todos as unknown as Todo[]
    assert.equal(stored[0].done, true)
    assert.equal(stored[0].botItem?.status, 'done')
    assert.equal(stored[0].botItem?.autoTicked, true)
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  })
})

test('worker Bot Item polling stores decisions[0].question as summary and full question.text as detail in store.json', async () => {
  await withStoreDir(async (storeDir) => {
    const fullText = '背景说明：360px 窄栏卡片太高。\n\n详细对比：'.padEnd(210, '说')
    const cli: OrcaCli = async (args) => {
      if (args[0] === 'bot' && args[1] === 'list') {
        return { bots: [{ id: 'b-ceo', name: 'CEO', agent: 'antigravity', paused: false }] }
      }
      if (args[0] === 'bot' && args[1] === 'item' && args[2] === 'list') {
        return {
          botId: 'b-ceo',
          botName: 'CEO',
          items: [
            {
              uid: 'u-312',
              number: 312,
              owner: { botId: 'b-ceo', name: 'CEO' },
              title: 'Focus Todo 卡片紧凑化',
              status: 'needs_you',
              question: {
                gist: '请确认卡片紧凑化方案',
                text: fullText,
                decisions: [{ question: '是否按方案 A 落地？' }]
              },
              updatedAt: 50
            }
          ]
        }
      }
      return {}
    }

    const bound: Todo[] = [
      {
        id: 't-312',
        text: '卡片紧凑化',
        done: false,
        createdAt: 1,
        botItem: { botName: 'CEO', itemNumber: 312, uid: 'u-312', status: 'in_progress', title: 'Focus Todo 卡片紧凑化' }
      }
    ]
    const host = mockHost({ storage: { todos: bound as never } })
    const handle = createWorker(cli, quiet(storeDir))
    const worker = await mountWorker(handle, { host })

    await handle.look()
    await settle()

    const disk = await readStoreFile(storeDir)
    assert.equal(disk?.todos[0].botItem?.summary, '是否按方案 A 落地？')
    assert.equal(disk?.todos[0].botItem?.detail, fullText)
    assert.deepEqual(host.callsOf('notifications.show'), [
      { title: 'Bot item needs you', body: 'CEO #312: 是否按方案 A 落地？' }
    ])
    await worker.deactivate()
  })
})

test('with autoTickOnItemDone off, bound item reaching done updates badge without ticking the to-do', async () => {
  await withStoreDir(async (storeDir) => {
    const doneCli: OrcaCli = async (args) => {
      if (args[0] === 'bot' && args[1] === 'list') {
        return { bots: [{ id: 'b-ceo', name: 'CEO', agent: 'antigravity', paused: false }] }
      }
      if (args[0] === 'bot' && args[1] === 'item' && args[2] === 'list') {
        return {
          botId: 'b-ceo',
          botName: 'CEO',
          items: [{ uid: 'u-276', number: 276, owner: { name: 'CEO' }, title: 'Focus Todo', status: 'done', updatedAt: 30 }]
        }
      }
      return {}
    }
    const bound: Todo[] = [
      {
        id: 't1',
        text: 'Finish Focus Todo',
        done: false,
        createdAt: 1,
        botItem: { botName: 'CEO', itemNumber: 276, uid: 'u-276', status: 'in_progress', title: 'Focus Todo' }
      }
    ]
    const host = mockHost({ storage: { todos: bound as never }, settings: { autoTickOnItemDone: false } })
    const handle = createWorker(doneCli, quiet(storeDir))
    const worker = await mountWorker(handle, { host })

    await handle.look()
    const stored = host.data().storage.todos as unknown as Todo[]
    assert.equal(stored[0].done, false)
    assert.equal(stored[0].botItem?.status, 'done')
    assert.equal(stored[0].botItem?.autoTicked, undefined)
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  })
})

test('applies the panel change without wiping out a Bot Item status synced meanwhile', async () => {
  await withStoreDir(async (storeDir) => {
    const stored: Todo[] = [
      {
        id: 'a',
        ref: 'WEB-1',
        text: 'Fix it',
        done: false,
        createdAt: 1,
        botItem: { botName: 'CEO', itemNumber: 276, uid: 'u-276', status: 'planned', title: 'Focus Todo' }
      },
      { id: 'b', ref: 'WEB-2', text: 'Ship it', done: false, createdAt: 2 }
    ]
    const host = mockHost({ storage: { todos: stored as never } })
    const handle = createWorker(cli, quiet(storeDir))
    const worker = await mountWorker(handle, { host })
    const seen = stored.map((todo) => ({ ...todo }))
    // Worker syncs botItem status to in_progress.
    await handle.look()
    // Panel edits text of 'a' and removes 'b' based on older snapshot.
    const change = diffTodos(seen, [{ ...stored[0], text: 'Fix it now' }])
    assert.deepEqual(await worker.request('todos.change', change), { ok: true })
    const after = host.data().storage.todos as unknown as Todo[]
    assert.deepEqual(
      after.map((todo) => [todo.id, todo.text, todo.botItem?.status]),
      [['a', 'Fix it now', 'in_progress']]
    )
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  })
})

test('reminds of a due to-do once, and archives old done ones', async () => {
  await withStoreDir(async (storeDir) => {
    const now = Date.now()
    const day = (offset: number) => {
      const date = new Date(now + offset * 86_400_000)
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    }
    const list = [
      { id: 'due', text: 'Pay the invoice', done: false, createdAt: 1, due: day(0) },
      { id: 'old', text: 'Long finished', done: true, createdAt: 1, doneAt: now - 30 * 86_400_000 }
    ]
    const host = mockHost({ storage: { todos: list as never } })
    const handle = createWorker(cli, quiet(storeDir))
    const worker = await mountWorker(handle, { host })
    await handle.look()
    assert.deepEqual(host.callsOf('notifications.show'), [{ title: 'To-do due today', body: 'Pay the invoice' }])
    const stored = host.data().storage.todos as unknown as { id: string; archivedAt?: number }[]
    assert.equal(typeof stored.find((todo) => todo.id === 'old')?.archivedAt, 'number')
    await handle.look()
    assert.equal(host.callsOf('notifications.show').length, 1)
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  })
})

test('the settings can turn reminders and archiving off', async () => {
  await withStoreDir(async (storeDir) => {
    const now = Date.now()
    const list = [
      { id: 'due', text: 'Pay', done: false, createdAt: 1, due: '2000-01-01' },
      { id: 'old', text: 'Old', done: true, createdAt: 1, doneAt: now - 30 * 86_400_000 }
    ]
    const host = mockHost({ storage: { todos: list as never }, settings: { dueReminders: false, archiveAfterDays: 0 } })
    const handle = createWorker(cli, quiet(storeDir))
    const worker = await mountWorker(handle, { host })
    await handle.look()
    assert.deepEqual(host.callsOf('notifications.show'), [])
    assert.equal((host.data().storage.todos as unknown as { archivedAt?: number }[])[1].archivedAt, undefined)
    await worker.deactivate()
  })
})

test('migrates legacy orca.storage data into store.json on first start with zero data loss', async () => {
  await withStoreDir(async (storeDir) => {
    const legacyTodos: Todo[] = [
      { id: 't1', ref: 'WEB-1', text: 'Legacy task', done: false, createdAt: 10, project: 'web', list: 'work' }
    ]
    const legacyPrefs = {
      lists: [{ id: 'default', title: 'Focus Todo' }, { id: 'work', title: '工作' }],
      list: 'work',
      view: 'all',
      sort: 'newest'
    }
    const legacyRefs = { prefixes: { web: 'WEB' }, next: { WEB: 2 } }
    const host = mockHost({
      storage: { todos: legacyTodos as never, prefs: legacyPrefs as never, refs: legacyRefs as never }
    })
    const handle = createWorker(cli, quiet(storeDir))
    const worker = await mountWorker(handle, { host })
    await handle.look()

    const disk = await readStoreFile(storeDir)
    assert.ok(disk)
    assert.equal(disk.schemaVersion, 1)
    assert.deepEqual(disk.lists, legacyPrefs.lists)
    assert.deepEqual(disk.todos, legacyTodos)
    assert.deepEqual(disk.refs, legacyRefs)
    await worker.deactivate()
  })
})

test('uses existing store.json as source of truth on startup while preserving panel view preferences', async () => {
  await withStoreDir(async (storeDir) => {
    await updateStoreFile(storeDir, () => ({
      ...emptyStore(),
      lists: [{ id: 'default', title: 'Focus Todo' }, { id: 'ops', title: '运维' }],
      todos: [{ id: 'disk-1', ref: 'TODO-5', text: 'From store.json', done: false, createdAt: 20, list: 'ops' }],
      refs: { prefixes: {}, next: { TODO: 6 } }
    }))

    const host = mockHost({
      storage: {
        todos: [{ id: 'stale', text: 'Stale storage task', done: false, createdAt: 1 }] as never,
        prefs: {
          lists: [{ id: 'default', title: 'Focus Todo' }],
          list: 'default',
          view: 'all',
          sort: 'oldest',
          collapsedLists: ['ops']
        } as never
      }
    })
    const handle = createWorker(cli, quiet(storeDir))
    const worker = await mountWorker(handle, { host })
    await handle.look()

    const syncedTodos = host.data().storage.todos as unknown as Todo[]
    assert.deepEqual(syncedTodos.map((t) => t.id), ['disk-1'])
    const syncedPrefs = host.data().storage.prefs as unknown as {
      lists: { id: string; title: string }[]
      view: string
      sort: string
      collapsedLists: string[]
    }
    assert.deepEqual(syncedPrefs.lists.map((l) => l.id), ['default', 'ops'])
    assert.equal(syncedPrefs.view, 'all')
    assert.equal(syncedPrefs.sort, 'oldest')
    assert.deepEqual(syncedPrefs.collapsedLists, ['ops'])
    await worker.deactivate()
  })
})

test('panel edits and category deletion fallback persist to store.json without clobbering external categories', async () => {
  await withStoreDir(async (storeDir) => {
    const host = mockHost({
      storage: {
        todos: [{ id: 't1', text: 'In work', done: false, createdAt: 1, list: 'work' }] as never,
        prefs: {
          lists: [{ id: 'default', title: 'Focus Todo' }, { id: 'work', title: '工作' }],
          list: 'work',
          view: 'open'
        } as never
      }
    })
    const handle = createWorker(cli, quiet(storeDir))
    const worker = await mountWorker(handle, { host })
    await handle.look()

    // Deleting category 'work' via prefs.change moves its tasks safely back to default in store.json & storage.
    assert.deepEqual(
      await worker.request('prefs.change', { patch: { lists: [{ id: 'default', title: 'Focus Todo' }], list: 'default' } }),
      { ok: true }
    )
    const disk = await readStoreFile(storeDir)
    assert.ok(disk)
    assert.deepEqual(disk.lists.map((l) => l.id), ['default'])
    assert.equal(disk.todos[0].list, undefined)
    assert.equal((host.data().storage.todos as unknown as Todo[])[0].list, undefined)

    // Simulate external category added to store.json; view-only prefs.change must keep it.
    await updateStoreFile(storeDir, (cur) => ({
      ...(cur ?? emptyStore()),
      lists: [...(cur?.lists ?? []), { id: 'life', title: '生活' }]
    }))
    assert.deepEqual(await worker.request('prefs.change', { patch: { view: 'done' } }), { ok: true })
    const prefs = host.data().storage.prefs as unknown as { view: string; lists: { id: string }[] }
    assert.equal(prefs.view, 'done')
    assert.deepEqual(prefs.lists.map((l) => l.id), ['default', 'life'])
    await worker.deactivate()
  })
})

test('watches external store.json updates, syncs panel storage/status bar/Bot Items, and avoids self-write loops', async () => {
  await withStoreDir(async (storeDir) => {
    let botPolls = 0
    const watchCli: OrcaCli = async (args) => {
      if (args[0] === 'bot' && args[1] === 'list') {
        botPolls++
        return { bots: [{ id: 'b-ceo', name: 'CEO', agent: 'antigravity', paused: false }] }
      }
      if (args[0] === 'bot' && args[1] === 'item' && args[2] === 'list') {
        return {
          botId: 'b-ceo',
          botName: 'CEO',
          items: [
            {
              uid: 'u-280',
              number: 280,
              owner: { name: 'CEO' },
              title: 'Store & CLI',
              status: 'in_progress',
              updatedAt: 50
            }
          ]
        }
      }
      return {}
    }

    const host = mockHost({ storage: { todos: [] } })
    const handle = createWorker(watchCli, { timers: false, watch: true, watchDebounceMs: 30, storeDir })
    const worker = await mountWorker(handle, { host })
    // Wait until initial migration creates store.json
    await waitFor(() => host.callsOf('statusBar.update').length >= 1)

    // Worker's own write via todos.change must NOT trigger external-sync bot polling loop.
    const added: Todo = { id: 'p1', text: 'Panel task', done: false, createdAt: 1 }
    await worker.request('todos.change', diffTodos([], [added]))
    await new Promise((resolve) => setTimeout(resolve, 140))
    assert.equal(botPolls, 0)

    // External CLI writes a new task bound to CEO #280 into store.json.
    await updateStoreFile(storeDir, (cur) => {
      const base = cur ?? emptyStore()
      return {
        ...base,
        todos: [
          ...base.todos,
          { id: 'cli-1', text: 'CLI bound task', done: false, createdAt: 2, botItem: { botName: 'CEO', itemNumber: 280 } }
        ]
      }
    })

    await waitFor(() => {
      const list = (host.data().storage.todos as unknown as Todo[]) ?? []
      return list.some((t) => t.id === 'cli-1' && t.botItem?.status === 'in_progress')
    }, 3_000)

    // Wait a bit longer to verify bot polling settled (no infinite loop after worker wrote synced status back).
    const pollsAfterSync = botPolls
    await new Promise((resolve) => setTimeout(resolve, 160))
    assert.equal(botPolls, pollsAfterSync)
    assert.equal(pollsAfterSync, 1)
    assert.match((lastBar(host) as { text: string }).text, /2 to-dos/)
    await worker.deactivate()
  })
})

test('does not expose vault/inbox/agent-dispatch handlers, manifest has no vaultFolder, and never touches vault or skill keys', async () => {
  await withStoreDir(async (storeDir) => {
    const manifest = JSON.parse(await readFile(new URL('../orca-plugin.json', import.meta.url), 'utf8')) as {
      contributes?: { settings?: { key?: string }[] }
    }
    const settingKeys = (manifest.contributes?.settings ?? []).map((s) => s.key)
    assert.equal(settingKeys.includes('vaultFolder'), false)

    const host = mockHost({ storage: { todos } })
    const handle = createWorker(cli, quiet(storeDir))
    const worker = await mountWorker(handle, { host })
    await handle.look()
    assert.equal(host.data().storage.vault, undefined)
    assert.equal(host.data().storage.skill, undefined)
    assert.equal(host.data().storage.skillRemoved, undefined)
    for (const removed of ['vault.check', 'inbox.path', 'agents.list', 'agent.send', 'agent.launch', 'agent.open', 'handoff.text']) {
      await assert.rejects(() => worker.request(removed as never))
    }
    await worker.deactivate()
  })
})

test('bots.list returns both local and remote bots, and botChat.send creates new chat with --from todo, chat rename, temp file cleanup, before/after chatId match, and two-phase open', async () => {
  await withStoreDir(async (storeDir) => {
    const calls: string[][] = []
    let capturedBody = ''
    let capturedBodyPath = ''
    let chatListChecks = 0

    const sendCli: OrcaCli = async (args) => {
      calls.push([...args])
      if (args[0] === 'bot' && args[1] === 'list') {
        return {
          bots: [
            { id: 'b-star', name: '小星', agent: 'antigravity', paused: false },
            { id: 'b-remote', name: '副机管家', agent: 'pi', paused: false, server: { name: 'office-laptop', on: 'office-laptop' } }
          ]
        }
      }
      if (args[0] === 'bot' && args[1] === 'chats' && args[2] === '--bot') {
        chatListChecks++
        // 1st call: before send; 2nd call: immediately after (not ready yet); 3rd call: new chat appeared.
        if (chatListChecks === 1 || chatListChecks === 2) {
          return {
            bot: '小星',
            chats: [
              { id: 'c-home', title: 'Home', lastActivityAt: 100, home: true },
              { id: 'c-old', title: 'Old task', lastActivityAt: 90, home: false }
            ]
          }
        }
        return {
          bot: '小星',
          chats: [
            { id: 'c-home', title: 'Home', lastActivityAt: 100, home: true },
            { id: 'c-old', title: 'Old task', lastActivityAt: 90, home: false },
            {
              id: 'c-new-star',
              title: 'focus-todo: 排查激光振镜漂移',
              lastActivityAt: 200,
              lastAsked: '──── From: FOCUS-TODO (focus-todo) (handoff) ──── Subject: 排查激光振镜漂移',
              home: false
            }
          ]
        }
      }
      if (args[0] === 'orchestration' && args[1] === 'send') {
        const bodyIdx = args.indexOf('--body-file')
        assert.ok(bodyIdx > 0)
        capturedBodyPath = args[bodyIdx + 1]
        capturedBody = await readFile(capturedBodyPath, 'utf8')
        // Default Orca CLI returns { messageId, next } without direct chatId.
        return { messageId: 'msg-local-1', next: 'check' }
      }
      if (args[0] === 'bot' && args[1] === 'chats' && args[2] === 'open') {
        return { opened: true }
      }
      return {}
    }

    const botWorkspaces = [
      { id: 'ws-star', kind: 'folder', name: '小星', project: null, path: 'C:\\Users\\me\\.orca\\bots\\bot-4', branch: null, hostId: 'local' }
    ]
    const initialTodos: Todo[] = [
      { id: 't1', ref: 'TODO-1', text: '排查激光振镜漂移', done: false, createdAt: 10, list: 'work', tags: ['laser'] }
    ]
    const host = mockHost({
      storage: {
        todos: initialTodos as never,
        prefs: { lists: [{ id: 'default', title: 'Focus Todo' }, { id: 'work', title: '工作' }], list: 'work' } as never
      },
      results: {
        'workspace.list': { workspaces: botWorkspaces, truncated: false },
        'workspace.open': { opened: true }
      }
    })
    const worker = await mountWorker(
      createWorker(sendCli, quiet(storeDir, { chatLookupDelaysMs: [0, 5] })),
      { host }
    )
    try {
      const listed = await worker.request('bots.list', {})
      assert.ok(listed.ok)
      assert.deepEqual(listed.bots, [
        { id: 'b-star', name: '小星', agent: 'antigravity', paused: false },
        { id: 'b-remote', name: '副机管家', agent: 'pi', paused: false, server: 'office-laptop' }
      ])

      const sent = await worker.request('botChat.send', {
        todoId: 't1',
        bot: { name: '小星', id: 'b-star' },
        note: '先看下温度日志',
        openAfterSend: true
      })
      assert.ok(sent.ok)
      assert.equal(sent.opened, 'chat')
      assert.equal(sent.botChat?.botName, '小星')
      assert.equal(sent.botChat?.chatId, 'c-new-star')
      assert.equal(sent.botChat?.messageId, 'msg-local-1')

      // Verify exact CLI args: --from todo, --to bot:小星, --chat new, --type handoff, --body-file, --full.
      const sendCall = calls.find((c) => c[0] === 'orchestration' && c[1] === 'send')
      assert.ok(sendCall)
      assert.equal(sendCall[sendCall.indexOf('--from') + 1], 'todo')
      assert.equal(sendCall[sendCall.indexOf('--to') + 1], 'bot:小星')
      assert.equal(sendCall[sendCall.indexOf('--chat') + 1], 'new')
      assert.equal(sendCall[sendCall.indexOf('--type') + 1], 'handoff')
      assert.ok(sendCall.includes('--full'))
      // Auto-renamed new chat to clean subject without prefix.
      const renameCall = calls.find((c) => c[0] === 'chat' && c[1] === 'rename')
      assert.deepEqual(renameCall, ['chat', 'rename', '--session', 'c-new-star', '--name', '排查激光振镜漂移'])
      assert.equal(sent.botChat?.title, '排查激光振镜漂移')
      // Temp file was created with ONLY the note (no repeat of lifted subject, no metadata noise) and removed in finally.
      assert.equal(sendCall[sendCall.indexOf('--subject') + 1], '排查激光振镜漂移')
      assert.equal(capturedBody, '补充说明：先看下温度日志')
      assert.ok(!capturedBody.includes('排查激光振镜漂移'))
      assert.ok(!capturedBody.includes('Todo:'))
      assert.ok(!capturedBody.includes('focus-todo done'))
      assert.ok(!capturedBody.includes('分类：'))
      assert.equal(existsSync(capturedBodyPath), false)

      // Opened Bot Home workspace then two-phase bot chats open.
      assert.deepEqual(host.callsOf('workspace.open'), [{ workspaceId: 'ws-star' }])
      assert.equal(calls.filter((c) => c[0] === 'bot' && c[1] === 'chats' && c[2] === 'open' && c[3] === 'c-new-star').length, 2)

      // Unbound todo automatically wrote back both todo.bot and todo.botChat to store.json & storage.
      const disk = await readStoreFile(storeDir)
      assert.deepEqual(disk?.todos[0].bot, { name: '小星', id: 'b-star' })
      assert.equal(disk?.todos[0].botChat?.chatId, 'c-new-star')
      assert.equal(disk?.todos[0].botChat?.botName, '小星')

      // botChat.open reuses shared two-phase opener for local backlink.
      calls.length = 0
      assert.deepEqual(
        await worker.request('botChat.open', { botName: '小星', botId: 'b-star', chatId: 'c-new-star' }),
        { ok: true, target: 'chat' }
      )
      assert.equal(calls.filter((c) => c[0] === 'bot' && c[1] === 'chats' && c[2] === 'open').length, 2)
    } finally {
      await worker.deactivate()
    }
  })
})

test('botChat.send handles remote bots with --on before --to, cleans temp file on failure, and botChat.open degrades gracefully for remote links', async () => {
  await withStoreDir(async (storeDir) => {
    const calls: string[][] = []
    let failSend = false
    let lastBodyPath = ''

    const remoteCli: OrcaCli = async (args) => {
      calls.push([...args])
      if (args[0] === 'orchestration' && args[1] === 'send') {
        const bodyIdx = args.indexOf('--body-file')
        lastBodyPath = bodyIdx >= 0 ? args[bodyIdx + 1] : ''
        if (failSend) {
          throw new Error('remote peer unreachable')
        }
        return { messageId: 'msg-remote-9' }
      }
      return {}
    }

    const initialTodos: Todo[] = [
      { id: 't1', ref: 'TODO-1', text: '在副机跑安装包回归', done: false, createdAt: 10, bot: { name: 'CEO', id: 'b-ceo' } }
    ]
    const host = mockHost({ storage: { todos: initialTodos as never } })
    const worker = await mountWorker(createWorker(remoteCli, quiet(storeDir)), { host })
    try {
      // 1. Remote send succeeds: --on office-laptop comes BEFORE --to bot:副机管家, no local chats lookup/open.
      const res = await worker.request('botChat.send', {
        todoId: 't1',
        bot: { name: '副机管家', id: 'b-remote', server: 'office-laptop' },
        openAfterSend: true
      })
      assert.ok(res.ok)
      assert.equal(res.opened, 'remote')
      assert.match(res.message, /远程 Bot 副机管家.*office-laptop/)
      assert.equal(res.botChat?.server, 'office-laptop')
      assert.equal(res.botChat?.messageId, 'msg-remote-9')
      assert.equal(lastBodyPath, '')

      const sendCall = calls.find((c) => c[0] === 'orchestration' && c[1] === 'send')!
      assert.ok(sendCall.indexOf('--on') > 0)
      assert.equal(sendCall[sendCall.indexOf('--on') + 1], 'office-laptop')
      assert.ok(sendCall.indexOf('--on') < sendCall.indexOf('--to'))
      assert.equal(sendCall[sendCall.indexOf('--to') + 1], 'bot:副机管家')
      assert.equal(sendCall.includes('--body-file'), false)
      assert.equal(sendCall.includes('--body'), false)
      assert.ok(!calls.some((c) => c[0] === 'bot' && c[1] === 'chats'))

      // Because todo ALREADY had bot: CEO bound (temporary switch), todo.bot stays CEO while botChat updates to 副机管家.
      const disk = await readStoreFile(storeDir)
      assert.deepEqual(disk?.todos[0].bot, { name: 'CEO', id: 'b-ceo' })
      assert.equal(disk?.todos[0].botChat?.botName, '副机管家')
      assert.equal(disk?.todos[0].botChat?.server, 'office-laptop')

      // 2. Clicking a remote botChat backlink returns friendly target: 'remote' without throwing.
      const openRemote = await worker.request('botChat.open', {
        botName: '副机管家',
        server: 'office-laptop',
        messageId: 'msg-remote-9'
      })
      assert.ok(openRemote.ok)
      assert.equal(openRemote.target, 'remote')

      // 3. Failure with body returns { ok: false, error } and still cleans up temp body file.
      failSend = true
      const failed = await worker.request('botChat.send', {
        todoId: 't1',
        bot: { name: '副机管家', server: 'office-laptop' },
        note: '失败也要清理临时文件',
        openAfterSend: false
      })
      assert.equal(failed.ok, false)
      if (!failed.ok) {
        assert.match(failed.error, /remote peer unreachable/)
      }
      assert.ok(lastBodyPath.length > 0)
      assert.equal(existsSync(lastBodyPath), false)
    } finally {
      await worker.deactivate()
    }
  })
})

test('botChat.send rejects concurrent in-flight sends for the same todoId, allows different todoIds, and releases guard in finally', async () => {
  await withStoreDir(async (storeDir) => {
    let sendCalls = 0
    let releaseFirstSend!: (fail: boolean) => void
    let markFirstStarted!: () => void
    const firstSendStarted = new Promise<void>((resolve) => {
      markFirstStarted = resolve
    })

    const gatedCli: OrcaCli = async (args) => {
      if (args[0] === 'orchestration' && args[1] === 'send') {
        sendCalls++
        const subject = args[args.indexOf('--subject') + 1]
        if (sendCalls === 1) {
          markFirstStarted()
          const shouldFail = await new Promise<boolean>((resolve) => {
            releaseFirstSend = resolve
          })
          if (shouldFail) {
            throw new Error('simulated first send failure')
          }
        }
        return { messageId: `msg-${sendCalls}`, chat: { id: `chat-${sendCalls}`, title: `focus-todo: ${subject}` } }
      }
      return {}
    }

    const initialTodos: Todo[] = [
      { id: 't1', ref: 'TODO-1', text: 'Task one', done: false, createdAt: 10 },
      { id: 't2', ref: 'TODO-2', text: 'Task two', done: false, createdAt: 11 }
    ]
    const host = mockHost({ storage: { todos: initialTodos as never } })
    const worker = await mountWorker(createWorker(gatedCli, quiet(storeDir)), { host })
    try {
      // Start first send for t1 and wait until it is actively in flight.
      const firstPromise = worker.request('botChat.send', {
        todoId: 't1',
        bot: { name: 'CEO', id: 'b-ceo' },
        openAfterSend: false
      })
      await firstSendStarted

      // Concurrent send for the SAME todoId must be rejected immediately without invoking CLI again.
      const duplicate = await worker.request('botChat.send', {
        todoId: 't1',
        bot: { name: 'CEO', id: 'b-ceo' },
        openAfterSend: false
      })
      assert.equal(duplicate.ok, false)
      if (!duplicate.ok) {
        assert.match(duplicate.error, /正在发送|in flight|conflict/i)
      }
      assert.equal(sendCalls, 1)

      // Concurrent send for a DIFFERENT todoId is allowed.
      const other = await worker.request('botChat.send', {
        todoId: 't2',
        bot: { name: 'CEO', id: 'b-ceo' },
        openAfterSend: false
      })
      assert.equal(other.ok, true)
      assert.equal(sendCalls, 2)

      // Complete first send with failure and verify the in-flight lock is released in finally.
      releaseFirstSend(true)
      const firstResult = await firstPromise
      assert.equal(firstResult.ok, false)

      // Subsequent retry for t1 now succeeds cleanly.
      const retry = await worker.request('botChat.send', {
        todoId: 't1',
        bot: { name: 'CEO', id: 'b-ceo' },
        openAfterSend: false
      })
      assert.equal(retry.ok, true)
      assert.equal(sendCalls, 3)
    } finally {
      await worker.deactivate()
    }
  })
})

test('botChat.send leaves chatId unset instead of misbinding an old chat when pre-send bot chats fails without a strong recent match', async () => {
  await withStoreDir(async (storeDir) => {
    const calls: string[][] = []
    let chatListCalls = 0

    const flakyBeforeCli: OrcaCli = async (args) => {
      calls.push([...args])
      if (args[0] === 'bot' && args[1] === 'chats' && args[2] === '--bot') {
        chatListCalls++
        // Pre-send snapshot fails.
        if (chatListCalls === 1) {
          throw new Error('pre-send bot chats timed out')
        }
        // Post-send list only contains Home, an unrelated recent chat, and an old stale chat with the same subject.
        return {
          bot: '小星',
          chats: [
            { id: 'c-home', title: 'Home', lastActivityAt: Date.now(), home: true },
            { id: 'c-unrelated', title: 'Unrelated existing chat', lastActivityAt: Date.now(), home: false },
            { id: 'c-stale', title: 'focus-todo: 排查激光振镜漂移', lastActivityAt: Date.now() - 60_000, home: false }
          ]
        }
      }
      if (args[0] === 'orchestration' && args[1] === 'send') {
        return { messageId: 'msg-no-chat-id' }
      }
      if (args[0] === 'bot' && args[1] === 'chats' && args[2] === 'open') {
        return { opened: true }
      }
      return {}
    }

    const botWorkspaces = [
      { id: 'ws-star', kind: 'folder', name: '小星', project: null, path: 'C:\\Users\\me\\.orca\\bots\\bot-4', branch: null, hostId: 'local' }
    ]
    const initialTodos: Todo[] = [
      { id: 't1', ref: 'TODO-1', text: '排查激光振镜漂移', done: false, createdAt: 10 }
    ]
    const host = mockHost({
      storage: { todos: initialTodos as never },
      results: {
        'workspace.list': { workspaces: botWorkspaces, truncated: false },
        'workspace.open': { opened: true }
      }
    })
    const worker = await mountWorker(
      createWorker(flakyBeforeCli, quiet(storeDir, { chatLookupDelaysMs: [0] })),
      { host }
    )
    try {
      const sent = await worker.request('botChat.send', {
        todoId: 't1',
        bot: { name: '小星', id: 'b-star' },
        openAfterSend: true
      })
      assert.ok(sent.ok)
      // Must NOT misbind c-unrelated or c-stale; chatId stays unset and open degrades to Bot Home workspace.
      assert.equal(sent.botChat?.chatId, undefined)
      assert.equal(sent.botChat?.messageId, 'msg-no-chat-id')
      assert.equal(sent.opened, 'workspace')
      assert.equal(calls.some((c) => c[0] === 'bot' && c[1] === 'chats' && c[2] === 'open'), false)

      const disk = await readStoreFile(storeDir)
      assert.equal(disk?.todos[0].botChat?.chatId, undefined)
      assert.equal(disk?.todos[0].botChat?.messageId, 'msg-no-chat-id')
    } finally {
      await worker.deactivate()
    }
  })
})

test('botChat.send -> poll auto-binds local chat Bot Item, respects manual unbind suppression, and re-enables auto-bind after resend', async () => {
  await withStoreDir(async (storeDir) => {
    let sendCount = 0
    const items: Record<string, unknown>[] = []

    const autoBindCli: OrcaCli = async (args) => {
      if (args[0] === 'bot' && args[1] === 'list') {
        return { bots: [{ id: 'b-star', name: '小星', agent: 'antigravity', paused: false }] }
      }
      if (args[0] === 'bot' && args[1] === 'item' && args[2] === 'list') {
        return { botId: 'b-star', botName: '小星', items }
      }
      if (args[0] === 'bot' && args[1] === 'chats' && args[2] === '--bot') {
        return { bot: '小星', chats: [{ id: 'c-home', title: 'Home', lastActivityAt: 10, home: true }] }
      }
      if (args[0] === 'orchestration' && args[1] === 'send') {
        sendCount++
        return {
          messageId: `msg-${sendCount}`,
          chat: { id: `c-auto-${sendCount}`, title: `focus-todo: 排查激光温漂` }
        }
      }
      return {}
    }

    const host = mockHost({
      storage: {
        todos: [{ id: 't1', text: '排查激光温漂', done: false, createdAt: 10 }] as never
      }
    })
    const handle = createWorker(autoBindCli, quiet(storeDir))
    const worker = await mountWorker(handle, { host })
    try {
      // 1. Send to local bot -> writes botChat with chatId c-auto-1.
      const sent1 = await worker.request('botChat.send', {
        todoId: 't1',
        bot: { name: '小星', id: 'b-star' },
        openAfterSend: false
      })
      assert.ok(sent1.ok)
      assert.equal(sent1.botChat?.chatId, 'c-auto-1')

      // 2. Bot creates an item in c-auto-1 -> next poll auto-binds it without extra polling.
      items.push({
        uid: 'u-101',
        number: 101,
        owner: { botId: 'b-star', name: '小星' },
        title: '排查激光温漂',
        status: 'needs_you',
        question: '确认目标功率？',
        chat: { id: 'c-auto-1', title: 'focus-todo: 排查激光温漂' },
        updatedAt: 500
      })
      await handle.look()
      let disk = await readStoreFile(storeDir)
      assert.equal(disk?.todos[0].botItem?.itemNumber, 101)
      assert.equal(disk?.todos[0].botItem?.chatId, 'c-auto-1')
      assert.equal(host.callsOf('notifications.show').length, 1)

      // 3. Simulate panel manual unbind: clears botItem and sets botChat.autoBindSuppressed = true.
      const beforeUnbind = disk!.todos
      const afterUnbind: Todo[] = [
        {
          ...beforeUnbind[0],
          botItem: undefined,
          botChat: { ...beforeUnbind[0].botChat!, autoBindSuppressed: true }
        }
      ]
      delete afterUnbind[0].botItem
      assert.deepEqual(await worker.request('todos.change', diffTodos(beforeUnbind, afterUnbind)), { ok: true })

      // Next poll must NOT re-bind u-101.
      await handle.look()
      disk = await readStoreFile(storeDir)
      assert.equal(disk?.todos[0].botItem, undefined)
      assert.equal(disk?.todos[0].botChat?.autoBindSuppressed, true)

      // 4. Re-sending creates new chat c-auto-2 without autoBindSuppressed -> next poll auto-binds new item #102.
      const sent2 = await worker.request('botChat.send', {
        todoId: 't1',
        bot: { name: '小星', id: 'b-star' },
        openAfterSend: false
      })
      assert.ok(sent2.ok)
      assert.equal(sent2.botChat?.chatId, 'c-auto-2')
      assert.equal(sent2.botChat?.autoBindSuppressed, undefined)

      items.push({
        uid: 'u-102',
        number: 102,
        owner: { botId: 'b-star', name: '小星' },
        title: '二轮排查激光温漂',
        status: 'in_progress',
        chat: { id: 'c-auto-2', title: 'focus-todo: 排查激光温漂' },
        updatedAt: 600
      })
      await handle.look()
      disk = await readStoreFile(storeDir)
      assert.equal(disk?.todos[0].botItem?.itemNumber, 102)
      assert.equal(disk?.todos[0].botItem?.chatId, 'c-auto-2')
    } finally {
      await worker.deactivate()
    }
  })
})

test('botChats.list returns active local bot chats excluding closed chats and caches until refresh', async () => {
  await withStoreDir(async (storeDir) => {
    let chatListCalls = 0
    const chatsCli: OrcaCli = async (args) => {
      if (args[0] === 'bot' && args[1] === 'list') {
        return {
          bots: [
            { id: 'b-star', name: '小星', agent: 'antigravity', paused: false },
            { id: 'b-remote', name: '副机管家', agent: 'pi', paused: false, server: { name: 'office-laptop' } }
          ]
        }
      }
      if (args[0] === 'bot' && args[1] === 'chats' && args[2] === '--bot') {
        chatListCalls++
        return {
          bot: '小星',
          chats: [
            { id: 'c-closed', title: '旧关闭聊', lastActivityAt: 900, closed: true },
            { id: 'c-home', title: 'Home', lastActivityAt: 100, home: true },
            { id: 'c-active', title: '激光切割样本匹配', lastActivityAt: 500, home: false }
          ]
        }
      }
      return {}
    }

    const host = mockHost({ storage: { todos: [] } })
    const worker = await mountWorker(createWorker(chatsCli, quiet(storeDir)), { host })
    try {
      const first = await worker.request('botChats.list', {})
      assert.ok(first.ok)
      assert.deepEqual(first.bots.map((b) => b.name), ['小星'])
      assert.deepEqual(first.chats.map((c) => c.id), ['c-active', 'c-home'])
      assert.equal(chatListCalls, 1)

      // Cached hit without refresh.
      const cached = await worker.request('botChats.list', {})
      assert.ok(cached.ok)
      assert.equal(chatListCalls, 1)

      // Explicit refresh re-queries CLI.
      const refreshed = await worker.request('botChats.list', { refresh: true })
      assert.ok(refreshed.ok)
      assert.equal(chatListCalls, 2)
    } finally {
      await worker.deactivate()
    }
  })
})

test('botChat.send supports existing mode (--chat <chatId>, preserves title/autoBindSuppressed, friendly closed error) and new mode (--chat new)', async () => {
  await withStoreDir(async (storeDir) => {
    const calls: string[][] = []
    let failClosed = false
    let capturedBodyPath = ''

    const continueCli: OrcaCli = async (args) => {
      calls.push([...args])
      if (args[0] === 'orchestration' && args[1] === 'send') {
        const bodyIdx = args.indexOf('--body-file')
        capturedBodyPath = bodyIdx >= 0 ? args[bodyIdx + 1] : ''
        if (failClosed) {
          throw new Error('target chat c-bound-1 is closed')
        }
        const chatArg = args[args.indexOf('--chat') + 1]
        if (chatArg === 'new') {
          return { messageId: 'msg-fresh', chat: { id: 'c-fresh-2', title: 'focus-todo: 新对话' } }
        }
        return { messageId: 'msg-cont-1' }
      }
      if (args[0] === 'bot' && args[1] === 'chats' && args[2] === 'open') {
        return { opened: true }
      }
      if (args[0] === 'bot' && args[1] === 'chats' && args[2] === '--bot') {
        return { bot: '小星', chats: [{ id: 'c-bound-1', title: '激光切割样本匹配', lastActivityAt: 100 }] }
      }
      return {}
    }

    const botWorkspaces = [
      { id: 'ws-star', kind: 'folder', name: '小星', project: null, path: 'C:\\Users\\me\\.orca\\bots\\bot-4', branch: null, hostId: 'local' }
    ]
    const initialTodos: Todo[] = [
      {
        id: 't1',
        text: '核对激光切割样本匹配参数',
        done: false,
        createdAt: 10,
        bot: { name: '小星', id: 'b-star' },
        botChat: {
          botName: '小星',
          botId: 'b-star',
          chatId: 'c-bound-1',
          title: '激光切割样本匹配',
          sentAt: 50,
          autoBindSuppressed: true
        }
      }
    ]
    const host = mockHost({
      storage: { todos: initialTodos as never },
      results: {
        'workspace.list': { workspaces: botWorkspaces, truncated: false },
        'workspace.open': { opened: true }
      }
    })
    const worker = await mountWorker(createWorker(continueCli, quiet(storeDir)), { host })
    try {
      // 1. Continue existing chat: passes --chat c-bound-1 (NOT new), skips bot chats diff, preserves title & autoBindSuppressed, opens c-bound-1.
      const continued = await worker.request('botChat.send', {
        todoId: 't1',
        bot: { name: '小星', id: 'b-star' },
        mode: 'existing',
        targetChatId: 'c-bound-1',
        note: '补充 2mm 样本数据',
        openAfterSend: true
      })
      assert.ok(continued.ok)
      assert.equal(continued.opened, 'chat')
      assert.equal(continued.botChat?.chatId, 'c-bound-1')
      assert.equal(continued.botChat?.title, '激光切割样本匹配')
      assert.equal(continued.botChat?.autoBindSuppressed, true)
      assert.equal(continued.botChat?.messageId, 'msg-cont-1')
      assert.equal(existsSync(capturedBodyPath), false)

      const sendCall = calls.find((c) => c[0] === 'orchestration' && c[1] === 'send')!
      assert.equal(sendCall[sendCall.indexOf('--chat') + 1], 'c-bound-1')
      assert.ok(!calls.some((c) => c[0] === 'bot' && c[1] === 'chats' && c[2] === '--bot'))
      assert.equal(calls.filter((c) => c[0] === 'bot' && c[1] === 'chats' && c[2] === 'open' && c[3] === 'c-bound-1').length, 2)

      let disk = await readStoreFile(storeDir)
      assert.equal(disk?.todos[0].botChat?.chatId, 'c-bound-1')
      assert.equal(disk?.todos[0].botChat?.title, '激光切割样本匹配')
      assert.equal(disk?.todos[0].botChat?.autoBindSuppressed, true)
      assert.equal(disk?.todos[0].botChat?.messageId, 'msg-cont-1')

      // 2. Closed target chat returns friendly error suggesting 另开新聊天 and cleans temp file.
      failClosed = true
      const closedRes = await worker.request('botChat.send', {
        todoId: 't1',
        bot: { name: '小星', id: 'b-star' },
        mode: 'existing',
        targetChatId: 'c-bound-1',
        openAfterSend: false
      })
      assert.equal(closedRes.ok, false)
      if (!closedRes.ok) {
        assert.match(closedRes.error, /已关闭|不可用/)
        assert.match(closedRes.error, /另开新聊天/)
      }
      assert.equal(existsSync(capturedBodyPath), false)

      // 3. Explicit mode: 'new' sends --chat new, replaces botChat, and clears autoBindSuppressed.
      failClosed = false
      calls.length = 0
      const fresh = await worker.request('botChat.send', {
        todoId: 't1',
        bot: { name: '小星', id: 'b-star' },
        mode: 'new',
        openAfterSend: false
      })
      assert.ok(fresh.ok)
      assert.equal(fresh.botChat?.chatId, 'c-fresh-2')
      assert.equal(fresh.botChat?.autoBindSuppressed, undefined)
      const newSendCall = calls.find((c) => c[0] === 'orchestration' && c[1] === 'send')!
      assert.equal(newSendCall[newSendCall.indexOf('--chat') + 1], 'new')

      disk = await readStoreFile(storeDir)
      assert.equal(disk?.todos[0].botChat?.chatId, 'c-fresh-2')
      assert.equal(disk?.todos[0].botChat?.autoBindSuppressed, undefined)
    } finally {
      await worker.deactivate()
    }
  })
})

test('manual Bot Chat bind followed by botItems.refresh immediately auto-binds an existing Bot Item in that chat', async () => {
  await withStoreDir(async (storeDir) => {
    const manualBindCli: OrcaCli = async (args) => {
      if (args[0] === 'bot' && args[1] === 'list') {
        return { bots: [{ id: 'b-star', name: '小星', agent: 'antigravity', paused: false }] }
      }
      if (args[0] === 'bot' && args[1] === 'item' && args[2] === 'list') {
        return {
          botId: 'b-star',
          botName: '小星',
          items: [
            {
              uid: 'u-42',
              number: 42,
              owner: { botId: 'b-star', name: '小星' },
              title: '激光切割样本匹配',
              status: 'in_progress',
              chat: { id: 'c-star-2', title: '激光切割样本匹配' },
              updatedAt: 500
            }
          ]
        }
      }
      return {}
    }

    const before: Todo[] = [
      {
        id: 't1',
        text: '复核样本匹配参数',
        done: false,
        createdAt: 10,
        botChat: { botName: '小星', botId: 'b-star', chatId: 'c-old', sentAt: 10, autoBindSuppressed: true }
      }
    ]
    const host = mockHost({ storage: { todos: before as never } })
    const worker = await mountWorker(createWorker(manualBindCli, quiet(storeDir)), { host })
    try {
      // Simulate panel manual Bind Bot Chat picking c-star-2 (clears autoBindSuppressed and syncs todo.bot).
      const afterManualBind: Todo[] = [
        {
          ...before[0],
          bot: { name: '小星', id: 'b-star' },
          botChat: { botName: '小星', botId: 'b-star', chatId: 'c-star-2', title: '激光切割样本匹配', sentAt: 200 }
        }
      ]
      assert.deepEqual(await worker.request('todos.change', diffTodos(before, afterManualBind)), { ok: true })
      const refreshed = await worker.request('botItems.refresh')
      assert.equal(refreshed.ok, true)

      const disk = await readStoreFile(storeDir)
      assert.deepEqual(disk?.todos[0].bot, { name: '小星', id: 'b-star' })
      assert.equal(disk?.todos[0].botChat?.chatId, 'c-star-2')
      assert.equal(disk?.todos[0].botItem?.itemNumber, 42)
      assert.equal(disk?.todos[0].botItem?.chatId, 'c-star-2')
    } finally {
      await worker.deactivate()
    }
  })
})

test('rebinding Bot Chat from Alpha/old-chat (#1) to Beta/new-chat (#2) clears stale botItem, auto-binds #2, and ignores #1 becoming done', async () => {
  await withStoreDir(async (storeDir) => {
    let alphaStatus: 'in_progress' | 'done' = 'in_progress'
    const rebindCli: OrcaCli = async (args) => {
      if (args[0] === 'bot' && args[1] === 'list') {
        return {
          bots: [
            { id: 'b-alpha', name: 'Alpha', agent: 'antigravity', paused: false },
            { id: 'b-beta', name: 'Beta', agent: 'antigravity', paused: false }
          ]
        }
      }
      if (args[0] === 'bot' && args[1] === 'item' && args[2] === 'list') {
        const bot = args[args.indexOf('--bot') + 1]
        if (bot === 'Alpha') {
          return {
            botId: 'b-alpha',
            botName: 'Alpha',
            items: [
              {
                uid: 'u-alpha-1',
                number: 1,
                owner: { botId: 'b-alpha', name: 'Alpha' },
                title: 'Old chat item',
                status: alphaStatus,
                chat: { id: 'old-chat', title: 'Old chat' },
                updatedAt: alphaStatus === 'done' ? 900 : 500
              }
            ]
          }
        }
        if (bot === 'Beta') {
          return {
            botId: 'b-beta',
            botName: 'Beta',
            items: [
              {
                uid: 'u-beta-2',
                number: 2,
                owner: { botId: 'b-beta', name: 'Beta' },
                title: 'New chat item',
                status: 'in_progress',
                chat: { id: 'new-chat', title: 'New chat' },
                updatedAt: 600
              }
            ]
          }
        }
      }
      return {}
    }

    const before: Todo[] = [
      {
        id: 't-rebind',
        text: '迁移到 Beta 对话',
        done: false,
        createdAt: 10,
        bot: { name: 'Alpha', id: 'b-alpha' },
        botChat: { botName: 'Alpha', botId: 'b-alpha', chatId: 'old-chat', title: 'Old chat', sentAt: 10 },
        botItem: {
          botName: 'Alpha',
          botId: 'b-alpha',
          itemNumber: 1,
          uid: 'u-alpha-1',
          chatId: 'old-chat',
          status: 'in_progress',
          title: 'Old chat item'
        }
      }
    ]
    const host = mockHost({ storage: { todos: before as never } })
    const worker = await mountWorker(createWorker(rebindCli, quiet(storeDir)), { host })
    try {
      const afterRebind = bindTodoChat(
        before,
        't-rebind',
        { id: 'new-chat', botId: 'b-beta', botName: 'Beta', title: 'New chat', lastActivityAt: 600 },
        700
      )
      assert.deepEqual(await worker.request('todos.change', diffTodos(before, afterRebind)), { ok: true })
      assert.equal((await worker.request('botItems.refresh')).ok, true)

      let disk = await readStoreFile(storeDir)
      assert.deepEqual(disk?.todos[0].bot, { name: 'Beta', id: 'b-beta' })
      assert.equal(disk?.todos[0].botChat?.chatId, 'new-chat')
      assert.equal(disk?.todos[0].botItem?.botName, 'Beta')
      assert.equal(disk?.todos[0].botItem?.itemNumber, 2)
      assert.equal(disk?.todos[0].botItem?.chatId, 'new-chat')
      assert.equal(disk?.todos[0].done, false)

      // Old Alpha #1 turning done must NOT auto-tick the rebound task (Beta #2 is still in_progress).
      alphaStatus = 'done'
      assert.equal((await worker.request('botItems.refresh')).ok, true)
      disk = await readStoreFile(storeDir)
      assert.equal(disk?.todos[0].done, false)
      assert.equal(disk?.todos[0].botItem?.botName, 'Beta')
      assert.equal(disk?.todos[0].botItem?.itemNumber, 2)
    } finally {
      await worker.deactivate()
    }
  })
})

test('botChat.send existing mode checks live store.json on receipt and never resurrects unbound or overwrites rebound botChat', async () => {
  await withStoreDir(async (storeDir) => {
    const calls: string[][] = []
    let releaseSend!: () => void
    let markSendStarted!: () => void
    let sendStarted = new Promise<void>((resolve) => {
      markSendStarted = resolve
    })

    const resetGate = () => {
      sendStarted = new Promise<void>((resolve) => {
        markSendStarted = resolve
      })
    }

    const gatedContinueCli: OrcaCli = async (args) => {
      calls.push([...args])
      if (args[0] === 'orchestration' && args[1] === 'send') {
        markSendStarted()
        await new Promise<void>((resolve) => {
          releaseSend = resolve
        })
        return { messageId: 'msg-cont-live-check' }
      }
      if (args[0] === 'bot' && args[1] === 'chats' && args[2] === 'open') {
        return { opened: true }
      }
      return {}
    }

    const botWorkspaces = [
      { id: 'ws-alpha', kind: 'folder', name: 'Alpha', project: null, path: 'C:\\Users\\me\\.orca\\bots\\alpha', branch: null, hostId: 'local' }
    ]
    const initialTodos: Todo[] = [
      {
        id: 't-unbind',
        text: '续发期间解绑对话',
        done: false,
        createdAt: 10,
        bot: { name: 'Alpha', id: 'b-alpha' },
        botChat: { botName: 'Alpha', botId: 'b-alpha', chatId: 'old-chat', title: 'Old chat', sentAt: 100 }
      },
      {
        id: 't-rebind',
        text: '续发期间换绑对话',
        done: false,
        createdAt: 11,
        bot: { name: 'Alpha', id: 'b-alpha' },
        botChat: { botName: 'Alpha', botId: 'b-alpha', chatId: 'old-chat-2', title: 'Old chat 2', sentAt: 100 }
      }
    ]
    const host = mockHost({
      storage: { todos: initialTodos as never },
      results: {
        'workspace.list': { workspaces: botWorkspaces, truncated: false },
        'workspace.open': { opened: true }
      }
    })
    const handle = createWorker(gatedContinueCli, quiet(storeDir))
    const worker = await mountWorker(handle, { host })
    await handle.look()
    try {
      // Case 1: Unbind during in-flight continue send -> receipt must NOT resurrect old-chat or open it.
      const unbindSendPromise = worker.request('botChat.send', {
        todoId: 't-unbind',
        bot: { name: 'Alpha', id: 'b-alpha' },
        mode: 'existing',
        targetChatId: 'old-chat',
        openAfterSend: true
      })
      await sendStarted

      const diskBeforeUnbind = (await readStoreFile(storeDir))!.todos
      const afterUnbind = unbindTodoChat(diskBeforeUnbind, 't-unbind')
      assert.deepEqual(await worker.request('todos.change', diffTodos(diskBeforeUnbind, afterUnbind)), { ok: true })
      assert.equal((await readStoreFile(storeDir))?.todos[0].botChat, undefined)

      releaseSend()
      const unbindSendRes = await unbindSendPromise
      assert.ok(unbindSendRes.ok)
      assert.equal(unbindSendRes.botChat, undefined)
      assert.equal(unbindSendRes.opened, 'skipped')
      assert.equal(calls.some((c) => c[0] === 'bot' && c[1] === 'chats' && c[2] === 'open'), false)
      assert.equal(host.callsOf('workspace.open').length, 0)

      let disk = await readStoreFile(storeDir)
      assert.equal(disk?.todos[0].botChat, undefined)
      assert.deepEqual(disk?.todos[0].bot, { name: 'Alpha', id: 'b-alpha' })

      // Case 2: Rebind to Beta/new-chat during in-flight continue send -> receipt must NOT overwrite botChat or bot, or open old-chat-2.
      calls.length = 0
      resetGate()
      const rebindSendPromise = worker.request('botChat.send', {
        todoId: 't-rebind',
        bot: { name: 'Alpha', id: 'b-alpha' },
        mode: 'existing',
        targetChatId: 'old-chat-2',
        openAfterSend: true
      })
      await sendStarted

      const diskBeforeRebind = (await readStoreFile(storeDir))!.todos
      const afterRebind = bindTodoChat(
        diskBeforeRebind,
        't-rebind',
        { id: 'new-chat', botId: 'b-beta', botName: 'Beta', title: 'New chat', lastActivityAt: 500 },
        500
      )
      assert.deepEqual(await worker.request('todos.change', diffTodos(diskBeforeRebind, afterRebind)), { ok: true })

      releaseSend()
      const rebindSendRes = await rebindSendPromise
      assert.ok(rebindSendRes.ok)
      assert.equal(rebindSendRes.botChat?.botName, 'Beta')
      assert.equal(rebindSendRes.botChat?.chatId, 'new-chat')
      assert.equal(rebindSendRes.opened, 'skipped')
      assert.equal(calls.some((c) => c[0] === 'bot' && c[1] === 'chats' && c[2] === 'open'), false)
      assert.equal(host.callsOf('workspace.open').length, 0)

      disk = await readStoreFile(storeDir)
      assert.deepEqual(disk?.todos[1].bot, { name: 'Beta', id: 'b-beta' })
      assert.equal(disk?.todos[1].botChat?.botName, 'Beta')
      assert.equal(disk?.todos[1].botChat?.chatId, 'new-chat')
      assert.equal(disk?.todos[1].botChat?.title, 'New chat')
    } finally {
      await worker.deactivate()
    }
  })
})

test('botChat.send strips chat: prefix on chat rename, passes --environment for remote bots, degrades gracefully when rename fails, and never renames in existing mode', async () => {
  await withStoreDir(async (storeDir) => {
    const calls: string[][] = []
    let failRename = false
    let nextSendResult: unknown = {
      messageId: 'm-1',
      chat: { id: 'chat:550e8400-e29b-41d4-a716-446655440000', title: 'todo: 排查激光温漂' }
    }

    const renameCli: OrcaCli = async (args) => {
      calls.push([...args])
      if (args[0] === 'orchestration' && args[1] === 'send') {
        return nextSendResult
      }
      if (args[0] === 'chat' && args[1] === 'rename') {
        if (failRename) {
          throw new Error('unsupported chat rename')
        }
        return { applied: true }
      }
      if (args[0] === 'bot' && args[1] === 'chats' && args[2] === '--bot') {
        return { bot: '小星', chats: [] }
      }
      return {}
    }

    const initialTodos: Todo[] = [
      { id: 't-local', text: '排查激光温漂', done: false, createdAt: 10 },
      { id: 't-remote', text: '副机回归测试', done: false, createdAt: 11 },
      {
        id: 't-existing',
        text: '补充样本说明',
        done: false,
        createdAt: 12,
        bot: { name: '小星', id: 'b-star' },
        botChat: {
          botName: '小星',
          botId: 'b-star',
          chatId: 'chat:existing-uuid-999',
          title: 'focus-todo: 原对话标题',
          sentAt: 100
        }
      }
    ]
    const host = mockHost({ storage: { todos: initialTodos as never } })
    const worker = await mountWorker(createWorker(renameCli, quiet(storeDir)), { host })
    try {
      // 1. Local new chat with `chat:` prefix strips prefix for `--session` and sets clean subject.
      const resLocal = await worker.request('botChat.send', {
        todoId: 't-local',
        bot: { name: '小星', id: 'b-star' },
        mode: 'new',
        openAfterSend: false
      })
      assert.ok(resLocal.ok)
      assert.equal(resLocal.botChat?.chatId, 'chat:550e8400-e29b-41d4-a716-446655440000')
      assert.equal(resLocal.botChat?.title, '排查激光温漂')
      const localRename = calls.find((c) => c[0] === 'chat' && c[1] === 'rename')
      assert.deepEqual(localRename, [
        'chat',
        'rename',
        '--session',
        '550e8400-e29b-41d4-a716-446655440000',
        '--name',
        '排查激光温漂'
      ])

      // 2. Remote new chat with direct chatId passes `--environment <server>` before `--session`.
      calls.length = 0
      nextSendResult = {
        messageId: 'm-2',
        chat: { id: 'chat:remote-uuid-42', title: 'todo: 副机回归测试' }
      }
      const resRemote = await worker.request('botChat.send', {
        todoId: 't-remote',
        bot: { name: '副机管家', id: 'b-remote', server: 'office-laptop' },
        mode: 'new',
        openAfterSend: false
      })
      assert.ok(resRemote.ok)
      assert.equal(resRemote.botChat?.title, '副机回归测试')
      const remoteRename = calls.find((c) => c[0] === 'chat' && c[1] === 'rename')
      assert.deepEqual(remoteRename, [
        'chat',
        'rename',
        '--environment',
        'office-laptop',
        '--session',
        'remote-uuid-42',
        '--name',
        '副机回归测试'
      ])

      // 3. Rename failure degrades gracefully: send still succeeds, backlink saved with stripped clean title.
      calls.length = 0
      failRename = true
      nextSendResult = {
        messageId: 'm-3',
        chat: { id: 'chat:degraded-uuid-7', title: 'todo: 排查激光温漂' }
      }
      const resDegraded = await worker.request('botChat.send', {
        todoId: 't-local',
        bot: { name: '小星', id: 'b-star' },
        mode: 'new',
        openAfterSend: false
      })
      assert.ok(resDegraded.ok)
      assert.equal(resDegraded.botChat?.chatId, 'chat:degraded-uuid-7')
      assert.equal(resDegraded.botChat?.title, '排查激光温漂')
      assert.equal(calls.filter((c) => c[0] === 'chat' && c[1] === 'rename').length, 1)

      // 4. Existing mode NEVER calls `chat rename` and cleans legacy prefix on saved title.
      calls.length = 0
      failRename = false
      nextSendResult = { messageId: 'm-4' }
      const resExisting = await worker.request('botChat.send', {
        todoId: 't-existing',
        bot: { name: '小星', id: 'b-star' },
        mode: 'existing',
        targetChatId: 'chat:existing-uuid-999',
        openAfterSend: false
      })
      assert.ok(resExisting.ok)
      assert.equal(calls.some((c) => c[0] === 'chat' && c[1] === 'rename'), false)
      assert.equal(resExisting.botChat?.title, '原对话标题')
    } finally {
      await worker.deactivate()
    }
  })
})

test('botChat.send deduplicates payload across local new, local existing, and remote bot paths', async () => {
  await withStoreDir(async (storeDir) => {
    const reproShort = '排查一下为什么每次在侧边栏发给小星时，我输入的一整段待办文字都会在对方聊天消息里重复出现两遍'
    const longTask =
      '排查现场产线激光切割机在连续运行超过四小时后出现振镜零点漂移导致切缝偏移超过允许公差的问题，并输出完整温漂分析报告与补偿建议清单'
    const expectedLongTitle = `${longTask.slice(0, 57)}...`
    const multiTask = '# 核对 `laser_sync` 参数\n- [ ] 检查振镜零点\n- [ ] 记录温漂曲线'

    const calls: string[][] = []
    const capturedBodies: Array<string | undefined> = []
    const capturedPaths: Array<string | undefined> = []
    let chatsQueryCount = 0

    const dedupCli: OrcaCli = async (args) => {
      calls.push([...args])
      if (args[0] === 'bot' && args[1] === 'chats' && args[2] === '--bot') {
        chatsQueryCount++
        // Used by the local new long-task test (before -> after with two concurrent generic 待办任务 chats).
        if (chatsQueryCount === 1) {
          return { bot: '小星', chats: [{ id: 'c-home', title: 'Home', lastActivityAt: 100, home: true }] }
        }
        return {
          bot: '小星',
          chats: [
            { id: 'c-home', title: 'Home', lastActivityAt: 100, home: true },
            {
              id: 'c-concurrent-other',
              title: 'todo: 待办任务',
              lastActivityAt: 999,
              lastAsked: 'Subject: 待办任务\n\n另一条并发长任务的无关描述内容',
              home: false
            },
            {
              id: 'c-long-target',
              title: 'todo: 待办任务',
              lastActivityAt: 500,
              lastAsked: `Subject: 待办任务\n\n${longTask}`,
              home: false
            }
          ]
        }
      }
      if (args[0] === 'orchestration' && args[1] === 'send') {
        const bodyIdx = args.indexOf('--body-file')
        if (bodyIdx >= 0) {
          const p = args[bodyIdx + 1]
          capturedPaths.push(p)
          capturedBodies.push(await readFile(p, 'utf8'))
        } else {
          capturedPaths.push(undefined)
          capturedBodies.push(undefined)
        }
        const to = args[args.indexOf('--to') + 1]
        const chatArg = args[args.indexOf('--chat') + 1]
        const subject = args[args.indexOf('--subject') + 1]
        if (to === 'bot:副机管家' && subject === '待办任务') {
          return { messageId: 'm-remote-long', chat: { id: 'chat:remote-long-1', title: 'todo: 待办任务' } }
        }
        if (chatArg === 'new' && subject === '待办任务') {
          // Local long task omits direct chatId to exercise matchNewBotChat + bodyNeedle.
          return { messageId: 'm-local-long' }
        }
        if (chatArg === 'new') {
          return { messageId: 'm-new', chat: { id: `c-direct-${calls.length}`, title: `todo: ${subject}` } }
        }
        return { messageId: 'm-existing' }
      }
      if (args[0] === 'chat' && args[1] === 'rename') {
        return { applied: true }
      }
      return {}
    }

    const initialTodos: Todo[] = [
      { id: 't-short', text: reproShort, done: false, createdAt: 1 },
      { id: 't-long', text: longTask, done: false, createdAt: 2 },
      { id: 't-multi', text: multiTask, done: false, createdAt: 3 },
      {
        id: 't-exist-short',
        text: reproShort,
        done: false,
        createdAt: 4,
        bot: { name: '小星', id: 'b-star' },
        botChat: { botName: '小星', botId: 'b-star', chatId: 'c-bound', title: '原对话标题', sentAt: 10 }
      },
      {
        id: 't-exist-long',
        text: longTask,
        done: false,
        createdAt: 5,
        bot: { name: '小星', id: 'b-star' },
        botChat: { botName: '小星', botId: 'b-star', chatId: 'c-bound', title: '原对话标题', sentAt: 10 }
      }
    ]
    const host = mockHost({ storage: { todos: initialTodos as never } })
    const worker = await mountWorker(
      createWorker(dedupCli, quiet(storeDir, { chatLookupDelaysMs: [0] })),
      { host }
    )
    try {
      // 1. Local new + short single-line without note: omits --body-file and --body, no temp file written.
      const r1 = await worker.request('botChat.send', {
        todoId: 't-short',
        bot: { name: '小星', id: 'b-star' },
        mode: 'new',
        openAfterSend: false
      })
      assert.ok(r1.ok)
      const send1 = calls.find((c) => c[0] === 'orchestration' && c[1] === 'send')!
      assert.equal(send1[send1.indexOf('--subject') + 1], reproShort)
      assert.equal(send1.includes('--body-file'), false)
      assert.equal(send1.includes('--body'), false)
      assert.equal(capturedPaths.at(-1), undefined)
      assert.equal(capturedBodies.at(-1), undefined)

      // 2. Local new + >60-char task: --subject 待办任务, full body in temp file (cleaned up),
      //    matches concurrent chat via bodyNeedle, and renames chat to titleOf(todo) (decoupled from subject).
      calls.length = 0
      chatsQueryCount = 0
      const r2 = await worker.request('botChat.send', {
        todoId: 't-long',
        bot: { name: '小星', id: 'b-star' },
        mode: 'new',
        openAfterSend: false
      })
      assert.ok(r2.ok)
      assert.equal(r2.botChat?.chatId, 'c-long-target')
      assert.equal(r2.botChat?.title, expectedLongTitle)
      const send2 = calls.find((c) => c[0] === 'orchestration' && c[1] === 'send')!
      assert.equal(send2[send2.indexOf('--subject') + 1], '待办任务')
      assert.equal(capturedBodies.at(-1), longTask)
      assert.equal(existsSync(capturedPaths.at(-1)!), false)
      assert.deepEqual(
        calls.find((c) => c[0] === 'chat' && c[1] === 'rename'),
        ['chat', 'rename', '--session', 'c-long-target', '--name', expectedLongTitle]
      )

      // 3. Local new + multi-line heading with note: subject strips `# ` (keeps backticks/underscores), body has only remaining lines + note.
      calls.length = 0
      const r3 = await worker.request('botChat.send', {
        todoId: 't-multi',
        bot: { name: '小星', id: 'b-star' },
        note: '先看第一项',
        mode: 'new',
        openAfterSend: false
      })
      assert.ok(r3.ok)
      const send3 = calls.find((c) => c[0] === 'orchestration' && c[1] === 'send')!
      assert.equal(send3[send3.indexOf('--subject') + 1], '核对 `laser_sync` 参数')
      assert.equal(capturedBodies.at(-1), '- [ ] 检查振镜零点\n- [ ] 记录温漂曲线\n\n补充说明：先看第一项')
      assert.equal(existsSync(capturedPaths.at(-1)!), false)

      // 4. Local existing + short no-note: omits --body-file/--body, never calls chat rename.
      calls.length = 0
      const r4 = await worker.request('botChat.send', {
        todoId: 't-exist-short',
        bot: { name: '小星', id: 'b-star' },
        mode: 'existing',
        targetChatId: 'c-bound',
        openAfterSend: false
      })
      assert.ok(r4.ok)
      const send4 = calls.find((c) => c[0] === 'orchestration' && c[1] === 'send')!
      assert.equal(send4[send4.indexOf('--chat') + 1], 'c-bound')
      assert.equal(send4[send4.indexOf('--subject') + 1], reproShort)
      assert.equal(send4.includes('--body-file'), false)
      assert.equal(send4.includes('--body'), false)
      assert.equal(calls.some((c) => c[0] === 'chat' && c[1] === 'rename'), false)

      // 5. Local existing + >60-char with note: --subject 续发待办, full body + note, never calls chat rename.
      calls.length = 0
      const r5 = await worker.request('botChat.send', {
        todoId: 't-exist-long',
        bot: { name: '小星', id: 'b-star' },
        mode: 'existing',
        targetChatId: 'c-bound',
        note: '附现场日志',
        openAfterSend: false
      })
      assert.ok(r5.ok)
      const send5 = calls.find((c) => c[0] === 'orchestration' && c[1] === 'send')!
      assert.equal(send5[send5.indexOf('--chat') + 1], 'c-bound')
      assert.equal(send5[send5.indexOf('--subject') + 1], '续发待办')
      assert.equal(capturedBodies.at(-1), `${longTask}\n\n补充说明：附现场日志`)
      assert.equal(existsSync(capturedPaths.at(-1)!), false)
      assert.equal(calls.some((c) => c[0] === 'chat' && c[1] === 'rename'), false)

      // 6. Remote bot + >60-char with direct chatId: --on before --to, --subject 待办任务, renames remote chat to titleOf(todo).
      calls.length = 0
      const r6 = await worker.request('botChat.send', {
        todoId: 't-long',
        bot: { name: '副机管家', id: 'b-remote', server: 'office-laptop' },
        mode: 'new',
        openAfterSend: false
      })
      assert.ok(r6.ok)
      assert.equal(r6.opened, 'remote')
      assert.equal(r6.botChat?.title, expectedLongTitle)
      const send6 = calls.find((c) => c[0] === 'orchestration' && c[1] === 'send')!
      assert.ok(send6.indexOf('--on') > 0 && send6.indexOf('--on') < send6.indexOf('--to'))
      assert.equal(send6[send6.indexOf('--subject') + 1], '待办任务')
      assert.equal(capturedBodies.at(-1), longTask)
      assert.equal(existsSync(capturedPaths.at(-1)!), false)
      assert.deepEqual(
        calls.find((c) => c[0] === 'chat' && c[1] === 'rename'),
        ['chat', 'rename', '--environment', 'office-laptop', '--session', 'remote-long-1', '--name', expectedLongTitle]
      )
    } finally {
      await worker.deactivate()
    }
  })
})

test('botChat.send refuses ambiguous or pre-send generic matches without renaming unrelated chats, and matches literal 待办任务 by title', async () => {
  await withStoreDir(async (storeDir) => {
    const sharedPrefix40 = '【产线温漂排查模板-2026Q4-标准流程】请核对以下设备参数并输出完整分析报告：'
    const taskTemplateA = `${sharedPrefix40}设备 A 振镜零点偏移 +0.12mm，请输出温漂补偿曲线`
    let scenario: 'ambiguous' | 'pre-send-stale' | 'literal-subject' = 'ambiguous'
    let chatListCall = 0
    const calls: string[][] = []

    const guardCli: OrcaCli = async (args) => {
      calls.push([...args])
      if (args[0] === 'bot' && args[1] === 'chats' && args[2] === '--bot') {
        chatListCall++
        if (scenario === 'pre-send-stale') {
          if (chatListCall === 1) {
            throw new Error('pre-send bot chats timed out')
          }
          return {
            bot: '小星',
            chats: [
              {
                id: 'c-stale-200ms',
                title: 'todo: 待办任务',
                lastActivityAt: Date.now() - 200,
                lastAsked: `Subject: 待办任务\n\n${taskTemplateA}`,
                home: false
              }
            ]
          }
        }
        if (chatListCall === 1) {
          return { bot: '小星', chats: [{ id: 'c-home', title: 'Home', lastActivityAt: 100, home: true }] }
        }
        if (scenario === 'ambiguous') {
          return {
            bot: '小星',
            chats: [
              { id: 'c-home', title: 'Home', lastActivityAt: 100, home: true },
              {
                id: 'c-ambig-1',
                title: 'todo: 待办任务',
                lastActivityAt: Date.now() + 100,
                lastAsked: `──── From: todo (handoff) ──── Subject: 待办任务\n\n${taskTemplateA}`,
                home: false
              },
              {
                id: 'c-ambig-2',
                title: 'todo: 待办任务',
                lastActivityAt: Date.now() + 200,
                lastAsked: `──── From: todo (handoff) ──── Subject: 待办任务\n\n${taskTemplateA}`,
                home: false
              }
            ]
          }
        }
        return {
          bot: '小星',
          chats: [
            { id: 'c-home', title: 'Home', lastActivityAt: 100, home: true },
            {
              id: 'c-unrelated-newer',
              title: '日常沟通',
              lastActivityAt: Date.now() + 200,
              lastAsked: '请帮我整理一下待办任务',
              home: false
            },
            {
              id: 'c-literal-match',
              title: 'todo: 待办任务',
              lastActivityAt: Date.now() + 100,
              home: false
            }
          ]
        }
      }
      if (args[0] === 'orchestration' && args[1] === 'send') {
        return { messageId: `msg-${scenario}` }
      }
      if (args[0] === 'chat' && args[1] === 'rename') {
        return { applied: true }
      }
      return {}
    }

    const initialTodos: Todo[] = [
      { id: 't-ambig', text: taskTemplateA, done: false, createdAt: 1 },
      { id: 't-stale', text: taskTemplateA, done: false, createdAt: 2 },
      { id: 't-literal', text: '待办任务', done: false, createdAt: 3 }
    ]
    const host = mockHost({ storage: { todos: initialTodos as never } })
    const worker = await mountWorker(
      createWorker(guardCli, quiet(storeDir, { chatLookupDelaysMs: [0] })),
      { host }
    )
    try {
      // 1. Ambiguous concurrent generic candidates -> leaves chatId unset and NEVER calls chat rename.
      scenario = 'ambiguous'
      chatListCall = 0
      calls.length = 0
      const rAmbig = await worker.request('botChat.send', {
        todoId: 't-ambig',
        bot: { name: '小星', id: 'b-star' },
        mode: 'new',
        openAfterSend: false
      })
      assert.ok(rAmbig.ok)
      assert.equal(rAmbig.botChat?.chatId, undefined)
      assert.equal(calls.some((c) => c[0] === 'chat' && c[1] === 'rename'), false)

      // 2. Missing beforeIds + generic candidate active 200ms before send -> leaves chatId unset and NEVER renames.
      scenario = 'pre-send-stale'
      chatListCall = 0
      calls.length = 0
      const rStale = await worker.request('botChat.send', {
        todoId: 't-stale',
        bot: { name: '小星', id: 'b-star' },
        mode: 'new',
        openAfterSend: false
      })
      assert.ok(rStale.ok)
      assert.equal(rStale.botChat?.chatId, undefined)
      assert.equal(calls.some((c) => c[0] === 'chat' && c[1] === 'rename'), false)

      // 3. Literal "待办任务" (lifted, isGenericSubject: false) -> binds exact title match instead of newer unrelated chat.
      scenario = 'literal-subject'
      chatListCall = 0
      calls.length = 0
      const rLiteral = await worker.request('botChat.send', {
        todoId: 't-literal',
        bot: { name: '小星', id: 'b-star' },
        mode: 'new',
        openAfterSend: false
      })
      assert.ok(rLiteral.ok)
      assert.equal(rLiteral.botChat?.chatId, 'c-literal-match')
      assert.deepEqual(
        calls.find((c) => c[0] === 'chat' && c[1] === 'rename'),
        ['chat', 'rename', '--session', 'c-literal-match', '--name', '待办任务']
      )
    } finally {
      await worker.deactivate()
    }
  })
})

test('botChat.send refuses truncated-prefix-only generic chats on early poll, waits for full target match, and leaves unbound on timeout', async () => {
  await withStoreDir(async (storeDir) => {
    const sharedPrefix40 = '【产线温漂排查模板-2026Q4-标准流程】请核对以下设备参数并输出完整分析报告：'
    const taskDeviceA = `${sharedPrefix40}设备 A 振镜零点偏移 +0.12mm，请输出温漂补偿曲线`
    const expectedTitleA = `${taskDeviceA.slice(0, 57)}...`
    let mode: 'appear-on-second-poll' | 'never-appears' = 'appear-on-second-poll'
    let chatListCall = 0
    const calls: string[][] = []

    const pollCli: OrcaCli = async (args) => {
      calls.push([...args])
      if (args[0] === 'bot' && args[1] === 'chats' && args[2] === '--bot') {
        chatListCall++
        if (chatListCall === 1) {
          // Pre-send snapshot.
          return { bot: '小星', chats: [{ id: 'c-home', title: 'Home', lastActivityAt: 100, home: true }] }
        }
        const unrelatedTruncated = {
          id: 'c-unrelated-B',
          title: 'todo: 待办任务',
          lastActivityAt: Date.now() + 50,
          lastAsked: `──── From: todo (handoff) ──── Subject: 待办任务\n\n${sharedPrefix40}…`,
          home: false
        }
        if (chatListCall === 2 || mode === 'never-appears') {
          // First post-send poll (or all polls in timeout mode): only truncated unrelated chat B is listed.
          return {
            bot: '小星',
            chats: [{ id: 'c-home', title: 'Home', lastActivityAt: 100, home: true }, unrelatedTruncated]
          }
        }
        // Second post-send poll: target chat A arrives with full body evidence.
        return {
          bot: '小星',
          chats: [
            { id: 'c-home', title: 'Home', lastActivityAt: 100, home: true },
            unrelatedTruncated,
            {
              id: 'c-target-A',
              title: 'todo: 待办任务',
              lastActivityAt: Date.now() + 100,
              lastAsked: `──── From: todo (handoff) ──── Subject: 待办任务\n\n${taskDeviceA}`,
              home: false
            }
          ]
        }
      }
      if (args[0] === 'orchestration' && args[1] === 'send') {
        return { messageId: `msg-${mode}` }
      }
      if (args[0] === 'chat' && args[1] === 'rename') {
        return { applied: true }
      }
      return {}
    }

    const initialTodos: Todo[] = [{ id: 't-device-a', text: taskDeviceA, done: false, createdAt: 1 }]
    const host = mockHost({ storage: { todos: initialTodos as never } })
    const worker = await mountWorker(
      createWorker(pollCli, quiet(storeDir, { chatLookupDelaysMs: [0, 5] })),
      { host }
    )
    try {
      // 1. Poll 1 sees only truncated c-unrelated-B -> skips it; Poll 2 sees full c-target-A -> binds & renames A only.
      mode = 'appear-on-second-poll'
      chatListCall = 0
      calls.length = 0
      const resFound = await worker.request('botChat.send', {
        todoId: 't-device-a',
        bot: { name: '小星', id: 'b-star' },
        mode: 'new',
        openAfterSend: false
      })
      assert.ok(resFound.ok)
      assert.equal(resFound.botChat?.chatId, 'c-target-A')
      assert.equal(resFound.botChat?.title, expectedTitleA)
      assert.deepEqual(
        calls.filter((c) => c[0] === 'chat' && c[1] === 'rename'),
        [['chat', 'rename', '--session', 'c-target-A', '--name', expectedTitleA]]
      )

      // 2. All polls see only truncated c-unrelated-B -> leaves chatId unset and NEVER renames c-unrelated-B.
      mode = 'never-appears'
      chatListCall = 0
      calls.length = 0
      const resTimeout = await worker.request('botChat.send', {
        todoId: 't-device-a',
        bot: { name: '小星', id: 'b-star' },
        mode: 'new',
        openAfterSend: false
      })
      assert.ok(resTimeout.ok)
      assert.equal(resTimeout.botChat?.chatId, undefined)
      assert.equal(calls.some((c) => c[0] === 'chat' && c[1] === 'rename'), false)
    } finally {
      await worker.deactivate()
    }
  })
})

test('botChat.send refuses binding and renaming generic-other when literal 待办任务 ties with an untitled exact-header session', async () => {
  await withStoreDir(async (storeDir) => {
    const calls: string[][] = []
    let chatListCall = 0

    const raceCli: OrcaCli = async (args) => {
      calls.push([...args])
      if (args[0] === 'bot' && args[1] === 'chats' && args[2] === '--bot') {
        chatListCall++
        if (chatListCall === 1) {
          return { bot: '小星', chats: [{ id: 'c-home', title: 'Home', lastActivityAt: 100, home: true }] }
        }
        return {
          bot: '小星',
          chats: [
            { id: 'c-home', title: 'Home', lastActivityAt: 100, home: true },
            {
              id: 'c-literal-untitled',
              title: 'New session',
              lastActivityAt: Date.now() + 50,
              lastAsked: '──── From: TODO (todo) (handoff) ──── Subject: 待办任务',
              home: false
            },
            {
              id: 'generic-other',
              title: 'todo: 待办任务',
              lastActivityAt: Date.now() + 100,
              lastAsked: '──── From: TODO (todo) (handoff) ──── Subject: 待办任务 另一条超长退化待办正文',
              home: false
            }
          ]
        }
      }
      if (args[0] === 'orchestration' && args[1] === 'send') {
        return { messageId: 'msg-literal-race' }
      }
      if (args[0] === 'chat' && args[1] === 'rename') {
        return { applied: true }
      }
      return {}
    }

    const initialTodos: Todo[] = [{ id: 't-literal-race', text: '待办任务', done: false, createdAt: 1 }]
    const host = mockHost({ storage: { todos: initialTodos as never } })
    const worker = await mountWorker(
      createWorker(raceCli, quiet(storeDir, { chatLookupDelaysMs: [0] })),
      { host }
    )
    try {
      const res = await worker.request('botChat.send', {
        todoId: 't-literal-race',
        bot: { name: '小星', id: 'b-star' },
        mode: 'new',
        openAfterSend: false
      })
      assert.ok(res.ok)
      assert.equal(res.botChat?.chatId, undefined)
      assert.equal(calls.some((c) => c[0] === 'chat' && c[1] === 'rename'), false)
      const disk = await readStoreFile(storeDir)
      assert.equal(disk?.todos[0].botChat?.chatId, undefined)
    } finally {
      await worker.deactivate()
    }
  })
})
