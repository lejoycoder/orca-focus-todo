import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { emptyStore } from '../core/store.ts'
import { DEFAULT_LIST, type Todo } from '../core/types.ts'
import { readStoreFile, updateStoreFile } from '../worker/store.ts'

const BIN_PATH = new URL('../../bin/focus-todo.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')

interface CliResult {
  code: number
  stdout: string
  stderr: string
}

function runCli(args: readonly string[], storeDir: string): Promise<CliResult> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [BIN_PATH, ...args],
      {
        timeout: 15_000,
        maxBuffer: 2 * 1024 * 1024,
        env: { ...process.env, ORCA_FOCUS_TODO_DIR: storeDir }
      },
      (error, stdout, stderr) => {
        const code =
          error && typeof (error as { code?: unknown }).code === 'number'
            ? ((error as unknown as { code: number }).code)
            : error
              ? 1
              : 0
        resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
      }
    )
  })
}

async function withTempDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'focus-todo-cli-test-'))
  try {
    await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('CLI supports categories, add (including Chinese category, botItem, and unknown-category fallback), list, done, move, and update', async () => {
  await withTempDir(async (dir) => {
    await updateStoreFile(dir, () => ({
      ...emptyStore(),
      lists: [
        { id: DEFAULT_LIST, title: 'Focus Todo' },
        { id: 'work', title: '工作' },
        { id: 'life', title: '生活' }
      ],
      todos: [
        { id: 'arch-1', text: 'Archived task', done: true, doneAt: 1, archivedAt: 2, createdAt: 1, list: 'work' }
      ]
    }))

    // 1. categories --json
    const cats1 = await runCli(['categories', '--json'], dir)
    assert.equal(cats1.code, 0, cats1.stderr)
    const catsJson1 = JSON.parse(cats1.stdout) as {
      categories: { id: string; title: string; totalCount: number; openCount: number; isDefault: boolean }[]
    }
    assert.deepEqual(catsJson1.categories, [
      { id: 'default', title: 'Focus Todo', totalCount: 0, openCount: 0, isDefault: true },
      { id: 'work', title: '工作', totalCount: 0, openCount: 0, isDefault: false },
      { id: 'life', title: '生活', totalCount: 0, openCount: 0, isDefault: false }
    ])

    // 2. add with Chinese category, priority, due, tags, project, and botItem
    const add1 = await runCli(
      [
        'add',
        '完成激光标定方案',
        '--category',
        '工作',
        '--priority',
        'high',
        '--due',
        '2026-12-31',
        '--tag',
        'laser',
        '--tag',
        'urgent-check',
        '--project',
        'orca',
        '--item',
        '小星#42',
        '--json'
      ],
      dir
    )
    assert.equal(add1.code, 0, add1.stderr)
    const added1 = JSON.parse(add1.stdout) as { todo: Todo; category: { id: string; title: string } }
    assert.ok(added1.todo.id)
    assert.equal(added1.todo.ref, 'ORC-1')
    assert.equal(added1.todo.list, 'work')
    assert.equal(added1.todo.priority, 'high')
    assert.equal(added1.todo.due, '2026-12-31')
    assert.deepEqual(added1.todo.tags, ['laser', 'urgent-check'])
    assert.equal(added1.todo.project, 'orca')
    assert.deepEqual(added1.todo.botItem, { botName: '小星', itemNumber: 42 })
    assert.equal(added1.category.id, 'work')

    // 3. add with unknown category falls back to default without creating a new category
    const add2 = await runCli(['add', '未匹配分类任务', '--category', '不存在分类', '--json'], dir)
    assert.equal(add2.code, 0, add2.stderr)
    const added2 = JSON.parse(add2.stdout) as { todo: Todo; category: { id: string; isDefault: boolean } }
    assert.equal(added2.category.id, DEFAULT_LIST)
    assert.equal(added2.category.isDefault, true)
    assert.equal(added2.todo.list, DEFAULT_LIST)
    const afterFallback = await readStoreFile(dir)
    assert.deepEqual(afterFallback?.lists.map((l) => l.id), [DEFAULT_LIST, 'work', 'life'])

    // 4. list filters (--category, --open, --done, --all, --archived)
    const listWork = await runCli(['list', '--category', '工作', '--json'], dir)
    assert.equal(listWork.code, 0, listWork.stderr)
    assert.deepEqual((JSON.parse(listWork.stdout) as { todos: Todo[] }).todos.map((t) => t.ref), ['ORC-1'])

    const listArchived = await runCli(['list', '--archived', '--json'], dir)
    assert.equal(listArchived.code, 0, listArchived.stderr)
    assert.deepEqual((JSON.parse(listArchived.stdout) as { todos: Todo[] }).todos.map((t) => t.id), ['arch-1'])

    // 5. done & done --undo
    const doneRes = await runCli(['done', 'ORC-1', '--json'], dir)
    assert.equal(doneRes.code, 0, doneRes.stderr)
    assert.equal((JSON.parse(doneRes.stdout) as { todo: Todo }).todo.done, true)

    const listDone = await runCli(['list', '--done', '--json'], dir)
    assert.deepEqual((JSON.parse(listDone.stdout) as { todos: Todo[] }).todos.map((t) => t.ref), ['ORC-1'])

    const undoRes = await runCli(['done', added1.todo.id, '--undo', '--json'], dir)
    assert.equal(undoRes.code, 0, undoRes.stderr)
    assert.equal((JSON.parse(undoRes.stdout) as { todo: Todo }).todo.done, false)

    // 6. move to existing category & reject missing category
    const moveRes = await runCli(['move', 'ORC-1', '--category', '生活', '--json'], dir)
    assert.equal(moveRes.code, 0, moveRes.stderr)
    assert.equal((JSON.parse(moveRes.stdout) as { todo: Todo }).todo.list, 'life')

    const badMove = await runCli(['move', 'ORC-1', '--category', '火星'], dir)
    assert.notEqual(badMove.code, 0)
    assert.match(badMove.stderr, /category/i)

    // 7. update fields and clear fields with none / --clear-tags
    const upd1 = await runCli(
      [
        'update',
        'ORC-1',
        '--text',
        '更新后任务',
        '--category',
        'WORK',
        '--priority',
        'urgent',
        '--due',
        'none',
        '--clear-tags',
        '--project',
        'none',
        '--item',
        'CEO#280',
        '--json'
      ],
      dir
    )
    assert.equal(upd1.code, 0, upd1.stderr)
    const updated1 = (JSON.parse(upd1.stdout) as { todo: Todo }).todo
    assert.equal(updated1.text, '更新后任务')
    assert.equal(updated1.list, 'work')
    assert.equal(updated1.priority, 'urgent')
    assert.equal(updated1.due, undefined)
    assert.equal(updated1.tags, undefined)
    assert.equal(updated1.project, undefined)
    assert.deepEqual(updated1.botItem, { botName: 'CEO', itemNumber: 280 })

    const upd2 = await runCli(['update', 'ORC-1', '--item', 'none', '--tag', 'v2', '--json'], dir)
    assert.equal(upd2.code, 0, upd2.stderr)
    const updated2 = (JSON.parse(upd2.stdout) as { todo: Todo }).todo
    assert.equal(updated2.botItem, undefined)
    assert.deepEqual(updated2.tags, ['v2'])

    // 8. categories reflects updated counts
    const cats2 = await runCli(['categories', '--json'], dir)
    assert.equal(cats2.code, 0, cats2.stderr)
    const catsJson2 = JSON.parse(cats2.stdout) as {
      categories: { id: string; totalCount: number; openCount: number }[]
    }
    assert.deepEqual(
      catsJson2.categories.map((c) => [c.id, c.totalCount, c.openCount]),
      [
        ['default', 1, 1],
        ['work', 1, 1],
        ['life', 0, 0]
      ]
    )

    // 9. Validation errors return clear messages & non-zero exit codes
    assert.notEqual((await runCli(['add', 'Bad due', '--due', '2026-02-30'], dir)).code, 0)
    assert.notEqual((await runCli(['add', 'Bad prio', '--priority', 'super'], dir)).code, 0)
    assert.notEqual((await runCli(['add', 'Bad item', '--item', 'CEO'], dir)).code, 0)
    assert.notEqual((await runCli(['done', 'NOPE-999'], dir)).code, 0)
    assert.notEqual((await runCli(['update', 'ORC-1'], dir)).code, 0)
  })
})

test('concurrent CLI child processes write via lock + atomic rename with zero lost tasks or corruption', async () => {
  await withTempDir(async (dir) => {
    const workers = 10
    const results = await Promise.all(
      Array.from({ length: workers }, (_, index) =>
        runCli(['add', `Concurrent task ${index}`, '--priority', 'medium', '--json'], dir)
      )
    )
    for (const res of results) {
      assert.equal(res.code, 0, res.stderr)
    }

    const listed = await runCli(['list', '--all', '--json'], dir)
    assert.equal(listed.code, 0, listed.stderr)
    const parsed = JSON.parse(listed.stdout) as { todos: Todo[] }
    assert.equal(parsed.todos.length, workers)
    assert.equal(new Set(parsed.todos.map((t) => t.id)).size, workers)
    assert.equal(new Set(parsed.todos.map((t) => t.ref)).size, workers)
  })
})

test('CLI supports --bot on add/list/update, distinguishes @bot:Name from [Bot#N], promotes --bot in help, and keeps --project silently compatible', async () => {
  await withTempDir(async (dir) => {
    const help = await runCli(['--help'], dir)
    assert.equal(help.code, 0)
    assert.match(help.stdout, /--bot/)
    assert.ok(!help.stdout.includes('--project'))

    // Seed a legacy task with `project` to verify smooth backward compatibility.
    await updateStoreFile(dir, () => ({
      ...emptyStore(),
      todos: [
        {
          id: 'legacy-1',
          text: 'Legacy project task',
          done: false,
          createdAt: 1,
          project: 'old-proj',
          botChat: { botName: '小星', chatId: 'c-1', sentAt: 100 }
        }
      ]
    }))

    // add with --bot and --item simultaneously
    const addBot = await runCli(['add', '核对标定脚本', '--bot', '小星', '--item', 'CEO#290', '--json'], dir)
    assert.equal(addBot.code, 0, addBot.stderr)
    const addedBot = (JSON.parse(addBot.stdout) as { todo: Todo }).todo
    assert.deepEqual(addedBot.bot, { name: '小星' })
    assert.deepEqual(addedBot.botItem, { botName: 'CEO', itemNumber: 290 })

    // add with --bot none omits bot; silent --project still works
    const addNone = await runCli(['add', '未绑任务', '--bot', 'none', '--project', 'compat-proj', '--json'], dir)
    assert.equal(addNone.code, 0, addNone.stderr)
    const addedNone = (JSON.parse(addNone.stdout) as { todo: Todo }).todo
    assert.equal(addedNone.bot, undefined)
    assert.equal(addedNone.project, 'compat-proj')

    // list --bot filters by bound bot name; plain text renders @bot:小星 distinct from [CEO#290]
    const listBotText = await runCli(['list', '--bot', '小星'], dir)
    assert.equal(listBotText.code, 0, listBotText.stderr)
    assert.ok(listBotText.stdout.includes('@bot:小星'))
    assert.ok(listBotText.stdout.includes('[CEO#290]'))
    assert.ok(!listBotText.stdout.includes('未绑任务'))

    const listUnbound = await runCli(['list', '--bot', 'none', '--json'], dir)
    assert.equal(listUnbound.code, 0, listUnbound.stderr)
    assert.deepEqual(
      (JSON.parse(listUnbound.stdout) as { todos: Todo[] }).todos.map((t) => t.id),
      ['legacy-1', addedNone.id]
    )

    // --json preserves full botChat and legacy project fields
    const listAll = await runCli(['list', '--all', '--json'], dir)
    assert.equal(listAll.code, 0, listAll.stderr)
    const legacyOut = (JSON.parse(listAll.stdout) as { todos: Todo[] }).todos.find((t) => t.id === 'legacy-1')
    assert.equal(legacyOut?.project, 'old-proj')
    assert.deepEqual(legacyOut?.botChat, { botName: '小星', chatId: 'c-1', sentAt: 100 })

    // update --bot switches bot, then --bot none and --bot "" clear it
    const upd1 = await runCli(['update', addedBot.ref!, '--bot', '副机管家', '--json'], dir)
    assert.equal(upd1.code, 0, upd1.stderr)
    assert.deepEqual((JSON.parse(upd1.stdout) as { todo: Todo }).todo.bot, { name: '副机管家' })

    const upd2 = await runCli(['update', addedBot.ref!, '--bot', 'none', '--json'], dir)
    assert.equal(upd2.code, 0, upd2.stderr)
    assert.equal((JSON.parse(upd2.stdout) as { todo: Todo }).todo.bot, undefined)

    const upd3 = await runCli(['update', addedBot.ref!, '--bot', 'CEO', '--json'], dir)
    assert.equal(upd3.code, 0, upd3.stderr)
    assert.deepEqual((JSON.parse(upd3.stdout) as { todo: Todo }).todo.bot, { name: 'CEO' })

    const upd4 = await runCli(['update', addedBot.ref!, '--bot', '', '--json'], dir)
    assert.equal(upd4.code, 0, upd4.stderr)
    assert.equal((JSON.parse(upd4.stdout) as { todo: Todo }).todo.bot, undefined)
  })
})
