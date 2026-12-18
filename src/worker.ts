// The plugin's worker. Because the manifest has a status bar item, Orca keeps it running while
// the plugin is enabled. It keeps the status bar in step with the task list, polls local Orca Bot
// Items for live status updates, syncs with an optional Obsidian vault folder, and runs due/archive chores.
import type { OrcaWorkerApi } from 'orca/worker'
import { applyChange, parseChange } from './core/listChange.ts'
import { parseRefState, REFS_KEY, withRefs } from './core/refs.ts'
import { dayOf, parseTodos, statusBarOf, summaryOf, titleOf } from './core/todos.ts'
import { PREFS_KEY, TODOS_KEY, type Todo } from './core/types.ts'
import { parseBase, syncVault } from './core/vault.ts'
import type { BotItemsCatalog, OrcaProject, Outcome } from './protocol.ts'
import { parsePrefs } from './ui/state.ts'
import { applyBotItems, fetchBotItems } from './worker/botItems.ts'
import { autoArchive, dueReminder, parseSettings, type Reminded, type Settings } from './worker/chores.ts'
import { runOrcaCli, type OrcaCli } from './worker/cli.ts'
import { vaultDiskAt, type VaultDisk } from './worker/vault.ts'

const PLUGIN_ID = 'orca-focus-todo'
const PANEL_ID = 'focus-todo'
const STATUS_BAR_ITEM = 'open'
const REMINDED_KEY = 'reminded'
/** What was in step with the vault folder at the last sync. */
const VAULT_KEY = 'vault'

/** Polling intervals: Bot Items every 20s, chores every 60s, Obsidian vault every 5s. */
const BOT_ITEMS_MS = 20_000
const BOT_ITEMS_CACHE_MS = 15_000
const CHORES_MS = 60_000
const VAULT_MS = 5_000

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

type ListedWorkspace = {
  id: string
  kind: 'worktree' | 'folder'
  name: string
  project?: string | null
  branch: string | null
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
  /** The vault folder on disk; tests stand in for it. */
  vaultDisk?: (folder: string) => VaultDisk
  /** Whether to keep looking on timers. Tests turn them off and call for a look themselves. */
  timers?: boolean
}

/** What a test may ask the worker to do now, instead of waiting for its timers. */
export interface WorkerHandle {
  /** A worker module is a bag of exports. */
  [key: string]: unknown
  default: (orca: OrcaWorkerApi) => void
  deactivate: () => void
  /** One pass over Bot Items, chores and the vault. */
  look: () => Promise<void>
}

export function createWorker(cli: OrcaCli, options: WorkerOptions = {}): WorkerHandle {
  let stop = (): void => undefined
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

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function start(
  orca: OrcaWorkerApi,
  cli: OrcaCli,
  options: WorkerOptions
): { stop: () => void; look: () => Promise<void> } {
  async function loadTodos(): Promise<Todo[]> {
    return parseTodos(await orca.storage.get(TODOS_KEY))
  }

  let shown = ''
  async function refreshStatusBar(): Promise<void> {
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

  // Serialized storage write queue: panel edits, bot item syncs, chores and vault syncs never overwrite each other.
  let queue: Promise<unknown> = Promise.resolve()
  function changeTodos(change: (todos: Todo[]) => readonly Todo[] | Promise<readonly Todo[]>): Promise<void> {
    const run = queue.then(async () => {
      const before = await loadTodos()
      const after = await change(before)
      if (after !== before) {
        await orca.storage.set(TODOS_KEY, after as never)
      }
    })
    queue = run.catch(() => undefined)
    return run
  }

  function changePrefs(change: (prefs: Record<string, unknown>) => Record<string, unknown>): Promise<void> {
    const run = queue.then(async () => {
      const stored = await orca.storage.get(PREFS_KEY)
      const before = stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {}
      const after = change(before)
      if (JSON.stringify(after) !== JSON.stringify(before)) {
        await orca.storage.set(PREFS_KEY, after as never)
      }
    })
    queue = run.catch(() => undefined)
    return run
  }

  orca.panels.handle('prefs.change', ({ patch }) =>
    attempt(async () => {
      const fields = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {}
      await changePrefs((prefs) => ({ ...prefs, ...fields }))
      return {}
    })
  )

  async function withAddresses(todos: readonly Todo[]): Promise<readonly Todo[]> {
    const given = withRefs(todos, parseRefState(await orca.storage.get(REFS_KEY)))
    if (!given.changed) {
      return todos
    }
    await orca.storage.set(REFS_KEY, given.state as never)
    return given.todos
  }

  void changeTodos(withAddresses).catch((error: unknown) => orca.log(`addresses failed: ${messageOf(error)}`))

  // --- quick add ---------------------------------------------------------------------------

  let composePending = false
  let pluginKey: string | undefined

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

  orca.commands.register('focus-todo.quickAdd', async () => {
    composePending = true
    orca.panels.post('compose', {})
    try {
      const key = await findPluginKey()
      if (!key) {
        return 'Open the Focus Todo panel to add a to-do.'
      }
      await cli(['plugin', 'open', key, `--panel=${PANEL_ID}`])
      return ''
    } catch (error) {
      return `Could not open the Focus Todo panel: ${messageOf(error)}`
    }
  })

  orca.panels.handle('compose.take', () => {
    const pending = composePending
    composePending = false
    return { pending }
  })

  orca.panels.handle('vault.check', async ({ folder }) => ({
    exists: await (options.vaultDisk ?? vaultDiskAt)(folder).exists()
  }))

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

  // --- chores & Obsidian vault sync --------------------------------------------------------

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

  let vaultSaid = ''
  const sayOnce = (text: string): void => {
    if (text && text !== vaultSaid) {
      text.split('\n').forEach((line) => orca.log(line))
    }
    vaultSaid = text
  }

  async function syncWithVault(): Promise<void> {
    const { vaultFolder } = await settings()
    if (!vaultFolder) {
      return
    }
    const disk = (options.vaultDisk ?? vaultDiskAt)(vaultFolder)
    if (!(await disk.exists())) {
      sayOnce(`vault folder ${vaultFolder} is not there: not syncing`)
      return
    }
    let moved: { title: string; count: number }[] = []
    let firstList = ''
    await changeTodos(async (todos) => {
      const [files, storedPrefs, storedBase] = await Promise.all([
        disk.read(),
        orca.storage.get(PREFS_KEY),
        orca.storage.get(VAULT_KEY)
      ])
      const prefs = parsePrefs(storedPrefs)
      const now = Date.now()
      const result = syncVault({
        folder: vaultFolder,
        todos,
        lists: prefs.lists,
        files,
        base: parseBase(storedBase),
        newId,
        now,
        today: dayOf(now)
      })
      for (const name of result.deletes) {
        await disk.remove(name)
      }
      for (const file of result.writes) {
        await disk.write(file)
      }
      if (result.writes.length + result.deletes.length > 0) {
        orca.log(`vault: wrote ${result.writes.length} note(s), removed ${result.deletes.length}`)
      }
      if (JSON.stringify(result.lists) !== JSON.stringify(prefs.lists)) {
        const raw = storedPrefs && typeof storedPrefs === 'object' ? storedPrefs : {}
        const list = result.lists.some((item) => item.id === prefs.list) ? prefs.list : result.lists[0].id
        await orca.storage.set(PREFS_KEY, { ...raw, lists: result.lists, list } as never)
      }
      if (JSON.stringify(result.base) !== JSON.stringify(storedBase)) {
        await orca.storage.set(VAULT_KEY, result.base as never)
      }
      sayOnce(result.notes.join('\n'))
      moved = result.moved
      firstList = result.lists[0]?.title ?? ''
      return JSON.stringify(result.todos) === JSON.stringify(todos) ? todos : withAddresses(result.todos)
    })
    if (moved.length > 0) {
      const what = moved.map(({ title, count }) => `"${title}" (${count} to-do${count === 1 ? '' : 's'})`).join(', ')
      await orca.host.call('notifications.show', {
        title: moved.length === 1 ? 'A list was removed in Obsidian' : 'Lists were removed in Obsidian',
        body: `${what}: moved to "${firstList}".`
      })
    }
  }

  const guarded = (name: string, run: () => Promise<unknown>) => (): Promise<void> =>
    run()
      .then(() => undefined)
      .catch((error: unknown) => orca.log(`${name} failed: ${messageOf(error)}`))
  const lookAtBotItems = guarded('bot items', syncBotItems)
  const lookAtClock = guarded('chores', chores)
  const lookAtVault = guarded('vault', syncWithVault)

  const settingsWatch = orca.settings.onDidChange(() => {
    void lookAtVault()
    void lookAtBotItems()
  })

  const timers =
    options.timers === false
      ? []
      : [
          setInterval(() => void lookAtBotItems(), BOT_ITEMS_MS),
          setInterval(() => void lookAtClock(), CHORES_MS),
          setInterval(() => void lookAtVault(), VAULT_MS)
        ]
  if (options.timers !== false) {
    void lookAtBotItems()
    void lookAtClock()
    void lookAtVault()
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
    stop() {
      timers.forEach((timer) => clearInterval(timer))
      settingsWatch.dispose()
    },
    async look() {
      await lookAtBotItems()
      await lookAtClock()
      await lookAtVault()
    }
  }
}
