// The data model, shared by the panel and the worker.
import type { Hue } from './palette.ts'

/** Most pressing first. `none` is a task without a flag. */
export const PRIORITIES = ['urgent', 'high', 'medium', 'low', 'none'] as const
export type Priority = (typeof PRIORITIES)[number]

/** Status values of an Orca Bot Item, ordered by urgency for display. */
export const BOT_ITEM_STATUSES = [
  'needs_you',
  'in_progress',
  'waiting',
  'planned',
  'done',
  'canceled'
] as const
export type BotItemStatus = (typeof BOT_ITEM_STATUSES)[number]

/** A Bot Item bound to a to-do: persistent identity plus the latest synced status snapshot. */
export interface BotItemBinding {
  /** Local bot name (e.g. `CEO`, `小星`, `Turtle`). */
  botName: string
  /** Numeric item number within the bot (e.g. `276`). */
  itemNumber: number
  /** Stable Orca item UID, when known. */
  uid?: string
  /** Stable Orca bot ID, when known. */
  botId?: string
  /** Associated Orca chat ID for direct jump, when known. */
  chatId?: string
  /** Latest synced item status. */
  status?: BotItemStatus
  /** Latest synced item title. */
  title?: string
  /** Short status context: question for `needs_you`, wait text for `waiting`, closeNote for `canceled`. */
  summary?: string
  /** Full status context (question/wait/closeNote) preserved for hover tooltips without 180-char truncation. */
  detail?: string
  /** Item's updatedAt timestamp (ms) from Orca. */
  updatedAt?: number
  /** When Focus Todo last synced this item (ms). */
  syncedAt?: number
  /** Set when Focus Todo auto-ticked this to-do upon the bound item reaching `done`. */
  autoTicked?: boolean
}

/** A target Bot bound to a to-do at creation/edit time (local or paired remote bot). */
export interface BotBinding {
  /** Bot display name (e.g. `小星`, `CEO`, `副机管家`). */
  name: string
  /** Stable Orca bot ID, when known. */
  id?: string
  /** Paired remote server identifier (e.g. `office-laptop`), absent for local bots. */
  server?: string
}

/** A Bot chat link created by manual binding or Scheme B send, kept as a clickable backlink on the to-do. */
export interface BotChatLink {
  /** Bot name owning this chat. */
  botName: string
  /** Stable Orca bot ID, when known. */
  botId?: string
  /** Orca chat ID for direct jump and continuing the chat, when resolved. */
  chatId?: string
  /** Chat title, when known. */
  title?: string
  /** Timestamp (ms) when the chat was bound or last sent to. */
  sentAt: number
  /** Paired remote server identifier when sent to a remote Bot. */
  server?: string
  /** Orca orchestration message ID returned by `orca orchestration send`. */
  messageId?: string
  /** Set when the user manually unbinds a Bot Item from this chat, preventing polling from re-binding it. */
  autoBindSuppressed?: boolean
}

export interface Todo {
  id: string
  /** A short address such as `WEB-12`, given once and kept: its project's prefix and a number. */
  ref?: string
  /** Markdown. */
  text: string
  done: boolean
  createdAt: number
  /** Legacy project tag preserved for backward compatibility with older store.json files. */
  project?: string
  /** Target Bot bound to this to-do (local or remote). */
  bot?: BotBinding
  /** Clickable Bot chat link created by manual binding or Scheme B send. */
  botChat?: BotChatLink
  /** Absent means `none`. */
  priority?: Priority
  /** Free labels, without the `#`. */
  tags?: string[]
  /** The day it is due, as `YYYY-MM-DD` in local time. */
  due?: string
  /** When it was marked done. */
  doneAt?: number
  /** When it was archived: out of the lists, still searchable under "Archived". */
  archivedAt?: number
  /** The list it belongs to; absent means the first list (`DEFAULT_LIST`). */
  list?: string
  /** Bound Orca Bot Item and its latest synced state. */
  botItem?: BotItemBinding
  /** The card's tint, picked by the person; absent is the panel's own card color. */
  color?: Hue
}

/** A named top-level category (list) of to-dos. The first one always has id `DEFAULT_LIST`. */
export interface TodoList {
  id: string
  title: string
  /** The project new to-dos in this category start with. Absent: guessed from title. Empty: none. */
  project?: string
}

/** The id of the list every installation starts with. */
export const DEFAULT_LIST = 'default'

/** The storage keys both sides read. */
export const TODOS_KEY = 'todos'
export const PREFS_KEY = 'prefs'
