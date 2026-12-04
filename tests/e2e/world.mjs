// A console browser journey's world: a local world from the pinned engine's world command
// (tools/local-world.mjs), the console served by Vite on its own origin, which the world names with
// `--client-origin`, and a headless Chromium. A journey reaches the world only through the protocol,
// with the ready line's owner or player token.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ConversationTurns, WorldClient } from "@clockgrove/client";
import { chromium } from "playwright";
import { createServer } from "vite";
import { expect } from "vitest";
import { freePort, startWorld } from "../../tools/local-world.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const app = path.join(root, "apps/console");
/** Every journey's world starts from the fixture pack reseeded with this text, so runs repeat. */
const SEED = "console-journeys";

/**
 * Runs `journey({ ready, world, origin, page, talk })` against a new local world, started in the
 * fixture pack's named `scenario` when one is given (`--scenario`; the engine's runtime runbook,
 * "Local world scenarios", lists them). `ready` is the world command's ready line (`ready.owner` and
 * `ready.player` carry the tokens, `ready.mcp` the world's fixture MCP servers), `world` a
 * `WorldClient` on it and `origin` the console's own origin. `talk(token)` opens and sends a member's
 * Talk turns through @clockgrove/client, as a player client would. The world is stopped with SIGTERM
 * afterwards and must exit 0.
 */
export async function withConsole(journey, { scenario } = {}) {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const local = startWorld({ seed: SEED, scenario, clientOrigin: origin });
  let server;
  let browser;
  try {
    const ready = await local.ready;
    expect(ready.scenario).toBe(scenario ?? null);
    process.env.CLOCKGROVE_WORLD_ORIGIN = ready.origin;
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
    await local.stop();
    throw error;
  }
  await browser.close();
  await server.close();
  expect(await local.stop()).toBe(0);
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
 * Signs in on the console page already open, with `token` and the world origin the console was
 * served with (the field's default), and waits for the world's scene.
 */
export async function signIn(page, token) {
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
