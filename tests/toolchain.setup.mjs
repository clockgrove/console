// The browser journeys' global setup: installs the published Clockgrove toolchain, packed from the
// pinned engine, into a scratch directory (tools/toolchain-world.mjs) and provides that directory as
// "toolchain". Packing and installing take minutes, so they run once per browser run, here, outside
// every test file's 60 s limit (tests/test-file-limit.mjs).
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { installToolchain } from "../tools/toolchain-world.mjs";

export default async function setup(project) {
  const scratch = await mkdtemp(path.join(os.tmpdir(), "console-toolchain-"));
  try {
    const directory = path.join(scratch, "install");
    await installToolchain(directory);
    project.provide("toolchain", directory);
  } catch (error) {
    await rm(scratch, { recursive: true, force: true });
    throw error;
  }
  return () => rm(scratch, { recursive: true, force: true });
}
