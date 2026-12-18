import { assert, test } from 'orca/testing'
import { join } from 'node:path'
import { cliEnv, orcaCliPath, parseCliOutput } from './cli.ts'

test('parseCliOutput returns the result of a successful command', () => {
  assert.deepEqual(parseCliOutput('{"ok":true,"result":{"repos":[]}}'), { repos: [] })
})

test('parseCliOutput throws the CLI error message and attaches its error code', () => {
  assert.throws(
    () => parseCliOutput('{"ok":false,"error":{"code":"no_workspace","message":"no workspace open"}}'),
    (error: unknown) =>
      error instanceof Error &&
      error.message === 'no workspace open' &&
      (error as { code?: unknown }).code === 'no_workspace'
  )
  assert.throws(() => parseCliOutput('{"ok":false}'), /reported a failure/)
  assert.throws(() => parseCliOutput('not json'), /did not answer with JSON/)
})

test('finds the CLI the app ships, orca.exe first on Windows', () => {
  const bin = join('C:', 'Orca', 'resources', 'bin')
  const both = (path: string) => path === join(bin, 'orca') || path === join(bin, 'orca.exe')
  assert.equal(orcaCliPath('win32', join('C:', 'Orca', 'resources'), 'C:/Orca/Orca.exe', both), join(bin, 'orca.exe'))
  assert.equal(orcaCliPath('darwin', join('C:', 'Orca', 'resources'), '/x', both), join(bin, 'orca'))
  // On a Mac, inside the app bundle that runs the worker.
  const mac = '/Applications/Orca.app/Contents/Resources/bin/orca'
  assert.equal(orcaCliPath('darwin', undefined, '/Applications/Orca.app/Contents/MacOS/Orca', (path) => path === mac), mac)
  assert.equal(orcaCliPath('linux', undefined, '/usr/bin/orca-app', () => false), 'orca')
})

test('on Windows the CLI gets APPDATA back when the worker has none', () => {
  const home = join('C:', 'Users', 'me')
  assert.deepEqual(cliEnv({ PATH: 'x' }, 'win32', home), {
    PATH: 'x',
    APPDATA: join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(home, 'AppData', 'Local')
  })
  assert.equal(cliEnv({ APPDATA: 'D:/roam' }, 'win32', home).APPDATA, 'D:/roam')
  assert.deepEqual(cliEnv({ PATH: 'x' }, 'darwin', home), { PATH: 'x' })
})
