# Clockgrove console

**The owner's control room for a [Clockgrove](https://github.com/clockgrove/clockgrove) world: approve what its AI inhabitants want to do in the outside world, see what every model run did and cost, and trace any event back to its cause.**

A Clockgrove world runs on its own. Its inhabitants perceive, decide and talk, and some of them can use real tools over MCP: search the web, call an API, write to a service. A world like that needs someone in charge who can see what is happening and say no. This is that person's screen.

The console is a browser app for a world's owner. It connects to a running world with the owner's credential and holds no authority of its own: the world checks every read and every decision, every time.

## What an owner can do

- **Approve outside actions before they run.** An inhabitant's call that would change something outside the world waits for an owner, shown with its exact request. Approve it, deny it, or settle one whose result was uncertain after checking the provider.
- **Inspect every run.** The run drawer shows what a conversation turn did: its model, each model and tool call, tokens, outcome and cost.
- **Control what inhabitants may use.** Review an inhabitant's internal grants and model budget, and revoke a grant.
- **Manage MCP access.** Issue and revoke member tokens for your own coding agent, grant or withdraw an MCP client's consent, and connect remote MCP servers and bind their tools to inhabitants.
- **Debug the world.** Read the journal with each event's recorded cause, replay to any position and compare it with the live world, list runs and usage, and read an inhabitant's recent decisions: what it perceived, believed, wanted and chose.

## How it fits

```text
 your world pack ──▶  Clockgrove engine  ◀── protocol ──▶  this console     (world owners)
                      simulation, journal,                  clockgrove/threejs (browser players)
                      runtime, AI agents                    clockgrove/godot   (Godot games)
```

The engine has no UI. The console is one of its clients and uses only the engine's TypeScript client SDK and its HTTP protocol. The engine never depends on it, so a world can use this console whatever client its players use. The player's view of a world is [clockgrove/threejs](https://github.com/clockgrove/threejs).

## Try it

You need Linux, [Node.js 24.21.0](https://nodejs.org/) with Corepack, and, to run a world locally, PostgreSQL 18.6 with pgvector 0.8.7. [mise](https://mise.jdx.dev/) installs the right Node.js and pnpm from `mise.toml`, and the engine's toolchain script installs the rest on Ubuntu.

```bash
git clone https://github.com/clockgrove/console.git
cd console
corepack enable
bash scripts/clockgrove.sh fetch                     # the engine, at the commit the console is built against
pnpm install --frozen-lockfile --ignore-scripts
bash scripts/clockgrove.sh toolchain postgresql pgvector
```

Then start a local world and the console in front of it:

```bash
pnpm dev
```

`pnpm dev` runs the engine's world command (the engine's fixture world, in a disposable database) and serves the console against it. It prints the address to open and the world's owner and player credentials for the sign-in field; they are new every run. Sign in with the owner's. Ctrl-C stops the console and the world and removes its database. Everything runs on your machine, with no account, API key or cloud resource.

To use a world you started some other way, name its origin and `pnpm dev` starts no world of its own:

```bash
CLOCKGROVE_WORLD_ORIGIN=http://127.0.0.1:<port> pnpm dev
```

## Status

This is early, pre-1.0 software with no release. Two engine changes are on the way: worlds will accept tokens from the game's own identity provider instead of signing people in themselves, and the console will then run on its own origin. Until then it is served on the world's origin, which the dev server does for you. Issues are welcome. Pull requests from outside contributors are not accepted before 1.0.

## Develop

```bash
pnpm check   # format, import boundaries and types
pnpm test    # unit and contract tests
pnpm build   # apps/console/dist
```

| Path | What it is |
| --- | --- |
| [`apps/console/src/app.tsx`](apps/console/src/app.tsx) | The shell: sign-in, world selector and scene feed |
| [`apps/console/src/session.ts`](apps/console/src/session.ts) | The console's one door to the world |
| [`apps/console/src/tools`](apps/console/src/tools) | The owner tools |
| [`tests/e2e`](tests/e2e) | Browser journeys |
| [`scripts/dev.mjs`](scripts/dev.mjs) | `pnpm dev` |
| [`tools/local-world.mjs`](tools/local-world.mjs) | Runs the engine's world command and reads its ready line |
| [`tools/boundaries.mjs`](tools/boundaries.mjs) | The import rule `pnpm check` enforces |

The console builds against one engine commit, named in [`CLOCKGROVE_COMMIT`](CLOCKGROVE_COMMIT). To move it, change the SHA, run `bash scripts/clockgrove.sh fetch` again and fix what the engine changed, in one pull request. [AGENTS.md](AGENTS.md) has the rules for human and agent contributors alike.

### Browser journeys

`tests/e2e` drives the console in headless Chromium against a local world: the run drawer and the world debugger (`--scenario runs`), internal grants (`--scenario grants`) and the Capabilities screen against the world's fixture MCP servers. Each journey starts its world with the engine's world command, in the named scenario where it needs one, signs in with the credentials it prints, reaches the world only through the protocol and stops it cleanly. They need PostgreSQL with pgvector and the engine's pinned Chromium:

```bash
bash scripts/clockgrove.sh toolchain postgresql pgvector browser-deps
pnpm exec playwright install chromium
CI=true pnpm test:browser
```

Pull requests run `pnpm check`, `pnpm test` and `pnpm build`. The journeys run nightly, on demand and on a pull request labelled `browser`, in [`browser.yml`](.github/workflows/browser.yml).

## Help, security and licence

- Questions and bugs: [issues](https://github.com/clockgrove/console/issues).
- Security: report privately, as [SECURITY.md](SECURITY.md) describes.
- Licence: [MIT](LICENSE).
