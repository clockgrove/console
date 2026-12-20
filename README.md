# Clockgrove console

**The owner's control room for a [Clockgrove](https://github.com/clockgrove/clockgrove) world: approve what its AI inhabitants want to do in the outside world, see what every model run did and cost, and trace any event back to its cause.**

A Clockgrove world runs on its own. Its inhabitants perceive, decide and talk, and some of them can use real tools over MCP: search the web, call an API, write to a service. A world like that needs someone in charge who can see what is happening and say no. This is that person's screen.

The console is a browser app for a world's owner. It runs on its own origin and connects to a running world with a token from the game's own identity provider, one of the issuers the world trusts. It holds no authority of its own: the world checks the token on every read and every decision, every time. The token stays in the page's memory, never in storage or a URL, and the console signs the owner out as soon as the world stops accepting it.

## What an owner can do

- **Approve outside actions before they run.** An inhabitant's call that would change something outside the world waits for an owner, shown with its exact request. Approve it or deny it and see what came of it (sent, or refused), or settle one whose result was uncertain after checking the provider.
- **Inspect every run.** The run drawer shows what a conversation turn did: its model, each model and tool call, tokens, outcome and cost.
- **Control what inhabitants may use.** Review an inhabitant's internal grants and model budget, and revoke a grant.
- **Connect remote MCP servers.** List, install (anonymous, static token or OAuth), review and revoke a world's remote MCP servers, and bind their tools to inhabitants. Tokens for people and their agents come from the game's identity provider, not from the console or the world.
- **Debug the world.** Read the journal with each event's recorded cause, replay to any position and compare it with the live world, list runs and usage, and read an inhabitant's recent decisions: what it perceived, believed, wanted and chose.

## How it fits

```text
 your world pack ──▶  Clockgrove engine  ◀── protocol ──▶  this console     (world owners)
                      simulation, journal,                  clockgrove/threejs (browser players)
                      runtime, AI agents                    clockgrove/godot   (Godot games)
```

The engine has no UI. The console is one of its clients and uses only the engine's TypeScript client SDK and its HTTP protocol. The engine never depends on it, so a world can use this console whatever client its players use. The player's view of a world is [clockgrove/threejs](https://github.com/clockgrove/threejs).

## Try it

You need Linux, [Node.js 26.15.0](https://nodejs.org/) with Corepack, and, to run a world locally, PostgreSQL 18 with pgvector 0.8 (0.8.6 or later) on `PATH`, as the `clockgrove` package asks. [mise](https://mise.jdx.dev/) installs the right Node.js and pnpm from `mise.toml`.

```bash
git clone https://github.com/clockgrove/console.git
cd console
corepack enable
pnpm install --frozen-lockfile --ignore-scripts      # the console, the engine's SDK (@clockgrove/client) and its world command (clockgrove), from npm
```

The install alone is enough for `pnpm check`, `pnpm test` and `pnpm build`. Starting a local world, by `pnpm dev` and the browser journeys, also needs what the `clockgrove` package's README asks of `world dev`: PostgreSQL 18 with pgvector 0.8.6 or later in the 0.8 series on `PATH`. The PostgreSQL apt repository's pgvector package is now 1.x, which the world command refuses, so on Debian or Ubuntu install PostgreSQL 18 from that repository and build pgvector 0.8.7 from its tag, as pgvector's README installs it on Linux:

```bash
sudo apt-get update
sudo apt-get install -y postgresql-common
sudo /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y
sudo apt-get install -y postgresql-18 postgresql-server-dev-18 build-essential
git clone --depth 1 --branch v0.8.7 https://github.com/pgvector/pgvector.git "${TMPDIR:-/tmp}/pgvector"
make -C "${TMPDIR:-/tmp}/pgvector" PG_CONFIG=/usr/lib/postgresql/18/bin/pg_config
sudo make -C "${TMPDIR:-/tmp}/pgvector" install PG_CONFIG=/usr/lib/postgresql/18/bin/pg_config
export PATH="/usr/lib/postgresql/18/bin:$PATH"
```

Then start a local world and the console in front of it:

```bash
pnpm dev
```

`pnpm dev` runs the `clockgrove` package's world command (`clockgrove world dev --example reference`: the package's reference world, in a disposable database) and serves the console from its own origin, `http://127.0.0.1:<port>`, which it names to the world with `--client-origin` so the browser may read the world's answers. It prints the address to open, the world's origin and the owner and player tokens the world's test issuer minted for this run; they are new every run. Paste the owner's `owner.credential` into the sign-in's Token field. Ctrl-C stops the console and the world and removes its database. Everything runs on your machine, with no account, API key or cloud resource.

### Your own world

The console works on any world that names its origin. To use it on a local world of your own, started from the engine's published toolchain, [`clockgrove`](https://www.npmjs.com/package/clockgrove) on npm, with your own pack:

1. Start your local world with the console's origin. In your project, with PostgreSQL 18 and pgvector 0.8 on `PATH`:

   ```bash
   npm install --save-dev clockgrove
   npm install --save-dev "wrangler@$(node -p "require('clockgrove/package.json').peerDependencies.wrangler")"
   npx clockgrove world dev --pack <pack> --port 0 --client-origin http://127.0.0.1:5173
   ```

   It prints one `clockgrove.world.ready` line with the world's `origin` and an `owner.credential`. Keep the credential private. A pack needs a visitor policy for private games. Ctrl-C stops the world.

2. Open the console. Clone it and install it as above; it needs no engine checkout. Name your world's origin and `pnpm dev` starts no world of its own:

   ```bash
   CLOCKGROVE_WORLD_ORIGIN=<origin> pnpm dev
   ```

   Open `http://127.0.0.1:5173`.

3. Sign in. Enter the ready line's `origin` as the World origin and its `owner.credential` as the Token. The console holds both in memory only, never in storage or a URL. Choose the world and use the tools, such as a game's timeline in the world debugger.

`CLOCKGROVE_WORLD_ORIGIN` also sets the world the sign-in form starts with in a `pnpm build`; the owner can enter another.

## Status

This is early, pre-1.0 software with no release. Issues are welcome. Pull requests from outside contributors are not accepted before 1.0.

## Develop

```bash
pnpm check   # format, import boundaries and types
pnpm test    # unit and contract tests
pnpm build   # apps/console/dist
```

| Path | What it is |
| --- | --- |
| [`apps/console/src/app.tsx`](apps/console/src/app.tsx) | The shell: token sign-in, its credential provider, world selector and scene feed |
| [`apps/console/src/session.ts`](apps/console/src/session.ts) | The console's one door to the world |
| [`apps/console/src/tools`](apps/console/src/tools) | The owner tools |
| [`tests/e2e`](tests/e2e) | Browser journeys |
| [`scripts/dev.mjs`](scripts/dev.mjs) | `pnpm dev` |
| [`tools/local-world.mjs`](tools/local-world.mjs) | Runs the `clockgrove` package's world command and reads its ready line |
| [`tools/toolchain-world.mjs`](tools/toolchain-world.mjs) | Installs the pinned `clockgrove` toolchain from npm for the third-party journey |
| [`tools/boundaries.mjs`](tools/boundaries.mjs) | The import rule `pnpm check` enforces |

The console builds against the engine's published SDK, `@clockgrove/client` at one exact version pinned in two manifests: [`apps/console/package.json`](apps/console/package.json) for the app and the root [`package.json`](package.json) for the browser journeys. It runs its local world with the engine's CLI, the `clockgrove` package, at one exact version in the root manifest beside its `wrangler` peer. To move the SDK or the world, change the exact versions (`@clockgrove/client` in both manifests, `clockgrove` and `wrangler` in the root) and `pnpm install`; fix what the engine changed in the same pull request. Dependabot proposes these updates. [AGENTS.md](AGENTS.md) has the rules for human and agent contributors alike.

### Browser journeys

`tests/e2e` drives the console in headless Chromium against a local world: the run drawer and the world debugger (`--scenario runs`), re-running a recorded decision three times beside the original from the run drawer (`--scenario runs`), internal grants (`--scenario grants`), approving one outside call and denying another (`--scenario approvals`), the Capabilities screen against the world's fixture MCP servers and one private game's timeline of client calls, journal entries and model calls. Each journey serves the console on its own origin, starts its world with the `clockgrove` package's world command naming that origin (`--client-origin`), in the named scenario where it needs one, signs in with the tokens it prints, reaches the world only through the protocol and stops it cleanly.

One journey is a third party's: it runs the engine's `clockgrove` toolchain, installed from npm at the version [`package.json`](package.json) pins into an empty directory, on a copy of the toolchain's example pack outside the repository. The console starts with no world origin; the journey types the world's origin and owner credential, plays a private game and opens its timeline in the world debugger. The browser run installs the toolchain once, so it needs the npm registry for it and its `wrangler` peer.

The journeys need PostgreSQL with pgvector on `PATH` ([Try it](#try-it)) and the Chromium of the pinned `playwright`:

```bash
pnpm exec playwright install --with-deps chromium
CI=true pnpm test:browser
```

Pull requests run `pnpm check`, `pnpm test` and `pnpm build`. The journeys run nightly, on demand, on Pendulum's pull requests and on a pull request labelled `browser`, in [`browser.yml`](.github/workflows/browser.yml).

## Help, security and licence

- Questions and bugs: [issues](https://github.com/clockgrove/console/issues).
- Security: report privately, as [SECURITY.md](SECURITY.md) describes.
- Licence: [MIT](LICENSE).
