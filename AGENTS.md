# Clockgrove console development instructions

This repository is the owner console for Clockgrove worlds: a public, MIT-licensed browser app. It holds the owner tools and nothing else: effect approvals and uncertain writes, the run drawer, internal grants, MCP capabilities (remote MCP servers and their tool bindings), and the world debugger. Tokens come from the game's identity provider: the console issues none, grants no MCP client consent and signs no one in. The player client, its renderer, scene, audio and HUD live in [clockgrove/threejs](https://github.com/clockgrove/threejs); do not add them here.

## The engine boundary

- **Build against the published SDK.** The console depends on the engine's SDK as an outside game would: `@clockgrove/client` from npm, at one exact version. Its protocol types and decoders come from that package; the engine's private packages are never imported or linked, and nothing links a package out of the engine checkout. A protocol type or decoder the SDK does not export is an issue on the engine, never a copy here.
- **Pin the engine's local world by commit.** `CLOCKGROVE_COMMIT` holds one full commit of [clockgrove/clockgrove](https://github.com/clockgrove/clockgrove) whose world command `pnpm dev` and the browser journeys run. `bash scripts/clockgrove.sh fetch` installs it into `.clockgrove/`, which Git ignores; `pnpm install`, `pnpm check`, `pnpm test` and `pnpm build` do not need it. Never edit `.clockgrove/`; a change the engine must make is an issue on the engine, and the console moves the pin once it lands.
- **Talk to the engine only through `@clockgrove/client` and the protocol.** The app imports nothing else from the engine, and beside React nothing else at all; `tools/boundaries.mjs` (run by `pnpm check`) enforces it. Runtime routes the client package does not wrap are called with `fetch` from `apps/console/src/session.ts`, the console's one door to the runtime.
- **Upstream never depends on downstream.** The engine knows nothing of this repository. Never ask it to import, test or special-case the console.
- **No engine internals in tests either.** No source, test, script or config imports a path under `.clockgrove/` or an engine package beside the client, and no Vite or Vitest config names `.clockgrove/` (`tools/boundaries.mjs` checks it). A world is the engine's world command, run as a process: `node .clockgrove/scripts/dev-world.mjs` (`tools/local-world.mjs`), or, for the third-party journey, the engine's `clockgrove` toolchain packed by its `packages/world-toolchain/release/pack.mjs`, run as a process, and installed from that tarball into an empty directory (`tools/toolchain-world.mjs`); either is reached through the protocol with the credentials its ready line prints. State the protocol cannot create is not seeded behind it.
- **Engine behaviour is tested in the engine.** A console test proves what the console shows and sends: its user-visible behaviour through the real path, a real browser against a real world. It does not re-prove what the runtime authorizes, records or computes.

## Rules

- **Pre-release means no backward compatibility.** When the engine changes a route or a contract, move the pin and change the console in the same pull request. No shims, fallbacks for an older engine or version checks.
- **Hard razor on tests.** Keep a test only when it proves real user-visible behaviour through the real path. No test file runs longer than 60 s (`tests/test-file-limit.mjs`).
- **Keep CI light.** `ci.yml` (every pull request and merge-queue entry) runs only the fast jobs: REUSE, `pnpm check`, `pnpm test`, `pnpm build`. The browser journeys run in `browser.yml`, nightly, on dispatch and on a pull request labelled `browser`.
- **Pin every Action by its full commit SHA** with its version in a comment, on the engine's runner image (`ubuntu-26.04`).
- **Credentials stay in memory.** The console takes the owner's token at sign-in, keeps it in memory and hands it to every request through one credential provider (`@clockgrove/client`'s `CredentialProvider`); it never writes a credential or token to storage, a URL or a log, never reads one from a URL and sends no cookies. The browser journeys check the ones they issue. The one exception is `pnpm dev`: it prints its local world's owner and player tokens on its terminal, as the engine's world command does in its ready line, because the console's sign-in takes one and nothing else hands it over. They are new every run, for a loopback world, and end with it; treat them as secrets all the same.
- Run every command through `mise exec --` (or an activated mise shell): `mise.toml` pins Node.js and pnpm.
- Never use `pgrep -f` or `pkill -f`.
- Use an existing library before writing your own, and name the choice in the pull request.
- GitHub issues, pull requests and checks are the delivery record. Each issue has a native type (`Feature`, `Task`, `Bug`) and one priority label (`P0`, `P1`, `P2`). File every issue with Pendulum's `pendulum file-issue` (the `pendulum-file` skill): it sets the native issue type (`Feature`, `Task` or `Bug`) and exactly one of `P0`, `P1`, `P2`, refuses an issue without both and verifies both once filed.

## Commands

- `bash scripts/clockgrove.sh fetch`: the pinned engine's local world, needed only by `pnpm dev` and the browser journeys.
- `pnpm check`: Biome, the dependency boundary, type-check.
- `pnpm test`: unit and contract tests (`apps/console/test/`).
- `pnpm build`: the static app in `apps/console/dist`.
- `CI=true pnpm test:browser`: the browser journeys (`tests/e2e/`); README, "Browser journeys", says what they need.
- `pnpm dev`: a local world from the pinned engine (needs `bash scripts/clockgrove.sh toolchain postgresql pgvector`) started with `--client-origin` of the console, and the console served from its own origin with no proxy; it prints the address and tokens, and Ctrl-C stops both.
- `CLOCKGROVE_WORLD_ORIGIN=<runtime origin> pnpm dev`: the console alone on `http://127.0.0.1:5173`, against a world started elsewhere with `--client-origin http://127.0.0.1:5173`.
