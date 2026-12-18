// The scenes the README and the plugin page show: each one the panel's state at a moment of use.
// Made-up projects and agents, at a fixed time, so the pictures come out the same every time.
import { DEFAULT_PREFS, EMPTY_FORM, initialState, startSend, withAgents, type UiState } from '../../src/ui/state.ts'
import type { Todo } from '../../src/core/types.ts'
import type { AgentOption, OrcaProject } from '../../src/protocol.ts'

/** 10:00 on a Monday, local time. */
export const NOW = new Date(2026, 11, 7, 10, 0).getTime()
const minutes = (count: number) => NOW - count * 60_000
const days = (count: number) => {
  const date = new Date(NOW + count * 86_400_000)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

const projects: OrcaProject[] = [
  { name: 'api', workspaces: [{ id: 'api-main', kind: 'worktree', name: 'api', branch: 'main' }] },
  { name: 'docs', workspaces: [{ id: 'docs-main', kind: 'worktree', name: 'docs', branch: 'main' }] },
  {
    name: 'web-app',
    workspaces: [
      { id: 'web-main', kind: 'worktree', name: 'web-app', branch: 'main' },
      { id: 'web-login', kind: 'worktree', name: 'fix-login', branch: 'fix-login' }
    ]
  }
]

const agents: AgentOption[] = [
  { terminalId: 't1', title: 'Billing dashboard', agent: 'claude', workspaceId: 'web-main' },
  { terminalId: 't2', title: 'Fix the login redirect', agent: 'codex', workspaceId: 'web-login' },
  { terminalId: 't3', title: 'Rate limits', agent: 'claude', workspaceId: 'api-main' }
]

const link = (title: string, extra: Partial<NonNullable<Todo['agent']>> = {}): NonNullable<Todo['agent']> => ({
  terminalId: 't1',
  title,
  sentAt: minutes(30),
  started: true,
  ...extra
})

const work: Todo[] = [
  {
    id: 'billing',
    ref: 'WA-12',
    text: 'Ship the billing dashboard\n- [x] revenue tiles\n- [ ] invoice table\n- [ ] export to CSV',
    done: false,
    createdAt: minutes(42),
    project: 'web-app',
    priority: 'urgent',
    due: days(0),
    tags: ['release'],
    agent: link('Claude Code', { state: 'working' })
  },
  {
    id: 'flaky',
    ref: 'WA-14',
    text: 'Fix the flaky checkout test',
    done: false,
    createdAt: minutes(95),
    project: 'web-app',
    priority: 'high',
    agent: link('Codex', { state: 'done', outcome: 'failure' })
  },
  {
    id: 'keys',
    ref: 'API-7',
    text: 'Rotate the staging API keys',
    done: false,
    createdAt: minutes(180),
    project: 'api',
    priority: 'medium',
    agent: link('Claude Code', { state: 'done', report: { kind: 'stuck', text: 'Needs the new key from the team secret store', at: minutes(4) } })
  },
  {
    id: 'limits',
    ref: 'API-5',
    text: 'Rate-limit the public endpoints, as in acme/api#212',
    done: false,
    createdAt: minutes(300),
    project: 'api',
    priority: 'medium',
    agent: link('Rate limits', { state: 'done' })
  },
  {
    id: 'review',
    ref: 'WA-9',
    text: 'Review [the checkout PR](https://github.com/acme/web-app/pull/208) and resolve the last thread',
    done: false,
    createdAt: minutes(60 * 26),
    project: 'web-app',
    priority: 'high',
    due: days(-2),
    tags: ['review']
  },
  {
    id: 'notes',
    ref: 'DOC-3',
    text: 'Write the migration notes\n1. What changes for users\n2. Steps to upgrade',
    done: false,
    createdAt: minutes(60 * 30),
    project: 'docs',
    priority: 'low',
    tags: ['docs'],
    color: 'violet'
  },
  {
    id: 'vitest',
    ref: 'WA-11',
    text: 'Pin Vitest until the spy fix lands',
    done: true,
    doneAt: minutes(12),
    createdAt: minutes(60 * 3),
    project: 'web-app',
    agent: link('Claude Code', { state: 'done', report: { kind: 'done', text: 'Pinned vitest to 2.1.8 and noted why in package.json', at: minutes(12) } })
  },
  {
    id: 'ids',
    ref: 'API-4',
    text: 'Add request ids to the logs',
    done: true,
    doneAt: minutes(25),
    createdAt: minutes(60 * 5),
    project: 'api',
    agent: link('Claude Code', { state: 'done', report: { kind: 'done', text: 'Added an x-request-id middleware, with a test', at: minutes(25) } })
  }
]

const prefs = {
  ...DEFAULT_PREFS,
  lists: [{ id: 'default', title: 'Work' }],
  projectColors: { 'web-app': 'blue', api: 'orange', docs: 'aqua' } as const
}

const base = (patch: Partial<UiState> = {}): UiState => ({ ...initialState(), todos: work, projects, prefs, ...patch })

export interface Scene {
  id: string
  /** What it shows, for the image's alt text and caption. */
  caption: string
  alt: string
  height: number
  state: UiState
  /** A list in the menu shown as pointed at, so its rename, project and delete show. */
  pointAt?: string
}

const reviewTodo = work.find((todo) => todo.id === 'review') as Todo

// Three lists, for the scenes of 0.3.0's list menu and All lists.
const listed = {
  ...prefs,
  list: 'web',
  lists: [
    { id: 'default', title: 'Work' },
    { id: 'web', title: 'Web App' },
    { id: 'home', title: 'Personal' }
  ]
}
const inLists: Todo[] = [
  ...work
    .filter((todo) => ['billing', 'review', 'flaky'].includes(todo.id))
    .map((todo) => ({ ...todo, list: 'web' })),
  ...work.filter((todo) => ['keys', 'notes'].includes(todo.id)),
  { id: 'passport', ref: 'TODO-3', text: 'Renew the passport', done: false, createdAt: minutes(60 * 20), list: 'home', due: days(5) },
  { id: 'dentist', ref: 'TODO-4', text: 'Book the dentist', done: false, createdAt: minutes(60 * 44), list: 'home', priority: 'low' }
]

export const SCENES: Scene[] = [
  {
    id: 'overview',
    caption: 'To-dos and the agents on them',
    alt: 'The Simple Todo panel: a progress bar, to-dos whose agent needs you first (one failed, one stuck, one to review), then a to-do an agent is working on, with project colors and addresses.',
    height: 900,
    state: base()
  },
  {
    id: 'send',
    caption: 'Send a to-do to an agent',
    alt: 'The agent button of a web-app to-do open: the agents running in web-app, and a new agent to start in a workspace of it.',
    height: 700,
    // The to-do being sent first, in the order the person keeps, so its popup has room below.
    state: base({
      todos: ['review', 'billing', 'notes', 'vitest'].map((id) => work.find((todo) => todo.id === id) as Todo),
      prefs: { ...prefs, sort: 'manual' },
      row: { kind: 'send', id: 'review', send: withAgents(projects, startSend(projects, reviewTodo), agents, reviewTodo) }
    })
  },
  {
    id: 'reports',
    caption: 'Agents report back',
    alt: 'Done to-dos ticked by their agents, each with the line the agent reported, and a to-do whose agent is stuck, with what it needs.',
    height: 700,
    state: base({
      todos: work.filter((todo) => ['vitest', 'ids', 'keys', 'billing'].includes(todo.id)),
      prefs: { ...prefs, view: 'all' }
    })
  },
  {
    id: 'add',
    caption: 'Projects and priorities, in color',
    alt: 'The form for a new to-do, its project picker open: each project with its color.',
    height: 560,
    state: base({
      adding: true,
      draft: { ...EMPTY_FORM, text: 'Add a dark mode toggle to settings', project: 'web-app', priority: 'medium' },
      picker: { field: 'project', scope: 'add' }
    })
  },
  {
    id: 'colors',
    caption: 'Color a card',
    alt: 'A violet card with its card color picker open, above cards tinted aqua and yellow.',
    height: 620,
    // The card being colored first, in the order the person keeps.
    state: base({
      todos: [
        work.find((todo) => todo.id === 'notes') as Todo,
        { ...reviewTodo, color: 'aqua' },
        { id: 'roadmap', ref: 'DOC-4', text: 'Draft the Q1 roadmap', done: false, createdAt: minutes(60 * 50), project: 'docs', priority: 'medium', color: 'yellow' }
      ],
      prefs: { ...prefs, sort: 'manual' },
      row: { kind: 'card-color', id: 'notes' }
    })
  },
  {
    id: 'lists-menu',
    caption: 'Every list in one menu',
    alt: 'The list menu: All lists, each list with its rename, default project and delete, export and import, and auto-tick on Bot Item completion.',
    height: 570,
    pointAt: 'home',
    state: base({ todos: inLists, prefs: listed, popover: 'lists' })
  },
  {
    id: 'all-lists',
    caption: 'All lists',
    alt: 'Every list\'s to-dos together, each card led by the list it is in.',
    height: 760,
    state: base({ todos: inLists, prefs: listed, allLists: true })
  }
]
