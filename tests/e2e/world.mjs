// A console browser journey's world: a local world booted from the pinned engine (.clockgrove), the
// console served in front of it by Vite, and a headless Chromium. Each journey file calls
// `withConsole` once; the engine's harness runs it twice, first as the parent that owns PostgreSQL
// and then as the child that owns the runtime, where `journey` runs.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ConversationTurns, WorldClient } from "@clockgrove/client";
import { chromium } from "playwright";
import { createServer } from "vite";
// TEMPORARY until clockgrove/clockgrove#666: the world command's seed option replaces this SQL.
import { truthOf } from "../../.clockgrove/apps/runtime/test/world-fixture.ts";
// TEMPORARY until clockgrove/clockgrove#666: the engine's supported world command replaces its harness.
import {
  isNativeWorldOwnerChild,
  runNativeWorldOwnerProcess,
  withNativeWorldOwner,
} from "../../.clockgrove/apps/runtime/test/world-owner/native-harness.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const app = path.join(root, "apps/console");
/** The member session the engine's harness signs in: the world owner in these journeys. */
export const CREDENTIAL = "local-reader-session";
/** The runtime's configured origin in the engine's harness; its authentication answers only there. */
const AUTH_ORIGIN = "https://auth.example.test";

/** Forwards the console's `/api/auth` to the runtime's authentication as its configured origin. */
function authentication(native, consoleOrigin) {
  return {
    name: "world-authentication",
    configureServer(vite) {
      vite.middlewares.use("/api/auth", async (request, response, next) => {
        try {
          let body = "";
          for await (const chunk of request) body += chunk;
          const answer = await native.fetch(
            new Request(`${AUTH_ORIGIN}/api/auth${request.url}`, {
              method: request.method,
              headers: { ...request.headers, origin: AUTH_ORIGIN },
              ...(["GET", "HEAD"].includes(request.method) ? {} : { body }),
            }),
          );
          let text = await answer.text();
          // A redirect the runtime answers on its own origin is the console's page on this origin.
          if (answer.headers.get("content-type")?.includes("application/json") && text) {
            const value = JSON.parse(text);
            if (typeof value.url === "string") {
              const target = new URL(value.url, AUTH_ORIGIN);
              if (target.origin === AUTH_ORIGIN) {
                value.url = `${consoleOrigin()}${target.pathname}${target.search}`;
                text = JSON.stringify(value);
              }
            }
          }
          const headers = Object.fromEntries(answer.headers);
          delete headers["content-length"];
          response.writeHead(answer.status, headers);
          response.end(text);
        } catch (error) {
          next(error);
        }
      });
    },
  };
}

/**
 * Runs `journey({ native, origin, page, talk })` against a world booted from `pack`. `origin` serves
 * the console; `talk` sends a member's Talk turn through @clockgrove/client and the protocol, as a
 * player client would. Options: `prepare` is SQL run on the provisioned database, `around(run)`
 * wraps the parent (a fixture server the runtime calls), `mcp` gives the runtime its MCP credential
 * writer and `queues` its queues.
 */
export async function withConsole(file, journey, options = {}) {
  const {
    pack = "fixture/reference",
    prepare,
    around = (run) => run(),
    mcp = false,
    queues = false,
  } = options;
  if (!isNativeWorldOwnerChild()) {
    await around(() =>
      runNativeWorldOwnerProcess(path.join(root, file), pack, {
        vitestConfig: path.join(root, "tests/vitest.browser.config.ts"),
        timeoutMs: 120_000,
        inheritOutput: true,
        queues,
        ...(prepare === undefined ? {} : { prepare: (fixture) => truthOf(fixture)(prepare) }),
      }),
    );
    return;
  }
  await withNativeWorldOwner(
    async (native) => {
      const runtime = await native.origin();
      process.env.CLOCKGROVE_WORLD_ORIGIN = runtime;
      let origin = "";
      const server = await createServer({
        root: app,
        configFile: path.join(app, "vite.config.ts"),
        logLevel: "warn",
        server: { port: 0, strictPort: false },
        plugins: [authentication(native, () => origin)],
      });
      const world = new WorldClient(runtime);
      const access = { credential: CREDENTIAL, scope: native.scope };
      const turns = new ConversationTurns(world, () => access);
      const talk = {
        open: async (actorId) => {
          const created = await world.createConversation(access, actorId);
          if ("refused" in created) throw new Error(`conversation refused: ${created.refused}`);
          return created.sessionId;
        },
        send: (sessionId, text) => turns.talk(sessionId, text),
      };
      let browser;
      try {
        await server.listen();
        origin = `http://127.0.0.1:${server.httpServer.address().port}`;
        browser = await chromium.launch({ headless: true });
        const page = await browser.newPage();
        await journey({ native, origin, page, talk });
      } finally {
        await browser?.close();
        await server.close();
      }
    },
    { mcp },
  );
}

/** Signs the console in and opens the harness world's space. */
export async function openWorld(page, origin, scope, query = "") {
  const route = `/worlds/${[scope.tenantId, scope.worldId, scope.timelineId, scope.spaceId].map(encodeURIComponent).join("/")}`;
  await page.goto(`${origin}${route}${query}`);
  await page.getByLabel("Local session credential").fill(CREDENTIAL);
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
