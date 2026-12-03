# Clockgrove console development instructions

This repository is the owner console for Clockgrove worlds: a public, MIT-licensed browser app. It holds the owner tools and nothing else: effect approvals and uncertain writes, the run drawer, internal grants, MCP access (member tokens and client consent), MCP capabilities, and the world debugger. The player client, its renderer, scene, audio and HUD live in [clockgrove/threejs](https://github.com/clockgrove/threejs); do not add them here.

## The engine boundary

- **Pin the engine by commit.** `CLOCKGROVE_COMMIT` holds one full commit of [clockgrove/clockgrove](https://github.com/clockgrove/clockgrove). `bash scripts/clockgrove.sh fetch` installs it into `.clockgrove/`, which Git ignores. Never edit `.clockgrove/`; a change the engine must make is an issue on the engine, and the console moves the pin once it lands.
- **Talk to the engine only through `@clockgrove/client`, `@clockgrove/contracts` and the protocol.** The app imports nothing else from the engine, and beside React nothing else at all; `tools/boundaries.mjs` (run by `pnpm check`) enforces it. Runtime routes the client package does not wrap are called with `fetch` from `apps/console/src/session.ts`, the console's one door to the runtime.
- **Upstream never depends on downstream.** The engine knows nothing of this repository. Never ask it to import, test or special-case the console.
- **No engine internals in tests either**, with one exception until [clockgrove/clockgrove#666](https://github.com/clockgrove/clockgrove/issues/666) lands: the browser journeys may boot their world through the engine's test harness and fixtures in `.clockgrove/apps/runtime/test/`. Each such import carries the comment `// TEMPORARY until clockgrove/clockgrove#666`, which `tools/boundaries.mjs` checks. When #666 lands, replace them with the engine's world command and delete the comments.
- **Engine behaviour is tested in the engine.** A console test proves what the console shows and sends: its user-visible behaviour through the real path, a real browser against a real world. It does not re-prove what the runtime authorizes, records or computes.

## Rules

- **Pre-release means no backward compatibility.** When the engine changes a route or a contract, move the pin and change the console in the same pull request. No shims, fallbacks for an older engine or version checks.
- **Hard razor on tests.** Keep a test only when it proves real user-visible behaviour through the real path. No test file runs longer than 60 s (`tests/test-file-limit.mjs`).
- **Keep CI light.** `ci.yml` (every pull request and merge-queue entry) runs only the fast jobs: REUSE, `pnpm check`, `pnpm test`, `pnpm build`. The browser journeys run in `browser.yml`, nightly and on dispatch.
- **Pin every Action by its full commit SHA** with its version in a comment, on the engine's runner image (`ubuntu-26.04`).
- **Credentials stay in memory.** The console never writes a credential or token to storage, a URL or a log; the browser journeys check the ones they issue.
- Run every command through `mise exec --` (or an activated mise shell): `mise.toml` pins Node.js and pnpm.
- Never use `pgrep -f` or `pkill -f`.
- Use an existing library before writing your own, and name the choice in the pull request.
- GitHub issues, pull requests and checks are the delivery record. Each issue has a native type (`Feature`, `Task`, `Bug`) and one priority label (`P0`, `P1`, `P2`).

## Commands

- `bash scripts/clockgrove.sh fetch`: the pinned engine, before `pnpm install`.
- `pnpm check`: Biome, the dependency boundary, type-check.
- `pnpm test`: unit and contract tests (`apps/console/test/`).
- `pnpm build`: the static app in `apps/console/dist`.
- `CI=true pnpm test:browser`: the browser journeys (`tests/e2e/`); README, "Browser journeys", says what they need.
- `CLOCKGROVE_WORLD_ORIGIN=<runtime origin> pnpm dev`: the console against a running world.
