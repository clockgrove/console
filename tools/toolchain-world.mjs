// A local world from the published Clockgrove toolchain, as a third party runs one: the `clockgrove`
// npm package, at the exact version the root package.json pins, is installed from the registry into
// an empty project, beside the `wrangler` version it names as its peer, and started with
// `clockgrove world dev` (the toolchain's docs/distribution.md, "Local play"). Used by the browser
// journeys, through tests/toolchain.setup.mjs.
import { execFile, execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { startWorld } from "./local-world.mjs";

const run = promisify(execFile);
const root = fileURLToPath(new URL("../", import.meta.url));
const TIMEOUT = 300_000;
const MAX_BUFFER = 64 * 1024 * 1024;

/** Runs `file` with `args` in `cwd`, failing with the command and its stderr when it fails. */
async function exec(file, args, cwd) {
  try {
    return await run(file, args, { cwd, timeout: TIMEOUT, maxBuffer: MAX_BUFFER });
  } catch (error) {
    throw new Error(`${path.basename(file)} ${args.join(" ")} failed: ${error.stderr ?? ""}`, {
      cause: error,
    });
  }
}

/**
 * The paths of the toolchain installed in `directory` by `installToolchain`: the third party's
 * `project`, the installed `clockgrove` bin (`command`) and the package's bundled example pack
 * (`example`).
 */
export function toolchain(directory) {
  const project = path.join(directory, "project");
  const installed = path.join(project, "node_modules/clockgrove");
  return {
    project,
    command: path.join(installed, "bin/clockgrove.mjs"),
    example: path.join(installed, "examples/reference"),
  };
}

/**
 * Installs the `clockgrove` package at the version the root package.json pins, and the `wrangler`
 * version its `peerDependencies` name, from the npm registry into a new empty project at
 * `directory`/project. `directory` must not exist yet. Resolves with `toolchain(directory)`.
 */
export async function installToolchain(directory) {
  const pins = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  const { clockgrove: pinned } = pins.devDependencies ?? {};
  if (typeof pinned !== "string")
    throw new Error("the root package.json pins no clockgrove devDependency");
  await mkdir(directory);
  const paths = toolchain(directory);
  await mkdir(paths.project);
  await writeFile(
    path.join(paths.project, "package.json"),
    `${JSON.stringify({ private: true, type: "module" })}\n`,
  );
  const install = (spec) =>
    exec(
      "npm",
      ["install", "--no-audit", "--no-fund", "--ignore-scripts", "--save-dev", spec],
      paths.project,
    );
  await install(`clockgrove@${pinned}`);
  const manifest = JSON.parse(
    await readFile(path.join(paths.project, "node_modules/clockgrove/package.json"), "utf8"),
  );
  const wrangler = manifest.peerDependencies?.wrangler;
  if (typeof wrangler !== "string")
    throw new Error("the clockgrove package names no wrangler peer dependency");
  await install(`wrangler@${wrangler}`);
  return paths;
}

/** PostgreSQL's bin directory first on PATH when `pg_config` is on PATH, for the world's database. */
function postgresPath() {
  try {
    const bindir = execFileSync("pg_config", ["--bindir"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return { PATH: `${bindir.trim()}${path.delimiter}${process.env.PATH}` };
  } catch {
    return {};
  }
}

/**
 * Starts `clockgrove world dev` from the toolchain installed in `directory`, in its project, with
 * `startWorld`'s options (`pack` should name a pack, such as `toolchain(directory).example`).
 * Returns `startWorld`'s `{ ready, exited, stop }`.
 */
export function startToolchainWorld(directory, options = {}) {
  const { project, command } = toolchain(directory);
  return startWorld({
    ...options,
    command,
    args: ["world", "dev"],
    cwd: project,
    env: { ...postgresPath(), ...options.env },
  });
}
