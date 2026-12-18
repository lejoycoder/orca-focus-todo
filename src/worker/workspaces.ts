// Pure workspace matching and fallback resolution helpers for the worker:
// locating a fallback workspace when opening the panel from a full-page view (`no_workspace`),
// and locating a local Bot's Home folder workspace for `botItems.open` fallback.
import type { LocalBot } from './botItems.ts'

export interface ListedWorkspace {
  id: string
  kind: 'worktree' | 'folder'
  name: string
  project?: string | null
  projectId?: string | null
  path?: string
  branch: string | null
  hostId?: string | null
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+$/, '')
}

function baseNameOf(path: string | undefined): string {
  if (!path) {
    return ''
  }
  const normalized = normalizePath(path)
  const slash = normalized.lastIndexOf('/')
  return slash >= 0 ? normalized.slice(slash + 1) : normalized
}

function isUnderBotsDir(path: string | undefined): boolean {
  if (!path) {
    return false
  }
  return normalizePath(path).toLowerCase().includes('/.orca/bots/')
}

export function isLocalWorkspace(ws: ListedWorkspace): boolean {
  return ws.hostId == null || ws.hostId === 'local'
}

export function isBotHomeWorkspace(ws: ListedWorkspace, bots: readonly LocalBot[] = []): boolean {
  if (!isLocalWorkspace(ws) || ws.kind !== 'folder') {
    return false
  }
  if (isUnderBotsDir(ws.path)) {
    return true
  }
  const names = new Set(bots.flatMap((bot) => [bot.name.toLowerCase(), bot.id.toLowerCase()]))
  if (names.size === 0) {
    return false
  }
  const base = baseNameOf(ws.path).toLowerCase()
  return (
    names.has(ws.name.toLowerCase()) ||
    (ws.project ? names.has(ws.project.toLowerCase()) : false) ||
    (base ? names.has(base) : false)
  )
}

function matchesToken(value: string | null | undefined, target: string): boolean {
  if (!value) {
    return false
  }
  const normalized = value.trim().toLowerCase()
  return (
    normalized === target ||
    normalized.startsWith(`${target}::`) ||
    normalized.endsWith(`:${target}`) ||
    normalized.includes(`:${target}:`)
  )
}

function matchesLabel(ws: ListedWorkspace, needle: string): boolean {
  const target = needle.trim().toLowerCase()
  if (!target) {
    return false
  }
  const base = baseNameOf(ws.path).toLowerCase()
  return (
    matchesToken(ws.id, target) ||
    matchesToken(ws.projectId, target) ||
    ws.name.trim().toLowerCase() === target ||
    (ws.project ? ws.project.trim().toLowerCase() === target : false) ||
    (base ? base === target : false)
  )
}

function matchesSetting(ws: ListedWorkspace, setting: string): boolean {
  const trimmed = setting.trim()
  if (!trimmed) {
    return false
  }
  if (matchesLabel(ws, trimmed)) {
    return true
  }
  if (!ws.path) {
    return false
  }
  const wsPath = normalizePath(ws.path).toLowerCase()
  const rawTarget = normalizePath(trimmed).toLowerCase()
  if (wsPath === rawTarget) {
    return true
  }
  const stripped = rawTarget.replace(/^~(?=\/)/, '')
  if (stripped.includes('/')) {
    const suffix = stripped.startsWith('/') ? stripped : `/${stripped}`
    if (wsPath.endsWith(suffix)) {
      return true
    }
  }
  return false
}

/** Finds a local folder workspace belonging to the given Bot (preferring `.orca/bots/` folders). */
export function findBotHomeWorkspace(
  workspaces: readonly ListedWorkspace[],
  botName: string,
  botId?: string
): ListedWorkspace | undefined {
  const folders = workspaces.filter((ws) => isLocalWorkspace(ws) && ws.kind === 'folder')
  const needles = [botName, botId].filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
  if (needles.length === 0) {
    return undefined
  }
  const matchesAny = (ws: ListedWorkspace) => needles.some((needle) => matchesLabel(ws, needle))
  return (
    folders.find((ws) => isUnderBotsDir(ws.path) && matchesAny(ws)) ??
    folders.find((ws) => matchesAny(ws))
  )
}

export interface ResolveFallbackOptions {
  workspaces: readonly ListedWorkspace[]
  fallbackSetting: string
  lastWorkspaceId?: string | null
  bots?: readonly LocalBot[]
}

/**
 * Picks a local workspace to open when Focus Todo is triggered from a full-page view (`no_workspace`):
 * 1. Explicit `fallbackWorkspace` setting (name, project, path / `~/...` suffix, or local Bot name).
 * 2. Last focused workspace remembered by the worker (if still present).
 * 3. First local Bot Home folder workspace, or else the first local workspace.
 */
export function resolveFallbackWorkspace(options: ResolveFallbackOptions): ListedWorkspace | undefined {
  const local = options.workspaces.filter(isLocalWorkspace)
  if (local.length === 0) {
    return undefined
  }
  const bots = options.bots ?? []
  const setting = options.fallbackSetting.trim()
  if (setting) {
    const direct = local.find((ws) => matchesSetting(ws, setting))
    if (direct) {
      return direct
    }
    const matchedBot = bots.find(
      (bot) => bot.name.toLowerCase() === setting.toLowerCase() || bot.id.toLowerCase() === setting.toLowerCase()
    )
    if (matchedBot) {
      const botHome = findBotHomeWorkspace(local, matchedBot.name, matchedBot.id)
      if (botHome) {
        return botHome
      }
    }
  }
  if (options.lastWorkspaceId) {
    const remembered = local.find((ws) => ws.id === options.lastWorkspaceId)
    if (remembered) {
      return remembered
    }
  }
  return local.find((ws) => isBotHomeWorkspace(ws, bots)) ?? local[0]
}

export function isNoWorkspaceError(error: unknown): boolean {
  if (error && typeof error === 'object' && (error as { code?: unknown }).code === 'no_workspace') {
    return true
  }
  const message = error instanceof Error ? error.message : String(error)
  return /\bno_workspace\b|no workspace|open a workspace/i.test(message)
}
