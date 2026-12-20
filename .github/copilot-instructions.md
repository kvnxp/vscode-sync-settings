# Copilot Instructions

VS Code extension ("Sync Settings") that synchronizes editor settings, extensions, keybindings, snippets, and tasks across machines. Also runs inside Theia (see editor detection below). TypeScript, CommonJS output, Node 20 (see `.nvmrc`).

## Commands

- Build: `npm run build` (clean → `tsc -p src` → `ncc` bundle into `lib/`). Package a VSIX: `npm run package`.
- Test: `npm test` (= `tsc -p test && mocha`). Tests compile to `.test/`; mocha runs `.test/test/**/*.test.js` (see `.mocharc.yml`).
  - Single file: `npx mocha .test/test/download.test.js` (after compiling).
  - Single case by name: `npm run test:dev -- -g "<pattern>"`.
  - Watch mode: `npm run test:watch` (compiles src+test, reruns all).
- Lint: `npm run lint` (ESLint flat config), `npm run lint:fix`. `npm run lint:all` additionally runs `fixpack` (package.json hygiene) and `zizmor` (GitHub workflow security lint).
- Commit messages are enforced by commitlint (husky). Allowed types include `feat`, `fix`, `enhance`, `refactor`, `remodel`, `perf`, `docs`, `test`, `vcs`, `build`, `ci`, `style`, `revert` — custom types like `enhance`/`remodel`/`vcs` are used instead of generic ones; check recent `git log` for examples.

## Architecture

- Entry point `src/extension.ts`: registers all `syncSettings.*` commands and crons, watches `settings.yml` for changes.
- Each command is its own file in `src/commands/` (kebab-case, one exported function per file), registered in `extension.ts` and listed in `package.json` `contributes.commands` + `activationEvents`.
- `src/settings.ts` — `Settings` singleton holding the user's `settings.yml` (stored in VS Code globalStorage, seeded from `src/resources/default-settings.yml`). It also defines the `Hook` enum (pre/post upload/download) and repository settings types.
- Sync backends live in `src/repositories/` (dummy, file, local-git, remote-git, rsync, webdav) extending the abstract `Repository` class in `src/repository.ts`. `src/repository-factory.ts` (a namespace singleton) picks the implementation from `RepositoryType`. Adding a backend means: new `RepositoryType` enum value, new repository class, factory branch, default-settings.yml docs, and `docs/`.
- The `Resource` enum in `src/repository.ts` names the per-profile artifacts synced (settings, extensions, keybindings, snippets, tasks, uiState, mcp, profiles).
- Editor detection: `src/utils/editor.ts` sets `EDITOR_MODE` (VSCode vs Theia) by inspecting the storage path; both `src/` code paths branch on `EDITOR_MODE`, so changes to extension-listing or storage logic usually need both branches.
- `src/utils/` contains small single-purpose modules, typically one function per file.

## Conventions

- Formatting (ESLint-enforced, `.editorconfig`): tabs in TypeScript (4 wide), spaces in YAML/MD. Distinctive style: `if(` with no space after the keyword, `else`/`catch` on their own line, fold markers `// {{{` … `// }}}` around longer functions/blocks.
- Module-level singletons are named with a `$` prefix (e.g. `$instance`); group module exports with `export namespace`.
- Use `unsafeCast` from `src/utils/unsafe-cast.ts` for type assertions on untyped data instead of inline `as` casts.
- Imports of local modules use explicit `.js` extensions even in `.ts` source.
- ESLint uses the `@zokugun/*` config set, including `perfectionist` (sorted imports/object keys/members) and `importX` — keep members alphabetically sorted and run `npm run lint:fix` after edits.
- Tests (mocha + chai):
  - Filesystem is `memfs` (`vol`); reset with `vol.reset()` in `beforeEach`.
  - The `vscode` module is replaced by `test/mocks/vscode.ts` (with helpers like `vscode.reset()`, `vscode.outputLines`, `vscode.executedCommands`); never import the real `vscode` module in tests.
  - Module rewiring goes through `test/rewires/*` (rewiremock) — import `RepositoryFactory`, `Settings`, etc. from the rewires barrel, not from `src/`.
  - Fixtures live in `test/fixtures/` and are loaded via `test/utils/fixtures.ts`.
  - WebDAV tests spin up a local `webdav-server` on port 9988 (`test/utils/create-webdav-server.ts`).
- Per CONTRIBUTING.md: stick to the existing code structure (no drive-by refactors), and keep PR/issue text concise and human-reviewed.