# AGENTS.md — Focus Todo (`orca-focus-todo`)

## One-command check

Run before every commit and PR:

```powershell
pwsh -NoProfile -File .\scripts\check.ps1
```

This runs strict TypeScript type-checking (via isolated temp typings), `orca plugin validate .`, `orca plugin test .`, and verifies no `.orca/` directory exists in the repo root.

## Critical gotchas

- **Keep `.orca/` out of the repo root**: Orca refuses to start a plugin worker when `.orca/` exists in the plugin folder. Generate types or screenshots only into temp directories (`$env:LOCALAPPDATA\Temp\...` or `$env:TEMP`), never inside this repository.
- **No `node_modules` in plugin folders**: Orca plugin folders ship zero `node_modules`. Node APIs called by the worker are typed minimally in `src/worker/node.d.ts`.
- **Use Orca CLI JSON interfaces only**: Query bots and items through `src/worker/cli.ts` (`--json`):
  - `orca bot list --json` — skip any bot with a `server` field (remote paired machine) so offline peers never stall polling.
  - `orca bot item list --bot <name> --all --limit 100 --json` — isolate errors per bot.
  - `orca bot item show <uid-or-number> --json` — fallback for bound items outside the first 100 (note: `item show` takes no `--bot` flag).
- **Obsidian `%%...%%` token rules**: `src/core/vault.ts` parses hidden metadata inside `%%...%%` (never containing `%%`). In `item:<botName>#<itemNumber>`, percent-encode only whitespace, `%`, and `#` (keeping ASCII/Unicode bot names like `CEO` and `小星` readable) and safely decode on read; keep `canon(todo)` limited to persistent binding identity so routine status polls do not rewrite vault files.
- **Minimal scope & clean boundaries**: Keep terminal coding-agent dispatch, `inbox.md` polling, and `~/.agents/skills` / `~/.claude/skills` file writes out of this plugin.
- **GitHub hosting**: This repository is hosted on GitHub (`lejoycoder/orca-focus-todo`). Work on a feature branch and open PRs via `gh pr create`; never push directly to `main`.

## Module map

- `orca-plugin.json`: Plugin identity (`orca-focus-todo`), panels, commands, settings (`autoTickOnItemDone`, `vaultFolder`, `archiveAfterDays`, `dueReminders`), minimal capabilities.
- `src/core/`: Pure domain logic shared by panel and worker (`types.ts`, `todos.ts`, `vault.ts`, `listChange.ts`, `transfer.ts`, `refs.ts`, `markdown*.ts`).
- `src/worker/botItems.ts`: Local bot filtering, CLI JSON parsing, fallback `item show`, and `applyBotItems` status sync rules.
- `src/worker.ts`: Background worker (20s Bot Item polling, status bar, notifications, Obsidian vault sync, serialized `todos.change` / `prefs.change` queue).
- `src/ui/`: Pure panel state (`state.ts`), HTML views (`view.ts`), and DOM/IPC wiring (`main.ts`).
