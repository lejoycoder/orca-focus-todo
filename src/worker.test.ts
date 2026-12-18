// Runs src/worker.ts's activate(orca) with the orca object Orca passes, over a mock host.
import { atom, Button, h, update } from 'orca'
import { assert, mockHost, mount, mountWorker, test } from 'orca/testing'
import { diffTodos } from './core/listChange.ts'
import type { Todo } from './core/types.ts'
import { createWorker, groupProjects } from './worker.ts'
import type { OrcaCli } from './worker/cli.ts'
import type { VaultDisk } from './worker/vault.ts'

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

const quiet = { timers: false }
const main = createWorker(cli, quiet)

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
  const host = mockHost({ storage: { todos } })
  const worker = await mountWorker(main, { host })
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
  await worker.deactivate()
})

test('the command summarises open tasks', async () => {
  const worker = await mountWorker(main, { host: mockHost({ storage: { todos } }) })
  assert.equal(await worker.command('focus-todo.summary'), '- [Urgent] Write docs')
  await worker.deactivate()
})

test('lists and opens local Orca projects without remote paired-server calls', async () => {
  cliCalls = []
  const host = mockHost({
    results: {
      'workspace.list': { workspaces, truncated: false },
      'workspace.open': { opened: true }
    }
  })
  const worker = await mountWorker(main, { host })
  const listed = await worker.request('projects.list')
  assert.ok(listed.ok)
  assert.deepEqual(listed.projects.map((p) => p.name), ['notes', 'web'])
  assert.deepEqual(await worker.request('workspace.open', { workspaceId: 'w1' }), { ok: true })
  assert.deepEqual(host.callsOf('workspace.open'), [{ workspaceId: 'w1' }])
  assert.deepEqual(cliCalls, [])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('the quick-add command opens the Focus Todo panel and tells it to show the form', async () => {
  cliCalls = []
  const listing: OrcaCli = async (args) => {
    cliCalls.push([...args])
    return args[1] === 'list'
      ? { plugins: [{ pluginKey: 'local.orca-focus-todo', isDev: true }, { pluginKey: 'csavur.simple-todo' }] }
      : {}
  }
  const worker = await mountWorker(createWorker(listing, quiet), { host: mockHost() })
  assert.deepEqual(await worker.request('compose.take'), { pending: false })
  assert.equal(await worker.command('focus-todo.quickAdd'), '')
  assert.deepEqual(worker.posts, [{ event: 'compose', payload: {} }])
  assert.deepEqual(cliCalls.at(-1), ['plugin', 'open', 'local.orca-focus-todo', '--panel=focus-todo'])
  assert.deepEqual(await worker.request('compose.take'), { pending: true })
  assert.deepEqual(await worker.request('compose.take'), { pending: false })
  await worker.deactivate()
})

test('focus-todo.toggle collapses the right sidebar when visible and opens the panel without composing when hidden', async () => {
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
  const worker = await mountWorker(createWorker(toggleCli, quiet), { host })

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

test('toggle and quickAdd recover from no_workspace using fallbackWorkspace, last focused workspace, or bot home', async () => {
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
  const worker1 = await mountWorker(createWorker(retryCli, quiet), { host: host1 })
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
  const worker2 = await mountWorker(createWorker(retryCli, quiet), { host: host2 })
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
  const worker3 = await mountWorker(createWorker(alwaysNoWorkspace, quiet), { host: host3 })
  const message = await worker3.command('focus-todo.toggle')
  assert.equal(typeof message, 'string')
  assert.match(message as string, /workspace/i)
  await worker3.deactivate()
})

test('botItems.open jumps directly via chatId, resolves missing chatId via cache or item show, and falls back to Bot Home workspace', async () => {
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
  const worker = await mountWorker(createWorker(jumpCli, quiet), { host })

  // 1. Direct chatId passed -> opens chat immediately without item show.
  assert.deepEqual(
    await worker.request('botItems.open', { botName: 'CEO', itemNumber: 276, chatId: 'chat-direct' }),
    { ok: true, target: 'chat' }
  )
  assert.deepEqual(calls.at(-1), ['bot', 'chats', 'open', 'chat-direct', '--bot', 'CEO', '--focus'])

  // 2. Missing chatId, uncached -> calls item show, backfills chatId/botId onto bound todo, then opens chat.
  calls.length = 0
  assert.deepEqual(
    await worker.request('botItems.open', { botName: 'CEO', itemNumber: 276, uid: 'u-276' }),
    { ok: true, target: 'chat' }
  )
  assert.deepEqual(calls[0], ['bot', 'item', 'show', 'u-276'])
  assert.deepEqual(calls[1], ['bot', 'chats', 'open', 'chat-276', '--bot', 'CEO', '--focus'])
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
  assert.deepEqual(calls, [['bot', 'chats', 'open', 'chat-cached', '--bot', 'CEO', '--focus']])

  // 4. When chats open fails, falls back to opening the Bot's Home folder workspace.
  failChatOpen = true
  assert.deepEqual(
    await worker.request('botItems.open', { botName: 'CEO', itemNumber: 276, chatId: 'chat-gone' }),
    { ok: true, target: 'workspace' }
  )
  assert.deepEqual(host.callsOf('workspace.open'), [{ workspaceId: 'ws-ceo' }])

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

test('polls local Bot Items, notifies once on needs_you, updates status bar, and auto-ticks on done', async () => {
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
  const handle = createWorker(pollingCli, quiet)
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

test('with autoTickOnItemDone off, bound item reaching done updates badge without ticking the to-do', async () => {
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
  const handle = createWorker(doneCli, quiet)
  const worker = await mountWorker(handle, { host })

  await handle.look()
  const stored = host.data().storage.todos as unknown as Todo[]
  assert.equal(stored[0].done, false)
  assert.equal(stored[0].botItem?.status, 'done')
  assert.equal(stored[0].botItem?.autoTicked, undefined)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('applies the panel change without wiping out a Bot Item status synced meanwhile', async () => {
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
  const handle = createWorker(cli, quiet)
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

test('reminds of a due to-do once, and archives old done ones', async () => {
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
  const handle = createWorker(cli, quiet)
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

test('the settings can turn reminders and archiving off', async () => {
  const now = Date.now()
  const list = [
    { id: 'due', text: 'Pay', done: false, createdAt: 1, due: '2000-01-01' },
    { id: 'old', text: 'Old', done: true, createdAt: 1, doneAt: now - 30 * 86_400_000 }
  ]
  const host = mockHost({ storage: { todos: list as never }, settings: { dueReminders: false, archiveAfterDays: 0 } })
  const handle = createWorker(cli, quiet)
  const worker = await mountWorker(handle, { host })
  await handle.look()
  assert.deepEqual(host.callsOf('notifications.show'), [])
  assert.equal((host.data().storage.todos as unknown as { archivedAt?: number }[])[1].archivedAt, undefined)
  await worker.deactivate()
})

function fakeVault(there = true): { disk: VaultDisk; files: Map<string, string> } {
  const files = new Map<string, string>()
  return {
    files,
    disk: {
      folder: '/vault/Todo',
      exists: async () => there,
      read: async () => [...files].map(([name, text]) => ({ name, text })),
      write: async ({ name, text }) => void files.set(name, text),
      remove: async (name) => void files.delete(name)
    }
  }
}

test('keeps lists and Bot Item bindings in step with the Obsidian vault folder', async () => {
  const vault = fakeVault()
  const seed = [
    {
      id: 'a',
      text: 'Write docs',
      done: false,
      createdAt: 1,
      priority: 'urgent',
      botItem: { botName: 'CEO', itemNumber: 276, uid: 'u-276', status: 'in_progress', title: 'Focus Todo' }
    },
    { id: 'b', text: 'Ship it', done: true, createdAt: 2 }
  ]
  const host = mockHost({
    storage: { todos: seed as never, prefs: { list: 'default', lists: [{ id: 'default', title: 'Home' }] } },
    settings: { vaultFolder: '/vault/Todo' }
  })
  const handle = createWorker(cli, { timers: false, vaultDisk: () => vault.disk })
  const worker = await mountWorker(handle, { host })
  await handle.look()
  assert.deepEqual([...vault.files.keys()], ['Home.md'])
  assert.ok(vault.files.get('Home.md')?.includes('- [ ] Write docs %%TODO-1 id:a created:1 item:CEO#276 uid:u-276%% 🔺'))

  vault.files.set('Home.md', vault.files.get('Home.md')!.replace('- [ ] Write docs', '- [x] Write docs'))
  vault.files.set('Work.md', '---\nsimple-todo-list: work\n---\n\n- [ ] Plan sprint\n')
  await handle.look()
  const stored = host.data().storage.todos as unknown as Todo[]
  const a = stored.find((todo) => todo.id === 'a')
  assert.equal(a?.done, true)
  assert.equal(a?.botItem?.botName, 'CEO')
  assert.equal(a?.botItem?.itemNumber, 276)
  assert.equal(stored.at(-1)?.text, 'Plan sprint')
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('a preference the panel changes is stored over the lists the vault changed meanwhile', async () => {
  const vault = fakeVault()
  const host = mockHost({
    storage: { todos, prefs: { list: 'default', lists: [{ id: 'default', title: 'Home' }], view: 'open' } },
    settings: { vaultFolder: '/vault/Todo' }
  })
  const handle = createWorker(cli, { timers: false, vaultDisk: () => vault.disk })
  const worker = await mountWorker(handle, { host })
  await handle.look()
  vault.files.set('Work.md', '---\nsimple-todo-list: work\n---\n\n- [ ] Plan sprint\n')
  await handle.look()
  assert.deepEqual(await worker.request('prefs.change', { patch: { view: 'done' } }), { ok: true })
  const prefs = host.data().storage.prefs as unknown as { view: string; lists: { id: string }[] }
  assert.equal(prefs.view, 'done')
  assert.deepEqual(prefs.lists.map((list) => list.id), ['default', 'work'])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('a list note deleted in the vault moves its to-dos to the first list, and says so', async () => {
  const vault = fakeVault()
  const stored = [...todos, { id: 'w', text: 'Plan sprint', done: false, createdAt: 3, list: 'work' }]
  const host = mockHost({
    storage: { todos: stored as never, prefs: { list: 'default', lists: [{ id: 'default', title: 'Home' }, { id: 'work', title: 'Work' }] } },
    settings: { vaultFolder: '/vault/Todo' }
  })
  const handle = createWorker(cli, { timers: false, vaultDisk: () => vault.disk })
  const worker = await mountWorker(handle, { host })
  await handle.look()
  vault.files.delete('Work.md')
  await handle.look()
  const after = host.data().storage.todos as unknown as { id: string; list?: string }[]
  assert.deepEqual(after.find((todo) => todo.id === 'w')?.list, undefined)
  assert.deepEqual(
    (host.data().storage.prefs as unknown as { lists: { id: string }[] }).lists.map((list) => list.id),
    ['default']
  )
  assert.deepEqual(host.callsOf('notifications.show'), [
    { title: 'A list was removed in Obsidian', body: '"Work" (1 to-do): moved to "Home".' }
  ])
  await worker.deactivate()
})

test('a vault folder that is not there is not synced', async () => {
  const vault = fakeVault(false)
  const host = mockHost({ storage: { todos }, settings: { vaultFolder: '/vault/Todo' } })
  const handle = createWorker(cli, { timers: false, vaultDisk: () => vault.disk })
  const worker = await mountWorker(handle, { host })
  await handle.look()
  assert.equal(vault.files.size, 0)
  assert.equal(host.data().storage.vault, undefined)
  await worker.deactivate()
})

test('does not expose inbox/agent-dispatch handlers and never touches skill storage keys', async () => {
  const host = mockHost({ storage: { todos } })
  const handle = createWorker(cli, quiet)
  const worker = await mountWorker(handle, { host })
  await handle.look()
  assert.equal(host.data().storage.skill, undefined)
  assert.equal(host.data().storage.skillRemoved, undefined)
  for (const removed of ['inbox.path', 'agents.list', 'agent.send', 'agent.launch', 'agent.open', 'handoff.text']) {
    await assert.rejects(() => worker.request(removed as never))
  }
  await worker.deactivate()
})
