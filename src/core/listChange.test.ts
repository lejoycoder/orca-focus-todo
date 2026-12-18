import { assert, test } from 'orca/testing'
import type { Todo } from './types.ts'
import { applyChange, diffTodos, isEmptyChange, parseChange } from './listChange.ts'

const todo = (id: string, extra: Partial<Todo> = {}): Todo => ({ id, text: id, done: false, createdAt: 1, ...extra })

test('a change is what was added, taken out, edited field by field, and the order', () => {
  const before = [todo('a', { priority: 'high' }), todo('b'), todo('c')]
  const after = [todo('c'), todo('a', { done: true }), todo('d')]
  const change = diffTodos(before, after)
  assert.deepEqual(change, {
    added: [todo('d')],
    removed: ['b'],
    patched: [{ id: 'a', set: { done: true }, cleared: ['priority'] }],
    order: ['c', 'a', 'd']
  })
  assert.equal(isEmptyChange(change, before), false)
  assert.equal(isEmptyChange(diffTodos(before, [...before]), before), true)
  // Moving alone is a change.
  assert.equal(isEmptyChange(diffTodos(before, [before[1], before[0], before[2]]), before), false)
})

test('applied to the list as it stands, a change keeps what the worker stored meanwhile', () => {
  const seen = [todo('a', { text: 'Fix it' }), todo('b')]
  // The panel edits the text and ticks a box of "a", and takes "b" out...
  const change = diffTodos(seen, [todo('a', { text: 'Fix it now' })])
  // ...while the worker had stored a synced Bot Item status on "a" and a new to-do from the vault.
  const botItem = { botName: 'CEO', itemNumber: 276, uid: 'u-276', status: 'done' as const, autoTicked: true }
  const stored = [todo('a', { text: 'Fix it', done: true, botItem }), todo('b'), todo('vault')]
  assert.deepEqual(applyChange(stored, change), [
    todo('a', { text: 'Fix it now', done: true, botItem }),
    todo('vault')
  ])
})

test('a to-do taken out elsewhere stays out, and one added twice is added once', () => {
  const change = diffTodos([todo('a')], [todo('a', { done: true }), todo('n')])
  assert.deepEqual(applyChange([], change), [todo('n')])
  assert.deepEqual(applyChange([todo('n')], change), [todo('n')])
})

test('reads a change as sent, dropping what is malformed', () => {
  assert.deepEqual(parseChange(null), { added: [], removed: [], patched: [], order: [] })
  assert.deepEqual(
    parseChange({ added: [{ id: 'x', text: 'x' }, { text: 'no id' }, 3], removed: ['a', 2], patched: [{ id: 'b', set: { done: true }, cleared: ['due', 'id'] }, { id: 'c' }], order: ['x', null] }),
    { added: [{ id: 'x', text: 'x' }] as unknown as Todo[], removed: ['a'], patched: [{ id: 'b', set: { done: true }, cleared: ['due'] }], order: ['x'] }
  )
})
