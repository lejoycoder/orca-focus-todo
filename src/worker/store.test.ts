import { mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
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

test('parseStore and normalizeStore preserve bot, botChat, and legacy project fields with stable signature', () => {
  const parsed = parseStore({
    schemaVersion: 1,
    lists: [{ id: DEFAULT_LIST, title: 'Focus Todo' }],
    todos: [
      {
        id: 't1',
        text: 'Send to remote bot',
        done: false,
        createdAt: 10,
        project: 'legacy-project',
        bot: { name: '副机管家', id: 'b-remote', server: 'office-laptop', stray: 1 },
        botChat: {
          botName: '副机管家',
          botId: 'b-remote',
          server: 'office-laptop',
          messageId: 'm-1',
          sentAt: 12345,
          stray: 2
        }
      },
      {
        id: 't2',
        text: 'Local chat with autoBindSuppressed',
        done: false,
        createdAt: 11,
        botChat: {
          botName: '小星',
          botId: 'b-star',
          chatId: 'c-suppressed',
          sentAt: 23456,
          autoBindSuppressed: true
        }
      },
      {
        id: 't3',
        text: 'Legacy local chat without autoBindSuppressed',
        done: false,
        createdAt: 12,
        botChat: {
          botName: 'CEO',
          chatId: 'c-legacy',
          sentAt: 34567,
          autoBindSuppressed: false
        },
        botItem: {
          botName: 'CEO',
          itemNumber: 312,
          status: 'needs_you',
          summary: '是否按方案 A 落地？',
          detail: '第一行说明\n第二行详情'
        }
      }
    ],
    refs: { prefixes: {}, next: {} }
  })
  const normalized = normalizeStore(parsed)
  assert.equal(normalized.todos[0].project, 'legacy-project')
  assert.deepEqual(normalized.todos[0].bot, { name: '副机管家', id: 'b-remote', server: 'office-laptop' })
  assert.deepEqual(normalized.todos[0].botChat, {
    botName: '副机管家',
    botId: 'b-remote',
    sentAt: 12345,
    server: 'office-laptop',
    messageId: 'm-1'
  })
  assert.deepEqual(normalized.todos[1].botChat, {
    botName: '小星',
    botId: 'b-star',
    chatId: 'c-suppressed',
    sentAt: 23456,
    autoBindSuppressed: true
  })
  assert.deepEqual(normalized.todos[2].botChat, {
    botName: 'CEO',
    chatId: 'c-legacy',
    sentAt: 34567
  })
  assert.deepEqual(normalized.todos[2].botItem, {
    botName: 'CEO',
    itemNumber: 312,
    status: 'needs_you',
    summary: '是否按方案 A 落地？',
    detail: '第一行说明\n第二行详情'
  })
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

test('withStoreLock renews an active lock so a long critical section is never stolen as stale', async () => {
  await withTempDir(async (dir) => {
    let activeOwners = 0
    let peakConcurrentLockOwners = 0
    const order: string[] = []

    const first = withStoreLock(
      dir,
      async () => {
        activeOwners++
        peakConcurrentLockOwners = Math.max(peakConcurrentLockOwners, activeOwners)
        order.push('first:start')
        await new Promise((resolve) => setTimeout(resolve, 180))
        order.push('first:end')
        activeOwners--
      },
      { staleMs: 50, timeoutMs: 2_000 }
    )

    await new Promise((resolve) => setTimeout(resolve, 80))

    const second = withStoreLock(
      dir,
      async () => {
        activeOwners++
        peakConcurrentLockOwners = Math.max(peakConcurrentLockOwners, activeOwners)
        order.push('second:start')
        await new Promise((resolve) => setTimeout(resolve, 30))
        order.push('second:end')
        activeOwners--
      },
      { staleMs: 50, timeoutMs: 2_000 }
    )

    await Promise.all([first, second])
    assert.equal(peakConcurrentLockOwners, 1)
    assert.deepEqual(order, ['first:start', 'first:end', 'second:start', 'second:end'])
    const entries = await readdir(dir, { withFileTypes: true })
    assert.deepEqual(entries.map((entry) => entry.name), [])
  })
})

test('withStoreLock does not delete store.lock when ownership token has been replaced', async () => {
  await withTempDir(async (dir) => {
    const lock = lockFilePath(dir)
    const replacement = 'other-owner:99999:token\n'
    let originalToken = ''

    await withStoreLock(
      dir,
      async () => {
        originalToken = (await readFile(lock, 'utf8')).trim()
        assert.ok(originalToken.length > 0)
        await writeFile(lock, replacement, 'utf8')
      },
      { staleMs: 5_000, timeoutMs: 2_000 }
    )

    const remaining = await readFile(lock, 'utf8')
    assert.equal(remaining, replacement)
  })
})

test('stale takeover cannot remove a replacement lock while its owner is releasing', async () => {
  await withTempDir(async (dir) => {
    const lock = lockFilePath(dir)
    let releaseValidated!: () => void
    let continueRelease!: () => void
    let secondEntered!: () => void
    let releaseSecond!: () => void
    const validated = new Promise<void>((resolve) => { releaseValidated = resolve })
    const releaseGate = new Promise<void>((resolve) => { continueRelease = resolve })
    const secondStarted = new Promise<void>((resolve) => { secondEntered = resolve })
    const secondGate = new Promise<void>((resolve) => { releaseSecond = resolve })
    let activeOwners = 0
    let peakConcurrentLockOwners = 0
    const runOwner = async (gate?: Promise<void>) => {
      activeOwners++
      peakConcurrentLockOwners = Math.max(peakConcurrentLockOwners, activeOwners)
      if (gate) await gate
      activeOwners--
    }

    const first = withStoreLock(dir, () => runOwner(), {
      staleMs: 40,
      timeoutMs: 2_000,
      beforeReleaseDelete: async () => {
        releaseValidated()
        await releaseGate
      }
    })
    await validated
    const old = new Date(Date.now() - 10_000)
    await utimes(lock, old, old)

    const second = withStoreLock(dir, async () => {
      secondEntered()
      await runOwner(secondGate)
    }, { staleMs: 40, timeoutMs: 2_000 })
    await new Promise((resolve) => setTimeout(resolve, 100))
    continueRelease()
    await Promise.all([first, secondStarted])

    const third = withStoreLock(dir, () => runOwner(), { staleMs: 40, timeoutMs: 2_000 })
    await new Promise((resolve) => setTimeout(resolve, 100))
    releaseSecond()
    await Promise.all([second, third])
    assert.equal(peakConcurrentLockOwners, 1)
    const entries = await readdir(dir, { withFileTypes: true })
    assert.deepEqual(entries.map((entry) => entry.name), [])
  })
})

test('concurrent contenders taking over an unowned stale lock still serialize with peakConcurrentLockOwners === 1', async () => {
  await withTempDir(async (dir) => {
    const lock = lockFilePath(dir)
    for (let round = 0; round < 5; round++) {
      await writeFile(lock, `dead-owner:${round}\n`, 'utf8')
      const old = new Date(Date.now() - 10_000)
      await utimes(lock, old, old)

      let activeOwners = 0
      let peakConcurrentLockOwners = 0
      let completed = 0

      await Promise.all(
        Array.from({ length: 6 }, () =>
          withStoreLock(
            dir,
            async () => {
              activeOwners++
              peakConcurrentLockOwners = Math.max(peakConcurrentLockOwners, activeOwners)
              await new Promise((resolve) => setTimeout(resolve, 25))
              completed++
              activeOwners--
            },
            { staleMs: 80, timeoutMs: 3_000 }
          )
        )
      )

      assert.equal(completed, 6)
      assert.equal(peakConcurrentLockOwners, 1)
      const entries = await readdir(dir, { withFileTypes: true })
      assert.deepEqual(entries.map((entry) => entry.name), [])
    }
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
