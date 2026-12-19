// Thin zero-dependency CLI for Focus Todo, reading and updating store.json under the shared lock.
import { findTodo } from '../core/refs.ts'
import { categoryStats, emptyStore, findCategory, type FocusTodoStore } from '../core/store.ts'
import { cleanTags, listOf, priorityOf, titleOf, withDone } from '../core/todos.ts'
import { DEFAULT_LIST, PRIORITIES, type BotBinding, type BotItemBinding, type Priority, type Todo, type TodoList } from '../core/types.ts'
import { readStoreFile, resolveStoreDir, updateStoreFile } from '../worker/store.ts'

export interface CliOutput {
  code: number
  stdout: string
  stderr: string
}

const USAGE = `Usage: focus-todo <command> [options]

Commands:
  categories [--json]
  list [--category <id|title>] [--bot <name|none>] [--open|--done|--all|--archived] [--json]
  add <text> [--category <id|title>] [--priority urgent|high|medium|low|none]
             [--due YYYY-MM-DD] [--tag <t> ...] [--bot <name|none>] [--item <Bot#N>] [--json]
  done <id|ref> [--undo] [--json]
  move <id|ref> --category <id|title> [--json]
  update <id|ref> [--text <t>] [--category <id|title>] [--priority <p>]
                  [--due <YYYY-MM-DD|none>] [--tag <t> ...] [--clear-tags]
                  [--bot <name|none>] [--item <Bot#N|none>] [--json]
`

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const ITEM_RE = /^(.+?)\s*#([1-9]\d*)$/

function isValidDay(value: string): boolean {
  const match = DAY_RE.exec(value)
  if (!match) {
    return false
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const d = new Date(Date.UTC(year, month - 1, day))
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day
}

function parsePriorityArg(value: string): Priority {
  const lower = value.trim().toLowerCase()
  if ((PRIORITIES as readonly string[]).includes(lower)) {
    return lower as Priority
  }
  throw new Error(`Invalid priority "${value}". Expected one of: ${PRIORITIES.join(', ')}.`)
}

function parseDueArg(value: string, allowNone: boolean): string | null {
  const trimmed = value.trim()
  if (allowNone && trimmed.toLowerCase() === 'none') {
    return null
  }
  if (!isValidDay(trimmed)) {
    throw new Error(`Invalid due date "${value}". Expected YYYY-MM-DD${allowNone ? ' or none' : ''}.`)
  }
  return trimmed
}

function parseBotArg(value: string): BotBinding | null {
  const trimmed = value.trim()
  if (!trimmed || trimmed.toLowerCase() === 'none') {
    return null
  }
  return { name: trimmed }
}

function parseItemArg(value: string, allowNone: boolean): BotItemBinding | null {
  const trimmed = value.trim()
  if (allowNone && trimmed.toLowerCase() === 'none') {
    return null
  }
  const match = ITEM_RE.exec(trimmed)
  if (!match || !match[1].trim()) {
    throw new Error(`Invalid item "${value}". Expected <BotName>#<Number>${allowNone ? ' or none' : ''}.`)
  }
  return { botName: match[1].trim(), itemNumber: Number(match[2]) }
}

function newCliId(): string {
  return `${Date.now().toString(36)}-${process.pid.toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

interface ParsedArgs {
  positionals: string[]
  flags: Map<string, string[]>
  booleans: Set<string>
}

function parseArgs(
  argv: readonly string[],
  valueFlags: ReadonlySet<string>,
  boolFlags: ReadonlySet<string>
): ParsedArgs {
  const positionals: string[] = []
  const flags = new Map<string, string[]>()
  const booleans = new Set<string>()

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]
    if (token === '--') {
      positionals.push(...argv.slice(i + 1))
      break
    }
    if (!token.startsWith('--') || token.length === 2) {
      positionals.push(token)
      continue
    }
    const eq = token.indexOf('=')
    const name = eq === -1 ? token.slice(2) : token.slice(2, eq)
    if (boolFlags.has(name)) {
      if (eq !== -1) {
        throw new Error(`Flag --${name} does not take a value.`)
      }
      booleans.add(name)
      continue
    }
    if (valueFlags.has(name)) {
      const val = eq === -1 ? argv[++i] : token.slice(eq + 1)
      if (val === undefined) {
        throw new Error(`Missing value for --${name}.`)
      }
      const list = flags.get(name) ?? []
      list.push(val)
      flags.set(name, list)
      continue
    }
    throw new Error(`Unknown option "--${name}".`)
  }
  return { positionals, flags, booleans }
}

function lastFlag(parsed: ParsedArgs, name: string): string | undefined {
  const values = parsed.flags.get(name)
  return values ? values[values.length - 1] : undefined
}

function todoForOutput(todo: Todo): Todo & { list: string } {
  return { ...todo, list: listOf(todo) }
}

function categoryForOutput(cat: TodoList): { id: string; title: string; isDefault: boolean } {
  return { id: cat.id, title: cat.title, isDefault: cat.id === DEFAULT_LIST }
}

function formatTodoLine(todo: Todo, lists: readonly TodoList[]): string {
  const mark = todo.done ? '[x]' : '[ ]'
  const ref = todo.ref ? `${todo.ref} ` : ''
  const cat = lists.find((l) => l.id === listOf(todo))?.title ?? DEFAULT_LIST
  const prio = priorityOf(todo) !== 'none' ? ` !${priorityOf(todo)}` : ''
  const due = todo.due ? ` due:${todo.due}` : ''
  const bot = todo.bot ? ` @bot:${todo.bot.name}${todo.bot.server ? `@${todo.bot.server}` : ''}` : ''
  const proj = todo.project ? ` @${todo.project}` : ''
  const tags = (todo.tags ?? []).map((t) => ` #${t}`).join('')
  const item = todo.botItem ? ` [${todo.botItem.botName}#${todo.botItem.itemNumber}]` : ''
  return `${mark} ${ref}${titleOf(todo)} (${cat})${prio}${due}${bot}${proj}${tags}${item}`
}

function ok(json: boolean, payload: unknown, text: string): CliOutput {
  return {
    code: 0,
    stdout: json ? `${JSON.stringify(payload, null, 2)}\n` : text ? `${text}\n` : '',
    stderr: ''
  }
}

function fail(json: boolean, message: string): CliOutput {
  return {
    code: 1,
    stdout: '',
    stderr: json ? `${JSON.stringify({ error: message })}\n` : `Error: ${message}\n`
  }
}

function requireCategory(lists: readonly TodoList[], query: string): TodoList {
  const found = findCategory(lists, query)
  if (!found) {
    const names = lists.map((l) => `${l.title} (${l.id})`).join(', ')
    throw new Error(`Category "${query}" not found. Existing categories: ${names}.`)
  }
  return found
}

function requireTodo(store: FocusTodoStore, refOrId: string): Todo {
  const found = findTodo(store.todos, refOrId.trim())
  if (!found) {
    throw new Error(`To-do "${refOrId}" not found.`)
  }
  return found
}

export async function runCli(argv: readonly string[], storeDirOverride?: string): Promise<CliOutput> {
  const wantsJson = argv.includes('--json')
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h' || argv[0] === 'help') {
    return { code: 0, stdout: USAGE, stderr: '' }
  }

  const [cmd, ...rest] = argv
  const dir = resolveStoreDir(storeDirOverride)

  try {
    switch (cmd) {
      case 'categories': {
        const parsed = parseArgs(rest, new Set(), new Set(['json']))
        if (parsed.positionals.length > 0) {
          throw new Error(`Unexpected argument "${parsed.positionals[0]}".`)
        }
        const store = (await readStoreFile(dir)) ?? emptyStore()
        const categories = categoryStats(store.todos, store.lists)
        const lines = categories.map(
          (c) => `${c.id}\t${c.title}${c.isDefault ? ' [default]' : ''}\topen:${c.openCount} total:${c.totalCount}`
        )
        return ok(parsed.booleans.has('json'), { categories }, lines.join('\n'))
      }

      case 'list': {
        const parsed = parseArgs(
          rest,
          new Set(['category', 'bot']),
          new Set(['open', 'done', 'all', 'archived', 'json'])
        )
        if (parsed.positionals.length > 0) {
          throw new Error(`Unexpected argument "${parsed.positionals[0]}".`)
        }
        const modes = ['open', 'done', 'all', 'archived'].filter((m) => parsed.booleans.has(m))
        if (modes.length > 1) {
          throw new Error(`Conflicting list filters: ${modes.map((m) => `--${m}`).join(', ')}.`)
        }
        const mode = modes[0] ?? 'open'
        const store = (await readStoreFile(dir)) ?? emptyStore()
        const catArg = lastFlag(parsed, 'category')
        const cat = catArg !== undefined ? requireCategory(store.lists, catArg) : undefined
        const botArg = lastFlag(parsed, 'bot')
        const botFilter = botArg !== undefined ? botArg.trim().toLowerCase() : undefined

        const filtered = store.todos.filter((todo) => {
          if (cat && listOf(todo) !== cat.id) {
            return false
          }
          if (botFilter !== undefined) {
            if (botFilter === '' || botFilter === 'none') {
              if (todo.bot) {
                return false
              }
            } else if ((todo.bot?.name ?? '').toLowerCase() !== botFilter) {
              return false
            }
          }
          if (mode === 'archived') {
            return todo.archivedAt !== undefined
          }
          if (todo.archivedAt !== undefined) {
            return false
          }
          return mode === 'all' ? true : mode === 'done' ? todo.done : !todo.done
        })
        const todos = filtered.map(todoForOutput)
        const text =
          filtered.length === 0
            ? 'No to-dos.'
            : filtered.map((todo) => formatTodoLine(todo, store.lists)).join('\n')
        return ok(parsed.booleans.has('json'), { todos, count: todos.length }, text)
      }

      case 'add': {
        const parsed = parseArgs(
          rest,
          new Set(['category', 'priority', 'due', 'tag', 'bot', 'project', 'item']),
          new Set(['json'])
        )
        const text = parsed.positionals.join(' ').trim()
        if (!text) {
          throw new Error('Missing to-do text. Usage: focus-todo add <text> [options]')
        }
        const priorityArg = lastFlag(parsed, 'priority')
        const priority = priorityArg !== undefined ? parsePriorityArg(priorityArg) : 'none'
        const dueArg = lastFlag(parsed, 'due')
        const due = dueArg !== undefined ? parseDueArg(dueArg, false) : null
        const botArg = lastFlag(parsed, 'bot')
        const bot = botArg !== undefined ? parseBotArg(botArg) : null
        const projectArg = lastFlag(parsed, 'project')?.trim()
        const itemArg = lastFlag(parsed, 'item')
        const botItem = itemArg !== undefined ? parseItemArg(itemArg, false) : null
        const rawTags = (parsed.flags.get('tag') ?? []).flatMap((t) => t.split(','))
        const tags = cleanTags(rawTags)
        const catArg = lastFlag(parsed, 'category')

        const id = newCliId()
        const now = Date.now()
        let chosenCat: TodoList = { id: DEFAULT_LIST, title: 'Focus Todo' }
        let fallbackToDefault = false

        const saved = await updateStoreFile(dir, (current) => {
          const base = current ?? emptyStore()
          const matched = catArg !== undefined ? findCategory(base.lists, catArg) : undefined
          const defaultCat = base.lists.find((l) => l.id === DEFAULT_LIST) ?? base.lists[0]
          chosenCat = matched ?? defaultCat
          fallbackToDefault = catArg !== undefined && !matched
          const todo: Todo = {
            id,
            text,
            done: false,
            createdAt: now,
            ...(projectArg ? { project: projectArg } : {}),
            ...(bot ? { bot } : {}),
            ...(priority !== 'none' ? { priority } : {}),
            ...(tags.length > 0 ? { tags } : {}),
            ...(due ? { due } : {}),
            ...(chosenCat.id !== DEFAULT_LIST ? { list: chosenCat.id } : {}),
            ...(botItem ? { botItem } : {})
          }
          return { ...base, todos: [...base.todos, todo] }
        })

        const created = saved.todos.find((t) => t.id === id) as Todo
        const note = fallbackToDefault ? ` (category "${catArg}" not found; placed in "${chosenCat.title}")` : ''
        return ok(
          parsed.booleans.has('json'),
          { todo: todoForOutput(created), category: categoryForOutput(chosenCat), fallbackToDefault },
          `Added ${formatTodoLine(created, saved.lists)}${note}`
        )
      }

      case 'done': {
        const parsed = parseArgs(rest, new Set(), new Set(['undo', 'json']))
        if (parsed.positionals.length !== 1) {
          throw new Error('Expected exactly one <id|ref>. Usage: focus-todo done <id|ref> [--undo]')
        }
        const targetRef = parsed.positionals[0]
        const done = !parsed.booleans.has('undo')
        const now = Date.now()
        let targetId = ''

        const saved = await updateStoreFile(dir, (current) => {
          const base = current ?? emptyStore()
          const found = requireTodo(base, targetRef)
          targetId = found.id
          return {
            ...base,
            todos: base.todos.map((todo) => (todo.id === found.id ? withDone(todo, done, now) : todo))
          }
        })

        const updated = saved.todos.find((t) => t.id === targetId) as Todo
        return ok(
          parsed.booleans.has('json'),
          { todo: todoForOutput(updated) },
          `${done ? 'Done' : 'Reopened'} ${formatTodoLine(updated, saved.lists)}`
        )
      }

      case 'move': {
        const parsed = parseArgs(rest, new Set(['category']), new Set(['json']))
        if (parsed.positionals.length !== 1) {
          throw new Error('Expected exactly one <id|ref>. Usage: focus-todo move <id|ref> --category <id|title>')
        }
        const catArg = lastFlag(parsed, 'category')
        if (!catArg) {
          throw new Error('Missing required --category <id|title>.')
        }
        const targetRef = parsed.positionals[0]
        let targetId = ''
        let chosenCat: TodoList = { id: DEFAULT_LIST, title: 'Focus Todo' }

        const saved = await updateStoreFile(dir, (current) => {
          const base = current ?? emptyStore()
          const found = requireTodo(base, targetRef)
          chosenCat = requireCategory(base.lists, catArg)
          targetId = found.id
          return {
            ...base,
            todos: base.todos.map((todo) => {
              if (todo.id !== found.id) {
                return todo
              }
              const { list: _list, ...restTodo } = todo
              return chosenCat.id === DEFAULT_LIST ? restTodo : { ...restTodo, list: chosenCat.id }
            })
          }
        })

        const updated = saved.todos.find((t) => t.id === targetId) as Todo
        return ok(
          parsed.booleans.has('json'),
          { todo: todoForOutput(updated), category: categoryForOutput(chosenCat) },
          `Moved ${formatTodoLine(updated, saved.lists)}`
        )
      }

      case 'update': {
        const parsed = parseArgs(
          rest,
          new Set(['text', 'category', 'priority', 'due', 'tag', 'bot', 'project', 'item']),
          new Set(['clear-tags', 'json'])
        )
        if (parsed.positionals.length !== 1) {
          throw new Error('Expected exactly one <id|ref>. Usage: focus-todo update <id|ref> [options]')
        }
        const targetRef = parsed.positionals[0]
        const textArg = lastFlag(parsed, 'text')
        const catArg = lastFlag(parsed, 'category')
        const priorityArg = lastFlag(parsed, 'priority')
        const dueArg = lastFlag(parsed, 'due')
        const tagArgs = parsed.flags.get('tag')
        const clearTags = parsed.booleans.has('clear-tags')
        const botArg = lastFlag(parsed, 'bot')
        const projectArg = lastFlag(parsed, 'project')
        const itemArg = lastFlag(parsed, 'item')

        if (
          textArg === undefined &&
          catArg === undefined &&
          priorityArg === undefined &&
          dueArg === undefined &&
          tagArgs === undefined &&
          !clearTags &&
          botArg === undefined &&
          projectArg === undefined &&
          itemArg === undefined
        ) {
          throw new Error('No update fields specified.')
        }

        const nextText = textArg !== undefined ? textArg.trim() : undefined
        if (textArg !== undefined && !nextText) {
          throw new Error('Text cannot be empty.')
        }
        const nextPriority = priorityArg !== undefined ? parsePriorityArg(priorityArg) : undefined
        const nextDue = dueArg !== undefined ? parseDueArg(dueArg, true) : undefined
        const nextBot = botArg !== undefined ? parseBotArg(botArg) : undefined
        const nextItem = itemArg !== undefined ? parseItemArg(itemArg, true) : undefined
        const nextProject =
          projectArg !== undefined ? (projectArg.trim().toLowerCase() === 'none' ? null : projectArg.trim()) : undefined
        const nextTags =
          tagArgs !== undefined
            ? cleanTags(tagArgs.flatMap((t) => t.split(',')))
            : clearTags
              ? []
              : undefined

        let targetId = ''
        const saved = await updateStoreFile(dir, (current) => {
          const base = current ?? emptyStore()
          const found = requireTodo(base, targetRef)
          const nextCat = catArg !== undefined ? requireCategory(base.lists, catArg) : undefined
          targetId = found.id
          return {
            ...base,
            todos: base.todos.map((todo) => {
              if (todo.id !== found.id) {
                return todo
              }
              const next: Todo = { ...todo }
              if (nextText !== undefined) {
                next.text = nextText
              }
              if (nextCat !== undefined) {
                if (nextCat.id === DEFAULT_LIST) {
                  delete next.list
                } else {
                  next.list = nextCat.id
                }
              }
              if (nextPriority !== undefined) {
                if (nextPriority === 'none') {
                  delete next.priority
                } else {
                  next.priority = nextPriority
                }
              }
              if (nextDue !== undefined) {
                if (nextDue === null) {
                  delete next.due
                } else {
                  next.due = nextDue
                }
              }
              if (nextTags !== undefined) {
                if (nextTags.length === 0) {
                  delete next.tags
                } else {
                  next.tags = nextTags
                }
              }
              if (nextBot !== undefined) {
                if (nextBot === null) {
                  delete next.bot
                } else {
                  next.bot = nextBot
                }
              }
              if (nextProject !== undefined) {
                if (nextProject === null || !nextProject) {
                  delete next.project
                } else {
                  next.project = nextProject
                }
              }
              if (nextItem !== undefined) {
                if (nextItem === null) {
                  delete next.botItem
                } else {
                  next.botItem = nextItem
                }
              }
              return next
            })
          }
        })

        const updated = saved.todos.find((t) => t.id === targetId) as Todo
        return ok(
          parsed.booleans.has('json'),
          { todo: todoForOutput(updated) },
          `Updated ${formatTodoLine(updated, saved.lists)}`
        )
      }

      default:
        throw new Error(`Unknown command "${cmd}". Run "focus-todo --help" for usage.`)
    }
  } catch (error) {
    return fail(wantsJson, error instanceof Error ? error.message : String(error))
  }
}
