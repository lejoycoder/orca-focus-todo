// Fetches Orca local bots and their items via the `orca` CLI JSON interface, and applies live
// status updates to bound to-dos. Remote paired-server bots (with a `server` field) are skipped
// so an offline peer machine never stalls local polling.
import { withDone } from '../core/todos.ts'
import { BOT_ITEM_STATUSES, type BotItemBinding, type BotItemStatus, type Todo } from '../core/types.ts'
import type { OrcaCli } from './cli.ts'

const BOT_LIST_TIMEOUT_MS = 6_000
const ITEM_LIST_TIMEOUT_MS = 8_000
const ITEM_SHOW_TIMEOUT_MS = 6_000
const MAX_SUMMARY_LENGTH = 180

export interface LocalBot {
  id: string
  name: string
  agent?: string
  paused?: boolean
}

export interface BotItemInfo {
  uid: string
  number: number
  botId?: string
  botName: string
  title: string
  status: BotItemStatus
  summary?: string
  chatId?: string
  chatTitle?: string
  updatedAt?: number
  closedAt?: number | null
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function cleanLine(text: string): string | undefined {
  const compact = text.replace(/\s+/g, ' ').trim()
  if (!compact) {
    return undefined
  }
  return compact.length > MAX_SUMMARY_LENGTH ? `${compact.slice(0, MAX_SUMMARY_LENGTH - 1)}…` : compact
}

function extractText(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return cleanLine(value)
  }
  if (!value || typeof value !== 'object') {
    return undefined
  }
  const obj = value as Record<string, unknown>
  for (const key of ['text', 'prompt', 'message', 'summary'] as const) {
    if (typeof obj[key] === 'string') {
      const found = cleanLine(obj[key])
      if (found) {
        return found
      }
    }
  }
  if (Array.isArray(obj.questions)) {
    for (const q of obj.questions) {
      const found = extractText(q)
      if (found) {
        return found
      }
    }
  }
  return undefined
}

/** Filters `orca bot list --json` output to local bots only (skips remote paired-server bots). */
export function parseLocalBots(raw: unknown): LocalBot[] {
  const bots = Array.isArray((raw as { bots?: unknown })?.bots) ? ((raw as { bots: unknown[] }).bots) : []
  const result: LocalBot[] = []
  for (const entry of bots) {
    if (!entry || typeof entry !== 'object') {
      continue
    }
    const bot = entry as Record<string, unknown>
    // Skip remote bots belonging to paired servers so offline peers cannot stall polling.
    if (bot.server != null) {
      continue
    }
    const id = typeof bot.id === 'string' ? bot.id.trim() : ''
    const name = typeof bot.name === 'string' ? bot.name.trim() : ''
    if (!id || !name) {
      continue
    }
    result.push({
      id,
      name,
      ...(typeof bot.agent === 'string' && bot.agent ? { agent: bot.agent } : {}),
      ...(typeof bot.paused === 'boolean' ? { paused: bot.paused } : {})
    })
  }
  return result
}

/** Parses one raw item from `orca bot item list` or `orca bot item show` at the CLI boundary. */
export function parseBotItem(raw: unknown, fallbackBotName = ''): BotItemInfo | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const item = raw as Record<string, unknown>
  const uid = typeof item.uid === 'string' ? item.uid.trim() : ''
  const number = typeof item.number === 'number' && Number.isInteger(item.number) && item.number > 0 ? item.number : 0
  const status =
    typeof item.status === 'string' && (BOT_ITEM_STATUSES as readonly string[]).includes(item.status)
      ? (item.status as BotItemStatus)
      : null
  if (!uid || !number || !status) {
    return null
  }
  const owner = item.owner && typeof item.owner === 'object' ? (item.owner as Record<string, unknown>) : null
  const botName = (typeof owner?.name === 'string' && owner.name.trim()) || fallbackBotName.trim()
  if (!botName) {
    return null
  }
  const botId = typeof owner?.botId === 'string' && owner.botId.trim() ? owner.botId.trim() : undefined
  const title = (typeof item.title === 'string' ? cleanLine(item.title) : undefined) ?? `Item #${number}`
  const summary =
    status === 'needs_you'
      ? extractText(item.question) ?? extractText(item.wait)
      : status === 'waiting'
        ? extractText(item.wait)
        : status === 'canceled'
          ? extractText(item.closeNote)
          : undefined
  const chat = item.chat && typeof item.chat === 'object' ? (item.chat as Record<string, unknown>) : null
  const chatId = typeof chat?.id === 'string' && chat.id.trim() ? chat.id.trim() : undefined
  const chatTitle = typeof chat?.title === 'string' ? cleanLine(chat.title) : undefined
  const updatedAt = typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt) ? item.updatedAt : undefined
  const closedAt =
    item.closedAt === null || (typeof item.closedAt === 'number' && Number.isFinite(item.closedAt))
      ? (item.closedAt as number | null)
      : undefined
  return {
    uid,
    number,
    ...(botId ? { botId } : {}),
    botName,
    title,
    status,
    ...(summary ? { summary } : {}),
    ...(chatId ? { chatId } : {}),
    ...(chatTitle ? { chatTitle } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
    ...(closedAt !== undefined ? { closedAt } : {})
  }
}

function sortItems(items: readonly BotItemInfo[]): BotItemInfo[] {
  const rank = (status: BotItemStatus) => BOT_ITEM_STATUSES.indexOf(status)
  return [...items].sort(
    (a, b) => rank(a.status) - rank(b.status) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || b.number - a.number
  )
}

function itemKey(botName: string, itemNumber: number): string {
  return `${botName.toLowerCase()}#${itemNumber}`
}

/**
 * Fetches all local bots and their items (up to 100 per bot), plus fallback `item show` lookups
 * for any non-archived bound to-dos whose items fell outside the first 100.
 */
export async function fetchBotItems(
  cli: OrcaCli,
  boundTodos: readonly Todo[],
  log: (message: string) => void
): Promise<{ bots: LocalBot[]; items: BotItemInfo[] }> {
  const listedBots = await cli(['bot', 'list'], { timeoutMs: BOT_LIST_TIMEOUT_MS })
  const bots = parseLocalBots(listedBots)

  const byUid = new Map<string, BotItemInfo>()
  const byBotNum = new Map<string, BotItemInfo>()
  const record = (item: BotItemInfo) => {
    const existing = byUid.get(item.uid)
    if (!existing || (item.updatedAt ?? 0) >= (existing.updatedAt ?? 0)) {
      byUid.set(item.uid, item)
      byBotNum.set(itemKey(item.botName, item.number), item)
    }
  }

  await Promise.all(
    bots.map(async (bot) => {
      try {
        const answer = await cli(['bot', 'item', 'list', '--bot', bot.name, '--all', '--limit', '100'], {
          timeoutMs: ITEM_LIST_TIMEOUT_MS
        })
        const rawItems = Array.isArray((answer as { items?: unknown })?.items)
          ? ((answer as { items: unknown[] }).items)
          : []
        const fallbackName =
          typeof (answer as { botName?: unknown })?.botName === 'string'
            ? ((answer as { botName: string }).botName)
            : bot.name
        for (const rawItem of rawItems) {
          const parsed = parseBotItem(rawItem, fallbackName)
          if (parsed) {
            record(parsed)
          }
        }
      } catch (error) {
        log(`could not list items for bot ${bot.name}: ${messageOf(error)}`)
      }
    })
  )

  // Fallback `orca bot item show` for bound items not in the first 100 of their bot.
  const missingLookups = new Map<string, BotItemBinding>()
  for (const todo of boundTodos) {
    const binding = todo.botItem
    if (!binding || todo.archivedAt !== undefined) {
      continue
    }
    const found = (binding.uid ? byUid.get(binding.uid) : undefined) ?? byBotNum.get(itemKey(binding.botName, binding.itemNumber))
    if (!found) {
      const lookupId = binding.uid ?? String(binding.itemNumber)
      if (!missingLookups.has(lookupId)) {
        missingLookups.set(lookupId, binding)
      }
    }
  }

  await Promise.all(
    [...missingLookups].map(async ([lookupId, binding]) => {
      try {
        const answer = await cli(['bot', 'item', 'show', lookupId], { timeoutMs: ITEM_SHOW_TIMEOUT_MS })
        const rawItem = (answer as { item?: unknown })?.item ?? answer
        const parsed = parseBotItem(rawItem, binding.botName)
        if (parsed && (binding.uid || parsed.botName.toLowerCase() === binding.botName.toLowerCase())) {
          record(parsed)
        }
      } catch (error) {
        log(`could not refresh bound item ${binding.botName} #${binding.itemNumber}: ${messageOf(error)}`)
      }
    })
  )

  return { bots, items: sortItems([...byUid.values()]) }
}

export interface ApplyBotItemsOptions {
  autoTickOnItemDone: boolean
  now: number
}

export interface ApplyBotItemsResult {
  todos: readonly Todo[]
  /** Open to-dos whose bound item transitioned from non-needs_you to needs_you. */
  becameNeedsYou: Todo[]
  /** Open to-dos automatically ticked because their bound item reached `done`. */
  autoTicked: Todo[]
}

/**
 * Applies synced Bot Item statuses to bound to-dos. Returns the exact same `todos` array
 * reference when nothing changed so callers skip redundant storage writes.
 */
export function applyBotItems(
  todos: readonly Todo[],
  items: readonly BotItemInfo[],
  options: ApplyBotItemsOptions
): ApplyBotItemsResult {
  if (items.length === 0) {
    return { todos, becameNeedsYou: [], autoTicked: [] }
  }
  const byUid = new Map<string, BotItemInfo>()
  const byBotNum = new Map<string, BotItemInfo>()
  for (const item of items) {
    byUid.set(item.uid, item)
    byBotNum.set(itemKey(item.botName, item.number), item)
  }

  let changed = false
  const becameNeedsYou: Todo[] = []
  const autoTicked: Todo[] = []

  const next = todos.map((todo) => {
    const binding = todo.botItem
    if (!binding || todo.archivedAt !== undefined) {
      return todo
    }
    const found = (binding.uid ? byUid.get(binding.uid) : undefined) ?? byBotNum.get(itemKey(binding.botName, binding.itemNumber))
    if (!found) {
      return todo
    }

    const prevStatus = binding.status
    const shouldAutoTick = options.autoTickOnItemDone && !todo.done && found.status === 'done' && prevStatus !== 'done'
    const autoTickedFlag = shouldAutoTick ? true : binding.autoTicked === true && todo.done ? true : undefined

    const sameSnapshot =
      binding.botName === found.botName &&
      binding.itemNumber === found.number &&
      binding.uid === found.uid &&
      binding.botId === found.botId &&
      binding.chatId === found.chatId &&
      binding.status === found.status &&
      binding.title === found.title &&
      binding.summary === found.summary &&
      binding.updatedAt === found.updatedAt &&
      binding.autoTicked === autoTickedFlag

    if (sameSnapshot && !shouldAutoTick) {
      return todo
    }

    const updatedBinding: BotItemBinding = {
      botName: found.botName,
      itemNumber: found.number,
      uid: found.uid,
      ...(found.botId ? { botId: found.botId } : {}),
      ...(found.chatId ? { chatId: found.chatId } : {}),
      status: found.status,
      title: found.title,
      ...(found.summary ? { summary: found.summary } : {}),
      ...(found.updatedAt !== undefined ? { updatedAt: found.updatedAt } : {}),
      syncedAt: options.now,
      ...(autoTickedFlag ? { autoTicked: true } : {})
    }

    let updated: Todo = { ...todo, botItem: updatedBinding }
    if (shouldAutoTick) {
      updated = withDone(updated, true, options.now)
      autoTicked.push(updated)
    } else if (!todo.done && found.status === 'needs_you' && prevStatus !== 'needs_you') {
      becameNeedsYou.push(updated)
    }
    changed = true
    return updated
  })

  return {
    todos: changed ? next : todos,
    becameNeedsYou,
    autoTicked
  }
}
