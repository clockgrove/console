// `pnpm dev`: the pinned engine's local world (tools/local-world.mjs) and the console served by Vite
// in front of it, whose proxy (apps/console/vite.config.ts) forwards the runtime's routes, scene
// socket and auth routes to the world. Prints the address to open and the world's per-run owner and
// player credentials for the console's sign-in. Ctrl-C (or SIGTERM, SIGHUP) closes Vite, stops the
// world, which removes its database, and exits with the world's exit code: 0. With
// CLOCKGROVE_WORLD_ORIGIN set it starts no world and serves the console against that one.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { startWorld } from "../tools/local-world.mjs";

const app = fileURLToPath(new URL("../apps/console/", import.meta.url));
const say = (line) => process.stderr.write(`${line}\n`);
const serve = async () => {
  const server = await createServer({ root: app, configFile: path.join(app, "vite.config.ts") });
  await server.listen();
  return server;
};

if (process.env.CLOCKGROVE_WORLD_ORIGIN !== undefined) {
  const server = await serve();
  say(
    `The console against ${process.env.CLOCKGROVE_WORLD_ORIGIN}: ${server.resolvedUrls.local[0]}`,
  );
} else await withLocalWorld();

async function withLocalWorld() {
  say("Starting the local world from the pinned engine (.clockgrove)…");
  const world = startWorld();
  let server;
  let stopping;
  /** Closes Vite, stops the world and exits: with `code`, else 0 when the world exited 0. */
  const stop = (code) => {
    stopping ??= (async () => {
      await server?.close().catch(() => undefined);
      const exit = await world.stop();
      process.exit(code ?? (exit === 0 ? 0 : 1));
    })();
    return stopping;
  };
  // A terminal's Ctrl-C reaches the world command too, which stops itself; stop() only waits for it.
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => stop());
  world.exited.then((code) => {
    if (stopping === undefined) {
      say(`The world exited (${code}).`);
      stop(1);
    }
  });

  let ready;
  try {
    ready = await world.ready;
    process.env.CLOCKGROVE_WORLD_ORIGIN = ready.origin;
    server = await serve();
  } catch (error) {
    if (stopping === undefined) say(`The console did not start: ${error.message}`);
    await stop(1);
  }
  const { origin, scope, pack, owner, player } = ready;
  const address = server.resolvedUrls.local[0].replace(/\/$/u, "");
  const route = [scope.tenantId, scope.worldId, scope.timelineId, scope.spaceId]
    .map(encodeURIComponent)
    .join("/");
  say(`
World ${pack.id} ${pack.version} at ${origin}

  Open the console: ${address}/worlds/${route}

  Sign in with the world's owner credential: ${owner.credential}
  or its player's (no inspection or operator grants): ${player.credential}
  Both are new every run and end with it.

Ctrl-C stops the console and the world.`);
}
