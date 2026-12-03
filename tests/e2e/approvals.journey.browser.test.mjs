import { expect, it } from "vitest";
// TEMPORARY until clockgrove/clockgrove#666: the world command's seed option replaces this fixture.
import {
  ACTOR,
  CAPABILITY,
  seedWriteResearch,
  withResearchFixture,
} from "../../.clockgrove/apps/runtime/test/research-node-fixture.ts";
import { axeViolations, openWorld, withConsole } from "./world.mjs";

const FILE = "tests/e2e/approvals.journey.browser.test.mjs";
/** How many calls the fixture's research server has executed. */
const executed = () =>
  fetch(`${process.env.NATIVE_RESEARCH_ORIGIN}/count`).then((response) => response.text());

it("approves an exact external write, denies another and resolves an uncertain one", async () => {
  await withConsole(
    FILE,
    async ({ native, origin, page, talk }) => {
      // The fixture's research tool, reviewed as an external write, so every call waits for approval.
      await seedWriteResearch(native);
      await native.sql(
        "UPDATE clockgrove.world_memberships SET grants=grants||ARRAY['runtime:world-inspect'] WHERE principal_id='principal-runtime'",
      );
      const sessionId = await talk.open(ACTOR);
      const calls = await executed();

      await openWorld(page, origin, native.scope);
      await page.getByText("Operator approvals", { exact: true }).click();
      const approvals = page.getByRole("complementary", {
        name: "Operator approvals",
        exact: true,
      });

      // The owner sees the exact call before it runs, and approves it by keyboard.
      const approved = talk.send(
        sessionId,
        `fixture:research 1 ${CAPABILITY} {"q":"approved-write"}`,
      );
      await approvals.getByText("Awaiting approval", { exact: true }).waitFor();
      expect(await approvals.textContent()).toContain(`Proposed call: ${CAPABILITY}`);
      expect(await approvals.getByLabel("Exact call arguments").textContent()).toBe(
        '{\n  "q": "approved-write"\n}',
      );
      expect(await executed()).toBe(calls);
      expect(await axeViolations(page, "Operator approvals")).toEqual([]);
      const decided = page.waitForResponse((response) =>
        response.url().endsWith("/effects/decide"),
      );
      await approvals.getByRole("button", { name: "Approve exact call", exact: true }).focus();
      await page.keyboard.press("Enter");
      expect((await decided).status()).toBe(200);
      await approved;
      expect(await executed()).toBe(String(Number(calls) + 1));

      // A denied call never reaches the provider.
      const denied = talk.send(sessionId, `fixture:research 1 ${CAPABILITY} {"q":"changed-write"}`);
      await approvals.getByText("Awaiting approval", { exact: true }).waitFor();
      await approvals.getByRole("button", { name: "Deny call", exact: true }).click();
      await denied;
      expect(await executed()).toBe(String(Number(calls) + 1));

      // The transcript shows both outcomes.
      await page.getByLabel("Actor", { exact: true }).selectOption(ACTOR);
      const transcript = page.getByRole("list", { name: "Transcript" });
      await transcript
        .getByText(/Fixture research succeeded: The fixture archive code is ORCHID-42\./u)
        .waitFor();
      await transcript
        .getByText(/Fixture research refused: Tool refused: approval_denied/u)
        .waitFor();

      // An approved call whose provider dropped the connection is an uncertain write: the owner
      // checks the provider and records the resolution.
      const uncertain = talk.send(sessionId, `fixture:research 1 ${CAPABILITY} {"q":"down"}`);
      await approvals.getByText("Awaiting approval", { exact: true }).waitFor();
      await approvals.getByRole("button", { name: "Approve exact call", exact: true }).click();
      await approvals.getByText(/Uncertain write:/u).waitFor();
      await uncertain;
      await approvals
        .getByRole("button", { name: "Mark done after checking provider", exact: true })
        .click();
      await expect
        .poll(() =>
          native.sql("SELECT resolved_by||':'||disposition FROM clockgrove.effect_resolutions"),
        )
        .toBe("principal-runtime:done");
      await expect.poll(() => approvals.getByText(/Uncertain write:/u).count()).toBe(0);
    },
    { queues: true, around: withResearchFixture },
  );
});
