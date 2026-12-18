// The panel's one script with side effects: it holds the state, draws the regions of
// panel/index.html from src/ui/view.ts, turns clicks and typing into state changes, and talks to
// Orca (storage, settings, and the plugin's worker). The pure rules live in src/ui/state.ts.
import { applyChange, diffTodos, isEmptyChange, type ListChange } from '../core/listChange.ts'
import { completeTaskBox, continueList } from '../core/markdown.ts'
import { toggleTaskBox } from '../core/markdownHtml.ts'
import { isHue } from '../core/palette.ts'
import { isProjectColor, withProjectColors } from '../core/projectColors.ts'
import { parseRefState, REFS_KEY, withRefs, type RefState } from '../core/refs.ts'
import { applySlash, matchSlash, slashQuery } from '../core/slash.ts'
import { dayOf, parseTodos } from '../core/todos.ts'
import { exportJson, exportMarkdown, importFile } from '../core/transfer.ts'
import { DEFAULT_LIST, PREFS_KEY, PRIORITIES, TODOS_KEY, type Priority, type Todo } from '../core/types.ts'
import type { Outcome } from '../protocol.ts'
import {
  addList,
  addTodo,
  bindingFromItem,
  bindTodoItem,
  currentList,
  EMPTY_BIND,
  EMPTY_FORM,
  filterProjects,
  findWorkspace,
  formOf,
  initialState,
  listTodos,
  moveTodo,
  moveTodoToCategory,
  NO_PROJECT,
  nudgeTodo,
  parseDraft,
  parsePrefs,
  patchTodo,
  projectChoices,
  removeList,
  removeListFallback,
  removeTodos,
  renameList,
  setArchived,
  setDone,
  setList,
  setListProject,
  toggled,
  unbindTodoItem,
  updateTodo,
  visibleTodos,
  withListProject,
  workspaceRef,
  type DueFilter,
  type Prefs,
  type Sort,
  type TaskForm,
  type UiState,
  type View
} from './state.ts'
import { createVisibilityTracker, hasPanelLayoutSize, type PanelVisibilitySignals } from './visibility.ts'
import {
  composer,
  header,
  list,
  LIST_PROJECT_AUTO,
  NO_PROJECT_CHOICE,
  PROJECT_PREFIX,
  slashMenu,
  summary,
  toast
} from './view.ts'

const DRAFT_KEY = 'draft'
const DRAFT_SAVE_MS = 400
const TOAST_MS = 3500
const UNDO_MS = 9000
const AGE_REFRESH_MS = 60_000

type Region = 'header' | 'composer' | 'summary' | 'list' | 'toast'
const ALL_REGIONS: readonly Region[] = ['header', 'composer', 'summary', 'list', 'toast']

const state: UiState = initialState()

function region(name: Region): HTMLElement {
  return document.getElementById(name) as HTMLElement
}

function grow(textarea: HTMLTextAreaElement): void {
  textarea.style.height = 'auto'
  textarea.style.height = `${textarea.scrollHeight + 2}px`
}

function render(regions: readonly Region[] = ALL_REGIONS): void {
  const focused = document.activeElement as HTMLElement | null
  const focusKey = focused?.dataset?.input
    ? `${focused.dataset.input}|${focused.dataset.scope ?? ''}|${focused.dataset.id ?? ''}`
    : null
  const caret =
    focused instanceof HTMLTextAreaElement || focused instanceof HTMLInputElement
      ? [focused.selectionStart, focused.selectionEnd]
      : null

  closeMenu()
  const now = Date.now()
  for (const name of regions) {
    region(name).innerHTML =
      name === 'header'
        ? header(state, now)
        : name === 'composer'
          ? composer(state)
          : name === 'summary'
            ? summary(state, now)
            : name === 'list'
              ? list(state, now)
              : toast(state)
  }
  document.querySelectorAll<HTMLTextAreaElement>('textarea.textarea').forEach(grow)

  if (focusKey && !document.activeElement?.matches('[data-input]')) {
    const [input, scope, id] = focusKey.split('|')
    const again = [...document.querySelectorAll<HTMLElement>(`[data-input="${input}"]`)].find(
      (element) => (element.dataset.scope ?? '') === scope && (element.dataset.id ?? '') === id
    )
    again?.focus()
    if (caret && (again instanceof HTMLTextAreaElement || again instanceof HTMLInputElement)) {
      try {
        again.setSelectionRange(caret[0], caret[1])
      } catch {
        // Not every input type has a caret.
      }
    }
  }
}

function focusField(input: string, scope: string): void {
  const field = [...document.querySelectorAll<HTMLElement>(`[data-input="${input}"]`)].find(
    (element) => (element.dataset.scope ?? '') === scope
  )
  field?.focus()
  if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) {
    field.setSelectionRange(field.value.length, field.value.length)
  }
}

// --- the "/" menu --------------------------------------------------------------------------

let caretMenu: {
  field: HTMLTextAreaElement
  element: HTMLElement
  active: number
  count: number
  draw: (active: number) => string
  pick: (index: number) => void
} | null = null

function closeMenu(): void {
  caretMenu?.element.remove()
  caretMenu = null
}

function drawMenu(): void {
  if (caretMenu) {
    caretMenu.element.innerHTML = caretMenu.draw(caretMenu.active)
    caretMenu.element.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }
}

function showMenu(
  field: HTMLTextAreaElement,
  count: number,
  draw: (active: number) => string,
  pick: (index: number) => void
): void {
  let element = caretMenu?.field === field ? caretMenu.element : null
  if (!element) {
    closeMenu()
    element = document.createElement('div')
    element.className = 'popover slash-popover'
    element.setAttribute('role', 'listbox')
    field.closest('.form')?.append(element)
  }
  element.style.top = `${field.offsetTop + field.offsetHeight + 4}px`
  caretMenu = { field, element, active: 0, count, draw, pick }
  drawMenu()
}

function writeText(field: HTMLTextAreaElement, text: string, start: number, end: number): void {
  closeMenu()
  field.value = text
  field.focus()
  field.setSelectionRange(start, end)
  syncText(field)
}

function updateMenu(field: HTMLTextAreaElement): void {
  const caret = field.selectionStart
  if (field.selectionEnd !== caret) {
    return closeMenu()
  }
  const slash = slashQuery(field.value, caret)
  if (slash) {
    const commands = matchSlash(slash.query)
    if (commands.length === 0 && slash.query.length > 2) {
      return closeMenu()
    }
    return showMenu(
      field,
      commands.length,
      (active) => slashMenu(commands, active),
      (index) => {
        const result = applySlash(field.value, slash, field.selectionStart, commands[index])
        writeText(field, result.text, result.selectionStart, result.selectionEnd)
      }
    )
  }
  closeMenu()
}

function syncText(field: HTMLTextAreaElement): void {
  changeForm(field.dataset.scope ?? '', { text: field.value })
  grow(field)
  const submit = field.closest('.form')?.querySelector<HTMLButtonElement>('[data-act="form-submit"]')
  if (submit) {
    submit.disabled = !field.value.trim()
  }
}

document.addEventListener('mousedown', (event) => {
  const item = (event.target as HTMLElement).closest<HTMLElement>('[data-slash]')
  if (item && caretMenu) {
    event.preventDefault()
    caretMenu.pick(Number(item.dataset.slash))
  }
})

document.addEventListener('focusout', (event) => {
  if (caretMenu && event.target === caretMenu.field) {
    closeMenu()
  }
})

// --- talking to Orca -----------------------------------------------------------------------

function report(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

let toastTimer: ReturnType<typeof setTimeout> | undefined
function showToast(tone: 'success' | 'danger' | 'neutral', text: string, undo?: Todo[]): void {
  clearTimeout(toastTimer)
  state.toast = { tone, text, ...(undo ? { undo } : {}) }
  render(['toast'])
  if (tone !== 'danger') {
    toastTimer = setTimeout(
      () => {
        state.toast = null
        render(['toast'])
      },
      undo ? UNDO_MS : TOAST_MS
    )
  }
}

function today(): string {
  return dayOf(Date.now())
}

function shownTodos(): Todo[] {
  return visibleTodos(state, today())
}

function save(key: string, value: unknown): void {
  orca.storage.set(key, value as never).catch((error: unknown) => {
    showToast('danger', `Could not save: ${report(error)}`)
  })
}

let refState: RefState = { prefixes: {}, next: {} }

function setTodos(todos: Todo[]): void {
  const given = withRefs(todos, refState)
  if (given.changed) {
    refState = given.state
    save(REFS_KEY, refState)
  }
  const before = state.todos
  state.todos = given.todos
  colorProjects()
  const change = diffTodos(before, state.todos)
  if (!isEmptyChange(change, before)) {
    void storeChange(change)
  }
}

let pendingChanges = 0
let storedMeanwhile = false

async function storeChange(change: ListChange): Promise<void> {
  pendingChanges++
  try {
    const outcome = await orca.plugin.request('todos.change', change)
    if (!outcome.ok) {
      throw new Error(outcome.error)
    }
  } catch {
    try {
      await orca.storage.set(TODOS_KEY, applyChange(parseTodos(await orca.storage.get(TODOS_KEY)), change) as never)
    } catch (error) {
      showToast('danger', `Could not save: ${report(error)}`)
    }
  } finally {
    pendingChanges--
    if (pendingChanges === 0 && storedMeanwhile) {
      storedMeanwhile = false
      void readTodos()
    }
  }
}

async function readTodos(): Promise<void> {
  const next = parseTodos(await orca.storage.get(TODOS_KEY))
  if (pendingChanges > 0) {
    storedMeanwhile = true
    return
  }
  if (JSON.stringify(next) !== JSON.stringify(state.todos)) {
    state.todos = next
    colorProjects()
    render()
  }
}

function colorProjects(): void {
  const colors = withProjectColors(state.prefs.projectColors, state.todos)
  if (colors !== state.prefs.projectColors) {
    setPrefs({ projectColors: colors })
  }
}

function setPrefs(patch: Partial<Prefs>): void {
  state.prefs = { ...state.prefs, ...patch }
  void storePrefs(patch)
}

let pendingPrefs = 0
let prefsMeanwhile = false

async function storePrefs(patch: Partial<Prefs>): Promise<void> {
  pendingPrefs++
  try {
    const outcome = await orca.plugin.request('prefs.change', { patch })
    if (!outcome.ok) {
      throw new Error(outcome.error)
    }
  } catch {
    try {
      const stored = await orca.storage.get(PREFS_KEY)
      const before = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}
      await orca.storage.set(PREFS_KEY, { ...before, ...patch } as never)
    } catch (error) {
      showToast('danger', `Could not save: ${report(error)}`)
    }
  } finally {
    pendingPrefs--
    if (pendingPrefs === 0 && prefsMeanwhile) {
      prefsMeanwhile = false
      void readLists()
    }
  }
}

async function readLists(): Promise<void> {
  const { lists } = parsePrefs(await orca.storage.get(PREFS_KEY))
  if (pendingPrefs > 0) {
    prefsMeanwhile = true
    return
  }
  if (JSON.stringify(lists) !== JSON.stringify(state.prefs.lists)) {
    const list = lists.some((item) => item.id === state.prefs.list) ? state.prefs.list : lists[0].id
    state.prefs = { ...state.prefs, lists, list }
    render()
  }
}

let draftTimer: ReturnType<typeof setTimeout> | undefined
function saveDraftSoon(): void {
  clearTimeout(draftTimer)
  draftTimer = setTimeout(() => save(DRAFT_KEY, state.draft), DRAFT_SAVE_MS)
}

async function ask<T extends object>(request: Promise<Outcome<T>>): Promise<Outcome<T>> {
  try {
    return await request
  } catch (error) {
    return { ok: false, error: report(error) }
  }
}

async function loadProjects(): Promise<void> {
  const outcome = await ask(orca.plugin.request('projects.list'))
  if (outcome.ok) {
    state.projects = outcome.projects
    applyListProject()
    render(['composer', 'list'])
  }
}

// --- Bot Items catalog & refresh -----------------------------------------------------------

async function loadBotItems(refresh = false, announce = false): Promise<void> {
  if (state.botItemsLoading) {
    return
  }
  state.botItemsLoading = true
  render(['header', ...(state.row?.kind === 'bind' ? (['list'] as const) : []), ...(state.formBind ? formRegion(state.formBind.scope) : [])])

  const outcome = await ask(
    refresh ? orca.plugin.request('botItems.refresh') : orca.plugin.request('botItems.list', { refresh: false })
  )
  state.botItemsLoading = false
  if (outcome.ok) {
    state.bots = outcome.bots
    state.botItems = outcome.items
    state.botItemsLoaded = true
    await readTodos()
    render(['header', 'composer', 'summary', 'list'])
    if (announce) {
      showToast('neutral', `Synced ${outcome.items.length} items from ${outcome.bots.length} local ${outcome.bots.length === 1 ? 'bot' : 'bots'}.`)
    }
  } else {
    render(['header', 'composer', 'list'])
    if (announce) {
      showToast('danger', `Could not refresh Bot Items: ${outcome.error}`)
    }
  }
}

async function openBotItem(todo: Todo): Promise<void> {
  const binding = todo.botItem
  if (!binding) {
    return
  }
  const outcome = await ask(
    orca.plugin.request('botItems.open', {
      botName: binding.botName,
      itemNumber: binding.itemNumber,
      ...(binding.uid ? { uid: binding.uid } : {}),
      ...(binding.botId ? { botId: binding.botId } : {}),
      ...(binding.chatId ? { chatId: binding.chatId } : {})
    })
  )
  if (!outcome.ok) {
    showToast('danger', outcome.error)
  }
}

// --- forms ---------------------------------------------------------------------------------

function formIn(scope: string): TaskForm | null {
  if (scope === 'add') {
    return state.draft
  }
  return state.row?.kind === 'edit' ? state.row.form : null
}

function formRegion(scope: string): Region[] {
  return scope === 'add' ? ['composer'] : ['list']
}

function pickerElements(scope: string, field: string, button = false): HTMLElement[] {
  const selector = button
    ? `[data-act="picker-toggle"][data-value="${field}"][data-scope="${scope}"]`
    : `[data-act="pick-${field}"][data-scope="${scope}"]`
  return [...document.querySelectorAll<HTMLElement>(selector)]
}

function togglePicker(field: 'project' | 'priority' | 'list', scope: 'add' | 'edit'): void {
  const open = state.picker?.field === field && state.picker.scope === scope
  state.picker = open ? null : { field, scope }
  state.popover = null
  render(scope === 'add' ? ['header', 'composer'] : ['header', 'list'])
  if (!open) {
    const choices = pickerElements(scope, field)
    ;(choices.find((choice) => choice.getAttribute('aria-selected') === 'true') ?? choices[0])?.focus()
  }
}

function closePicker(refocus: boolean): void {
  const open = state.picker
  if (!open) {
    return
  }
  state.picker = null
  document.querySelectorAll('.picker-popover').forEach((list) => list.remove())
  const button = pickerElements(open.scope, open.field, true)[0]
  button?.setAttribute('aria-expanded', 'false')
  if (refocus) {
    button?.focus()
  }
}

function applyListProject(): void {
  const next = withListProject(state.draft, currentList(state.prefs), projectChoices(state))
  if (next !== state.draft) {
    state.draft = next
    saveDraftSoon()
  }
}

function pickProject(scope: string, value: string): void {
  state.picker = null
  if (value === 'other') {
    changeForm(scope, { custom: true, picked: true })
    render(formRegion(scope))
    return focusField('customProject', scope)
  }
  changeForm(scope, {
    custom: false,
    picked: true,
    project: value !== NO_PROJECT_CHOICE && value.startsWith(PROJECT_PREFIX) ? value.slice(PROJECT_PREFIX.length) : NO_PROJECT
  })
  render(formRegion(scope))
  pickerElements(scope, 'project', true)[0]?.focus()
}

function changeForm(scope: string, patch: Partial<TaskForm>): void {
  if (scope === 'add') {
    state.draft = { ...state.draft, ...patch }
    saveDraftSoon()
  } else if (state.row?.kind === 'edit') {
    state.row = { ...state.row, form: { ...state.row.form, ...patch } }
  }
}

function clearFormBotItem(scope: string): void {
  if (scope === 'add') {
    const { botItem: _botItem, ...rest } = state.draft
    state.draft = rest
    saveDraftSoon()
  } else if (state.row?.kind === 'edit') {
    const { botItem: _botItem, ...rest } = state.row.form
    state.row = { ...state.row, form: rest }
  }
}

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function submitForm(scope: string): void {
  const form = formIn(scope)
  if (!form || !form.text.trim()) {
    return
  }
  state.formBind = null
  if (scope === 'add') {
    const targetList = form.list && state.prefs.lists.some((item) => item.id === form.list) ? form.list : state.prefs.list
    setTodos(addTodo(state.todos, { ...form, list: targetList }, newId(), Date.now(), targetList))
    const project = (form.custom ? form.customProject : form.project).trim()
    state.draft = withListProject(
      { ...EMPTY_FORM, project, list: state.prefs.list },
      currentList(state.prefs),
      projectChoices(state)
    )
    save(DRAFT_KEY, state.draft)
    state.adding = false
  } else if (form.id) {
    setTodos(updateTodo(state.todos, form.id, form))
    state.row = null
  }
  render()
}

function closeForm(scope: string): void {
  if (state.formBind?.scope === scope) {
    state.formBind = null
  }
  if (scope === 'add') {
    state.adding = false
  } else {
    state.row = null
  }
  render(['header', 'composer', 'list'])
}

// --- opening local workspaces --------------------------------------------------------------

function todoOf(id: string | undefined): Todo | undefined {
  return state.todos.find((todo) => todo.id === id)
}

async function openWorkspace(workspaceId: string): Promise<void> {
  const workspace = findWorkspace(state.projects, workspaceId)
  if (!workspace) {
    return
  }
  state.row = null
  render(['list'])
  const outcome = await ask(orca.plugin.request('workspace.open', workspaceRef(workspace)))
  if (!outcome.ok) {
    showToast('danger', `Could not open ${workspace.name}: ${outcome.error}`)
  }
}

function jump(todo: Todo): void {
  const project = state.projects.find((candidate) => candidate.name === todo.project)
  if (!project) {
    return
  }
  if (project.workspaces.length === 1) {
    void openWorkspace(project.workspaces[0].id)
  } else {
    state.row = { kind: 'jump', id: todo.id }
    render(['list'])
  }
}

// --- re-ordering ---------------------------------------------------------------------------

function reorder(next: Todo[]): void {
  state.row = null
  if (next.some((todo, index) => todo.id !== state.todos[index]?.id)) {
    setTodos(next)
    setPrefs({ sort: 'manual' })
  }
  render(['summary', 'list'])
}

function gripOf(id: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>('[data-drag]')].find((grip) => grip.dataset.drag === id)
}

function nudgeFromGrip(id: string, direction: 'up' | 'down'): void {
  reorder(nudgeTodo(state.todos, shownTodos(), id, direction))
  const grip = gripOf(id)
  grip?.focus()
  grip?.closest('.row')?.scrollIntoView({ block: 'nearest' })
}

let dragged: string | null = null

function clearDropMarks(): void {
  document.body.classList.remove('is-dragging')
  document
    .querySelectorAll('.drop-before, .drop-after, .dragging, .drop-target')
    .forEach((el) => el.classList.remove('drop-before', 'drop-after', 'dragging', 'drop-target'))
}

function dropCategoryPill(event: DragEvent): HTMLElement | null {
  if (!dragged) {
    return null
  }
  const pill = (event.target as HTMLElement).closest<HTMLElement>('[data-drop-list]')
  return pill?.dataset.dropList ? pill : null
}

function dropPlace(event: DragEvent): { row: HTMLElement; place: 'before' | 'after' } | null {
  const row = (event.target as HTMLElement).closest<HTMLElement>('.row[data-id]')
  if (!dragged || !row || row.dataset.id === dragged) {
    return null
  }
  const from = todoOf(dragged)
  const onto = todoOf(row.dataset.id)
  if (!from || !onto || from.done !== onto.done) {
    return null
  }
  const box = row.getBoundingClientRect()
  return { row, place: event.clientY < box.top + box.height / 2 ? 'before' : 'after' }
}

document.addEventListener('dragstart', (event) => {
  const grip = (event.target as HTMLElement).closest<HTMLElement>('[data-drag]')
  const row = grip?.closest<HTMLElement>('.row')
  if (!grip || !row || !event.dataTransfer) {
    return
  }
  dragged = grip.dataset.drag ?? null
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', dragged ?? '')
  const box = row.getBoundingClientRect()
  event.dataTransfer.setDragImage(row, event.clientX - box.left, event.clientY - box.top)
  requestAnimationFrame(() => {
    row.classList.add('dragging')
    document.body.classList.add('is-dragging')
  })
})

document.addEventListener('dragover', (event) => {
  document
    .querySelectorAll('.drop-before, .drop-after, .drop-target')
    .forEach((el) => el.classList.remove('drop-before', 'drop-after', 'drop-target'))
  const pill = dropCategoryPill(event)
  if (pill && event.dataTransfer) {
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    pill.classList.add('drop-target')
    return
  }
  const drop = dropPlace(event)
  if (drop && event.dataTransfer) {
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    drop.row.classList.add(drop.place === 'before' ? 'drop-before' : 'drop-after')
  }
})

document.addEventListener('drop', (event) => {
  const pill = dropCategoryPill(event)
  const drop = pill ? null : dropPlace(event)
  const id = dragged
  dragged = null
  clearDropMarks()
  if (pill && id && pill.dataset.dropList) {
    event.preventDefault()
    const targetListId = pill.dataset.dropList
    const before = state.todos
    const next = moveTodoToCategory(before, state.prefs.lists, id, targetListId)
    if (next !== before) {
      const name = state.prefs.lists.find((candidate) => candidate.id === targetListId)?.title ?? 'the category'
      setTodos([...next])
      render()
      showToast('neutral', `Moved to ${name}.`, before)
    }
    return
  }
  if (drop && id && drop.row.dataset.id) {
    event.preventDefault()
    reorder(moveTodo(state.todos, shownTodos(), id, drop.row.dataset.id, drop.place))
  }
})

document.addEventListener('dragend', () => {
  dragged = null
  clearDropMarks()
})

// --- settings: autoTickOnItemDone ----------------------------------------------------------

async function toggleAutoTick(): Promise<void> {
  const next = !state.autoTickOnItemDone
  try {
    await orca.settings.set('autoTickOnItemDone', next)
  } catch (error) {
    return showToast('danger', `Could not change the setting: ${report(error)}`)
  }
  state.autoTickOnItemDone = next
  render(['header'])
  showToast('neutral', next ? 'To-dos will auto-tick when their Bot Item is Done.' : 'Bound Bot Items will update badge only.')
}

async function loadSettings(): Promise<void> {
  const autoTick = await orca.settings.get('autoTickOnItemDone').catch(() => undefined)
  const tick = autoTick !== false
  if (tick !== state.autoTickOnItemDone) {
    state.autoTickOnItemDone = tick
    if (state.popover === 'lists') {
      render(['header'])
    }
  }
}

// --- renaming the list ---------------------------------------------------------------------

function fitTitle(input: HTMLInputElement): void {
  if (!CSS.supports('field-sizing', 'content')) {
    input.style.width = `calc(${Math.max(input.value.length, 6) + 1}ch + 14px)`
  }
}

function startRename(): void {
  state.renaming = true
  state.popover = null
  render(['header', 'summary'])
  const input = document.querySelector<HTMLInputElement>('[data-input="title"]')
  if (input) {
    fitTitle(input)
    input.focus()
    input.select()
  }
}

function endRename(keep: boolean): void {
  if (!state.renaming) {
    return
  }
  const input = document.querySelector<HTMLInputElement>('[data-input="title"]')
  state.renaming = false
  if (keep && input) {
    const next = renameList(state.prefs, state.prefs.list, input.value)
    if (currentList(next).title !== currentList(state.prefs).title) {
      setPrefs(next)
      applyListProject()
    }
  }
  render(['header', 'composer'])
}

// --- lists, export and import --------------------------------------------------------------

function pickList(id: string): void {
  setPrefs({ list: id })
  state.draft = { ...state.draft, list: id }
  applyListProject()
  state.allLists = false
  state.popover = null
  state.row = null
  state.confirmClear = false
  render()
}

function showAllLists(): void {
  state.allLists = true
  state.popover = null
  state.row = null
  state.confirmClear = false
  render()
}

function pickListProject(value: string): void {
  const id = state.pickingListProject
  state.pickingListProject = null
  if (!id) {
    return render(['header'])
  }
  const project =
    value === LIST_PROJECT_AUTO ? null : value.startsWith(PROJECT_PREFIX) ? value.slice(PROJECT_PREFIX.length) : NO_PROJECT
  setPrefs(setListProject(state.prefs, id, project))
  if (id === state.prefs.list) {
    state.draft = { ...state.draft, picked: false }
    applyListProject()
    saveDraftSoon()
  }
  render(['header', 'summary', 'composer'])
}

function newList(): void {
  setPrefs(addList(state.prefs, `l${newId()}`, 'New list'))
  state.allLists = false
  state.row = null
  startRename()
  render(['summary', 'list'])
  const input = document.querySelector<HTMLInputElement>('[data-input="title"]')
  input?.focus()
  input?.select()
}

function deleteList(id: string): void {
  state.confirmList = null
  if (id === DEFAULT_LIST || !state.prefs.lists.some((list) => list.id === id)) {
    return render(['header'])
  }
  const before = state.todos
  const reassigned = removeListFallback(before, id)
  if (reassigned.some((todo, i) => todo !== before[i])) {
    setTodos(reassigned)
  }
  setPrefs(removeList(state.prefs, id))
  render()
}

function renameListAt(id: string): void {
  if (id !== state.prefs.list || state.allLists) {
    state.allLists = false
    setPrefs({ list: id })
    state.row = null
    state.confirmClear = false
    render()
  }
  startRename()
}

function saveFile(name: string, mimeType: string, data: string): void {
  state.popover = null
  render(['header'])
  if (!orca.files) {
    return showToast('danger', 'This Orca cannot save files from a plugin.')
  }
  orca.files
    .saveAs({ suggestedName: name, mimeType, data })
    .then((result) => {
      if (result.status === 'saved') {
        showToast('success', `Saved ${name}.`)
      }
    })
    .catch((error: unknown) => showToast('danger', `Could not save: ${report(error)}`))
}

function fileName(title: string, extension: string): string {
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'to-dos'
  return `${base}.${extension}`
}

function importText(source: string): void {
  const before = state.todos
  const imported = importFile(source, before, state.prefs.lists, state.prefs.list, newId, Date.now(), today())
  if (imported.todos.length === 0) {
    return showToast('neutral', 'Nothing new in that file.')
  }
  if (imported.lists.length > 0) {
    setPrefs({ lists: [...state.prefs.lists, ...imported.lists] })
  }
  setTodos([...before, ...imported.todos])
  render()
  const count = imported.todos.length
  showToast('success', `Imported ${count} ${count === 1 ? 'to-do' : 'to-dos'}.`, before)
}

document.getElementById('import-file')?.addEventListener('change', (event) => {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) {
    file
      .text()
      .then(importText)
      .catch((error: unknown) => showToast('danger', `Could not read the file: ${report(error)}`))
  }
})

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.append(area)
    area.select()
    const copied = document.execCommand('copy')
    area.remove()
    return copied
  }
}

function openComposer(): void {
  state.adding = true
  state.popover = null
  render(['header', 'composer'])
  focusField('text', 'add')
}

document.addEventListener('focusout', (event) => {
  if ((event.target as HTMLElement).dataset?.input === 'title') {
    endRename(true)
  }
})

// --- search --------------------------------------------------------------------------------

function setSearching(on: boolean): void {
  const input = document.getElementById('search') as HTMLInputElement
  state.searching = on
  state.popover = null
  if (!on) {
    state.search = ''
    input.value = ''
  }
  ;(document.getElementById('toolbar') as HTMLElement).hidden = !on
  render(['header', 'summary', 'list'])
  if (on) {
    input.focus()
  }
}

// --- clicks --------------------------------------------------------------------------------

function onAct(act: string, target: HTMLElement): void {
  const value = target.dataset.value ?? ''
  const scope = target.dataset.scope ?? ''
  const todo = todoOf(target.dataset.id)

  switch (act) {
    case 'bot-refresh':
      return void loadBotItems(true, true)
    case 'add-toggle':
      if (!state.adding) {
        return openComposer()
      }
      state.adding = false
      state.formBind = null
      state.popover = null
      return render(['header', 'composer'])
    case 'title-edit':
      return startRename()
    case 'lists-toggle':
      state.popover = state.popover === 'lists' ? null : 'lists'
      state.confirmList = null
      state.listsMore = false
      state.pickingListProject = null
      return render(['header', 'summary'])
    case 'lists-more':
      state.listsMore = !state.listsMore
      return render(['header'])
    case 'list-rename':
      return renameListAt(value)
    case 'list-pick':
      return pickList(value)
    case 'list-all':
      return showAllLists()
    case 'group-toggle':
      if (value) {
        setPrefs({ collapsedLists: toggled(state.prefs.collapsedLists, value) })
        render(['list'])
      }
      return
    case 'list-new':
      return newList()
    case 'list-project-edit':
      state.pickingListProject = state.prefs.lists.some((list) => list.id === value) ? value : null
      return render(['header'])
    case 'list-project-cancel':
      state.pickingListProject = null
      return render(['header'])
    case 'list-project-pick':
      return pickListProject(value)
    case 'list-delete':
      state.confirmList = value
      return render(['header'])
    case 'list-delete-no':
      state.confirmList = null
      return render(['header'])
    case 'list-delete-yes':
      return deleteList(value)
    case 'export-markdown':
      return saveFile(
        fileName(currentList(state.prefs).title, 'md'),
        'text/markdown',
        exportMarkdown(state.todos, currentList(state.prefs))
      )
    case 'export-json':
      return saveFile('focus-todo-backup.json', 'application/json', exportJson(state.todos, state.prefs.lists, Date.now()))
    case 'import':
      state.popover = null
      render(['header'])
      return (document.getElementById('import-file') as HTMLInputElement).click()
    case 'auto-tick-toggle':
      return void toggleAutoTick()
    case 'search-toggle':
      return setSearching(!state.searching)
    case 'form-submit':
      return submitForm(scope)
    case 'form-cancel':
      return closeForm(scope)
    case 'form-preview': {
      const form = formIn(scope)
      if (form) {
        changeForm(scope, { preview: !form.preview })
        render(formRegion(scope))
      }
      return
    }
    case 'form-bind-toggle': {
      if (scope !== 'add' && scope !== 'edit') {
        return
      }
      const open = state.formBind?.scope === scope
      state.formBind = open ? null : { scope, bind: { ...EMPTY_BIND } }
      render(formRegion(scope))
      if (!open) {
        if (!state.botItemsLoaded) {
          void loadBotItems(false, false)
        }
        document.querySelector<HTMLInputElement>(`[data-input="form-bind-search"][data-scope="${scope}"]`)?.focus()
      }
      return
    }
    case 'form-bind-close':
      state.formBind = null
      return render(formRegion(scope))
    case 'form-bind-clear':
      clearFormBotItem(scope)
      state.formBind = null
      return render(formRegion(scope))
    case 'form-bind-bot':
      if (state.formBind?.scope === scope) {
        state.formBind = { scope, bind: { ...state.formBind.bind, bot: value } }
        render(formRegion(scope))
      }
      return
    case 'form-bind-toggle-closed':
      if (state.formBind?.scope === scope) {
        state.formBind = { scope, bind: { ...state.formBind.bind, showClosed: !state.formBind.bind.showClosed } }
        render(formRegion(scope))
      }
      return
    case 'form-bind-pick': {
      const uid = target.dataset.uid ?? ''
      const found = state.botItems.find((item) => item.uid === uid)
      if (found) {
        changeForm(scope, { botItem: bindingFromItem(found, Date.now()) })
        state.formBind = null
        render(formRegion(scope))
      }
      return
    }

    case 'tab':
      setPrefs({ view: value as View })
      state.row = null
      state.confirmClear = false
      state.popover = null
      return render(['header', 'summary', 'list'])

    case 'view-toggle':
      state.popover = state.popover === 'view' ? null : 'view'
      return render(['header', 'summary'])

    case 'filter-toggle':
      state.popover = state.popover === 'filter' ? null : 'filter'
      return render(['header', 'summary'])
    case 'filter-project':
      setPrefs({ hiddenProjects: toggled(state.prefs.hiddenProjects, value) })
      return render(['header', 'summary', 'list'])
    case 'filter-priority':
      setPrefs({ hiddenPriorities: toggled(state.prefs.hiddenPriorities, value as Priority) })
      return render(['header', 'summary', 'list'])
    case 'filter-all':
      setPrefs(value === 'projects' ? { hiddenProjects: [] } : { hiddenPriorities: [] })
      return render(['header', 'summary', 'list'])
    case 'filter-none':
      setPrefs(
        value === 'projects'
          ? { hiddenProjects: filterProjects(listTodos(state)) }
          : { hiddenPriorities: [...PRIORITIES] }
      )
      return render(['header', 'summary', 'list'])

    case 'filter-tag':
      setPrefs({ tags: toggled(state.prefs.tags, value) })
      return render(['header', 'summary', 'list'])
    case 'filter-tags-clear':
      setPrefs({ tags: [] })
      return render(['header', 'summary', 'list'])
    case 'filter-due':
      setPrefs({ due: value as DueFilter })
      return render(['header', 'summary', 'list'])
    case 'tag':
      setPrefs({ tags: state.prefs.tags.length === 1 && state.prefs.tags[0] === value ? [] : [value] })
      return render(['header', 'summary', 'list'])

    case 'sort-toggle':
      state.popover = state.popover === 'sort' ? null : 'sort'
      return render(['header', 'summary'])
    case 'sort':
      setPrefs({ sort: value as Sort })
      state.popover = null
      return render(['summary', 'list'])

    case 'clear-ask':
      state.confirmClear = true
      return render(['summary'])
    case 'clear-no':
      state.confirmClear = false
      return render(['summary'])
    case 'clear-yes': {
      state.confirmClear = false
      const before = state.todos
      const ids = shownTodos()
        .filter((item) => item.done)
        .map((item) => item.id)
      setTodos(removeTodos(before, ids))
      render()
      return showToast('neutral', `Deleted ${ids.length} done ${ids.length === 1 ? 'to-do' : 'to-dos'}.`, before)
    }
    case 'archive-done': {
      const before = state.todos
      const ids = shownTodos()
        .filter((item) => item.done)
        .map((item) => item.id)
      setTodos(setArchived(before, ids, Date.now()))
      render()
      return showToast('neutral', `Archived ${ids.length} done ${ids.length === 1 ? 'to-do' : 'to-dos'}.`, before)
    }
    case 'archive':
      if (todo) {
        const before = state.todos
        setTodos(setArchived(before, [todo.id], Date.now()))
        state.row = null
        render()
        showToast('neutral', 'Archived.', before)
      }
      return
    case 'restore':
      if (todo) {
        setTodos(setArchived(state.todos, [todo.id], null))
        state.row = null
        render()
      }
      return
    case 'move-list':
      if (todo) {
        state.row = { kind: 'move', id: todo.id }
        render(['list'])
      }
      return
    case 'move-to':
      if (todo) {
        const name = state.prefs.lists.find((candidate) => candidate.id === value)?.title ?? 'the list'
        const before = state.todos
        setTodos(setList(before, todo.id, value))
        state.row = null
        render()
        showToast('neutral', `Moved to ${name}.`, before)
      }
      return
    case 'fold':
      if (todo) {
        state.expanded = toggled(state.expanded, todo.id)
        render(['list'])
      }
      return
    case 'undo':
      if (state.toast?.undo) {
        setTodos(state.toast.undo)
        clearTimeout(toastTimer)
        state.toast = null
        render()
      }
      return

    case 'done':
      if (todo) {
        setTodos(setDone(state.todos, todo.id, !todo.done, Date.now()))
        state.row = null
        render()
      }
      return
    case 'move-up':
    case 'move-down':
      if (todo) {
        reorder(nudgeTodo(state.todos, shownTodos(), todo.id, act === 'move-up' ? 'up' : 'down'))
      }
      return
    case 'menu':
      if (todo) {
        state.row = state.row?.kind === 'menu' && state.row.id === todo.id ? null : { kind: 'menu', id: todo.id }
        state.popover = null
        render(['header', 'summary', 'list'])
      }
      return
    case 'bind':
      if (todo) {
        const closing = state.row?.kind === 'bind' && state.row.id === todo.id
        state.row = closing ? null : { kind: 'bind', id: todo.id, bind: { ...EMPTY_BIND } }
        state.popover = null
        render(['header', 'summary', 'list'])
        if (!closing) {
          if (!state.botItemsLoaded) {
            void loadBotItems(false, false)
          }
          document.querySelector<HTMLInputElement>(`[data-input="bind-search"][data-id="${todo.id}"]`)?.focus()
        }
      }
      return
    case 'bind-bot':
      if (state.row?.kind === 'bind' && state.row.id === todo?.id) {
        state.row = { ...state.row, bind: { ...state.row.bind, bot: value } }
        render(['list'])
      }
      return
    case 'bind-toggle-closed':
      if (state.row?.kind === 'bind' && state.row.id === todo?.id) {
        state.row = { ...state.row, bind: { ...state.row.bind, showClosed: !state.row.bind.showClosed } }
        render(['list'])
      }
      return
    case 'bind-pick': {
      const uid = target.dataset.uid ?? ''
      const found = state.botItems.find((item) => item.uid === uid)
      if (todo && found) {
        setTodos(bindTodoItem(state.todos, todo.id, found, Date.now()))
        state.row = null
        render()
        showToast('success', `Bound to ${found.botName} #${found.number}.`)
      }
      return
    }
    case 'unbind-item':
      if (todo && todo.botItem) {
        const before = state.todos
        const label = `${todo.botItem.botName} #${todo.botItem.itemNumber}`
        setTodos(unbindTodoItem(before, todo.id))
        state.row = null
        render()
        showToast('neutral', `Unbound ${label}.`, before)
      }
      return
    case 'open-item':
      if (todo) {
        void openBotItem(todo)
      }
      return
    case 'edit':
      if (todo) {
        state.formBind = null
        state.row = { kind: 'edit', id: todo.id, form: formOf(todo) }
        render(['list'])
        focusField('text', 'edit')
      }
      return
    case 'delete':
      if (todo) {
        state.row = { kind: 'delete', id: todo.id }
        render(['list'])
      }
      return
    case 'delete-yes':
      if (todo) {
        const before = state.todos
        setTodos(removeTodos(before, [todo.id]))
        state.row = null
        render()
        showToast('neutral', 'Deleted.', before)
      }
      return
    case 'jump':
      if (todo) {
        jump(todo)
      }
      return
    case 'picker-toggle':
      if ((value === 'project' || value === 'priority' || value === 'list') && (scope === 'add' || scope === 'edit')) {
        togglePicker(value, scope)
      }
      return
    case 'pick-list':
      if (state.prefs.lists.some((list) => list.id === value)) {
        state.picker = null
        changeForm(scope, { list: value })
        if (scope === 'add') {
          const pickedList = state.prefs.lists.find((item) => item.id === value)
          if (pickedList) {
            const next = withListProject(state.draft, pickedList, projectChoices(state))
            if (next !== state.draft) {
              state.draft = next
              saveDraftSoon()
            }
          }
        }
        render(formRegion(scope))
        pickerElements(scope, 'list', true)[0]?.focus()
      }
      return
    case 'pick-project':
      return pickProject(scope, value)
    case 'pick-priority':
      if ((PRIORITIES as readonly string[]).includes(value)) {
        state.picker = null
        changeForm(scope, { priority: value as Priority })
        render(formRegion(scope))
        pickerElements(scope, 'priority', true)[0]?.focus()
      }
      return
    case 'card-color-pick':
      if (todo) {
        state.row = { kind: 'card-color', id: todo.id }
        render(['list'])
      }
      return
    case 'card-color':
      if (todo) {
        const { color: _color, ...plain } = todo
        setTodos(state.todos.map((each) => (each.id === todo.id ? (isHue(value) ? { ...plain, color: value } : plain) : each)))
        state.row = null
        render(['list'])
      }
      return
    case 'color-pick':
      if (todo) {
        state.row = { kind: 'color', id: todo.id }
        render(['list'])
      }
      return
    case 'project-color':
      if (todo?.project && isProjectColor(value)) {
        setPrefs({ projectColors: { ...state.prefs.projectColors, [todo.project.toLowerCase()]: value } })
        state.row = null
        render()
      }
      return
    case 'copy-ref':
      if (value) {
        void copyText(value).then((copied) =>
          showToast(copied ? 'success' : 'danger', copied ? `Copied ${value}.` : 'Could not copy to the clipboard.')
        )
      }
      return
    case 'row-close':
      state.row = null
      return render(['list'])

    case 'open-workspace':
      return void openWorkspace(value)

    case 'box': {
      const index = Number(target.dataset.box)
      if (todo && Number.isInteger(index)) {
        setTodos(patchTodo(state.todos, todo.id, { text: toggleTaskBox(todo.text, index) }))
        render(['list'])
      }
      return
    }
    case 'link': {
      const href = target.dataset.href
      if (href && orca.shell) {
        orca.shell.openExternal(href).catch((error: unknown) => {
          showToast('danger', `Could not open the link: ${report(error)}`)
        })
      }
      return
    }
    case 'toast-close':
      clearTimeout(toastTimer)
      state.toast = null
      return render(['toast'])
  }
}

document.addEventListener('click', (event) => {
  const target = event.target as HTMLElement
  const control = target.closest<HTMLElement>('[data-act]')
  if (state.picker && !target.closest('.popover') && !control?.matches('[data-act="picker-toggle"]')) {
    closePicker(false)
  }
  if (!target.closest('.popover') && !control?.matches('[data-act$="-toggle"], [data-act="menu"]')) {
    const hadMenu = state.row?.kind === 'menu'
    if (state.popover !== null || hadMenu) {
      state.popover = null
      if (hadMenu) {
        state.row = null
      }
      if (!control) {
        render(['header', 'summary', 'list'])
        return
      }
    }
  }
  if (control && !(control as HTMLButtonElement).disabled) {
    if (control.dataset.act === 'link') {
      event.preventDefault()
    }
    onAct(control.dataset.act ?? '', control)
  }
})

document.addEventListener('dblclick', (event) => {
  const target = event.target as HTMLElement
  const row = target.closest<HTMLElement>('.row[data-id]')
  if (!row || row.classList.contains('editing')) {
    return
  }
  if (target.closest('button, a, input, select, textarea, label, .grip, .popover, .section, .bot-item-card')) {
    return
  }
  const todo = todoOf(row.dataset.id)
  if (todo) {
    window.getSelection()?.removeAllRanges()
    state.popover = null
    state.formBind = null
    state.row = { kind: 'edit', id: todo.id, form: formOf(todo) }
    render(['header', 'summary', 'list'])
    focusField('text', 'edit')
  }
})

// --- typing and choosing -------------------------------------------------------------------

function onInput(field: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): void {
  const scope = field.dataset.scope ?? ''
  switch (field.dataset.input) {
    case 'search':
      state.search = field.value
      state.confirmClear = false
      return render(['summary', 'list'])
    case 'bind-search':
      if (state.row?.kind === 'bind') {
        state.row = { ...state.row, bind: { ...state.row.bind, query: field.value } }
        render(['list'])
      }
      return
    case 'form-bind-search':
      if (state.formBind && state.formBind.scope === scope) {
        state.formBind = { ...state.formBind, bind: { ...state.formBind.bind, query: field.value } }
        render(formRegion(scope))
      }
      return
    case 'text': {
      const form = formIn(scope)
      if (!form || !(field instanceof HTMLTextAreaElement)) {
        return
      }
      const assisted = completeTaskBox(form.text, field.value)
      if (assisted !== field.value) {
        const caret = (field.selectionStart ?? field.value.length) + (assisted.length - field.value.length)
        field.value = assisted
        field.setSelectionRange(caret, caret)
      }
      syncText(field)
      updateMenu(field)
      return
    }
    case 'title':
      return fitTitle(field as HTMLInputElement)
    case 'customProject':
      return changeForm(scope, { customProject: field.value, picked: true })
    case 'tags':
      return changeForm(scope, { tags: field.value })
    case 'due':
      changeForm(scope, { due: field.value })
      field.classList.toggle('unset', !field.value)
      return
  }
}

document.addEventListener('input', (event) => {
  const field = event.target as HTMLElement
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
    onInput(field)
  }
})

document.addEventListener('change', (event) => {
  const field = event.target as HTMLElement
  if (field instanceof HTMLSelectElement) {
    onInput(field)
  }
})

document.addEventListener('keydown', (event) => {
  const target = event.target as HTMLElement
  const grip = target.closest<HTMLElement>('[data-drag]')
  if (grip?.dataset.drag && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
    event.preventDefault()
    return nudgeFromGrip(grip.dataset.drag, event.key === 'ArrowUp' ? 'up' : 'down')
  }
  if (caretMenu && target === caretMenu.field) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const size = caretMenu.count
      if (size > 0) {
        caretMenu.active = (caretMenu.active + (event.key === 'ArrowDown' ? 1 : size - 1)) % size
        drawMenu()
      }
      return
    }
    if ((event.key === 'Enter' || event.key === 'Tab') && !event.isComposing && caretMenu.count > 0) {
      event.preventDefault()
      return caretMenu.pick(caretMenu.active)
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      return closeMenu()
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      closeMenu()
    }
  }
  if (target.dataset?.input === 'title' && (event.key === 'Enter' || event.key === 'Escape')) {
    event.preventDefault()
    return endRename(event.key === 'Enter')
  }
  if (event.key === 'Escape' && target.id === 'search') {
    return setSearching(false)
  }
  if (state.picker && target.matches('[role="option"]') && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
    event.preventDefault()
    const choices = pickerElements(state.picker.scope, state.picker.field)
    const index = choices.indexOf(target)
    choices[(index + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length]?.focus()
    return
  }
  if (event.key === 'Escape' && state.picker) {
    event.preventDefault()
    return closePicker(true)
  }
  if (event.key === 'Escape') {
    if (state.formBind !== null) {
      const scope = state.formBind.scope
      state.formBind = null
      render(formRegion(scope))
    } else if (state.popover !== null || state.row?.kind === 'menu') {
      state.popover = null
      if (state.row?.kind === 'menu') {
        state.row = null
      }
      render(['header', 'summary', 'list'])
    } else if (state.row !== null) {
      state.row = null
      render(['list'])
    } else if (state.adding) {
      closeForm('add')
    }
    return
  }
  if (!(target instanceof HTMLTextAreaElement) || target.dataset.input !== 'text') {
    if (
      event.key === 'Enter' &&
      target instanceof HTMLInputElement &&
      (target.dataset.input === 'customProject' || target.dataset.input === 'tags')
    ) {
      submitForm(target.dataset.scope ?? '')
    }
    return
  }
  const scope = target.dataset.scope ?? ''
  if (event.key !== 'Enter' || event.isComposing) {
    return
  }
  if (event.metaKey || event.ctrlKey) {
    event.preventDefault()
    return submitForm(scope)
  }
  if (event.shiftKey || event.altKey || target.selectionStart !== target.selectionEnd) {
    return
  }
  const caret = target.selectionStart
  const before = target.value
  const plain = `${before.slice(0, caret)}\n${before.slice(caret)}`
  const assisted = continueList(before, plain)
  if (assisted !== plain) {
    event.preventDefault()
    const next = caret + (assisted.length - before.length)
    target.value = assisted
    target.setSelectionRange(next, next)
    syncText(target)
  }
})

// --- tooltips ------------------------------------------------------------------------------

const tip = document.createElement('div')
tip.className = 'tip'
tip.setAttribute('role', 'tooltip')
tip.hidden = true
document.body.append(tip)
let tipTimer: ReturnType<typeof setTimeout> | undefined
let tipFor: HTMLElement | null = null

const TIP_DELAY_MS = 350
const TIP_MARGIN = 8

function showTip(target: HTMLElement): void {
  tipFor = target
  tip.textContent = target.dataset.tip ?? ''
  tip.hidden = false
  const box = target.getBoundingClientRect()
  const width = tip.offsetWidth
  const height = tip.offsetHeight
  const above = box.top - height - 6
  const top = above >= TIP_MARGIN ? above : box.bottom + 6
  const left = Math.min(Math.max(box.left + box.width / 2 - width / 2, TIP_MARGIN), window.innerWidth - width - TIP_MARGIN)
  tip.style.top = `${Math.round(top)}px`
  tip.style.left = `${Math.round(Math.max(left, TIP_MARGIN))}px`
}

function hideTip(): void {
  clearTimeout(tipTimer)
  tipFor = null
  tip.hidden = true
}

document.addEventListener('mouseover', (event) => {
  const target = (event.target as HTMLElement).closest<HTMLElement>('[data-tip]')
  if (target === tipFor) {
    return
  }
  hideTip()
  if (target) {
    tipFor = target
    tipTimer = setTimeout(() => {
      if (tipFor === target && target.isConnected) {
        showTip(target)
      }
    }, TIP_DELAY_MS)
  }
})
document.addEventListener('focusin', (event) => {
  const target = (event.target as HTMLElement).closest<HTMLElement>('[data-tip]')
  if (target?.matches(':focus-visible')) {
    showTip(target)
  }
})
document.addEventListener('focusout', hideTip)
document.addEventListener('mousedown', hideTip)
document.addEventListener('scroll', hideTip, true)

// --- start ---------------------------------------------------------------------------------

async function start(): Promise<void> {
  render()
  const [todos, prefs, draft, refs] = await Promise.all([
    orca.storage.get(TODOS_KEY),
    orca.storage.get(PREFS_KEY),
    orca.storage.get(DRAFT_KEY),
    orca.storage.get(REFS_KEY)
  ])
  refState = parseRefState(refs)
  state.todos = parseTodos(todos)
  state.prefs = parsePrefs(prefs)
  colorProjects()
  state.draft = parseDraft(draft)
  applyListProject()
  render()

  orca.storage.onDidChange(({ key }) => {
    if (key === PREFS_KEY) {
      if (pendingPrefs > 0) {
        prefsMeanwhile = true
        return
      }
      void readLists()
      return
    }
    if (key === REFS_KEY) {
      void orca.storage.get(REFS_KEY).then((stored) => {
        refState = parseRefState(stored)
      })
      return
    }
    if (key !== TODOS_KEY) {
      return
    }
    if (pendingChanges > 0) {
      storedMeanwhile = true
      return
    }
    void readTodos()
  })

  orca.plugin.on('compose', () => openComposer())
  void orca.plugin
    .request('compose.take')
    .then(({ pending }) => {
      if (pending) {
        openComposer()
      }
    })
    .catch(() => undefined)

  void loadSettings()
  orca.settings.onDidChange(() => {
    void loadSettings()
  })

  const visibilityTracker = createVisibilityTracker((visible) => {
    void orca.plugin.request('panel.visibility', { visible }).catch(() => undefined)
  })
  let intersecting: boolean | null = null
  let hadLayoutSize = false
  const readVisibilitySignals = (fromResize = false): PanelVisibilitySignals => {
    const rect = document.documentElement?.getBoundingClientRect()
    const dimensions = {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      ...(rect ? { rootWidth: rect.width, rootHeight: rect.height } : {})
    }
    const hasSize = hasPanelLayoutSize(dimensions)
    if (fromResize && !hadLayoutSize && hasSize) {
      // The iframe just grew back from 0x0 (e.g. display:none removed); clear stale
      // false from IntersectionObserver until it re-measures on the next frame.
      intersecting = null
    }
    hadLayoutSize = hasSize
    return {
      visibilityState: document.visibilityState,
      ...dimensions,
      intersecting
    }
  }
  const syncVisibility = (force = false, fromResize = false): void => {
    const { visible, changed } = visibilityTracker.update(readVisibilitySignals(fromResize), force)
    if (!force && changed && visible) {
      void loadBotItems(true, false)
    }
  }

  syncVisibility(true)
  void loadProjects()
  // Refresh Bot Items on panel open so bound cards and the picker are immediately fresh.
  void loadBotItems(true, false)
  document.addEventListener('visibilitychange', () => syncVisibility())
  window.addEventListener('resize', () => syncVisibility(false, true))
  const rootElement = document.documentElement
  let resizeObserver: ResizeObserver | null = null
  if (rootElement && typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(() => syncVisibility(false, true))
    resizeObserver.observe(rootElement)
  }
  let intersectionObserver: IntersectionObserver | null = null
  if (rootElement && typeof IntersectionObserver === 'function') {
    intersectionObserver = new IntersectionObserver((entries) => {
      const latest = entries[entries.length - 1]
      if (!latest) {
        return
      }
      intersecting = latest.isIntersecting
      syncVisibility()
    })
    intersectionObserver.observe(rootElement)
  }
  window.addEventListener('pagehide', () => visibilityTracker.markHidden())
  window.addEventListener('beforeunload', () => {
    resizeObserver?.disconnect()
    intersectionObserver?.disconnect()
    visibilityTracker.markHidden()
  })

  orca.on('workspace.created', () => void loadProjects())
  orca.on('workspace.removed', () => void loadProjects())
  setInterval(() => {
    if (state.row === null && state.popover === null) {
      render(['list'])
    }
  }, AGE_REFRESH_MS)
}

void start().catch((error: unknown) => showToast('danger', `Could not load: ${report(error)}`))
