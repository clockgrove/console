import { expect, it } from "vitest";
import { costText, openWorld, withConsole } from "./world.mjs";

const ACTOR = "fixture.keeper";
/** The `runs` scenario's turn: the keeper offers water, and the closed world refuses the command. */
const MESSAGE = "runs-1";

it("shows the runs scenario's recorded steps in the run drawer and the debugger, and hides them from a player", async () => {
  await withConsole(
    async ({ ready, world, origin, page, talk }) => {
      const owner = ready.owner.credential;
      const access = { credential: async () => owner, scope: ready.scope };
      /** A protocol answer under the owner's credential; anything but 200 fails the journey. */
      const read = async (endpoint, body) => {
        const answer = await world.interact(access, endpoint, body);
        expect(answer.status, `${endpoint}: ${answer.refused}`).toBe(200);
        return answer.body;
      };

      // The scenario's run, as the runtime answers it to the owner.
      const listed = await world.listConversations(access, ACTOR);
      expect("refused" in listed, JSON.stringify(listed)).toBe(false);
      const [{ sessionId }] = listed.sessions;
      const { runs } = await read("/v1/runtime/runs/search", { sessionId });
      const walks = await Promise.all(
        runs.map(({ runId }) => read("/v1/runtime/runs/inspect", { runId })),
      );
      const run = walks
        .flatMap((walk) => walk.runs)
        .find((view) => view.inputMessageId === MESSAGE);
      expect(run?.steps.map((step) => `${step.kind}/${step.outcomeCode ?? "none"}`)).toEqual([
        "context_retrieval/none",
        "model_attempt/none",
        "world_command_proposal/precondition_failed",
        "commit/none",
      ]);
      const { runId } = run;
      const count = (kind) => run.steps.filter((step) => step.kind === kind).length;
      // A step is priced when it carries a cost or is a model attempt or a tool execution.
      const priced = run.steps.filter(
        (step) =>
          step.costMicrousd !== null ||
          step.kind === "model_attempt" ||
          step.kind === "tool_execution",
      );
      const cost = costText({
        calls: priced.length,
        unknownCalls: priced.filter((step) => step.costMicrousd === null).length,
        knownCostMicrousd: priced.reduce((sum, step) => sum + BigInt(step.costMicrousd ?? 0), 0n),
      });
      const head = (step) =>
        [step.kind, step.status, step.model, step.tool, step.outcomeCode].filter(
          (part) => part !== null,
        );

      // The run drawer, opened from the keeper's reply in the owner's conversation.
      await openWorld(page, origin, ready, owner);
      await page.getByLabel("Actor", { exact: true }).selectOption(ACTOR);
      const conversations = page.getByRole("region", { name: "Conversations", exact: true });
      const transcript = conversations.getByRole("list", { name: "Transcript" });
      // The scenario's one turn: its reply is the conversation's last actor message.
      await transcript.getByRole("button", { name: "Run details", exact: true }).last().click();
      const drawer = page.getByRole("complementary", { name: "Run drawer", exact: true });
      await drawer.getByText(`Status: ${run.status}`, { exact: true }).waitFor();
      for (const line of [
        `Outcome: ${run.outcomeCode ?? "none"}`,
        `Model: ${run.model}`,
        `World revision: ${run.inputRevision}`,
        `Model attempts: ${count("model_attempt")}`,
        `Tool calls: ${count("tool_execution") || count("tool_proposal")}`,
        `Cost: ${cost}`,
      ])
        await drawer.getByText(line, { exact: true }).waitFor();
      expect(
        await drawer.getByRole("list", { name: "Steps" }).getByRole("listitem").allTextContents(),
      ).toEqual(run.steps.map((step) => head(step).join(" · ")));
      await drawer.getByRole("button", { name: "Close run drawer", exact: true }).click();
      expect(await drawer.count()).toBe(0);

      // The world debugger's Runs section lists the same run and its steps.
      await page.getByText("World debugger", { exact: true }).click();
      const debuggerRuns = page.getByRole("region", { name: "Debugger runs", exact: true });
      await debuggerRuns.getByRole("button", { name: "Load runs", exact: true }).click();
      await debuggerRuns.getByRole("button", { name: `Inspect run ${runId}`, exact: true }).click();
      const steps = debuggerRuns.getByRole("list", { name: "Run steps" });
      await steps.getByRole("listitem").first().waitFor();
      await debuggerRuns.getByText(`Model: ${run.model}`, { exact: true }).waitFor();
      expect(await steps.getByRole("listitem").allTextContents()).toEqual(
        run.steps.map((step) =>
          [
            ...head(step),
            ...(step.inputTokens !== null || step.outputTokens !== null
              ? [
                  `${step.inputTokens ?? "unknown"} in / ${step.outputTokens ?? "unknown"} out tokens`,
                ]
              : []),
            ...(step.costMicrousd !== null ? [`$${(step.costMicrousd / 1e6).toFixed(6)}`] : []),
          ].join(" · "),
        ),
      );

      // The debugger's journal shows the space's newest event.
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

      // The world's player, without the inspect and operate grants, sees its own turn but neither
      // the run details, the grants nor the debugger.
      const played = talk(ready.player.credential);
      const playerSession = await played.open(ACTOR);
      expect("refused" in (await played.send(playerSession, "hello"))).toBe(false);
      let inspected = 0;
      page.on("response", (answer) => {
        if (answer.url().endsWith("/v1/runtime/activations/inspect")) inspected += 1;
      });
      await openWorld(page, origin, ready, ready.player.credential);
      await page.getByLabel("Actor", { exact: true }).selectOption(ACTOR);
      await transcript.getByText(/Scripted fixture reply/u).waitFor();
      await expect.poll(() => inspected).toBeGreaterThanOrEqual(1);
      expect(await page.getByRole("button", { name: "Run details", exact: true }).count()).toBe(0);
      expect(await page.getByRole("region", { name: "Internal grants", exact: true }).count()).toBe(
        0,
      );
      expect(await page.getByText("World debugger", { exact: true }).count()).toBe(0);
    },
    { scenario: "runs" },
  );
});
