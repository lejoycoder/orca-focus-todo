# AGENTS.md — Focus Todo (`orca-focus-todo`)

## One-command check

Run before every commit and PR:

```powershell
pwsh -NoProfile -File .\scripts\check.ps1
```

This runs strict TypeScript type-checking (via isolated temp typings), `orca plugin validate .`, `orca plugin test .`, and verifies no `.orca/` directory exists in the repo root.

## Critical gotchas

- **Keep `.orca/` out of the repo root**: Orca refuses to start a plugin worker when `.orca/` exists in the plugin folder. Generate types or screenshots only into temp directories (`$env:LOCALAPPDATA\Temp\...` or `$env:TEMP`), never inside this repository.
- **No `node_modules` in plugin folders**: Orca plugin folders ship zero `node_modules`. Node APIs called by the worker and CLI are typed minimally in `src/worker/node.d.ts`.
- **Single local `store.json` & test isolation**:
  - Default data path is `~/.orca/focus-todo/store.json` (`schemaVersion: 1`, storing `lists`, `todos`, `refs`), overridable via `ORCA_FOCUS_TODO_DIR`.
  - **Never touch production `~/.orca/focus-todo/` in tests or CLI demos** — always pass an isolated temp dir via `ORCA_FOCUS_TODO_DIR` or `WorkerOptions.storeDir`.
  - All writes go through `src/worker/store.ts` (`store.lock` via `open('wx')` with 5s stale-lock takeover + atomic sibling temp-file `rename`).
  - Worker watches the parent directory for `store.json` changes with debounce + canonical `storeSignature` deduplication so self-writes never loop.
- **Use Orca CLI JSON interfaces only**: Query bots, items, chats, and send messages through `src/worker/cli.ts` (`--json`):
  - `orca bot list --json` — `parseLocalBots` skips remote bots (with `server`) for Bot Item polling so offline peers never stall polling; `parseAvailableBots` keeps both local and remote bots (with `server`) for Bot binding and Scheme B one-click send.
  - `orca bot item list --bot <name> --all --limit 100 --json` — isolate errors per bot.
  - `orca bot item show <uid-or-number> --json` — fallback for bound items outside the first 100 and on-demand `chat.id` lookup when jumping to a Bot Item (note: `item show` takes no `--bot` flag).
  - `orca bot chats --bot <name> --json` — before/after chat list diffing to resolve newly created local chat IDs when `orchestration send --full --json` does not return `chatId` directly.
  - `orca orchestration send --from focus-todo [--on <server>] --to bot:<name> --chat new --type handoff --subject <title> --body-file <tmp> --full --json` — Scheme B one-click send (always explicit `--from focus-todo`, `--on` before `--to` for remote bots, temp UTF-8 body file deleted in `finally`).
  - `orca bot chats open <chatId> --bot <name> --focus --json` — shared two-phase direct jump (after activating the Bot's Home folder workspace via `workspace.open`) used by `botItems.open`, `botChat.open`, and `botChat.send`.
- **Category & Bot model**: Reuse `Todo.list` and `Prefs.lists` as mutually exclusive top-level categories (never delete `DEFAULT_LIST`; deleting other categories safely moves their tasks back to `DEFAULT_LIST`). `Todo.bot` binds a local or remote Bot; `Todo.botChat` stores the clickable Scheme B new-chat backlink alongside `Todo.botItem`; legacy `Todo.project` is preserved in `store.json` for backward compatibility without surfacing in the UI. `#tags` are cross-category labels.
- **Minimal scope & clean boundaries**: Keep Obsidian vault sync, terminal coding-agent dispatch, `inbox.md` polling, and `~/.agents/skills` / `~/.claude/skills` file writes out of this plugin.
- **GitHub hosting**: This repository is hosted on GitHub (`lejoycoder/orca-focus-todo`). Work on a feature branch and open PRs via `gh pr create`; never push directly to `main`.

## Module map

- `orca-plugin.json`: Plugin identity (`orca-focus-todo`), panel (`whenHidden: "keep"`), `workspace.changed` event, commands (`focus-todo.toggle`, `focus-todo.quickAdd`, `focus-todo.summary`), split keybindings (`Mod+Alt+Period` toggle, `Mod+Alt+Shift+Period` quick add), persistent status bar toggle, settings (`autoTickOnItemDone`, `fallbackWorkspace`, `archiveAfterDays`, `dueReminders`), minimal capabilities.
- `bin/focus-todo.mjs`: Zero-dependency CLI entry point delegating to `src/cli/run.ts` (`categories`, `list`, `add`, `done`, `move`, `update`).
- `src/core/`: Pure domain logic shared by panel, worker, and CLI (`types.ts`, `store.ts`, `todos.ts`, `listChange.ts`, `transfer.ts`, `refs.ts`, `markdown*.ts`).
- `src/worker/store.ts`: `store.json` lockfile (`open('wx')` + stale takeover), atomic temp-file rename, and parent-directory watcher.
- `src/worker/botItems.ts`: Local and remote bot parsing (`parseLocalBots` / `parseAvailableBots`), CLI JSON parsing (including `botId` / `chatId`), fallback `item show`, `applyBotItems` status sync & local `botChat.chatId` auto-bind rules, and minimal Scheme B send body + new-chat matching helpers (`buildBotSendBody`, `parseBotChats`, `extractSendMeta`, `matchNewBotChat`).
- `src/worker/workspaces.ts`: Pure workspace matching for `no_workspace` fallback (`fallbackWorkspace` setting → last focused workspace → local Bot Home folder → first local workspace) and Bot Home lookup for shared Bot chat opening.
- `src/worker.ts`: Background worker (first-run migration to `store.json`, locked writes, external `store.json` watcher, 20s Bot Item polling, persistent status bar, panel visibility tracking & toggle state machine, `bots.list`, `botChat.send`, shared two-phase `openBotChatTarget` for `botItems.open` & `botChat.open`, notifications, serialized write queue).
- `src/ui/`: Pure panel state (`state.ts`, including `filterBots`, `startSendBubble`, `visibleOpenTodos`, `visibleDoneTodos`, `groupedVisibleTodos`, `collapsedLists`, `doneExpanded`, `removeListFallback`, `moveTodoToCategory`), panel visibility rules (`visibility.ts`), HTML views (`view.ts`, slim 2-layer header with conditional amber `等你拍板` jump pill, top-bar sort/search/filter/refresh/`+ 新建` toolbar, single category pill bar with active-pill `▾` management menu, direct open task list + bottom collapsible `已完成` section, collapsible `全部` category groups, form Bot & category pickers, Scheme B inline dispatch bubble, `botChat` backlink strip, direct `open-item` jump, no card `TODO-N` ref badges while keeping `store.json` `refs` & CLI `<id|ref>` intact), and DOM/IPC wiring (`main.ts`, including drag-card-to-category-pill).
