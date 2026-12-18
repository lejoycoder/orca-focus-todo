// The few Node APIs the worker uses. A plugin folder cannot hold node_modules, so
// @types/node is not available here; these declarations cover exactly what is called.
declare module 'node:child_process' {
  export function execFile(
    file: string,
    args: readonly string[],
    options: { timeout?: number; maxBuffer?: number; env?: Record<string, string | undefined> },
    callback: (error: Error | null, stdout: string, stderr: string) => void
  ): unknown
}

declare module 'node:fs' {
  export function existsSync(path: string): boolean
  export function mkdirSync(path: string, options: { recursive: true }): string | undefined
  export interface FSWatcher {
    close(): void
    on?(event: string, listener: (...args: unknown[]) => void): this
  }
  export function watch(
    filename: string,
    listener: (eventType: string, filename: string | Uint8Array | null) => void
  ): FSWatcher
}

declare module 'node:fs/promises' {
  export interface FileHandle {
    writeFile(data: string, encoding: 'utf8'): Promise<void>
    close(): Promise<void>
  }
  export function open(path: string, flags: string): Promise<FileHandle>
  export function readFile(path: string | URL, encoding: 'utf8'): Promise<string>
  /** The file's bytes. */
  export function readFile(path: string | URL): Promise<Uint8Array>
  export function writeFile(path: string, data: string, encoding: 'utf8'): Promise<void>
  export function writeFile(path: string, data: Uint8Array): Promise<void>
  export function mkdir(path: string, options: { recursive: true }): Promise<unknown>
  export function mkdtemp(prefix: string): Promise<string>
  export function rename(from: string, to: string): Promise<void>
  /** With `force`, a path that is not there is not an error. */
  export function rm(path: string, options: { force?: boolean; recursive?: boolean }): Promise<void>
  /** Removes an empty folder; fails on one that holds anything. */
  export function rmdir(path: string): Promise<void>
  /** The path itself, not what a link at it points to. */
  export function lstat(path: string): Promise<{ isSymbolicLink(): boolean }>
  export function readlink(path: string): Promise<string>
  export function readdir(path: string, options: { withFileTypes: true }): Promise<{ name: string; isFile(): boolean }[]>
  export function stat(path: string): Promise<{ isDirectory(): boolean; mtimeMs: number }>
  export function utimes(path: string, atime: Date | number, mtime: Date | number): Promise<void>
  export function symlink(target: string, path: string, type: 'dir'): Promise<void>
}

declare module 'node:os' {
  export function homedir(): string
  export function tmpdir(): string
}

declare module 'node:path' {
  export function join(...parts: string[]): string
  export function dirname(path: string): string
  export function basename(path: string): string
}

declare const process: {
  execPath: string
  resourcesPath?: string
  pid: number
  platform: string
  argv: string[]
  exitCode?: number
  env: Record<string, string | undefined>
}
