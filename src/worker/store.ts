// Local store.json I/O: thin lockfile (open 'wx' + stale lock takeover), atomic temp-file rename,
// and parent-directory watching with debounce for Windows compatibility.
import { mkdirSync, watch, type FSWatcher } from 'node:fs'
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { normalizeStore, parseStore, storeSignature, type FocusTodoStore } from '../core/store.ts'

export const STORE_FILE_NAME = 'store.json'
export const LOCK_FILE_NAME = 'store.lock'

const DEFAULT_STALE_LOCK_MS = 5_000
const DEFAULT_LOCK_TIMEOUT_MS = 10_000
const DEFAULT_WATCH_DEBOUNCE_MS = 80
const RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES'])

export interface LockOptions {
  staleMs?: number
  timeoutMs?: number
}

function errorCode(error: unknown): string | undefined {
  return error && typeof error === 'object' && 'code' in error ? String((error as { code?: unknown }).code) : undefined
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Resolves the store directory: explicit override > ORCA_FOCUS_TODO_DIR > ~/.orca/focus-todo. */
export function resolveStoreDir(override?: string): string {
  const explicit = override?.trim()
  if (explicit) {
    return explicit
  }
  const fromEnv = process.env.ORCA_FOCUS_TODO_DIR?.trim()
  if (fromEnv) {
    return fromEnv
  }
  return join(homedir(), '.orca', 'focus-todo')
}

export function storeFilePath(dir: string): string {
  return join(dir, STORE_FILE_NAME)
}

export function lockFilePath(dir: string): string {
  return join(dir, LOCK_FILE_NAME)
}

/** Acquires `store.lock` exclusively via `open('wx')`, retrying with short jittered backoff and taking over stale locks. */
export async function withStoreLock<T>(dir: string, run: () => Promise<T>, options: LockOptions = {}): Promise<T> {
  const staleMs = options.staleMs ?? DEFAULT_STALE_LOCK_MS
  const timeoutMs = options.timeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS
  const lockFile = lockFilePath(dir)
  await mkdir(dir, { recursive: true })
  const deadline = Date.now() + timeoutMs

  for (;;) {
    try {
      const handle = await open(lockFile, 'wx')
      try {
        await handle.writeFile(`${process.pid}:${Date.now()}\n`, 'utf8')
      } finally {
        await handle.close()
      }
      break
    } catch (error) {
      const code = errorCode(error)
      if (code === 'ENOENT') {
        await mkdir(dir, { recursive: true })
        continue
      }
      if (code !== 'EEXIST') {
        throw error
      }
      try {
        const info = await stat(lockFile)
        if (Date.now() - info.mtimeMs >= staleMs) {
          await rm(lockFile, { force: true })
          continue
        }
      } catch {
        // Lock disappeared between EEXIST and stat; retry immediately.
        continue
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for ${LOCK_FILE_NAME} in ${dir}`)
      }
      await sleep(10 + Math.floor(Math.random() * 25))
    }
  }

  try {
    return await run()
  } finally {
    await rm(lockFile, { force: true }).catch(() => undefined)
  }
}

/** Reads and validates `store.json`. Returns `null` when the file does not exist yet. */
export async function readStoreFile(dir: string): Promise<FocusTodoStore | null> {
  const file = storeFilePath(dir)
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const raw = await readFile(file, 'utf8')
      return parseStore(JSON.parse(raw))
    } catch (error) {
      const code = errorCode(error)
      if (code === 'ENOENT') {
        return null
      }
      if (attempt < 4 && (code ? RETRY_CODES.has(code) : error instanceof SyntaxError)) {
        await sleep(15 + attempt * 15)
        continue
      }
      throw error
    }
  }
  return null
}

/** Atomically writes `store.json` via a sibling temp file + rename (with Windows transient EPERM/EBUSY retry). */
export async function writeStoreFile(dir: string, store: FocusTodoStore): Promise<void> {
  await mkdir(dir, { recursive: true })
  const target = storeFilePath(dir)
  const tmp = join(dir, `.store.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`)
  const data = `${JSON.stringify(store, null, 2)}\n`
  await writeFile(tmp, data, 'utf8')
  try {
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        await rename(tmp, target)
        return
      } catch (error) {
        const code = errorCode(error)
        if (attempt < 5 && code && RETRY_CODES.has(code)) {
          await sleep(15 + attempt * 20)
          continue
        }
        throw error
      }
    }
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined)
    throw error
  }
}

/** Locked read-modify-write helper shared by the worker and CLI. */
export async function updateStoreFile(
  dir: string,
  mutate: (current: FocusTodoStore | null) => FocusTodoStore | Promise<FocusTodoStore>,
  options?: LockOptions
): Promise<FocusTodoStore> {
  return withStoreLock(
    dir,
    async () => {
      const current = await readStoreFile(dir)
      const next = normalizeStore(await mutate(current))
      if (!current || storeSignature(next) !== storeSignature(current)) {
        await writeStoreFile(dir, next)
      }
      return next
    },
    options
  )
}

/** Watches the parent directory and fires debounced callbacks when `store.json` changes. */
export function watchStoreFile(
  dir: string,
  onChange: () => void,
  debounceMs = DEFAULT_WATCH_DEBOUNCE_MS
): { close: () => void } {
  mkdirSync(dir, { recursive: true })
  let timer: ReturnType<typeof setTimeout> | undefined
  let closed = false
  const watcher: FSWatcher = watch(dir, (_eventType, filename) => {
    if (closed) {
      return
    }
    if (filename !== null) {
      const name = typeof filename === 'string' ? filename : new TextDecoder().decode(filename)
      if (basename(name).toLowerCase() !== STORE_FILE_NAME) {
        return
      }
    }
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (!closed) {
        onChange()
      }
    }, debounceMs)
  })
  watcher.on?.('error', () => undefined)
  return {
    close() {
      closed = true
      clearTimeout(timer)
      watcher.close()
    }
  }
}
