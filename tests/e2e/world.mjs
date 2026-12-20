// A console browser journey's world: a local world from the published `clockgrove` package's
// world command at its pinned version (tools/local-world.mjs), the console served by Vite on its own origin, which the world names with
// `--client-origin`, and a headless Chromium. A journey reaches the world only through the protocol,
// with the ready line's owner or player token.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ConversationTurns, WorldClient } from "@clockgrove/client";
import { chromium } from "playwright";
import { createServer } from "vite";
import { expect } from "vitest";
import { freePort, privateGamePack, startWorld } from "../../tools/local-world.mjs";
import { toolchain as installed, startToolchainWorld } from "../../tools/toolchain-world.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const app = path.join(root, "apps/console");
/** Every journey's world starts from the reference pack reseeded with this text, so runs repeat. */
const SEED = "console-journeys";

/**
 * Runs `journey({ ready, world, origin, page, talk })` against a new local world, started in the
 * reference pack's named `scenario` when one is given (`--scenario`; the clockgrove package's
 * README, "Test a client against the reference world", names them). `ready` is the world command's ready line (`ready.owner` and
 * `ready.player` carry the tokens, `ready.mcp` the world's fixture MCP servers), `world` a
 * `WorldClient` on it and `origin` the console's own origin. `talk(token)` opens and sends a member's
 * Talk turns through @clockgrove/client, as a player client would. With `privateGames`, the world
 * runs a copy of the reference pack that declares a visitor policy (`privateGamePack`), so it serves
 * private games (`/v1/private-games`), and keeps them in a temporary state directory
 * (`XDG_STATE_HOME`); both are removed once the world stops. With `toolchain`, the directory where
 * the published toolchain was installed (`inject("toolchain")`, tests/toolchain.setup.mjs), the
 * world is instead that install's `clockgrove world dev` (`startToolchainWorld`), running a private
 * games copy of the installed package's example pack, both in a temporary directory outside this
 * repository, and the console is served with no default world origin, so its sign-in names none.
 * The world is stopped with SIGTERM afterwards and must exit 0.
 */
export async function withConsole(journey, { scenario, privateGames = false, toolchain } = {}) {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const scratch =
    privateGames || toolchain !== undefined
      ? await mkdtemp(path.join(os.tmpdir(), "console-private-games-"))
      : undefined;
  const removeScratch = () =>
    scratch === undefined ? undefined : rm(scratch, { recursive: true, force: true });
  let local;
  let server;
  let browser;
  try {
    const options = {
      seed: SEED,
      scenario,
      clientOrigin: origin,
      ...(scratch === undefined
        ? {}
        : {
            pack: await privateGamePack(
              path.join(scratch, "pack"),
              ...(toolchain === undefined ? [] : [installed(toolchain).example]),
            ),
            env: { XDG_STATE_HOME: path.join(scratch, "state") },
          }),
    };
    local = toolchain === undefined ? startWorld(options) : startToolchainWorld(toolchain, options);
    const ready = await local.ready;
    expect(ready.scenario).toBe(scenario ?? null);
    if (toolchain === undefined) process.env.CLOCKGROVE_WORLD_ORIGIN = ready.origin;
    else delete process.env.CLOCKGROVE_WORLD_ORIGIN;
    server = await createServer({
      root: app,
      configFile: path.join(app, "vite.config.ts"),
      logLevel: "warn",
      server: { port, strictPort: true },
    });
    await server.listen();
    const world = new WorldClient(ready.origin);
    const talk = (token) => {
      const access = { credential: async () => token, scope: ready.scope };
      const turns = new ConversationTurns(world, () => access);
      return {
        open: async (actorId) => {
          const created = await world.createConversation(access, actorId);
          if ("refused" in created) throw new Error(`conversation refused: ${created.refused}`);
          return created.sessionId;
        },
        send: (sessionId, text) => turns.talk(sessionId, text),
      };
    };
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    await journey({ ready, world, origin, page, talk });
  } catch (error) {
    await browser?.close();
    await server?.close();
    await local?.stop();
    await removeScratch();
    throw error;
  }
  await browser.close();
  await server.close();
  const code = await local.stop();
  await removeScratch();
  expect(code).toBe(0);
}

/**
 * The console's text for a model cost total (`calls`, `unknownCalls` and `knownCostMicrousd`, each
 * a number or a decimal string): "no model calls", the known cost in dollars, "unknown" when no
 * call's cost is known, or the known cost as a lower bound with the count of calls of unknown cost.
 */
export function costText({ calls, unknownCalls, knownCostMicrousd }) {
  const micro = BigInt(knownCostMicrousd);
  const dollars = `$${micro / 1_000_000n}.${(micro % 1_000_000n).toString().padStart(6, "0")}`;
  const unknown = BigInt(unknownCalls);
  if (BigInt(calls) === 0n) return "no model calls";
  if (unknown === 0n) return dollars;
  if (unknown === BigInt(calls)) return "unknown";
  return `at least ${dollars} (${unknown} call${unknown === 1n ? "" : "s"} of unknown cost)`;
}

/** Signs the console in with `token` and opens the world's first space. */
export async function openWorld(page, origin, ready, token, query = "") {
  await page.goto(`${origin}${worldPath(ready)}${query}`);
  await signIn(page, token);
}

/** The console's path of the ready line's world and first space. */
export function worldPath({ scope }) {
  return `/worlds/${[scope.tenantId, scope.worldId, scope.timelineId, scope.spaceId].map(encodeURIComponent).join("/")}`;
}

/**
 * Signs in on the console page already open, with `token` and `worldOrigin` typed into the World
 * origin field, or without `worldOrigin` the origin the console was served with (the field's
 * default), and waits for the world's scene.
 */
export async function signIn(page, token, worldOrigin) {
  if (worldOrigin !== undefined)
    await page.getByLabel("World origin", { exact: true }).fill(worldOrigin);
  await page.getByLabel("Token", { exact: true }).fill(token);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.locator('[data-scene-status="ready"]').waitFor();
}

/** The axe violations in the region named `label`. */
export async function axeViolations(page, label) {
  const { readFile } = await import("node:fs/promises");
  const { createRequire } = await import("node:module");
  if (!(await page.evaluate(() => Boolean(globalThis.axe))))
    await page.addScriptTag({
      content: await readFile(
        createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
        "utf8",
      ),
    });
  return page.evaluate(
    async (name) =>
      (await globalThis.axe.run(document.querySelector(`[aria-label="${name}"]`))).violations.map(
        (violation) => violation.id,
      ),
    label,
  );
}
