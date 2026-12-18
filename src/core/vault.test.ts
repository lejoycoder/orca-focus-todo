import { assert, test } from 'orca/testing'
import type { Todo } from './types.ts'
import { dayOf } from './todos.ts'
import { parseLine, parseNote, renderItem, renderNote, safeName, syncVault, type VaultBase, type VaultFile, type VaultSyncInput } from './vault.ts'

const TODAY = '2026-03-04'
const NOW = 1_000_000
const lists = [
  { id: 'default', title: 'Home' },
  { id: 'work', title: 'Work' }
]
const todos: Todo[] = [
  { id: 'a', text: 'Fix login\n  details here', done: false, createdAt: 1, project: 'web app', priority: 'high', tags: ['bug'], due: '2026-03-05' },
  { id: 'b', text: 'Buy milk', done: true, createdAt: 2, doneAt: 3 },
  { id: 'c', text: 'Old', done: true, createdAt: 3, doneAt: 4, archivedAt: 5 },
  {
    id: 'd',
    text: 'Plan sprint',
    done: false,
    createdAt: 4,
    list: 'work',
    botItem: { botName: 'CEO', itemNumber: 276, uid: 'uid-276', status: 'in_progress', title: 'Focus Todo' }
  }
]

function ids(): () => string {
  let n = 0
  return () => `new${++n}`
}

function run(over: Partial<VaultSyncInput>): ReturnType<typeof syncVault> {
  return syncVault({ folder: '/v', todos, lists, files: [], base: null, newId: ids(), now: NOW, today: TODAY, ...over })
}

/** A first sync into an empty folder, and the folder it leaves. */
function first(): { files: VaultFile[]; base: VaultBase } {
  const result = run({})
  return { files: result.writes, base: result.base }
}

function edit(files: VaultFile[], name: string, change: (text: string) => string): VaultFile[] {
  return files.map((file) => (file.name === name ? { name, text: change(file.text) } : file))
}

test('a first sync writes one note per list, open then done then archived', () => {
  const result = run({})
  assert.deepEqual(result.writes.map((file) => file.name), ['Home.md', 'Work.md'])
  assert.deepEqual(result.deletes, [])
  assert.equal(
    result.writes[0].text,
    [
      '---',
      'simple-todo-list: default',
      '---',
      '',
      // As the Tasks plugin writes a task: text, hidden part, tags, priority, days.
      '- [ ] Fix login %%id:a created:1%% #bug #project/web-app ⏫ 📅 2026-03-05',
      '    details here',
      '',
      '## Done',
      '',
      `- [x] Buy milk %%id:b created:2 done:3%% ✅ ${dayOf(3)}`,
      '',
      '## Archived',
      '',
      `- [x] Old %%id:c created:3 done:4 archived:5%% ✅ ${dayOf(4)}`,
      ''
    ].join('\n')
  )
  assert.ok(result.writes[1].text.includes('- [ ] Plan sprint %%id:d created:4 item:CEO#276 uid:uid-276%%'))
  assert.deepEqual(result.todos, todos)
})

test('a note reads back as the same items, and nothing changes on the next sync', () => {
  const { files, base } = first()
  const note = parseNote(files[0].text)
  assert.equal(note.listId, 'default')
  assert.deepEqual(note.items.map((item) => [item.meta.id, item.checked, item.archived]), [
    ['a', false, false],
    ['b', true, false],
    ['c', true, true]
  ])
  assert.equal(note.items[0].block, renderItem(todos[0]))
  const again = run({ files, base })
  assert.deepEqual(again.writes, [])
  assert.deepEqual(again.deletes, [])
  assert.deepEqual(again.todos, todos)
})

test('a box ticked in the vault marks the to-do done, and keeps its bound bot item', () => {
  const { files, base } = first()
  const ticked = edit(files, 'Work.md', (text) => text.replace('- [ ] Plan sprint', '- [x] Plan sprint'))
  const result = run({ files: ticked, base })
  const sprint = result.todos.find((todo) => todo.id === 'd')
  assert.equal(sprint?.done, true)
  assert.equal(sprint?.doneAt, NOW)
  assert.deepEqual(sprint?.botItem, todos[3].botItem)
  // Rewritten under "Done", with the time it was done and the item binding intact.
  assert.ok(result.writes[0].text.includes('## Done\n\n- [x] Plan sprint %%id:d created:4 done:1000000 item:CEO#276 uid:uid-276%%'))
})

test('a note carries the address, card color and bot item binding, and round-trips across machines', () => {
  const marked: Todo[] = todos.map((todo) =>
    todo.id === 'd'
      ? { ...todo, ref: 'WRK-3', color: 'violet', botItem: { botName: '小星', itemNumber: 42, uid: 'u-42', status: 'needs_you', title: 'Laser', summary: 'Check?' } }
      : todo
  )
  const start = run({ todos: marked })
  const work = start.writes.find((file) => file.name === 'Work.md')!
  assert.ok(work.text.includes('- [ ] Plan sprint %%WRK-3 id:d created:4 color:violet item:小星#42 uid:u-42%%'))

  // Retitled and recolored in Obsidian: binding and its local synced status stay intact.
  const edited = edit(start.writes, 'Work.md', (text) => text.replace('Plan sprint', 'Plan the sprint').replace('color:violet', 'color:aqua'))
  const result = run({ todos: marked, files: edited, base: start.base })
  const sprint = result.todos.find((todo) => todo.id === 'd')!
  assert.deepEqual([sprint.text, sprint.ref, sprint.color], ['Plan the sprint', 'WRK-3', 'aqua'])
  assert.deepEqual(sprint.botItem, marked[3].botItem)

  // A status-only poll update does not rewrite the vault file needlessly.
  const polled = marked.map((todo) =>
    todo.id === 'd' ? { ...todo, botItem: { ...todo.botItem!, status: 'waiting' as const, syncedAt: 999 } } : todo
  )
  assert.deepEqual(run({ todos: polled, files: start.writes, base: start.base }).writes, [])

  // Read back on a fresh machine: botName, itemNumber and uid come back intact.
  const fresh = run({ todos: [], lists: [{ id: 'default', title: 'Home' }], files: start.writes, base: null })
  assert.deepEqual(fresh.todos.find((todo) => todo.id === 'd')?.botItem, { botName: '小星', itemNumber: 42, uid: 'u-42' })

  // Removing the item token in Obsidian unbinds it; malformed color is dropped.
  const unbound = run({
    todos: marked,
    files: edit(start.writes, 'Work.md', (text) => text.replace(' color:violet item:小星#42 uid:u-42', ' color:red')),
    base: start.base
  })
  assert.equal(unbound.todos.find((todo) => todo.id === 'd')!.color, undefined)
  assert.equal(unbound.todos.find((todo) => todo.id === 'd')!.botItem, undefined)
})

test('an address given on another machine comes with its to-do', () => {
  const { files, base } = first()
  const typed = edit(files, 'Home.md', (text) => `${text}\n- [ ] From the laptop %%id:far ref:TODO-9 created:7%%\n`)
  const result = run({ files: typed, base })
  assert.equal(result.todos.find((todo) => todo.id === 'far')?.ref, 'TODO-9')
})

test('reads a line as the Tasks plugin writes it, and the plugin\'s own markers too', () => {
  assert.deepEqual(parseLine('Pay rent #home ⏫ 📅 2026-03-10 #project/flat ✅ 2026-03-09 ➕ 2026-03-01', TODAY), {
    text: 'Pay rent',
    tags: ['home'],
    priority: 'high',
    due: '2026-03-10',
    project: 'flat',
    doneDay: '2026-03-09',
    createdDay: '2026-03-01'
  })
  // Lowest is low; a sign with Obsidian's variation selector reads the same.
  assert.equal(parseLine('Sweep ⏬', TODAY).priority, 'low')
  assert.equal(parseLine('Sweep 🔼\uFE0F', TODAY).priority, 'medium')
  // Typed the plugin's way.
  assert.deepEqual(parseLine('Call the bank !urgent @money due:2026-03-05', TODAY), {
    text: 'Call the bank',
    priority: 'urgent',
    project: 'money',
    due: '2026-03-05'
  })
})

test('a to-do typed in Obsidian with the Tasks plugin\'s fields becomes one, read whole', () => {
  const { files, base } = first()
  const typed = edit(files, 'Home.md', (text) => text.replace('## Done', '- [ ] Pay rent #home 🔺 📅 2026-03-10 #project/web-app\n\n## Done'))
  const result = run({ files: typed, base })
  const rent = result.todos.find((todo) => todo.text === 'Pay rent')
  // The project's tag is how "web app" is written: still the same project.
  assert.deepEqual(rent && { priority: rent.priority, due: rent.due, tags: rent.tags, project: rent.project }, {
    priority: 'urgent',
    due: '2026-03-10',
    tags: ['home'],
    project: 'web-app'
  })
  const fixed = result.todos.find((todo) => todo.id === 'a')
  assert.equal(fixed?.project, 'web app')
})

test('a note in the first format is read, and rewritten in the new one without being taken for an edit', () => {
  const { base } = first()
  const old = [
    '---',
    'simple-todo-list: default',
    '---',
    '',
    '- [ ] Fix login !high @web-app #bug due:2026-03-05 %%id:a created:1%%',
    '    details here',
    '',
    '## Done',
    '',
    '- [x] Buy milk %%id:b created:2 done:3%%',
    '',
    '## Archived',
    '',
    '- [x] Old %%id:c created:3 done:4 archived:5%%',
    ''
  ].join('\n')
  // The base as the first format left it: the note as written then.
  const was = { ...base, lists: { ...base.lists, default: { ...base.lists.default, text: old } } }
  const result = run({ files: [{ name: 'Home.md', text: old }, ...first().files.slice(1)], base: was })
  assert.deepEqual(result.todos, todos)
  assert.ok(result.writes.some((file) => file.name === 'Home.md' && file.text.includes('- [ ] Fix login %%id:a created:1%% #bug #project/web-app ⏫ 📅 2026-03-05')))
})

test('a to-do\'s text goes into the note as it is, and comes back the same', () => {
  const typed: Todo[] = [{ id: 'h', text: '# Hello\n- Test\n-', done: false, createdAt: 1 }]
  const start = run({ todos: typed })
  assert.ok(start.writes[0].text.includes('- [ ] # Hello %%id:h created:1%%\n  - Test\n  -'))
  assert.deepEqual(run({ todos: typed, files: start.writes, base: start.base }).todos, typed)
  // Edited in Obsidian: what the line says now, nothing taken out.
  const edited = edit(start.writes, 'Home.md', (text) => text.replace('- [ ] # Hello', '- [ ] # Hello there'))
  assert.equal(run({ todos: typed, files: edited, base: start.base }).todos[0].text, '# Hello there\n- Test\n-')
})

test('a comment of the person\'s own, naming no to-do, stays part of the text', () => {
  const { files, base } = first()
  const typed = edit(files, 'Home.md', (text) => text.replace('## Done', '- [ ] Ask about %%the thing%% later\n\n## Done'))
  const result = run({ files: typed, base })
  assert.ok(result.todos.some((todo) => todo.text === 'Ask about %%the thing%% later'))
})

test('a line typed in the vault is a new to-do, with its markers read', () => {
  const { files, base } = first()
  const typed = edit(files, 'Work.md', (text) => `${text}Call the bank !urgent #money due:tomorrow\n- [ ] Book flights\n`)
  const result = run({ files: typed, base })
  const added = result.todos.filter((todo) => todo.id.startsWith('new'))
  assert.deepEqual(
    added.map((todo) => [todo.id, todo.text, todo.priority, todo.tags, todo.due, todo.list, todo.createdAt]),
    [
      ['new1', 'Call the bank', 'urgent', ['money'], '2026-03-05', 'work', NOW],
      ['new2', 'Book flights', undefined, undefined, undefined, 'work', NOW + 1]
    ]
  )
  assert.ok(result.writes[0].text.includes('- [ ] Call the bank %%id:new1 created:1000000%% #money 🔺 📅 2026-03-05'))
})

test('a change in the plugin rewrites the note; a line removed in the vault removes the to-do', () => {
  const { files, base } = first()
  const changed = todos.map((todo) => (todo.id === 'b' ? { ...todo, text: 'Buy oat milk' } : todo))
  const written = run({ todos: changed, files, base })
  assert.equal(written.writes.length, 1)
  assert.ok(written.writes[0].text.includes('Buy oat milk'))

  const removed = edit(files, 'Home.md', (text) => text.replace(/- \[x\] Buy milk.*\n/, ''))
  const result = run({ files: removed, base })
  assert.deepEqual(result.todos.map((todo) => todo.id), ['a', 'c', 'd'])
})

test('a to-do removed in the plugin leaves the note; one changed on both sides keeps the plugin side', () => {
  const { files, base } = first()
  const removed = run({ todos: todos.filter((todo) => todo.id !== 'b'), files, base })
  assert.deepEqual(removed.todos.map((todo) => todo.id), ['a', 'c', 'd'])
  assert.ok(!removed.writes[0].text.includes('Buy milk'))

  const both = run({
    todos: todos.map((todo) => (todo.id === 'b' ? { ...todo, text: 'Buy bread' } : todo)),
    files: edit(files, 'Home.md', (text) => text.replace('Buy milk', 'Buy eggs')),
    base
  })
  assert.equal(both.todos.find((todo) => todo.id === 'b')?.text, 'Buy bread')
  assert.equal(both.notes.length, 1)
})

test('to-dos from another machine are added, and a project keeps its spaces', () => {
  const { files } = first()
  const result = run({ todos: [], lists: [{ id: 'default', title: 'Home' }], files, base: null })
  assert.deepEqual(result.lists, lists)
  const fix = result.todos.find((todo) => todo.id === 'a')
  assert.equal(fix?.project, 'web-app')
  assert.equal(fix?.text, 'Fix login\n  details here')
  assert.equal(result.todos.find((todo) => todo.id === 'c')?.archivedAt, 5)
  assert.deepEqual(result.todos.find((todo) => todo.id === 'd')?.botItem, { botName: 'CEO', itemNumber: 276, uid: 'uid-276' })

  const { files: again, base } = first()
  const edited = run({ files: edit(again, 'Home.md', (text) => text.replace('Fix login', 'Fix the login')), base })
  assert.equal(edited.todos.find((todo) => todo.id === 'a')?.project, 'web app')
})

test('lists: renamed in the plugin or the vault, removed in either, added in either', () => {
  const { files, base } = first()

  const renamed = run({ lists: [lists[0], { id: 'work', title: 'Job' }], files, base })
  assert.deepEqual(renamed.deletes, ['Work.md'])
  assert.deepEqual(renamed.writes.map((file) => file.name), ['Job.md'])

  const movedThere = run({ files: files.map((file) => (file.name === 'Work.md' ? { ...file, name: 'Office.md' } : file)), base })
  assert.deepEqual(movedThere.lists, [lists[0], { id: 'work', title: 'Office' }])
  assert.deepEqual(movedThere.writes, [])

  // A list's note deleted in the vault takes the list, but its to-dos go to the first list, whole.
  const removedThere = run({ files: files.filter((file) => file.name !== 'Work.md'), base })
  assert.deepEqual(removedThere.lists, [lists[0]])
  assert.deepEqual(removedThere.todos.map((todo) => [todo.id, todo.list]), [['a', undefined], ['b', undefined], ['c', undefined], ['d', undefined]])
  assert.equal(removedThere.todos[3].botItem?.itemNumber, 276)
  assert.deepEqual(removedThere.moved, [{ title: 'Work', count: 1 }])
  assert.ok(removedThere.writes.some((file) => file.name === 'Home.md' && file.text.includes('- [ ] Plan sprint')))

  const removedHere = run({ lists: [lists[0]], todos: todos.filter((todo) => todo.list !== 'work'), files, base })
  assert.deepEqual(removedHere.deletes, ['Work.md'])
  assert.deepEqual(removedHere.lists, [lists[0]])

  const added = run({
    files: [...files, { name: 'Ideas.md', text: '---\nsimple-todo-list: ideas\n---\n\n- [ ] Write a book\n' }],
    base
  })
  assert.deepEqual(added.lists.at(-1), { id: 'ideas', title: 'Ideas' })
  assert.equal(added.todos.at(-1)?.list, 'ideas')
})

test('the first list is never removed, and an empty folder that had lists is left alone', () => {
  const { files, base } = first()
  const result = run({ files: files.filter((file) => file.name !== 'Home.md'), base })
  assert.deepEqual(result.lists, lists)
  assert.deepEqual(result.writes.map((file) => file.name), ['Home.md'])

  const empty = run({ files: [], base })
  assert.deepEqual(empty.writes, [])
  assert.deepEqual(empty.todos, todos)
  assert.equal(empty.notes.length, 1)
})

test('notes that are not lists are never touched, and names never collide with them', () => {
  const mine = { name: 'Home.md', text: '# My home note\n\n- [ ] not a to-do of the plugin\n' }
  const result = run({ files: [mine] })
  assert.deepEqual(result.writes.map((file) => file.name), ['Home (2).md', 'Work.md'])
  assert.equal(result.todos.length, todos.length)
  assert.equal(safeName('a/b: c?'), 'a-b- c-')
})

test('frontmatter and text above the to-dos are kept', () => {
  const source = '---\ntags: [todo]\nsimple-todo-list: work\n---\nSome notes\n\n- [ ] One %%id:x created:1%%\n'
  const note = parseNote(source)
  assert.deepEqual(note.frontmatter, ['tags: [todo]'])
  assert.equal(note.preamble, 'Some notes')
  assert.equal(
    renderNote('work', [{ id: 'x', text: 'One', done: false, createdAt: 1, list: 'work' }], note),
    '---\nsimple-todo-list: work\ntags: [todo]\n---\n\nSome notes\n\n- [ ] One %%id:x created:1%%\n'
  )
})
