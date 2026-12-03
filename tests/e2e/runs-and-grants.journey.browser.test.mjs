import { expect, it } from "vitest";
import { axeViolations, openWorld, withConsole } from "./world.mjs";

const ACTOR = "fixture.keeper";
/** A second actor of the fixture world, whose policy the player owns. */
const COMPANION = "fixture.companion";

it("shows a turn's run evidence and the world's runs, revokes an internal grant, and hides both without the grants", async () => {
  await withConsole(async ({ ready, world, origin, page, talk }) => {
    const owner = ready.owner.credential;
    const access = { credential: owner, scope: ready.scope };
    /** A protocol answer under the owner's credential; anything but 200 fails the journey. */
    const read = async (endpoint, body, nestedScope = false) => {
      const answer = await world.interact(access, endpoint, body, nestedScope);
      expect(answer.status, `${endpoint}: ${answer.refused}`).toBe(200);
      return answer.body;
    };
    // The owner's turn, sent through the protocol as a player client sends it.
    const owned = talk(owner);
    const sessionId = await owned.open(ACTOR);
    const settled = await owned.send(sessionId, "hello");
    expect("refused" in settled, JSON.stringify(settled)).toBe(false);

    await openWorld(page, origin, ready, owner);
    await page.getByLabel("Actor", { exact: true }).selectOption(ACTOR);
    const conversations = page.getByRole("region", { name: "Conversations", exact: true });
    const transcript = conversations.getByRole("list", { name: "Transcript" });
    await transcript.getByText(/Scripted fixture reply/u).waitFor();

    // The run drawer shows the turn's recorded run as the runtime answers it to the owner.
    const [{ runId }] = (await read("/v1/runtime/runs/search", { sessionId, limit: 1 })).runs;
    const [run] = (await read("/v1/runtime/runs/inspect", { runId })).runs;
    const count = (kind) => run.steps.filter((step) => step.kind === kind).length;
    const priced = run.steps.filter((step) => step.costMicrousd !== null);
    await transcript.getByRole("button", { name: "Run details", exact: true }).click();
    const drawer = page.getByRole("complementary", { name: "Run drawer", exact: true });
    await drawer.getByText(`Status: ${run.status}`, { exact: true }).waitFor();
    for (const line of [
      `Outcome: ${run.outcomeCode ?? "none"}`,
      `Model: ${run.model}`,
      `World revision: ${run.inputRevision}`,
      `Model attempts: ${count("model_attempt")}`,
      `Tool calls: ${count("tool_execution") || count("tool_proposal")}`,
      `Cost: ${
        priced.length === 0
          ? "unknown"
          : `$${(priced.reduce((sum, step) => sum + step.costMicrousd, 0) / 1e6).toFixed(6)}`
      }`,
    ])
      await drawer.getByText(line, { exact: true }).waitFor();
    expect(
      await drawer.getByRole("list", { name: "Steps" }).getByRole("listitem").allTextContents(),
    ).toEqual(
      run.steps.map((step) =>
        [step.kind, step.status, step.model, step.tool, step.outcomeCode]
          .filter((part) => part !== null)
          .join(" · "),
      ),
    );
    await drawer.getByRole("button", { name: "Close run drawer", exact: true }).click();
    expect(await drawer.count()).toBe(0);

    // The world debugger lists the same run and its recorded journal.
    await page.getByText("World debugger", { exact: true }).click();
    const runs = page.getByRole("region", { name: "Debugger runs", exact: true });
    await runs.getByRole("button", { name: "Load runs", exact: true }).click();
    await runs.getByRole("button", { name: `Inspect run ${runId}`, exact: true }).click();
    await runs.getByText(`Model: ${run.model}`, { exact: true }).waitFor();
    const journal = page.getByRole("region", { name: "Debugger journal", exact: true });
    await journal.getByRole("button", { name: "Load journal", exact: true }).click();
    const response = await fetch(new URL("/v1/runtime/journal", ready.origin), {
      method: "POST",
      headers: { authorization: `Bearer ${owner}`, "content-type": "application/json" },
      body: JSON.stringify({ schemaVersion: 1, ...ready.scope }),
    });
    expect(response.status).toBe(200);
    const [newest] = (await response.json()).events;
    await journal.getByText(new RegExp(`^#${newest.partitionSequence} `, "u")).waitFor();

    // Internal grants: the owner sees the actor's grants and budget and revokes one.
    const grants = page.getByRole("region", { name: "Internal grants", exact: true });
    const capabilities = grants.getByRole("list", { name: "Internal capabilities" });
    await capabilities
      .getByRole("listitem")
      .filter({ hasText: /^perception\.list · read · 1 call per turnRevoke perception\.list$/u })
      .waitFor();
    await grants.getByText(/^Model budget: \d+ of \d+ used/u).waitFor();
    expect(await axeViolations(page, "Internal grants")).toEqual([]);
    await grants.getByRole("button", { name: "Revoke perception.list", exact: true }).focus();
    await page.keyboard.press("Enter");
    await capabilities
      .getByRole("listitem")
      .filter({ hasText: /^perception\.list · read · 1 call per turn · revoked$/u })
      .waitFor();
    expect(
      (await read("/v1/runtime/activations/inspect", { actorId: ACTOR }, true)).policy
        .revokedCapabilities,
    ).toEqual(["perception.list"]);

    // Another member's policy: the player configures a second actor first, on its own conversation
    // (a configuration needs only the command grant), so the policy is the player's. The owner then
    // sees its revocations, but neither its budget nor a revoke.
    const player = ready.player.credential;
    const played = talk(player);
    const companionSession = await played.open(COMPANION);
    const configured = await world.interact(
      { credential: player, scope: ready.scope },
      "/v1/runtime/activations/configure",
      {
        actorId: COMPANION,
        configuration: {
          id: "player-heartbeat",
          sessionId: companionSession,
          kind: "heartbeat",
          nextWakeAt: null,
          intervalMs: null,
          input: "",
          priority: 1,
          enabled: false,
          compiledRoutine: "noop",
        },
        policy: { allowModel: false, modelBudget: 0, revokedCapabilities: ["perception.list"] },
      },
      true,
    );
    expect(configured.status, `configure: ${configured.refused}`).toBe(200);
    await openWorld(page, origin, ready, owner);
    await page.getByLabel("Actor", { exact: true }).selectOption(COMPANION);
    await grants.getByText(/^Another member owns this actor's policy/u).waitFor();
    await capabilities
      .getByRole("listitem")
      .filter({ hasText: /^perception\.list · read · 1 call per turn · revoked$/u })
      .waitFor();
    expect(await grants.getByText(/^Model budget:/u).count()).toBe(0);
    expect(await grants.getByRole("button").count()).toBe(0);

    // The world's player, without the inspect and operate grants, sees its own turn but neither
    // the run details, the grants nor the debugger.
    const playerSession = await played.open(ACTOR);
    expect("refused" in (await played.send(playerSession, "hello"))).toBe(false);
    let inspected = 0;
    page.on("response", (answer) => {
      if (answer.url().endsWith("/v1/runtime/activations/inspect")) inspected += 1;
    });
    await openWorld(page, origin, ready, player);
    await page.getByLabel("Actor", { exact: true }).selectOption(ACTOR);
    await transcript.getByText(/Scripted fixture reply/u).waitFor();
    await expect.poll(() => inspected).toBeGreaterThanOrEqual(1);
    expect(await page.getByRole("button", { name: "Run details", exact: true }).count()).toBe(0);
    expect(await grants.count()).toBe(0);
    expect(await page.getByText("World debugger", { exact: true }).count()).toBe(0);
  });
});
