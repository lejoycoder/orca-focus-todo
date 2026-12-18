// The panel <-> worker contract, declared once: src/ui/main.ts and src/worker.ts both read it.
// Only the worker may list/open local workspaces and query the Orca CLI for Bot Items, so the
// panel asks it to. The task list itself lives in plugin storage (see core/types.ts); panel edits
// go through `todos.change` so worker syncs and panel edits never clobber each other.
import type { ListChange } from './core/listChange.ts'
import type { Prefs } from './ui/state.ts'
import type { BotItemInfo, LocalBot } from './worker/botItems.ts'

export interface OrcaWorkspace {
  id: string
  kind: 'worktree' | 'folder'
  name: string
  branch: string | null
}

/** Names a local workspace to the worker. */
export interface WorkspaceRef {
  workspaceId: string
}

/** An Orca project: one repository with all its worktrees, or one folder. */
export interface OrcaProject {
  name: string
  workspaces: OrcaWorkspace[]
}

export interface BotItemsCatalog {
  bots: LocalBot[]
  items: BotItemInfo[]
  fetchedAt: number
}

export interface OpenBotItemInput {
  botName: string
  itemNumber: number
  uid?: string
  botId?: string
  chatId?: string
}

/** A request either worked or failed with a message fit to show the person. */
export type Outcome<T = object> = ({ ok: true } & T) | { ok: false; error: string }

declare module 'orca' {
  interface PluginRequests {
    /** Every local Orca project, sorted by name. */
    'projects.list': { output: Outcome<{ projects: OrcaProject[] }> }
    /** Shows a local workspace in Orca, as clicking it in the sidebar does. */
    'workspace.open': { input: WorkspaceRef; output: Outcome }
    /** Local bots and their items for binding; uses cache unless `refresh` is true or cache is empty. */
    'botItems.list': { input: { refresh?: boolean }; output: Outcome<BotItemsCatalog> }
    /** Forces an immediate refresh of local bots, items, and bound to-do statuses. */
    'botItems.refresh': { output: Outcome<BotItemsCatalog> }
    /** Opens a bound Bot Item's chat tab (or falls back to the Bot's Home workspace). */
    'botItems.open': { input: OpenBotItemInput; output: Outcome<{ target: 'chat' | 'workspace' }> }
    /** Whether a folder is there, before it is saved as the vault folder. */
    'vault.check': { input: { folder: string }; output: { exists: boolean } }
    /** Applies what the panel changed in the list to the list as it stands, in turn with the
     *  worker's own changes, so neither wipes out the other (see core/listChange.ts). */
    'todos.change': { input: ListChange; output: Outcome }
    /** Applies the preferences the panel changed to those stored, in the same queue, so the
     *  worker's own change of the lists (from a vault) and the panel's never undo each other. */
    'prefs.change': { input: { patch: Partial<Prefs> }; output: Outcome }
    /** Whether the quick-add shortcut was pressed while no panel was open to hear it. Asking clears it. */
    'compose.take': { output: { pending: boolean } }
    /** Reports whether this panel instance is currently visible so `focus-todo.toggle` can collapse or open it. */
    'panel.visibility': { input: { visible: boolean }; output: { ok: true } }
  }
  interface PluginPanelEvents {
    /** The quick-add shortcut was pressed: open the form for a new to-do. */
    compose: Record<string, never>
  }
}
