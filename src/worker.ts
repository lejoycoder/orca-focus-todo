// The plugin's worker. Because the manifest has a status bar item, Orca keeps it running while
// the plugin is enabled. It keeps the status bar in step with the task list, polls local Orca Bot
// Items for live status updates, syncs with local store.json, and runs due/archive chores.
import type { OrcaWorkerApi } from 'orca/worker'
import { applyChange, parseChange } from './core/listChange.ts'
import { parseRefState, REFS_KEY } from './core/refs.ts'
import {
  emptyStore,
  normalizeStore,
  parseLists,
  STORE_SCHEMA_VERSION,
  storeSignature,
  type FocusTodoStore
} from './core/store.ts'
import { dayOf, parseTodos, statusBarOf, summaryOf, titleOf } from './core/todos.ts'
import { PREFS_KEY, TODOS_KEY, type Todo } from './core/types.ts'
import type { BotItemsCatalog, OrcaProject, Outcome } from './protocol.ts'
import { applyBotItems, fetchBotItems, parseBotItem, parseLocalBots } from './worker/botItems.ts'
import { autoArchive, dueReminder, parseSettings, type Reminded, type Settings } from './worker/chores.ts'
import { runOrcaCli, type OrcaCli } from './worker/cli.ts'
import {
  readStoreFile,
  resolveStoreDir,
  updateStoreFile,
  watchStoreFile,
  withStoreLock,
  writeStoreFile
} from './worker/store.ts'
import {
  findBotHomeWorkspace,
  isNoWorkspaceError,
  resolveFallbackWorkspace,
  type ListedWorkspace
} from './worker/workspaces.ts'

const PLUGIN_ID = 'orca-focus-todo'
const PANEL_ID = 'focus-todo'
const STATUS_BAR_ITEM = 'open'
const REMINDED_KEY = 'reminded'

/** Polling intervals: Bot Items every 20s, chores every 60s. */
const BOT_ITEMS_MS = 20_000
const BOT_ITEMS_CACHE_MS = 15_000
const CHORES_MS = 60_000
/** Delay between initial `bot chats open` and best-effort re-focus after Bot Home activation. */
const DEFAULT_CHAT_FOCUS_DELAY_MS = 250

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Runs a host action and reports a failure as a message instead of throwing at the panel. */
async function attempt<T extends object>(run: () => Promise<T>): Promise<Outcome<T>> {
  try {
    return { ok: true, ...(await run()) }
  } catch (error) {
    return { ok: false, error: messageOf(error) }
  }
}

/** Workspaces grouped into projects: Orca names the project of each; a workspace without one stands alone. */
export function groupProjects(workspaces: readonly ListedWorkspace[]): OrcaProject[] {
  const projects = new Map<string, OrcaProject>()
  for (const workspace of workspaces) {
    const name = workspace.project || workspace.name
    const project = projects.get(name) ?? { name, workspaces: [] }
    project.workspaces.push({
      id: workspace.id,
      kind: workspace.kind,
      name: workspace.name,
      branch: workspace.branch
    })
    projects.set(name, project)
  }
  return [...projects.values()].sort((a, b) => a.name.localeCompare(b.name))
}

export interface WorkerOptions {
  /** Whether to keep looking on timers. Tests turn them off and call for a look themselves. */
  timers?: boolean
  /** Override store directory (defaults to ORCA_FOCUS_TODO_DIR or ~/.orca/focus-todo). */
  storeDir?: string
  /** Whether to watch store.json for external CLI updates. Defaults to true. */
  watch?: boolean
  /** Debounce duration for the store directory watcher (ms). */
  watchDebounceMs?: number
  /** Delay before re-focusing a Bot Item chat tab (ms). Defaults to 250. */
  chatFocusDelayMs?: number
}

/** What a test may ask the worker to do now, instead of waiting for its timers. */
export interface WorkerHandle {
  /** A worker module is a bag of exports. */
  [key: string]: unknown
  default: (orca: OrcaWorkerApi) => void
  deactivate: () => Promise<void> | void
  /** One pass over Bot Items and chores. */
  look: () => Promise<void>
}

export function createWorker(cli: OrcaCli, options: WorkerOptions = {}): WorkerHandle {
  let stop: () => Promise<void> | void = () => undefined
  let look = async (): Promise<void> => undefined
  return {
    default(orca) {
      const running = start(orca, cli, options)
      stop = running.stop
      look = running.look
    },
    deactivate: () => stop(),
    look: () => look()
  }
}

const worker = createWorker(runOrcaCli)
export default worker.default
/** Orca awaits this before it stops the worker. */
export const deactivate = worker.deactivate

function start(
  orca: OrcaWorkerApi,
  cli: OrcaCli,
  options: WorkerOptions
): { stop: () => Promise<void>; look: () => Promise<void> } {
  const storeDir = resolveStoreDir(options.storeDir)
  const chatFocusDelayMs =
    typeof options.chatFocusDelayMs === 'number' && Number.isFinite(options.chatFocusDelayMs) && options.chatFocusDelayMs >= 0
      ? options.chatFocusDelayMs
      : DEFAULT_CHAT_FOCUS_DELAY_MS
  let stopped = false
  let lastSignature = ''

  async function loadTodos(): Promise<Todo[]> {
    return parseTodos(await orca.storage.get(TODOS_KEY))
  }

  let shown = ''
  async function refreshStatusBar(): Promise<void> {
    if (stopped) {
      return
    }
    try {
      const state = statusBarOf(await loadTodos(), dayOf(Date.now()))
      const signature = JSON.stringify(state)
      if (signature === shown) {
        return
      }
      await orca.host.call(
        'statusBar.update',
        state.visible
          ? { id: STATUS_BAR_ITEM, visible: true, text: state.text, tone: state.tone, tooltip: state.tooltip }
          : { id: STATUS_BAR_ITEM, visible: false }
      )
      shown = signature
    } catch (error) {
      orca.log(`status bar update failed: ${messageOf(error)}`)
    }
  }

  orca.storage.onDidChange(({ key }) => {
    if (key === TODOS_KEY) {
      void refreshStatusBar()
    }
  })
  void refreshStatusBar()

  orca.commands.register('focus-todo.summary', async () => summaryOf(await loadTodos()))

  async function settings(): Promise<Settings> {
    try {
      return parseSettings(await orca.settings.get())
    } catch {
      return parseSettings({})
    }
  }

  async function syncStorageFromStore(store: FocusTodoStore): Promise<void> {
    const [storedTodos, storedRefs, storedPrefs] = await Promise.all([
      orca.storage.get(TODOS_KEY),
      orca.storage.get(REFS_KEY),
      orca.storage.get(PREFS_KEY)
    ])
    if (JSON.stringify(storedTodos) !== JSON.stringify(store.todos)) {
      await orca.storage.set(TODOS_KEY, store.todos as never)
    }
    if (JSON.stringify(storedRefs) !== JSON.stringify(store.refs)) {
      await orca.storage.set(REFS_KEY, store.refs as never)
    }
    const beforePrefs =
      storedPrefs && typeof storedPrefs === 'object' && !Array.isArray(storedPrefs)
        ? (storedPrefs as Record<string, unknown>)
        : {}
    const currentListId = typeof beforePrefs.list === 'string' ? beforePrefs.list : undefined
    const listValid = currentListId ? store.lists.some((item) => item.id === currentListId) : true
    const listsDiffer = JSON.stringify(beforePrefs.lists) !== JSON.stringify(store.lists)
    if (listsDiffer || !listValid) {
      const nextList = listValid && currentListId ? currentListId : store.lists[0].id
      await orca.storage.set(PREFS_KEY, { ...beforePrefs, lists: store.lists, list: nextList } as never)
    }
  }

  // Serialized store & storage write queue: startup migration, panel edits, external CLI syncs,
  // bot item syncs, and chores never overwrite each other.
  let queue: Promise<unknown> = Promise.resolve()

  function enqueue<T>(run: () => Promise<T>): Promise<T> {
    const task = queue.then(run)
    queue = task.catch(() => undefined)
    return task
  }

  async function initStore(): Promise<void> {
    await withStoreLock(storeDir, async () => {
      const existing = await readStoreFile(storeDir)
      if (!existing) {
        const [storedTodos, storedPrefs, storedRefs] = await Promise.all([
          orca.storage.get(TODOS_KEY),
          orca.storage.get(PREFS_KEY),
          orca.storage.get(REFS_KEY)
        ])
        const rawPrefs =
          storedPrefs && typeof storedPrefs === 'object' && !Array.isArray(storedPrefs)
            ? (storedPrefs as Record<string, unknown>)
            : {}
        const migrated = normalizeStore({
          schemaVersion: STORE_SCHEMA_VERSION,
          lists: parseLists(rawPrefs),
          todos: parseTodos(storedTodos),
          refs: parseRefState(storedRefs)
        })
        await writeStoreFile(storeDir, migrated)
        lastSignature = storeSignature(migrated)
        await syncStorageFromStore(migrated)
        return
      }
      const normalized = normalizeStore(existing)
      if (storeSignature(normalized) !== storeSignature(existing)) {
        await writeStoreFile(storeDir, normalized)
      }
      lastSignature = storeSignature(normalized)
      await syncStorageFromStore(normalized)
    })
    await refreshStatusBar()
  }

  void enqueue(initStore).catch((error: unknown) => orca.log(`store init failed: ${messageOf(error)}`))

  function changeTodos(change: (todos: Todo[]) => readonly Todo[] | Promise<readonly Todo[]>): Promise<void> {
    return enqueue(async () => {
      const saved = await updateStoreFile(storeDir, async (current) => {
        const base = current ?? emptyStore()
        const after = await change(base.todos)
        return after === base.todos ? base : { ...base, todos: [...after] }
      })
      lastSignature = storeSignature(saved)
      await syncStorageFromStore(saved)
    })
  }

  function changePrefs(
    patch: Record<string, unknown>,
    change: (prefs: Record<string, unknown>) => Record<string, unknown>
  ): Promise<void> {
    return enqueue(async () => {
      const stored = await orca.storage.get(PREFS_KEY)
      const before = stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {}
      const after = change(before)
      if ('lists' in patch) {
        const nextLists = parseLists({ lists: after.lists })
        const saved = await updateStoreFile(storeDir, (current) => {
          const base = current ?? emptyStore()
          return { ...base, lists: nextLists }
        })
        lastSignature = storeSignature(saved)
        const nextList =
          typeof after.list === 'string' && saved.lists.some((item) => item.id === after.list)
            ? after.list
            : saved.lists[0].id
        await orca.storage.set(PREFS_KEY, { ...after, lists: saved.lists, list: nextList } as never)
        await syncStorageFromStore(saved)
        return
      }
      const disk = await readStoreFile(storeDir)
      const lists = disk ? disk.lists : parseLists(after)
      const nextList =
        typeof after.list === 'string' && lists.some((item) => item.id === after.list) ? after.list : lists[0].id
      const merged = { ...after, lists, list: nextList }
      if (JSON.stringify(merged) !== JSON.stringify(before)) {
        await orca.storage.set(PREFS_KEY, merged as never)
      }
    })
  }

  orca.panels.handle('prefs.change', ({ patch }) =>
    attempt(async () => {
      const fields =
        patch && typeof patch === 'object' && !Array.isArray(patch) ? (patch as Record<string, unknown>) : {}
      await changePrefs(fields, (prefs) => ({ ...prefs, ...fields }))
      return {}
    })
  )

  // --- workspace tracking, panel toggle & quick add ----------------------------------------

  let lastWorkspace: { workspaceId: string; displayName?: string; branch?: string } | null = null
  let hasActiveWorkspace = true

  function recordWorkspaceContext(
    context: { workspaceId?: string; displayName?: string; branch?: string } | null | undefined
  ): void {
    if (context && context.workspaceId) {
      hasActiveWorkspace = true
      lastWorkspace = {
        workspaceId: context.workspaceId,
        ...(context.displayName ? { displayName: context.displayName } : {}),
        ...(context.branch ? { branch: context.branch } : {})
      }
    } else if (context === null) {
      hasActiveWorkspace = false
    }
  }

  const workspaceWatch = orca.events.on('workspace.changed', ({ context }) => {
    recordWorkspaceContext(context)
  })

  if (orca.host.has('workspace.readContext')) {
    void orca.host
      .call('workspace.readContext')
      .then((context) => recordWorkspaceContext(context))
      .catch(() => undefined)
  }

  let composePending = false
  let pluginKey: string | undefined
  const visiblePanels = new Set<string>()

  async function findPluginKey(): Promise<string | undefined> {
    if (pluginKey) {
      return pluginKey
    }
    const listed = (await cli(['plugin', 'list'])) as { plugins?: unknown } | unknown[] | null
    const plugins = Array.isArray(listed) ? listed : Array.isArray(listed?.plugins) ? listed.plugins : []
    const mine = plugins.filter(
      (plugin): plugin is { pluginKey: string; isDev?: boolean } =>
        typeof (plugin as { pluginKey?: unknown })?.pluginKey === 'string' &&
        (plugin as { pluginKey: string }).pluginKey.endsWith(`.${PLUGIN_ID}`)
    )
    pluginKey = (mine.find((plugin) => plugin.isDev) ?? mine[0])?.pluginKey
    return pluginKey
  }

  async function localBotsForMatch() {
    if (catalogCache?.bots) {
      return catalogCache.bots
    }
    try {
      return parseLocalBots(await cli(['bot', 'list'], { timeoutMs: 6_000 }))
    } catch {
      return []
    }
  }

  async function openFallbackWorkspace(): Promise<boolean> {
    if (!orca.host.has('workspace.list') || !orca.host.has('workspace.open')) {
      return false
    }
    const [{ workspaces }, { fallbackWorkspace }, bots] = await Promise.all([
      orca.host.call('workspace.list'),
      settings(),
      localBotsForMatch()
    ])
    const target = resolveFallbackWorkspace({
      workspaces,
      fallbackSetting: fallbackWorkspace,
      lastWorkspaceId: lastWorkspace?.workspaceId,
      bots
    })
    if (!target) {
      return false
    }
    await orca.host.call('workspace.open', { workspaceId: target.id })
    recordWorkspaceContext({ workspaceId: target.id, displayName: target.name, branch: target.branch ?? undefined })
    return true
  }

  async function openPanel(missingKeyMessage = 'Could not locate the Focus Todo plugin to open its panel.'): Promise<string> {
    try {
      const key = await findPluginKey()
      if (!key) {
        return missingKeyMessage
      }
      try {
        await cli(['plugin', 'open', key, `--panel=${PANEL_ID}`])
        return ''
      } catch (error) {
        if (!isNoWorkspaceError(error)) {
          throw error
        }
        const opened = await openFallbackWorkspace()
        if (!opened) {
          return 'No local workspace is available to open Focus Todo. Open a workspace or set Fallback workspace in Focus Todo settings.'
        }
        await cli(['plugin', 'open', key, `--panel=${PANEL_ID}`])
        return ''
      }
    } catch (error) {
      return `Could not open the Focus Todo panel: ${messageOf(error)}`
    }
  }

  orca.panels.handle('panel.visibility', ({ visible }, context) => {
    if (visible === true) {
      visiblePanels.add(context.panel.id)
    } else {
      visiblePanels.delete(context.panel.id)
    }
    return { ok: true as const }
  })

  orca.commands.register('focus-todo.toggle', async () => {
    let inWorkspace = hasActiveWorkspace
    if (visiblePanels.size > 0 && orca.host.has('workspace.readContext')) {
      try {
        const context = await orca.host.call('workspace.readContext')
        recordWorkspaceContext(context)
        inWorkspace = context !== null
      } catch {
        // Keep last known workspace state if readContext fails.
      }
    }
    if (visiblePanels.size > 0 && inWorkspace && orca.host.has('commands.run')) {
      try {
        await orca.host.call('commands.run', { action: 'sidebar.right.toggle' })
        visiblePanels.clear()
        return ''
      } catch (error) {
        return `Could not toggle the Focus Todo panel: ${messageOf(error)}`
      }
    }
    if (!inWorkspace) {
      visiblePanels.clear()
    }
    return openPanel()
  })

  orca.commands.register('focus-todo.quickAdd', async () => {
    composePending = true
    orca.panels.post('compose', {})
    return openPanel('Open the Focus Todo panel to add a to-do.')
  })

  orca.panels.handle('compose.take', () => {
    const pending = composePending
    composePending = false
    return { pending }
  })

  orca.panels.handle('todos.change', (change) =>
    attempt(async () => {
      await changeTodos((todos) => parseTodos(applyChange(todos, parseChange(change))))
      return {}
    })
  )

  // --- Bot Items polling & live sync -------------------------------------------------------

  let catalogCache: BotItemsCatalog | null = null
  let inFlightRefresh: Promise<BotItemsCatalog> | null = null

  async function syncBotItems(): Promise<BotItemsCatalog> {
    if (inFlightRefresh) {
      return inFlightRefresh
    }
    const run = (async (): Promise<BotItemsCatalog> => {
      const boundTodos = (await loadTodos()).filter((todo) => todo.botItem && todo.archivedAt === undefined)
      const fetched = await fetchBotItems(cli, boundTodos, (message) => orca.log(message))
      const now = Date.now()
      const catalog: BotItemsCatalog = { bots: fetched.bots, items: fetched.items, fetchedAt: now }
      catalogCache = catalog

      const { autoTickOnItemDone } = await settings()
      let becameNeedsYou: Todo[] = []
      await changeTodos((todos) => {
        const applied = applyBotItems(todos, fetched.items, { autoTickOnItemDone, now })
        becameNeedsYou = applied.becameNeedsYou
        return applied.todos
      })

      if (becameNeedsYou.length > 0) {
        await orca.host.call('notifications.show', {
          title: becameNeedsYou.length === 1 ? 'Bot item needs you' : `${becameNeedsYou.length} bot items need you`,
          body: becameNeedsYou
            .slice(0, 4)
            .map((todo) => {
              const item = todo.botItem!
              return `${item.botName} #${item.itemNumber}: ${item.summary || item.title || titleOf(todo)}`
            })
            .join('\n')
        })
      }
      return catalog
    })()

    inFlightRefresh = run
    try {
      return await run
    } finally {
      if (inFlightRefresh === run) {
        inFlightRefresh = null
      }
    }
  }

  orca.panels.handle('botItems.list', (input) =>
    attempt(async () => {
      const refresh = input?.refresh === true
      if (!refresh && catalogCache && Date.now() - catalogCache.fetchedAt < BOT_ITEMS_CACHE_MS) {
        return catalogCache
      }
      return syncBotItems()
    })
  )

  orca.panels.handle('botItems.refresh', () => attempt(() => syncBotItems()))

  orca.panels.handle('botItems.open', async (input): Promise<Outcome<{ target: 'chat' | 'workspace' }>> => {
    const botName = typeof input?.botName === 'string' ? input.botName.trim() : ''
    const itemNumber =
      typeof input?.itemNumber === 'number' && Number.isInteger(input.itemNumber) && input.itemNumber > 0
        ? input.itemNumber
        : 0
    if (!botName || !itemNumber) {
      return { ok: false, error: 'Missing Bot Item reference.' }
    }
    const uid = typeof input.uid === 'string' && input.uid.trim() ? input.uid.trim() : undefined
    let botId = typeof input.botId === 'string' && input.botId.trim() ? input.botId.trim() : undefined
    let chatId = typeof input.chatId === 'string' && input.chatId.trim() ? input.chatId.trim() : undefined

    if (catalogCache) {
      if (!chatId) {
        const cached = catalogCache.items.find(
          (item) =>
            (uid && item.uid === uid) ||
            (item.botName.toLowerCase() === botName.toLowerCase() && item.number === itemNumber)
        )
        if (cached) {
          chatId = cached.chatId
          botId = botId ?? cached.botId
        }
      }
      if (!botId) {
        botId =
          catalogCache.bots.find((bot) => bot.name.toLowerCase() === botName.toLowerCase())?.id ??
          catalogCache.items.find(
            (item) =>
              (uid && item.uid === uid) ||
              (item.botName.toLowerCase() === botName.toLowerCase() && item.number === itemNumber)
          )?.botId
      }
    }

    if (!chatId) {
      try {
        const answer = await cli(['bot', 'item', 'show', uid ?? String(itemNumber)], { timeoutMs: 6_000 })
        const rawItem = (answer as { item?: unknown })?.item ?? answer
        const parsed = parseBotItem(rawItem, botName)
        if (parsed && (uid || parsed.botName.toLowerCase() === botName.toLowerCase())) {
          chatId = parsed.chatId
          botId = botId ?? parsed.botId
          if (catalogCache) {
            const items = catalogCache.items.filter((item) => item.uid !== parsed.uid)
            items.push(parsed)
            catalogCache = { ...catalogCache, items }
          }
          if (parsed.chatId || parsed.botId || parsed.uid) {
            await changeTodos((todos) => {
              let touched = false
              const next = todos.map((todo) => {
                const binding = todo.botItem
                if (
                  !binding ||
                  !(
                    (binding.uid && binding.uid === parsed.uid) ||
                    (binding.botName.toLowerCase() === parsed.botName.toLowerCase() &&
                      binding.itemNumber === parsed.number)
                  )
                ) {
                  return todo
                }
                const nextUid = binding.uid ?? parsed.uid
                const nextBotId = parsed.botId ?? binding.botId
                const nextChatId = parsed.chatId ?? binding.chatId
                if (nextUid === binding.uid && nextBotId === binding.botId && nextChatId === binding.chatId) {
                  return todo
                }
                touched = true
                return {
                  ...todo,
                  botItem: {
                    ...binding,
                    ...(nextUid ? { uid: nextUid } : {}),
                    ...(nextBotId ? { botId: nextBotId } : {}),
                    ...(nextChatId ? { chatId: nextChatId } : {})
                  }
                }
              })
              return touched ? next : todos
            })
          }
        }
      } catch (error) {
        orca.log(`could not look up chat for ${botName} #${itemNumber}: ${messageOf(error)}`)
      }
    }

    // 1. Activate target Bot Home first so Orca initializes the Bot's tab model before focusing a chat.
    let workspaceOpened = false
    let workspaceError = ''
    if (orca.host.has('workspace.list') && orca.host.has('workspace.open')) {
      try {
        const { workspaces } = await orca.host.call('workspace.list')
        const home = findBotHomeWorkspace(workspaces, botName, botId)
        if (home) {
          await orca.host.call('workspace.open', { workspaceId: home.id })
          recordWorkspaceContext({
            workspaceId: home.id,
            displayName: home.name,
            branch: home.branch ?? undefined
          })
          workspaceOpened = true
        }
      } catch (error) {
        workspaceError = messageOf(error)
        orca.log(`could not open Bot Home workspace for ${botName}: ${workspaceError}`)
      }
    }

    // 2. Two-phase chat focus: first open/mount the chat tab, then re-focus after a short settle window.
    let chatError = ''
    if (chatId) {
      const openChatArgs = ['bot', 'chats', 'open', chatId, '--bot', botName, '--focus']
      try {
        await cli(openChatArgs)
        if (chatFocusDelayMs > 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, chatFocusDelayMs))
        }
        if (!stopped) {
          try {
            await cli(openChatArgs)
          } catch (error) {
            orca.log(`could not re-focus chat ${chatId} for ${botName} #${itemNumber}: ${messageOf(error)}`)
          }
        }
        return { ok: true, target: 'chat' as const }
      } catch (error) {
        chatError = messageOf(error)
        orca.log(`could not open chat ${chatId} for ${botName} #${itemNumber}: ${chatError}`)
      }
    }

    // 3. Degrade gracefully if Bot Home was already activated.
    if (workspaceOpened) {
      return { ok: true, target: 'workspace' as const }
    }

    return {
      ok: false,
      error: chatError
        ? `Could not open ${botName} #${itemNumber}: ${chatError}`
        : workspaceError
          ? `Could not open ${botName} #${itemNumber}: ${workspaceError}`
          : `Could not find a chat or Home workspace for ${botName} #${itemNumber}.`
    }
  })

  // --- chores ------------------------------------------------------------------------------

  async function chores(): Promise<void> {
    const { archiveAfterDays, dueReminders } = await settings()
    const now = Date.now()
    await changeTodos((todos) => autoArchive(todos, archiveAfterDays, now))
    await refreshStatusBar()
    if (!dueReminders) {
      return
    }
    const stored = (await orca.storage.get(REMINDED_KEY)) as Reminded | null
    const before = stored && typeof stored === 'object' ? stored : {}
    const { reminder, reminded } = dueReminder(await loadTodos(), before, dayOf(now))
    if (JSON.stringify(reminded) !== JSON.stringify(before)) {
      await orca.storage.set(REMINDED_KEY, reminded)
    }
    if (reminder) {
      await orca.host.call('notifications.show', reminder)
    }
  }

  const guarded = (name: string, run: () => Promise<unknown>) => (): Promise<void> =>
    run()
      .then(() => undefined)
      .catch((error: unknown) => orca.log(`${name} failed: ${messageOf(error)}`))
  const lookAtBotItems = guarded('bot items', syncBotItems)
  const lookAtClock = guarded('chores', chores)

  async function syncExternalStore(): Promise<boolean> {
    return enqueue(async () => {
      if (stopped) {
        return false
      }
      const disk = await readStoreFile(storeDir)
      if (!disk) {
        return false
      }
      const normalized = normalizeStore(disk)
      const sig = storeSignature(normalized)
      if (sig === lastSignature) {
        return false
      }
      if (storeSignature(normalized) !== storeSignature(disk)) {
        const written = await updateStoreFile(storeDir, (current) => normalizeStore(current ?? normalized))
        lastSignature = storeSignature(written)
        await syncStorageFromStore(written)
      } else {
        lastSignature = sig
        await syncStorageFromStore(normalized)
      }
      await refreshStatusBar()
      return true
    })
  }

  const onExternalChange = guarded('store sync', async () => {
    const changed = await syncExternalStore()
    if (changed && !stopped) {
      await Promise.all([lookAtBotItems(), lookAtClock()])
    }
  })

  const storeWatcher =
    options.watch === false
      ? null
      : watchStoreFile(storeDir, () => void onExternalChange(), options.watchDebounceMs)

  const settingsWatch = orca.settings.onDidChange(() => {
    void lookAtBotItems()
  })

  const timers =
    options.timers === false
      ? []
      : [
          setInterval(() => void lookAtBotItems(), BOT_ITEMS_MS),
          setInterval(() => void lookAtClock(), CHORES_MS)
        ]
  if (options.timers !== false) {
    void lookAtBotItems()
    void lookAtClock()
  }

  // --- local workspaces --------------------------------------------------------------------

  orca.panels.handle('projects.list', () =>
    attempt(async () => {
      const projects = orca.host.has('workspace.list')
        ? await orca.host.call('workspace.list').then(({ workspaces }) => groupProjects(workspaces))
        : []
      return { projects }
    })
  )

  orca.panels.handle('workspace.open', ({ workspaceId }) =>
    attempt(async () => {
      await orca.host.call('workspace.open', { workspaceId })
      return {}
    })
  )

  return {
    async stop() {
      stopped = true
      storeWatcher?.close()
      timers.forEach((timer) => clearInterval(timer))
      settingsWatch.dispose()
      workspaceWatch.dispose()
      await queue
    },
    async look() {
      await syncExternalStore()
      await lookAtBotItems()
      await lookAtClock()
    }
  }
}
