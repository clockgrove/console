// A local world from the pinned engine's world command (`.clockgrove/scripts/dev-world.mjs`,
// clockgrove/clockgrove#666; its runbook is docs/runbooks/development.md, "Local world"). The command
// is run with node directly, not through pnpm, so its stdout carries the ready line alone and a
// SIGTERM reaches it. Used by `pnpm dev` (scripts/dev.mjs) and the browser journeys.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
export const WORLD_COMMAND = path.join(root, ".clockgrove/scripts/dev-world.mjs");
/** The pinned engine's default pack, the one the world command starts without `--pack`. */
export const DEFAULT_PACK = path.join(root, ".clockgrove/worlds/fixture/reference");

/** A loopback port free now, for a server that must be named before it listens (the console). */
export async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  await once(server, "close");
  return port;
}

/**
 * Starts a world on a free loopback port, in the pack's named `scenario` when one is given
 * (docs/runbooks/runtime.md, "Local world scenarios"), letting the browser page served from
 * `clientOrigin` read its answers (`--client-origin`; the console runs on its own origin). `ready` resolves with its ready line, parsed
 * (origin, scene, scope, spaces, pack, seed, scenario, owner, player and mcp), and rejects when the world exits first or
 * prints something else. `pack` names a pack directory other than the engine's default (`--pack`),
 * and `env` adds to or overrides this process's environment for the world. `command` is the world
 * command's script, run with node (the pinned engine's dev-world.mjs by default); `args` go right
 * after it, before the options above (a subcommand such as `world dev`), and `cwd` is its working
 * directory (this repository by default). `stop()` sends SIGTERM, at any time, and resolves with the command's exit
 * code; `exited` resolves with it however the world ends. The world's progress and logs go to this
 * process's stderr.
 */
export function startWorld({
  seed,
  scenario,
  clientOrigin,
  pack,
  env,
  command = WORLD_COMMAND,
  args = [],
  cwd = root,
} = {}) {
  const world = spawn(
    process.execPath,
    [
      command,
      ...args,
      "--port",
      "0",
      ...(seed === undefined ? [] : ["--seed", seed]),
      ...(scenario === undefined ? [] : ["--scenario", scenario]),
      ...(clientOrigin === undefined ? [] : ["--client-origin", clientOrigin]),
      ...(pack === undefined ? [] : ["--pack", pack]),
    ],
    { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "inherit"] },
  );
  const exited = once(world, "exit").then(([code, signal]) => code ?? `signal ${signal}`);
  const stop = () => {
    if (world.exitCode === null && world.signalCode === null) world.kill("SIGTERM");
    return exited;
  };
  world.stdout.setEncoding("utf8");
  const ready = new Promise((resolve, reject) => {
    let output = "";
    const read = (chunk) => {
      output += chunk;
      const end = output.indexOf("\n");
      if (end === -1) return;
      world.stdout.off("data", read);
      // Nothing else comes on stdout; keep draining it so the command never blocks on a full pipe.
      world.stdout.resume();
      let line;
      try {
        line = JSON.parse(output.slice(0, end));
      } catch {
        // The text itself is not repeated: a ready line carries credentials.
      }
      if (line?.event === "clockgrove.world.ready" && line.version === 1) resolve(line);
      else {
        stop();
        reject(new Error("the world command's first line is not a version 1 ready line"));
      }
    };
    world.stdout.on("data", read);
    world.once("error", reject);
    exited.then((code) =>
      reject(new Error(`the world command exited ${code} before it was ready`)),
    );
  });
  ready.catch(() => undefined);
  return { ready, exited, stop };
}

/**
 * A world pack resource's bytes as the engine encodes them: compact JSON with every object's keys
 * sorted, arrays in their order.
 */
export function encodeResource(value) {
  const sorted = (item) =>
    Array.isArray(item)
      ? item.map(sorted)
      : item !== null && typeof item === "object"
        ? Object.fromEntries(
            Object.keys(item)
              .sort()
              .map((key) => [key, sorted(item[key])]),
          )
        : item;
  return Buffer.from(JSON.stringify(sorted(value)), "utf8");
}

/**
 * Writes to `target` a copy of the pack at `source` (the engine's default pack) that also declares
 * a visitor policy, so its world serves private games (`/v1/private-games`; the engine's
 * docs/protocols/private-games.md): one space, the pack's first, with no exits or entities. No
 * engine pack declares one, and only the world command's files are used, never an engine module, so
 * the policy is added here as pack data. Adding a policy leaves the seed projection hash, and so the
 * manifest's `expectedSeedProjectionHash`, unchanged.
 */
export async function privateGamePack(target, source = DEFAULT_PACK) {
  await cp(source, target, { recursive: true });
  const manifestPath = path.join(target, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const entrySpaceId = manifest.spaces[0].id;
  const policy = encodeResource({
    type: "clockgrove.visitor-policy",
    schemaVersion: 1,
    entrySpaceId,
    spaces: [
      { id: entrySpaceId, name: "Hall", description: "The world's first space.", exits: [] },
    ],
    entities: [],
  });
  const policyPath = "policies/console-visitors.json";
  await mkdir(path.join(target, "resources/policies"), { recursive: true });
  await writeFile(path.join(target, "resources", policyPath), policy);
  manifest.policies.push({
    id: "console.visitors",
    path: policyPath,
    sha256: createHash("sha256").update(policy).digest("hex"),
    version: 1,
  });
  await writeFile(manifestPath, encodeResource(manifest));
  return target;
}
