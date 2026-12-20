import { expect, it } from "vitest";
import { costText, openWorld, withConsole } from "./world.mjs";

const ACTOR = "fixture.keeper";
/** The `runs` scenario's turn, whose wake triage records one scripted decision call. */
const MESSAGE = "runs-1";

it("re-runs a recorded decision three times beside the original from the run drawer, and hides the control from a player", async () => {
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
      const post = (endpoint, body) =>
        fetch(new URL(endpoint, ready.origin), {
          method: "POST",
          headers: { authorization: `Bearer ${owner}`, "content-type": "application/json" },
          body: JSON.stringify({ version: 1, ...ready.scope, ...body }),
        });

      // The scenario's run and its recorded decision, as the runtime answers them to the owner.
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
      expect(run).toBeDefined();
      const searched = await post("/v1/runtime/model-calls/search", {
        runId: run.runId,
        feature: "decision",
      });
      expect(searched.status).toBe(200);
      const { calls } = await searched.json();
      expect(calls.map((call) => call.alias)).toEqual(["wake.triage"]);
      const [{ callId }] = calls;

      // The owner runs the decision again from the run drawer; without a budget the world refuses.
      await openWorld(page, origin, ready, owner);
      await page.getByLabel("Actor", { exact: true }).selectOption(ACTOR);
      const conversations = page.getByRole("region", { name: "Conversations", exact: true });
      const transcript = conversations.getByRole("list", { name: "Transcript" });
      await transcript.getByRole("button", { name: "Run details", exact: true }).last().click();
      const drawer = page.getByRole("complementary", { name: "Run drawer", exact: true });
      const decision = drawer.getByRole("region", { name: `Decision ${callId}`, exact: true });
      await decision.getByText("Decision alias: wake.triage", { exact: true }).waitFor();
      const rerun = decision.getByRole("region", { name: `Run again ${callId}`, exact: true });
      await rerun.getByLabel("Count", { exact: true }).fill("3");
      const again = rerun.getByRole("button", { name: "Run again", exact: true });
      await again.click();
      await rerun.getByText("Run again refused: budget_refused", { exact: true }).waitFor();

      // With a preview budget for three samples, the same request answers beside the original.
      const budget = await post("/v1/runtime/model-calls/rerun-budget", { limitMicrousd: 36 });
      expect(budget.status).toBe(200);
      expect(await budget.json()).toEqual({ status: "ok", limitMicrousd: 36 });
      await again.click();
      const results = rerun.getByRole("table", { name: "Run again results", exact: true });
      await results.waitFor();
      const rows = results.locator("tbody tr");
      expect(await rows.count()).toBe(4);
      const cost = costText({ calls: 1, unknownCalls: 0, knownCostMicrousd: 12 });
      for (const [index, name] of ["Original", "Run 1", "Run 2", "Run 3"].entries()) {
        const cells = await rows.nth(index).locator("th, td").allTextContents();
        expect(cells.slice(0, 5)).toEqual([
          name,
          "full_turn (0.82)",
          "scripted/wake-triage",
          "11 in / 2 out",
          cost,
        ]);
        expect(cells[5]).toMatch(/^(\d+ ms|unknown)$/u);
      }
      expect(
        await rerun
          .getByRole("list", { name: "Label counts" })
          .getByRole("listitem")
          .allTextContents(),
      ).toEqual(["full_turn: 3"]);

      // The world's player may not read the call's text and sees no control to run it again.
      const played = talk(ready.player.credential);
      const playerSession = await played.open(ACTOR);
      expect("refused" in (await played.send(playerSession, "hello"))).toBe(false);
      await openWorld(page, origin, ready, ready.player.credential);
      await page.getByLabel("Actor", { exact: true }).selectOption(ACTOR);
      await transcript.getByText(/Scripted fixture reply/u).waitFor();
      expect(await page.getByRole("button", { name: "Run again", exact: true }).count()).toBe(0);
    },
    { scenario: "runs" },
  );
});
