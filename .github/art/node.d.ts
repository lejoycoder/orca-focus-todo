// Minimal Node API declarations for .github/art/render.ts (plugin repos ship zero node_modules).
declare module 'node:child_process' {
  export function execFileSync(
    file: string,
    args: readonly string[],
    options?: { stdio?: 'ignore' | 'inherit' | 'pipe' }
  ): unknown
}

declare module 'node:fs' {
  export function mkdtempSync(prefix: string): string
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function writeFileSync(path: string, data: string): void
}

declare module 'node:path' {
  export function resolve(...parts: string[]): string
}

declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string
}
