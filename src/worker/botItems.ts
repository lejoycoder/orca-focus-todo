// Fetches Orca local bots and their items via the `orca` CLI JSON interface, and applies live
// status updates to bound to-dos. Remote paired-server bots (with a `server` field) are skipped
// so an offline peer machine never stalls local polling.
import { sameLocalBot, stripBotChatTitlePrefix, titleOf, withDone } from '../core/todos.ts'
import { BOT_ITEM_STATUSES, type BotChatLink, type BotItemBinding, type BotItemStatus, type Todo } from '../core/types.ts'
import type { OrcaCli } from './cli.ts'

const BOT_LIST_TIMEOUT_MS = 6_000
const BOT_CHATS_TIMEOUT_MS = 6_000
const ITEM_LIST_TIMEOUT_MS = 8_000
const ITEM_SHOW_TIMEOUT_MS = 6_000
const MAX_SUMMARY_LENGTH = 180
const MAX_DETAIL_LENGTH = 800

export interface LocalBot {
  id: string
  name: string
  agent?: string
  paused?: boolean
}

/** A Bot selectable for binding or one-click send (includes paired remote bots with `server`). */
export interface AvailableBot extends LocalBot {
  server?: string
}

export interface BotChatSummary {
  id: string
  title?: string
  lastActivityAt?: number
  lastAsked?: string
  home?: boolean
  closed?: boolean
}

/** An active local Bot chat enriched with its owning Bot identity for manual binding. */
export interface BotChatInfo extends BotChatSummary {
  botId?: string
  botName: string
}

export interface BotItemInfo {
  uid: string
  number: number
  botId?: string
  botName: string
  title: string
  status: BotItemStatus
  summary?: string
  detail?: string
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

function cleanDetail(text: string): string | undefined {
  const normalized = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (!normalized) {
    return undefined
  }
  return normalized.length > MAX_DETAIL_LENGTH ? `${normalized.slice(0, MAX_DETAIL_LENGTH - 1)}…` : normalized
}

function extractText(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return cleanLine(value)
  }
  if (!value || typeof value !== 'object') {
    return undefined
  }
  const obj = value as Record<string, unknown>
  for (const key of ['question', 'text', 'prompt', 'message', 'summary'] as const) {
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

function extractNeedsYouSummary(question: unknown, wait: unknown): string | undefined {
  if (question && typeof question === 'object') {
    const obj = question as Record<string, unknown>
    if (Array.isArray(obj.decisions)) {
      for (const decision of obj.decisions) {
        if (decision && typeof decision === 'object') {
          const d = decision as Record<string, unknown>
          for (const key of ['question', 'prompt', 'text'] as const) {
            if (typeof d[key] === 'string') {
              const found = cleanLine(d[key])
              if (found) {
                return found
              }
            }
          }
        }
      }
    }
    if (typeof obj.gist === 'string') {
      const gist = cleanLine(obj.gist)
      if (gist) {
        return gist
      }
    }
  }
  return extractText(question) ?? extractText(wait)
}

function extractDetail(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return cleanDetail(value)
  }
  if (!value || typeof value !== 'object') {
    return undefined
  }
  const obj = value as Record<string, unknown>
  if (typeof obj.text === 'string') {
    const full = cleanDetail(obj.text)
    if (full) {
      return full
    }
  }
  const parts: string[] = []
  const pushUnique = (candidate: string | undefined) => {
    if (!candidate) {
      return
    }
    if (!parts.some((existing) => existing === candidate || existing.includes(candidate))) {
      parts.push(candidate)
    }
  }
  for (const key of ['gist', 'prompt', 'message', 'summary'] as const) {
    if (typeof obj[key] === 'string') {
      pushUnique(cleanDetail(obj[key]))
    }
  }
  if (Array.isArray(obj.decisions)) {
    for (const decision of obj.decisions) {
      if (decision && typeof decision === 'object') {
        const d = decision as Record<string, unknown>
        for (const key of ['question', 'prompt', 'text'] as const) {
          if (typeof d[key] === 'string') {
            pushUnique(cleanDetail(d[key]))
            break
          }
        }
      }
    }
  }
  if (Array.isArray(obj.questions)) {
    for (const q of obj.questions) {
      pushUnique(extractDetail(q))
    }
  }
  return parts.length > 0 ? cleanDetail(parts.join('\n')) : undefined
}

function extractServer(raw: unknown): string | undefined {
  if (typeof raw === 'string' && raw.trim()) {
    return raw.trim()
  }
  if (!raw || typeof raw !== 'object') {
    return undefined
  }
  const obj = raw as Record<string, unknown>
  for (const key of ['on', 'name'] as const) {
    if (typeof obj[key] === 'string' && obj[key].trim()) {
      return obj[key].trim()
    }
  }
  return undefined
}

/** Parses all available bots from `orca bot list --json`, including paired remote bots with `server`. */
export function parseAvailableBots(raw: unknown): AvailableBot[] {
  const bots = Array.isArray((raw as { bots?: unknown })?.bots) ? ((raw as { bots: unknown[] }).bots) : []
  const result: AvailableBot[] = []
  for (const entry of bots) {
    if (!entry || typeof entry !== 'object') {
      continue
    }
    const bot = entry as Record<string, unknown>
    const id = typeof bot.id === 'string' ? bot.id.trim() : ''
    const name = typeof bot.name === 'string' ? bot.name.trim() : ''
    if (!id || !name) {
      continue
    }
    const server = extractServer(bot.server)
    result.push({
      id,
      name,
      ...(typeof bot.agent === 'string' && bot.agent ? { agent: bot.agent } : {}),
      ...(typeof bot.paused === 'boolean' ? { paused: bot.paused } : {}),
      ...(server ? { server } : {})
    })
  }
  return result
}

/** Filters `orca bot list --json` output to local bots only (skips remote paired-server bots). */
export function parseLocalBots(raw: unknown): LocalBot[] {
  return parseAvailableBots(raw)
    .filter((bot) => !bot.server)
    .map(({ server: _server, ...local }) => local)
}

/** Parses `orca bot chats --bot <name> --json` output. */
export function parseBotChats(raw: unknown): BotChatSummary[] {
  const chats = Array.isArray((raw as { chats?: unknown })?.chats) ? ((raw as { chats: unknown[] }).chats) : []
  const result: BotChatSummary[] = []
  for (const entry of chats) {
    if (!entry || typeof entry !== 'object') {
      continue
    }
    const chat = entry as Record<string, unknown>
    const id = typeof chat.id === 'string' ? chat.id.trim() : ''
    if (!id) {
      continue
    }
    result.push({
      id,
      ...(typeof chat.title === 'string' && chat.title.trim() ? { title: chat.title.trim() } : {}),
      ...(typeof chat.lastActivityAt === 'number' && Number.isFinite(chat.lastActivityAt)
        ? { lastActivityAt: chat.lastActivityAt }
        : {}),
      ...(typeof chat.lastAsked === 'string' && chat.lastAsked.trim() ? { lastAsked: chat.lastAsked } : {}),
      ...(typeof chat.home === 'boolean' ? { home: chat.home } : {}),
      ...(typeof chat.closed === 'boolean' ? { closed: chat.closed } : {})
    })
  }
  return result
}

/** Extracts messageId and optional direct chatId/title from `orca orchestration send --full --json` output. */
export function extractSendMeta(raw: unknown): { messageId?: string; chatId?: string; title?: string } {
  if (!raw || typeof raw !== 'object') {
    return {}
  }
  const obj = raw as Record<string, unknown>
  const word = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
  const chat = obj.chat && typeof obj.chat === 'object' ? (obj.chat as Record<string, unknown>) : null
  const message = obj.message && typeof obj.message === 'object' ? (obj.message as Record<string, unknown>) : null
  const messageId = word(obj.messageId) ?? word(message?.id) ?? word(obj.id)
  const chatId = word(obj.chatId) ?? word(chat?.id) ?? word(obj.newChatId) ?? word(obj.targetChatId)
  const title = stripBotChatTitlePrefix(word(chat?.title) ?? word(obj.chatTitle))
  return {
    ...(messageId ? { messageId } : {}),
    ...(chatId ? { chatId } : {}),
    ...(title ? { title } : {})
  }
}

const MAX_LIFTED_SUBJECT_LENGTH = 60
const MIN_TRUNCATED_PREFIX_LENGTH = 16
const HARD_TRUNCATION_MIN_ASKED_LENGTH = 80
const FALLBACK_NEW_SUBJECT = '待办任务'
const FALLBACK_EXISTING_SUBJECT = '续发待办'
const STRUCTURAL_FIRST_LINE = /^(?:[-*+](?:\s+|$)|\d+[.)](?:\s+|$)|>|```|~~~)/

export interface MatchNewBotChatOptions {
  /** Timestamp (ms) right before `orchestration send`; required for safe matching when `beforeIds` is unavailable. */
  sendStartedAt?: number
  /** Distinguishing body snippet matched against `chat.lastAsked`, required when `isGenericSubject` is true. */
  bodyNeedle?: string
  /** Explicit flag from `buildBotSendPayload` indicating `subject` is a synthetic generic fallback label. */
  isGenericSubject?: boolean
}

function normalizeMatchText(text: string | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
}

function extractAskedBody(normalizedAsked: string, normalizedSubject: string): string {
  if (normalizedSubject) {
    for (const marker of [
      `subject: ${normalizedSubject}`,
      `todo: ${normalizedSubject}`,
      `focus-todo: ${normalizedSubject}`
    ]) {
      const idx = normalizedAsked.indexOf(marker)
      if (idx >= 0) {
        return normalizedAsked.slice(idx + marker.length).trim()
      }
    }
  }
  return normalizedAsked
}

function matchesBodyEvidence(lastAsked: string | undefined, bodyNeedle: string, subjectNeedle: string): boolean {
  if (!bodyNeedle) {
    return false
  }
  const normalizedAsked = normalizeMatchText(lastAsked)
  if (!normalizedAsked) {
    return false
  }
  if (normalizedAsked.includes(bodyNeedle)) {
    return true
  }
  // Support Orca truncating `chat.lastAsked`: compare the body portion of `lastAsked` as a prefix of `bodyNeedle`.
  const askedBody = extractAskedBody(normalizedAsked, subjectNeedle)
  if (!askedBody || askedBody.length >= bodyNeedle.length) {
    return false
  }
  const hasEllipsis = askedBody.endsWith('...') || askedBody.endsWith('…')
  if (!hasEllipsis && normalizedAsked.length < HARD_TRUNCATION_MIN_ASKED_LENGTH) {
    return false
  }
  const cleanPrefix = askedBody.replace(/(?:\.\.\.|…)+$/, '').trim()
  return cleanPrefix.length >= Math.min(bodyNeedle.length, MIN_TRUNCATED_PREFIX_LENGTH) && bodyNeedle.startsWith(cleanPrefix)
}

/**
 * Matches the newly created Bot chat after `orchestration send --chat new`.
 * Candidate selection is unified across `beforeIds` present/missing:
 * - With `beforeIds`: newly added non-home chats (`!beforeIds.has(chat.id)`).
 * - Without `beforeIds`: recent non-home chats (`lastActivityAt >= sendStartedAt` for generic subjects,
 *   or `>= sendStartedAt - 1000` for non-generic lifted subjects).
 * Matching rules:
 * - When `options.isGenericSubject === true`: requires `bodyNeedle` matching `chat.lastAsked` AND an unambiguous
 *   single candidate (`matches.length === 1`); returns `undefined` on 0 or >1 matches so concurrent/stale chats
 *   are never misbound or wrongfully renamed.
 * - Otherwise: prefers exact title / structured header matches over loose substring matches, refuses ambiguous
 *   top-score ties, and only falls back to the latest newly added chat when `beforeIds` was reliably captured.
 */
export function matchNewBotChat(
  chats: readonly BotChatSummary[],
  beforeIds: ReadonlySet<string> | undefined,
  subject: string,
  options: MatchNewBotChatOptions = {}
): BotChatSummary | undefined {
  const isGenericSubject = options.isGenericSubject === true
  const nonHome = chats.filter((chat) => chat.home !== true)
  let candidates: BotChatSummary[]
  if (beforeIds !== undefined) {
    candidates = nonHome.filter((chat) => !beforeIds.has(chat.id))
  } else {
    const sendStartedAt = options.sendStartedAt
    if (sendStartedAt === undefined || !Number.isFinite(sendStartedAt)) {
      return undefined
    }
    const minActivityAt = isGenericSubject ? sendStartedAt : sendStartedAt - 1_000
    candidates = nonHome.filter((chat) => chat.lastActivityAt !== undefined && chat.lastActivityAt >= minActivityAt)
  }
  if (candidates.length === 0) {
    return undefined
  }

  const subjectNeedle = subject.trim().toLowerCase()
  const bodyNeedle = normalizeMatchText(options.bodyNeedle)
  const byTimeDesc = (a: BotChatSummary, b: BotChatSummary) => (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0)

  if (isGenericSubject) {
    if (!bodyNeedle) {
      return undefined
    }
    const bodyMatches = candidates.filter((chat) => matchesBodyEvidence(chat.lastAsked, bodyNeedle, subjectNeedle))
    return bodyMatches.length === 1 ? bodyMatches[0] : undefined
  }

  const subjectMatchRank = (chat: BotChatSummary): number => {
    if (!subjectNeedle) {
      return 0
    }
    const rawTitle = (chat.title ?? '').trim().toLowerCase()
    const cleanTitle = (stripBotChatTitlePrefix(chat.title) ?? '').toLowerCase()
    const asked = (chat.lastAsked ?? '').toLowerCase()
    if (
      rawTitle === subjectNeedle ||
      cleanTitle === subjectNeedle ||
      rawTitle === `todo: ${subjectNeedle}` ||
      rawTitle === `focus-todo: ${subjectNeedle}` ||
      rawTitle === `subject: ${subjectNeedle}` ||
      asked.includes(`todo: ${subjectNeedle}`) ||
      asked.includes(`focus-todo: ${subjectNeedle}`) ||
      asked.includes(`subject: ${subjectNeedle}`)
    ) {
      return 2
    }
    if (rawTitle.includes(subjectNeedle) || cleanTitle.includes(subjectNeedle) || asked.includes(subjectNeedle)) {
      return 1
    }
    return 0
  }

  let maxScore = 0
  const scored = candidates.map((chat) => {
    const rank = subjectMatchRank(chat)
    const bodyHit = bodyNeedle ? matchesBodyEvidence(chat.lastAsked, bodyNeedle, subjectNeedle) : false
    const score = rank > 0 ? rank : bodyHit ? 1 : 0
    if (score > maxScore) {
      maxScore = score
    }
    return { chat, score }
  })

  if (maxScore > 0) {
    const topMatches = scored.filter((entry) => entry.score === maxScore)
    return topMatches.length === 1 ? topMatches[0].chat : undefined
  }

  return beforeIds !== undefined ? [...candidates].sort(byTimeDesc)[0] : undefined
}

export type BotSendMode = 'new' | 'existing'

export interface BotSendPayload {
  subject: string
  body?: string
  chatTitle: string
  matchNeedle: string
  /** True only when `subject` fell back to a generic label (`待办任务` / `续发待办`), never when lifted from user text. */
  isGenericSubject: boolean
}

/** Removes only leading and trailing pure-whitespace lines while preserving horizontal indentation and original line endings. */
function trimBlankLines(text: string): string {
  if (!text.trim()) {
    return ''
  }
  return text
    .replace(/^(?:[^\S\r\n]*(?:\r\n|\r|\n))+/, '')
    .replace(/(?:(?:\r\n|\r|\n)[^\S\r\n]*)+$/, '')
}

/**
 * Builds de-duplicated `--subject`, optional `--body-file` content, decoupled `chatTitle`
 * (for `chat rename` & `botChat.title`), `matchNeedle`, and explicit `isGenericSubject` for Scheme B one-click Bot send.
 */
export function buildBotSendPayload(input: {
  todo: Todo
  note?: string
  mode: BotSendMode
}): BotSendPayload {
  const chatTitle = titleOf(input.todo) || 'Focus Todo'
  const sourceText = trimBlankLines(input.todo.text) || chatTitle
  const firstBreak = /\r\n|\r|\n/.exec(sourceText)
  const firstLine = (firstBreak === null ? sourceText : sourceText.slice(0, firstBreak.index)).trim()
  const restBody = firstBreak === null ? '' : trimBlankLines(sourceText.slice(firstBreak.index + firstBreak[0].length))
  const extra = input.note?.trim() ?? ''

  const candidateSubject = firstLine.replace(/^#{1,6}(?:\s+|$)/, '').trim()
  const canLiftFirstLineToSubject =
    candidateSubject.length > 0 &&
    candidateSubject.length <= MAX_LIFTED_SUBJECT_LENGTH &&
    !STRUCTURAL_FIRST_LINE.test(firstLine) &&
    !/^-/.test(candidateSubject)

  if (canLiftFirstLineToSubject) {
    const bodyParts = [restBody, extra ? `补充说明：${extra}` : ''].filter(Boolean)
    return {
      subject: candidateSubject,
      body: bodyParts.length > 0 ? bodyParts.join('\n\n') : undefined,
      chatTitle,
      matchNeedle: candidateSubject,
      isGenericSubject: false
    }
  }

  const subject = input.mode === 'existing' ? FALLBACK_EXISTING_SUBJECT : FALLBACK_NEW_SUBJECT
  const body = extra ? `${sourceText}\n\n补充说明：${extra}` : sourceText
  const normalizedText = body.replace(/\r\n?/g, '\n')
  const matchNeedle = normalizedText.replace(/\s+/g, ' ').trim()
  return {
    subject,
    body,
    chatTitle,
    matchNeedle,
    isGenericSubject: true
  }
}

const CLOSED_CHAT_ERROR = /closed|已关闭|not[\s_-]*found|no[\s_-]*such[\s_-]*chat|invalid[\s_-]*chat|archived/i

/** Formats an error from continuing an existing chat with a clear prompt to switch to new chat when closed/missing. */
export function formatContinueChatError(error: unknown): string {
  const raw = messageOf(error)
  const code = typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : ''
  if (CLOSED_CHAT_ERROR.test(raw) || CLOSED_CHAT_ERROR.test(code)) {
    return `目标对话已关闭或不可用（${raw}），请切换到「另开新聊天」后重试。`
  }
  return raw
}

/**
 * Fetches active (non-closed) chats for local bots via `orca bot chats --bot <name> --json`.
 * Remote bots are skipped and per-bot failures are isolated; results are sorted by `lastActivityAt` desc.
 */
export async function fetchBotChats(
  cli: OrcaCli,
  options: { botName?: string },
  log: (message: string) => void
): Promise<{ bots: LocalBot[]; chats: BotChatInfo[] }> {
  const listedBots = await cli(['bot', 'list'], { timeoutMs: BOT_LIST_TIMEOUT_MS })
  const bots = parseLocalBots(listedBots)
  const wantedBot = options.botName?.trim().toLowerCase()
  const targets = wantedBot ? bots.filter((bot) => bot.name.toLowerCase() === wantedBot) : bots

  const chats: BotChatInfo[] = []
  await Promise.all(
    targets.map(async (bot) => {
      try {
        const answer = await cli(['bot', 'chats', '--bot', bot.name], { timeoutMs: BOT_CHATS_TIMEOUT_MS })
        for (const chat of parseBotChats(answer)) {
          if (chat.closed === true) {
            continue
          }
          const cleanTitle = stripBotChatTitlePrefix(chat.title)
          const { title: _rawTitle, ...restChat } = chat
          chats.push({
            ...restChat,
            ...(cleanTitle ? { title: cleanTitle } : {}),
            botId: bot.id,
            botName: bot.name
          })
        }
      } catch (error) {
        log(`could not list chats for bot ${bot.name}: ${messageOf(error)}`)
      }
    })
  )

  chats.sort((a, b) => (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0) || a.botName.localeCompare(b.botName))
  return { bots, chats }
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
      ? extractNeedsYouSummary(item.question, item.wait)
      : status === 'waiting'
        ? extractText(item.wait)
        : status === 'canceled'
          ? extractText(item.closeNote)
          : undefined
  const rawDetail =
    status === 'needs_you'
      ? extractDetail(item.question) ?? extractDetail(item.wait)
      : status === 'waiting'
        ? extractDetail(item.wait)
        : status === 'canceled'
          ? extractDetail(item.closeNote)
          : undefined
  const detail = rawDetail && rawDetail !== summary ? rawDetail : undefined
  const chat = item.chat && typeof item.chat === 'object' ? (item.chat as Record<string, unknown>) : null
  const chatId = typeof chat?.id === 'string' && chat.id.trim() ? chat.id.trim() : undefined
  const chatTitle = typeof chat?.title === 'string' ? stripBotChatTitlePrefix(cleanLine(chat.title)) : undefined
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
    ...(detail ? { detail } : {}),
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
): Promise<{ bots: LocalBot[]; allBots: AvailableBot[]; items: BotItemInfo[] }> {
  const listedBots = await cli(['bot', 'list'], { timeoutMs: BOT_LIST_TIMEOUT_MS })
  const allBots = parseAvailableBots(listedBots)
  const bots = allBots.filter((bot) => !bot.server).map(({ server: _server, ...local }) => local)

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

  return { bots, allBots, items: sortItems([...byUid.values()]) }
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

const AUTO_BIND_STATUS_RANK: Record<BotItemStatus, number> = {
  needs_you: 0,
  in_progress: 1,
  waiting: 2,
  planned: 3,
  // Closed items tie on status rank so the most recently updated closed item wins.
  done: 4,
  canceled: 4
}

function pickAutoBindItem(candidates: readonly BotItemInfo[], botChat: BotChatLink): BotItemInfo | undefined {
  let best: BotItemInfo | undefined
  for (const item of candidates) {
    if (!sameLocalBot({ name: item.botName, id: item.botId }, { name: botChat.botName, id: botChat.botId, server: botChat.server })) {
      continue
    }
    if (!best) {
      best = item
      continue
    }
    const rankDiff = AUTO_BIND_STATUS_RANK[item.status] - AUTO_BIND_STATUS_RANK[best.status]
    if (
      rankDiff < 0 ||
      (rankDiff === 0 &&
        ((item.updatedAt ?? 0) > (best.updatedAt ?? 0) ||
          ((item.updatedAt ?? 0) === (best.updatedAt ?? 0) && item.number > best.number)))
    ) {
      best = item
    }
  }
  return best
}

/**
 * Applies synced Bot Item statuses to bound to-dos, and auto-binds unbound local `botChat`
 * to-dos when an item appears in the same `chatId` (unless `autoBindSuppressed` is set).
 * Returns the exact same `todos` array reference when nothing changed so callers skip redundant writes.
 */
export function applyBotItems(
  todos: readonly Todo[],
  items: readonly BotItemInfo[],
  options: ApplyBotItemsOptions
): ApplyBotItemsResult {
  const byUid = new Map<string, BotItemInfo>()
  const byBotNum = new Map<string, BotItemInfo>()
  const byChatId = new Map<string, BotItemInfo[]>()
  for (const item of items) {
    byUid.set(item.uid, item)
    byBotNum.set(itemKey(item.botName, item.number), item)
    if (item.chatId) {
      const bucket = byChatId.get(item.chatId)
      if (bucket) {
        bucket.push(item)
      } else {
        byChatId.set(item.chatId, [item])
      }
    }
  }

  let changed = false
  const becameNeedsYou: Todo[] = []
  const autoTicked: Todo[] = []

  const next = todos.map((todo) => {
    if (todo.archivedAt !== undefined) {
      return todo
    }
    let currentTodo = todo
    if (todo.botChat?.title !== undefined) {
      const cleanedTitle = stripBotChatTitlePrefix(todo.botChat.title)
      if (cleanedTitle !== todo.botChat.title) {
        const { title: _oldTitle, ...restChat } = todo.botChat
        currentTodo = {
          ...todo,
          botChat: cleanedTitle ? { ...restChat, title: cleanedTitle } : restChat
        }
        changed = true
      }
    }
    if (items.length === 0) {
      return currentTodo
    }
    const binding = currentTodo.botItem
    let found: BotItemInfo | undefined
    if (binding) {
      found = (binding.uid ? byUid.get(binding.uid) : undefined) ?? byBotNum.get(itemKey(binding.botName, binding.itemNumber))
    } else if (currentTodo.botChat?.chatId && !currentTodo.botChat.server && currentTodo.botChat.autoBindSuppressed !== true) {
      const candidates = byChatId.get(currentTodo.botChat.chatId)
      if (candidates) {
        found = pickAutoBindItem(candidates, currentTodo.botChat)
      }
    }
    if (!found) {
      return currentTodo
    }

    const prevStatus = binding?.status
    const shouldAutoTick = options.autoTickOnItemDone && !currentTodo.done && found.status === 'done' && prevStatus !== 'done'
    const autoTickedFlag = shouldAutoTick ? true : binding?.autoTicked === true && currentTodo.done ? true : undefined

    const sameSnapshot =
      binding !== undefined &&
      binding.botName === found.botName &&
      binding.itemNumber === found.number &&
      binding.uid === found.uid &&
      binding.botId === found.botId &&
      binding.chatId === found.chatId &&
      binding.status === found.status &&
      binding.title === found.title &&
      binding.summary === found.summary &&
      binding.detail === found.detail &&
      binding.updatedAt === found.updatedAt &&
      binding.autoTicked === autoTickedFlag

    if (sameSnapshot && !shouldAutoTick) {
      return currentTodo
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
      ...(found.detail ? { detail: found.detail } : {}),
      ...(found.updatedAt !== undefined ? { updatedAt: found.updatedAt } : {}),
      syncedAt: options.now,
      ...(autoTickedFlag ? { autoTicked: true } : {})
    }

    let updated: Todo = { ...currentTodo, botItem: updatedBinding }
    if (shouldAutoTick) {
      updated = withDone(updated, true, options.now)
      autoTicked.push(updated)
    } else if (!currentTodo.done && found.status === 'needs_you' && prevStatus !== 'needs_you') {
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
