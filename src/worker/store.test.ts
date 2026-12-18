import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { DEFAULT_LIST } from '../core/types.ts'
import {
  emptyStore,
  findCategory,
  normalizeStore,
  parseStore,
  STORE_SCHEMA_VERSION,
  storeSignature
} from '../core/store.ts'
import {
  lockFilePath,
  readStoreFile,
  resolveStoreDir,
  storeFilePath,
  updateStoreFile,
  watchStoreFile,
  withStoreLock
} from './store.ts'

async function withTempDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'focus-todo-store-test-'))
  try {
    await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('parseStore and normalizeStore enforce schemaVersion 1, default category, orphan fallback, and refs', () => {
  const parsed = parseStore({
    schemaVersion: 99,
    lists: [{ id: 'work', title: '  工作  ' }],
    todos: [
      { id: 't1', text: 'In work', done: false, createdAt: 1, list: 'work' },
      { id: 't2', text: 'Orphan list', done: false, createdAt: 2, list: 'deleted-cat' }
    ],
    refs: { prefixes: {}, next: {} }
  })
  assert.equal(parsed.schemaVersion, STORE_SCHEMA_VERSION)
  assert.deepEqual(parsed.lists.map((l) => l.id), [DEFAULT_LIST, 'work'])
  assert.equal(parsed.lists[1].title, '工作')
  assert.equal(parsed.todos[0].list, 'work')
  assert.equal(parsed.todos[1].list, undefined)

  const normalized = normalizeStore(parsed)
  assert.deepEqual(normalized.todos.map((t) => t.ref), ['TODO-1', 'TODO-2'])
  assert.equal(findCategory(normalized.lists, '工作')?.id, 'work')
  assert.equal(findCategory(normalized.lists, 'WORK')?.id, 'work')
  assert.equal(findCategory(normalized.lists, 'missing'), undefined)
  assert.equal(storeSignature(normalized), storeSignature(parseStore(JSON.parse(storeSignature(normalized)))))
})

test('resolveStoreDir honours explicit override and ORCA_FOCUS_TODO_DIR without touching home', () => {
  const prev = process.env.ORCA_FOCUS_TODO_DIR
  try {
    process.env.ORCA_FOCUS_TODO_DIR = '  C:\\Temp\\custom-store  '
    assert.equal(resolveStoreDir(), 'C:\\Temp\\custom-store')
    assert.equal(resolveStoreDir('C:\\Temp\\explicit'), 'C:\\Temp\\explicit')
  } finally {
    if (prev === undefined) {
      delete process.env.ORCA_FOCUS_TODO_DIR
    } else {
      process.env.ORCA_FOCUS_TODO_DIR = prev
    }
  }
})

test('updateStoreFile writes store.json atomically and leaves no lock or temp files behind', async () => {
  await withTempDir(async (base) => {
    const dir = join(base, 'nested', 'store')
    assert.equal(await readStoreFile(dir), null)

    const saved = await updateStoreFile(dir, (current) => {
      assert.equal(current, null)
      const baseStore = emptyStore()
      return {
        ...baseStore,
        lists: [...baseStore.lists, { id: 'ops', title: '运维' }],
        todos: [{ id: 'a1', text: 'Check logs', done: false, createdAt: 10, list: 'ops' }]
      }
    })
    assert.equal(saved.schemaVersion, 1)
    assert.equal(saved.todos[0].ref, 'TODO-1')

    const loaded = await readStoreFile(dir)
    assert.deepEqual(loaded, saved)

    const entries = await readdir(dir, { withFileTypes: true })
    assert.deepEqual(entries.map((entry) => entry.name), ['store.json'])
  })
})

test('withStoreLock takes over stale lock files without deadlocking', async () => {
  await withTempDir(async (dir) => {
    const lock = lockFilePath(dir)
    await writeFile(lock, '99999:0\n', 'utf8')
    const old = new Date(Date.now() - 10_000)
    await utimes(lock, old, old)

    let entered = false
    await withStoreLock(
      dir,
      async () => {
        entered = true
      },
      { staleMs: 50, timeoutMs: 2_000 }
    )
    assert.equal(entered, true)
    const entries = await readdir(dir, { withFileTypes: true })
    assert.deepEqual(entries.map((entry) => entry.name), [])
  })
})

test('concurrent updateStoreFile calls serialize via lock with zero lost writes', async () => {
  await withTempDir(async (dir) => {
    const count = 12
    await Promise.all(
      Array.from({ length: count }, (_, i) =>
        updateStoreFile(dir, (current) => {
          const base = current ?? emptyStore()
          return {
            ...base,
            todos: [...base.todos, { id: `t-${i}`, text: `Task ${i}`, done: false, createdAt: i + 1 }]
          }
        })
      )
    )
    const loaded = await readStoreFile(dir)
    assert.ok(loaded)
    assert.equal(loaded.todos.length, count)
    assert.equal(new Set(loaded.todos.map((t) => t.id)).size, count)
    assert.equal(new Set(loaded.todos.map((t) => t.ref)).size, count)
  })
})

test('watchStoreFile debounces changes to store.json and ignores lock/other files', async () => {
  await withTempDir(async (dir) => {
    let calls = 0
    const watcher = watchStoreFile(
      dir,
      () => {
        calls++
      },
      40
    )
    try {
      await writeFile(join(dir, 'other.txt'), 'ignore', 'utf8')
      await writeFile(lockFilePath(dir), '1:1', 'utf8')
      await new Promise((resolve) => setTimeout(resolve, 90))
      assert.equal(calls, 0)

      await writeFile(storeFilePath(dir), JSON.stringify(emptyStore()), 'utf8')
      await new Promise((resolve) => setTimeout(resolve, 160))
      assert.ok(calls >= 1)
    } finally {
      watcher.close()
    }
  })
})
