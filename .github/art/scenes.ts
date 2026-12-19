// The scenes the README and the plugin page show: each one the panel's state at a moment of use.
// Made-up bots and tasks, at a fixed time, so the pictures come out the same every time.
import { DEFAULT_PREFS, EMPTY_FORM, initialState, startSendBubble, type UiState } from '../../src/ui/state.ts'
import type { Todo } from '../../src/core/types.ts'
import type { AvailableBot } from '../../src/worker/botItems.ts'

/** 10:00 on a Monday, local time. */
export const NOW = new Date(2026, 11, 7, 10, 0).getTime()
const minutes = (count: number) => NOW - count * 60_000
const days = (count: number) => {
  const date = new Date(NOW + count * 86_400_000)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

const availableBots: AvailableBot[] = [
  { id: 'b-ceo', name: 'CEO', agent: 'antigravity', paused: false },
  { id: 'b-star', name: '小星', agent: 'antigravity', paused: false },
  { id: 'b-shirley', name: 'Shirley', agent: 'antigravity', paused: false },
  { id: 'b-remote', name: '副机管家', agent: 'pi', paused: false, server: 'office-laptop' }
]

const work: Todo[] = [
  {
    id: 'billing',
    ref: 'TODO-12',
    text: '排查激光振镜温漂\n- [x] 采集上午温度日志\n- [ ] 复核补偿参数\n- [ ] 出验证报告',
    done: false,
    createdAt: minutes(42),
    bot: { name: '小星', id: 'b-star' },
    priority: 'urgent',
    due: days(0),
    tags: ['laser'],
    botItem: {
      botName: '小星',
      botId: 'b-star',
      itemNumber: 42,
      uid: 'u-42',
      chatId: 'c-star-1',
      status: 'in_progress',
      title: '激光振镜温漂排查'
    },
    botChat: {
      botName: '小星',
      botId: 'b-star',
      chatId: 'c-star-1',
      title: 'focus-todo: 排查激光振镜温漂',
      sentAt: minutes(15)
    }
  },
  {
    id: 'keys',
    ref: 'TODO-7',
    text: '确认 PR #5 合并与本机插件重载',
    done: false,
    createdAt: minutes(180),
    bot: { name: 'CEO', id: 'b-ceo' },
    priority: 'high',
    botItem: {
      botName: 'CEO',
      itemNumber: 290,
      uid: 'u-290',
      status: 'needs_you',
      title: 'Focus Todo Bot 绑定与一键发聊',
      summary: '三层验收通过，是否批准合并？'
    }
  },
  {
    id: 'remote-qa',
    ref: 'TODO-9',
    text: '在副机跑一轮安装包静默回归',
    done: false,
    createdAt: minutes(60 * 6),
    bot: { name: '副机管家', id: 'b-remote', server: 'office-laptop' },
    priority: 'medium',
    due: days(1),
    tags: ['qa'],
    botChat: {
      botName: '副机管家',
      botId: 'b-remote',
      server: 'office-laptop',
      messageId: 'm-remote-1',
      sentAt: minutes(35)
    }
  },
  {
    id: 'notes',
    ref: 'TODO-3',
    text: '整理本周工作简报\n1. 已上线特性\n2. 下周风险点',
    done: false,
    createdAt: minutes(60 * 30),
    bot: { name: 'Shirley', id: 'b-shirley' },
    priority: 'low',
    tags: ['weekly'],
    color: 'violet'
  },
  {
    id: 'shipped',
    ref: 'TODO-11',
    text: '修复 Bot Item 点击热区与两段聚焦',
    done: true,
    doneAt: minutes(12),
    createdAt: minutes(60 * 3),
    bot: { name: 'CEO', id: 'b-ceo' },
    botItem: {
      botName: 'CEO',
      itemNumber: 282,
      uid: 'u-282',
      status: 'done',
      title: 'Bot Item jump fix',
      autoTicked: true
    }
  }
]

const prefs = {
  ...DEFAULT_PREFS,
  lists: [
    { id: 'default', title: 'Focus Todo' },
    { id: 'work', title: '工作' },
    { id: 'life', title: '生活' }
  ]
}

const base = (patch: Partial<UiState> = {}): UiState => ({
  ...initialState(),
  todos: work,
  availableBots,
  prefs,
  ...patch
})

export type SceneId = 'overview' | 'send' | 'add' | 'colors' | 'lists-menu' | 'all-lists'

export interface Scene {
  id: SceneId
  /** What it shows, for the image's alt text and caption. */
  caption: string
  alt: string
  height: number
  state: UiState
  /** A list in the menu shown as pointed at, so its rename and delete show. */
  pointAt?: string
}

const billingTodo = work.find((todo) => todo.id === 'billing') as Todo

const inLists: Todo[] = [
  ...work.filter((todo) => ['billing', 'keys', 'remote-qa'].includes(todo.id)).map((todo) => ({ ...todo, list: 'work' })),
  ...work.filter((todo) => ['notes'].includes(todo.id)),
  { id: 'passport', ref: 'TODO-15', text: '续签护照', done: false, createdAt: minutes(60 * 20), list: 'life', due: days(5) }
]

export const SCENES: Scene[] = [
  {
    id: 'overview',
    caption: 'To-dos with bound Bots, Bot Items, and chat backlinks',
    alt: 'The Focus Todo panel: Needs you pinned first, Bot badges, clickable Bot Item and Bot Chat backlink strips.',
    height: 900,
    state: base()
  },
  {
    id: 'send',
    caption: 'One-click send to bound Bot (Scheme B)',
    alt: 'The inline Scheme B send bubble open on a card bound to 小星: locked target Bot with 临时换人, note input, and open-after-send toggle.',
    height: 700,
    state: base({
      todos: ['billing', 'remote-qa', 'notes'].map((id) => work.find((todo) => todo.id === id) as Todo),
      prefs: { ...prefs, sort: 'manual' },
      row: {
        kind: 'send',
        id: 'billing',
        send: startSendBubble(billingTodo, availableBots, { sendOpenAfter: true })
      }
    })
  },
  {
    id: 'add',
    caption: 'Bind a Bot when creating a to-do',
    alt: 'The new to-do composer with its Bot picker open, listing local and remote Bots.',
    height: 560,
    state: base({
      adding: true,
      draft: { ...EMPTY_FORM, text: '跟进副机回归结果', bot: { name: '小星', id: 'b-star' }, priority: 'medium' },
      picker: { field: 'bot', scope: 'add' }
    })
  },
  {
    id: 'colors',
    caption: 'Color a card',
    alt: 'A violet card with its card color picker open.',
    height: 620,
    state: base({
      todos: [
        work.find((todo) => todo.id === 'notes') as Todo,
        { ...work[2], color: 'aqua' }
      ],
      prefs: { ...prefs, sort: 'manual' },
      row: { kind: 'card-color', id: 'notes' }
    })
  },
  {
    id: 'lists-menu',
    caption: 'Categories and settings',
    alt: 'The category menu: 全部, each category with rename and delete, export/import, and auto-tick on Bot Item completion.',
    height: 570,
    pointAt: 'life',
    state: base({ todos: inLists, prefs, popover: 'lists' })
  },
  {
    id: 'all-lists',
    caption: 'All categories overview',
    alt: 'All categories grouped together with Needs you pinned on top.',
    height: 760,
    state: base({ todos: inLists, prefs, allLists: true })
  }
]
