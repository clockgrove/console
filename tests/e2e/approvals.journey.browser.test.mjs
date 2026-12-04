import { expect, it } from "vitest";
import { axeViolations, openWorld, withConsole } from "./world.mjs";

const ACTOR = "fixture.keeper";
const POLL = { interval: 250, timeout: 20_000 };

it("approves the approvals scenario's waiting call from the keyboard and denies the next one, showing each outcome", async () => {
  await withConsole(
    async ({ ready, world, origin, page }) => {
      const access = { credential: async () => ready.owner.credential, scope: ready.scope };
      /** The 200 answer of `endpoint`, read as the owner. */
      const read = async (endpoint, body, nested = false) => {
        const answer = await world.interact(access, endpoint, body, nested);
        expect(answer.status, `${endpoint}: ${answer.refused}`).toBe(200);
        return answer.body;
      };
      /** Every step of the runs of `sessionId`'s turns, as `kind/status/outcome`. */
      const steps = async (sessionId) => {
        const { runs } = await read("/v1/runtime/runs/search", { sessionId });
        const walked = await Promise.all(
          runs.map(async ({ runId }) =>
            (await read("/v1/runtime/runs/inspect", { runId })).runs
              .find((run) => run.runId === runId)
              .steps.map((step) => `${step.kind}/${step.status}/${step.outcomeCode ?? "none"}`),
          ),
        );
        return walked.flat();
      };
      const activations = async () =>
        (await read("/v1/runtime/activations/inspect", { actorId: ACTOR }, true)).activations;

      await openWorld(page, origin, ready, ready.owner.credential);
      await page.getByText("Operator approvals", { exact: true }).click();
      const region = page.getByRole("complementary", { name: "Operator approvals", exact: true });
      const pending = region.getByRole("region", { name: /^Approval /u });
      await pending.getByText("Awaiting approval", { exact: true }).waitFor();
      expect(await pending.getByLabel("Exact call arguments").textContent()).toBe(
        JSON.stringify({ query: "cedar" }, null, 2),
      );
      const capability = (await pending.getByText(/^Proposed call: /u).textContent()).slice(
        "Proposed call: ".length,
      );
      expect(capability).toMatch(/^mcp:fixture:lookup:2025-11-25:[0-9a-f]{64}$/u);
      expect(await axeViolations(page, "Operator approvals")).toEqual([]);

      // Approved from the keyboard: the call runs, and the console says it was sent.
      await pending.getByRole("button", { name: "Approve exact call", exact: true }).focus();
      await page.keyboard.press("Enter");
      const decided = region.getByRole("region", { name: /^Decided approval /u });
      await decided.getByText("Approved: the call was sent.", { exact: true }).waitFor();
      expect(await decided.getByText(/^Decided call: /u).textContent()).toBe(
        `Decided call: ${capability}`,
      );
      // One actor's due wakes coalesce while one is pending, so the approved one settles first.
      await expect
        .poll(async () => (await activations()).every(({ status }) => status === "completed"), POLL)
        .toBe(true);
      const cedar = (await activations()).find(
        ({ configurationId }) => configurationId === "approvals-cedar",
      );

      // The keeper's next due call, configured through the protocol as a client would.
      const { sessionId } = await read("/v1/runtime/conversations/create", { actorId: ACTOR });
      await read(
        "/v1/runtime/activations/configure",
        {
          actorId: ACTOR,
          configuration: {
            id: "approvals-birch",
            sessionId,
            kind: "heartbeat",
            nextWakeAt: 1,
            intervalMs: null,
            input: `fixture:use ${capability} {"query":"birch"}`,
            priority: 1,
            enabled: true,
            compiledRoutine: "escalate",
          },
          policy: { allowModel: true, modelBudget: 10 },
        },
        true,
      );
      await pending.getByText("Awaiting approval", { exact: true }).waitFor();
      expect(await pending.getByLabel("Exact call arguments").textContent()).toBe(
        JSON.stringify({ query: "birch" }, null, 2),
      );
      await pending.getByRole("button", { name: "Deny call", exact: true }).click();
      await decided.getByText("Denied: the call was refused.", { exact: true }).waitFor();
      expect(await decided.getByText("Approved: the call was sent.", { exact: true }).count()).toBe(
        1,
      );

      // Each outcome as the world records it.
      await expect
        .poll(() => steps(cedar.sessionId), POLL)
        .toContain("tool_execution/succeeded/ok");
      // The activation's own turn holds the run, as for cedar: read its session from the activation.
      const birchSteps = async () => {
        const birch = (await activations()).find(
          ({ configurationId }) => configurationId === "approvals-birch",
        );
        return birch ? steps(birch.sessionId) : [];
      };
      await expect.poll(birchSteps, POLL).toContain("tool_execution/failed/approval_denied");
    },
    { scenario: "approvals" },
  );
});
