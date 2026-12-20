// `pnpm dev`: a local world from the published `clockgrove` package at its pinned version (tools/local-world.mjs) and the console, served by Vite
// on its own origin with no proxy. The console's port is chosen first, so the world starts naming
// that origin (`--client-origin`) and the browser may read its answers. Prints the address to open and
// the world's per-run owner and player tokens for the console's sign-in. Ctrl-C (or SIGTERM, SIGHUP)
// closes Vite, stops the world, which removes its database, and exits with the world's exit code: 0.
// With CLOCKGROVE_WORLD_ORIGIN set it starts no world and serves the console on 127.0.0.1:5173 for
// that one, which must name that origin with its own `--client-origin`.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { freePort, startWorld } from "../tools/local-world.mjs";

const app = fileURLToPath(new URL("../apps/console/", import.meta.url));
const say = (line) => process.stderr.write(`${line}\n`);
/** Serves the console on 127.0.0.1:`port`, failing rather than moving to another port. */
const serve = async (port) => {
  const server = await createServer({
    root: app,
    configFile: path.join(app, "vite.config.ts"),
    server: { port, strictPort: true },
  });
  await server.listen();
  return server;
};
const originOf = (port) => `http://127.0.0.1:${port}`;

if (process.env.CLOCKGROVE_WORLD_ORIGIN !== undefined) {
  const port = 5173;
  await serve(port);
  say(`The console against ${process.env.CLOCKGROVE_WORLD_ORIGIN}: ${originOf(port)}
That world must let this origin read its answers: start it with --client-origin ${originOf(port)}`);
} else await withLocalWorld();

async function withLocalWorld() {
  say("Starting the local world from the clockgrove package…");
  const port = await freePort();
  const world = startWorld({ clientOrigin: originOf(port) });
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
    server = await serve(port);
  } catch (error) {
    if (stopping === undefined) say(`The console did not start: ${error.message}`);
    await stop(1);
  }
  const { origin, scope, pack, owner, player } = ready;
  const address = originOf(port);
  const route = [scope.tenantId, scope.worldId, scope.timelineId, scope.spaceId]
    .map(encodeURIComponent)
    .join("/");
  say(`
World ${pack.id} ${pack.version} at ${origin}

  Open the console: ${address}/worlds/${route}

  World origin: ${origin}
  Sign in with the world's owner token: ${owner.credential}
  or its player's (no inspection or operator grants): ${player.credential}
  Both are new every run and end with it.

Ctrl-C stops the console and the world.`);
}
