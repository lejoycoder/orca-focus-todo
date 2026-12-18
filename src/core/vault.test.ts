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

  // A status / botId / chatId poll update does not rewrite the vault file needlessly,
  // and editing the note in Obsidian keeps local botId / chatId intact.
  const polled = marked.map((todo) =>
    todo.id === 'd'
      ? { ...todo, botItem: { ...todo.botItem!, botId: 'b-star', chatId: 'c-42', status: 'waiting' as const, syncedAt: 999 } }
      : todo
  )
  assert.deepEqual(run({ todos: polled, files: start.writes, base: start.base }).writes, [])
  const editedAfterBackfill = run({
    todos: polled,
    files: edit(start.writes, 'Work.md', (text) => text.replace('Plan sprint', 'Plan sprint v2')),
    base: start.base
  })
  assert.deepEqual(editedAfterBackfill.todos.find((todo) => todo.id === 'd')?.botItem, polled[3].botItem)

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

test('bot names with spaces, #, % and plain ASCII/Chinese names round-trip intact through syncVault', () => {
  const cases: { id: string; text: string; botName: string; itemNumber: number; uid: string; expectedToken: string }[] = [
    { id: 'b1', text: 'Spaced bot', botName: 'My Bot', itemNumber: 1, uid: 'u-1', expectedToken: 'item:My%20Bot#1' },
    { id: 'b2', text: 'Multi space bot', botName: '  My   Bot  ', itemNumber: 2, uid: 'u-2', expectedToken: 'item:%20%20My%20%20%20Bot%20%20#2' },
    { id: 'b3', text: 'Special chars bot', botName: 'Bot#1 50%', itemNumber: 3, uid: 'u-3', expectedToken: 'item:Bot%231%2050%25#3' },
    { id: 'b4', text: 'Literal percent bot', botName: 'a%20b', itemNumber: 4, uid: 'u-4', expectedToken: 'item:a%2520b#4' },
    { id: 'b5', text: 'ASCII bot', botName: 'CEO', itemNumber: 5, uid: 'u-5', expectedToken: 'item:CEO#5' },
    { id: 'b6', text: 'Chinese bot', botName: '小星', itemNumber: 6, uid: 'u-6', expectedToken: 'item:小星#6' }
  ]
  const boundTodos: Todo[] = cases.map((c, index) => ({
    id: c.id,
    text: c.text,
    done: false,
    createdAt: index + 1,
    botItem: { botName: c.botName, itemNumber: c.itemNumber, uid: c.uid, status: 'in_progress', title: `Title ${c.itemNumber}` }
  }))

  const start = run({ todos: boundTodos, lists: [{ id: 'default', title: 'Home' }] })
  const note = start.writes.find((file) => file.name === 'Home.md')!
  for (const c of cases) {
    assert.ok(note.text.includes(` ${c.expectedToken} uid:${c.uid}%%`), `expected ${c.expectedToken} in:\n${note.text}`)
  }
  // Plain ASCII and Chinese names stay human-readable without unnecessary percent-escaping.
  assert.ok(!note.text.includes('%E5%B0%8F'))

  // Next sync with unchanged files is a no-op.
  const again = run({ todos: boundTodos, lists: [{ id: 'default', title: 'Home' }], files: start.writes, base: start.base })
  assert.deepEqual(again.writes, [])
  assert.deepEqual(again.todos, boundTodos)

  // Read back on a fresh machine: every botName, itemNumber and uid matches verbatim.
  const fresh = run({ todos: [], lists: [{ id: 'default', title: 'Home' }], files: start.writes, base: null })
  for (const c of cases) {
    assert.deepEqual(fresh.todos.find((todo) => todo.id === c.id)?.botItem, {
      botName: c.botName,
      itemNumber: c.itemNumber,
      uid: c.uid
    })
  }

  // Editing text in Obsidian preserves local botItem snapshot (identity still matches).
  const edited = edit(start.writes, 'Home.md', (text) => text.replace('Spaced bot', 'Spaced bot edited'))
  const afterEdit = run({ todos: boundTodos, lists: [{ id: 'default', title: 'Home' }], files: edited, base: start.base })
  const b1 = afterEdit.todos.find((todo) => todo.id === 'b1')!
  assert.equal(b1.text, 'Spaced bot edited')
  assert.deepEqual(b1.botItem, boundTodos[0].botItem)
})

test('bot item parsing keeps unescaped tokens backward-compatible and falls back safely on malformed percent escapes', () => {
  const rawNote: VaultFile = {
    name: 'Home.md',
    text: [
      '---',
      'simple-todo-list: default',
      '---',
      '',
      '- [ ] Legacy English %%id:l1 created:1 item:CEO#276 uid:u-276%%',
      '- [ ] Legacy Chinese %%id:l2 created:2 item:小星#42 uid:u-42%%',
      '- [ ] Trailing percent %%id:m1 created:3 item:100%#7%%',
      '- [ ] Invalid hex %%id:m2 created:4 item:bad%ZZ#8%%',
      '- [ ] Invalid UTF-8 %%id:m3 created:5 item:%E0%A4%A#9%%',
      '- [ ] Ask about %%50% off%% later',
      ''
    ].join('\n')
  }

  const synced = run({ todos: [], lists: [{ id: 'default', title: 'Home' }], files: [rawNote], base: null })
  assert.deepEqual(synced.todos.find((t) => t.id === 'l1')?.botItem, { botName: 'CEO', itemNumber: 276, uid: 'u-276' })
  assert.deepEqual(synced.todos.find((t) => t.id === 'l2')?.botItem, { botName: '小星', itemNumber: 42, uid: 'u-42' })
  assert.deepEqual(synced.todos.find((t) => t.id === 'm1')?.botItem, { botName: '100%', itemNumber: 7 })
  assert.deepEqual(synced.todos.find((t) => t.id === 'm2')?.botItem, { botName: 'bad%ZZ', itemNumber: 8 })
  assert.deepEqual(synced.todos.find((t) => t.id === 'm3')?.botItem, { botName: '%E0%A4%A', itemNumber: 9 })
  assert.ok(synced.todos.some((t) => t.text === 'Ask about %%50% off%% later'))

  // A bot name containing double-percent also round-trips without breaking the %%...%% comment delimiter.
  const doublePct: Todo[] = [
    { id: 'dp', text: 'Double percent', done: false, createdAt: 1, botItem: { botName: 'a%%b', itemNumber: 11 } }
  ]
  const start = run({ todos: doublePct, lists: [{ id: 'default', title: 'Home' }] })
  assert.ok(start.writes[0].text.includes('item:a%25%25b#11%%'))
  const fresh = run({ todos: [], lists: [{ id: 'default', title: 'Home' }], files: start.writes, base: null })
  assert.deepEqual(fresh.todos.find((t) => t.id === 'dp')?.botItem, { botName: 'a%%b', itemNumber: 11 })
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

test('a body comment containing % and id: does not hijack metadata across two syncVault rounds', () => {
  const pair: Todo[] = [
    { id: 't1', text: 'Ask about %%50% id:t2%% later', done: false, createdAt: 1 },
    { id: 't2', text: 'Keep second todo intact', done: false, createdAt: 2 }
  ]
  const oneList = [{ id: 'default', title: 'Home' }]

  const round1 = run({ todos: pair, lists: oneList })
  assert.deepEqual(round1.todos, pair)

  const round2 = run({ todos: round1.todos, lists: oneList, files: round1.writes, base: round1.base })
  assert.deepEqual(round2.writes, [])
  assert.deepEqual(round2.deletes, [])
  assert.deepEqual(round2.todos, pair)

  const fresh = run({ todos: [], lists: oneList, files: round1.writes, base: null })
  assert.deepEqual(fresh.todos, pair)

  // A new line typed directly in Obsidian with free text + id: inside %%...%% stays plain text.
  const typed = edit(round1.writes, 'Home.md', (text) => `${text}- [ ] Draft %%50% id:t2%% note\n`)
  const withTyped = run({ todos: round1.todos, lists: oneList, files: typed, base: round1.base })
  assert.deepEqual(withTyped.todos.slice(0, 2), pair)
  assert.equal(withTyped.todos.length, 3)
  assert.equal(withTyped.todos[2].text, 'Draft %%50% id:t2%% note')
})

test('a body comment containing %%id:t2%% keeps real trailing metadata and preserves the body comment', () => {
  const pair: Todo[] = [
    { id: 't1', text: 'Reference %%id:t2%% in body', done: false, createdAt: 1 },
    { id: 't2', text: 'Second todo stays separate', done: false, createdAt: 2 }
  ]
  const oneList = [{ id: 'default', title: 'Home' }]

  const round1 = run({ todos: pair, lists: oneList })
  const round2 = run({ todos: round1.todos, lists: oneList, files: round1.writes, base: round1.base })
  assert.deepEqual(round2.writes, [])
  assert.deepEqual(round2.deletes, [])
  assert.deepEqual(round2.todos, pair)

  const parsed = parseNote(round1.writes[0].text)
  assert.deepEqual(
    parsed.items.map((item) => ({ id: item.meta.id, created: item.meta.created, first: item.first })),
    [
      { id: 't1', created: 1, first: 'Reference %%id:t2%% in body' },
      { id: 't2', created: 2, first: 'Second todo stays separate' }
    ]
  )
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
