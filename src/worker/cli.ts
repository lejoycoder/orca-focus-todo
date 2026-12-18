// Runs the `orca` CLI from the worker. The plugin host API only reaches the Orca this plugin
// runs in; a paired Orca server is another runtime, and the CLI is the one way to it.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const TIMEOUT_MS = 20_000
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024

export interface OrcaCliOptions {
  timeoutMs?: number
}

/** Runs `orca <args> --json` and resolves with its `result`, or rejects with its error message. */
export type OrcaCli = (args: readonly string[], options?: OrcaCliOptions) => Promise<unknown>

/** The CLI that ships inside the Orca app running this worker; `orca` on the PATH otherwise. */
export function orcaCliPath(
  platform: string = process.platform,
  resources: string | undefined = process.resourcesPath,
  execPath: string = process.execPath,
  exists: (path: string) => boolean = existsSync
): string {
  const candidates: string[] = []
  if (resources) {
    // Windows ships the launcher as orca.exe, and it comes first there: a file named `orca` beside
    // it would be a script Windows cannot run. Without either, a bare `orca` resolves to Orca.exe
    // in the app's own folder, which the worker's environment runs as Node, and it fails.
    const names = platform === 'win32' ? ['orca.exe', 'orca'] : ['orca']
    candidates.push(...names.map((name) => join(resources, 'bin', name)))
  }
  const app = /^(.*?\.app)\//.exec(execPath)?.[1]
  if (app) {
    // macOS app bundle paths are always POSIX-separated, even when tested on Windows.
    candidates.push(`${app}/Contents/Resources/bin/orca`)
  }
  return candidates.find((path) => exists(path)) ?? 'orca'
}

/**
 * The environment the CLI runs in. Orca starts the worker without APPDATA, which the CLI needs
 * on Windows to find the running Orca; it is put back from the home folder when missing.
 */
export function cliEnv(
  env: Record<string, string | undefined> = process.env,
  platform: string = process.platform,
  home: string = homedir()
): Record<string, string | undefined> {
  if (platform !== 'win32') {
    return env
  }
  return {
    ...env,
    APPDATA: env.APPDATA || join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: env.LOCALAPPDATA || join(home, 'AppData', 'Local')
  }
}

/** What the CLI printed, as its result. The CLI answers `{ ok, result }` or `{ ok, error }`. */
export function parseCliOutput(stdout: string): unknown {
  let answer: { ok?: unknown; result?: unknown; error?: { code?: unknown; message?: unknown } }
  try {
    answer = JSON.parse(stdout)
  } catch {
    throw new Error('The orca CLI did not answer with JSON.')
  }
  if (answer?.ok !== true) {
    const message = answer?.error?.message
    const error = new Error(typeof message === 'string' ? message : 'The orca CLI reported a failure.') as Error & {
      code?: string
    }
    if (typeof answer?.error?.code === 'string' && answer.error.code) {
      error.code = answer.error.code
    }
    throw error
  }
  return answer.result
}

export const runOrcaCli: OrcaCli = (args, options) =>
  new Promise((resolve, reject) => {
    // No shell: every argument reaches the CLI as written, whatever a task's text holds.
    execFile(
      orcaCliPath(),
      [...args, '--json'],
      { timeout: options?.timeoutMs ?? TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES, env: cliEnv() },
      (error, stdout) => {
        try {
          // A failing command still prints its JSON error; prefer that to the exit status.
          resolve(parseCliOutput(stdout))
        } catch (parseError) {
          reject(stdout.trim() ? parseError : (error ?? parseError))
        }
      }
    )
  })
