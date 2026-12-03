# Clockgrove console

The owner tools for [Clockgrove](https://github.com/clockgrove/clockgrove) worlds, in a browser. A world's owner signs in with a member credential, chooses a world space and then:

- **approves or denies an exact external call** before it runs, and resolves a write whose outcome is uncertain after checking the provider (Operator approvals; Call approvals inside a conversation);
- **reads a turn's run evidence** in the run drawer: its status, outcome, model, steps, model and tool calls and cost;
- **reviews and revokes an actor's internal grants** and reads its model budget;
- **issues and revokes member MCP tokens**, and grants or revokes an MCP client's consent (`/mcp/tokens`, `/sign-in`, `/mcp/consent`);
- **connects and reviews remote MCP servers** and binds their tools to actors (Capabilities);
- **reads the world debugger**: the journal and each event's recorded cause, replay to a journal position, runs, usage and an actor's recent decisions.

The console holds the credential only in memory. The runtime authorizes every read and decision anew; the console grants nothing.

The player client is [clockgrove/threejs](https://github.com/clockgrove/threejs). The console has no renderer.

## How it talks to the engine

The console pins the engine by commit in [`CLOCKGROVE_COMMIT`](CLOCKGROVE_COMMIT). `bash scripts/clockgrove.sh fetch` clones that commit into `.clockgrove/` (ignored by Git) and installs it. The console then uses exactly two of the engine's packages, linked from that checkout:

- [`@clockgrove/client`](https://github.com/clockgrove/clockgrove/tree/main/packages/client): the scene protocol (the WebSocket feed the console reads the space's entities from) and the runtime's HTTP reads and commands;
- [`@clockgrove/contracts`](https://github.com/clockgrove/clockgrove/tree/main/packages/contracts): the decoders and types of the protocol.

Everything else is the runtime's HTTP protocol, called with `fetch`. The engine never depends on this repository. To move to a newer engine, change `CLOCKGROVE_COMMIT`, run `bash scripts/clockgrove.sh fetch` again and fix what the engine changed.

The console is served on the runtime's origin: the runtime checks each request's `Origin`, and the runtime's authentication sends a member to `/sign-in` and `/mcp/consent` on its own origin. In development Vite forwards the runtime's routes (`/v1/runtime`, `/v1/projection`, `/api/auth`) to the world named by `CLOCKGROVE_WORLD_ORIGIN`.

## Quick start

The toolchain is pinned in [`mise.toml`](mise.toml): Node.js 24.21.0 and pnpm 12.9.1. Run every command through `mise exec --` (or an activated mise shell).

```sh
mise install
bash scripts/clockgrove.sh fetch   # the pinned engine, into .clockgrove/
pnpm install --frozen-lockfile
pnpm check                         # Biome, the dependency boundary, type-check
pnpm test                          # unit and contract tests
pnpm build                         # apps/console/dist
```

To run the console against a local world from the pinned engine, install the engine's PostgreSQL 18.6 and pgvector 0.8.7 once, then start both with one command:

```sh
bash scripts/clockgrove.sh toolchain postgresql pgvector
pnpm dev
```

`pnpm dev` (`scripts/dev.mjs`) runs the engine's world command (`.clockgrove/scripts/dev-world.mjs`: the fixture world in a disposable database; the engine's `docs/runbooks/development.md`, "Local world") and serves the console in front of it. It prints the address to open and the world's owner and player credentials for the sign-in field; they are new every run. Ctrl-C stops the console and the world, which removes its database, and exits 0.

Against a world you started some other way, name its origin, and `pnpm dev` starts no world of its own:

```sh
CLOCKGROVE_WORLD_ORIGIN=http://127.0.0.1:<port> pnpm dev
```

## Browser journeys

`tests/e2e/` drives the console in a headless Chromium against a local world: the run drawer, the world debugger and internal grants. Each journey starts its world with the pinned engine's world command (`node .clockgrove/scripts/dev-world.mjs --port 0 --seed console-journeys`), signs in with the credentials its ready line prints, reaches the world only through the protocol, and stops it with SIGTERM, expecting exit 0. They need PostgreSQL 18.6 with pgvector 0.8.7 and the engine's pinned Chromium:

```sh
bash scripts/clockgrove.sh toolchain postgresql pgvector browser-deps
pnpm exec playwright install chromium
CI=true pnpm test:browser
```

The console's Playwright version matches the pinned engine's, whose toolchain script installs the browser's system packages.

They run nightly, on dispatch and on a pull request labelled `browser` in [`browser.yml`](.github/workflows/browser.yml).

## Layout

- `apps/console/src/app.tsx`: the shell (sign-in, world selector, scene feed) and `session.ts`, the console's one door to the runtime.
- `apps/console/src/tools/`: the owner tools.
- `apps/console/test/`: unit and contract tests.
- `tests/e2e/`: the browser journeys and `world.mjs`, which starts their world and the console.
- `scripts/dev.mjs`: `pnpm dev`.
- `tools/local-world.mjs`: runs the engine's world command and reads its ready line (`pnpm dev` and the journeys).
- `tools/boundaries.mjs`: the dependency rule `pnpm check` enforces.

## Licence

[MIT](LICENSE).
