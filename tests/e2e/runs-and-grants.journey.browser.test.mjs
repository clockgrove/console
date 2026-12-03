import { expect, it } from "vitest";
import { axeViolations, openWorld, withConsole } from "./world.mjs";

const FILE = "tests/e2e/runs-and-grants.journey.browser.test.mjs";
const ACTOR = "fixture.keeper";

it("shows a turn's run evidence and the world's runs, revokes an internal grant, and hides both without the grants", async () => {
  await withConsole(
    FILE,
    async ({ native, origin, page, talk }) => {
      const grant = (sql) =>
        native.sql(
          `UPDATE clockgrove.world_memberships SET grants=${sql} WHERE principal_id='principal-runtime'`,
        );
      await grant("grants||ARRAY['runtime:world-inspect','runtime:world-operate']");
      // A member's turn, sent through the protocol as a player client sends it.
      const sessionId = await talk.open(ACTOR);
      const settled = await talk.send(sessionId, "hello");
      expect("refused" in settled, JSON.stringify(settled)).toBe(false);

      await openWorld(page, origin, native.scope);
      await page.getByLabel("Actor", { exact: true }).selectOption(ACTOR);
      const conversations = page.getByRole("region", { name: "Conversations", exact: true });
      const transcript = conversations.getByRole("list", { name: "Transcript" });
      await transcript.getByText(/Scripted fixture reply/u).waitFor();

      // The run drawer shows the turn's recorded run as the database holds it.
      const run = await native.sql(
        `SELECT r.run_id||'|'||r.status||'|'||coalesce(r.outcome_code,'none')||'|'||r.model||'|'||r.input_revision||'|'||
           (SELECT string_agg(kind||' · '||status||coalesce(' · '||model,'')||coalesce(' · '||tool,'')||coalesce(' · '||outcome_code,''), ';' ORDER BY step) FROM clockgrove.run_steps s WHERE s.run_id=r.run_id)||'|'||
           (SELECT count(*) FROM clockgrove.run_steps s WHERE s.run_id=r.run_id AND kind='model_attempt')||'|'||
           (SELECT CASE WHEN count(*) FILTER (WHERE kind='tool_execution')>0 THEN count(*) FILTER (WHERE kind='tool_execution') ELSE count(*) FILTER (WHERE kind='tool_proposal') END FROM clockgrove.run_steps s WHERE s.run_id=r.run_id)||'|'||
           (SELECT CASE WHEN count(cost_microusd)=0 THEN 'unknown' ELSE '$'||to_char(sum(cost_microusd)/1e6,'FM0.000000') END FROM clockgrove.run_steps s WHERE s.run_id=r.run_id)
         FROM clockgrove.agent_runs r WHERE session_id='${sessionId}'`,
      );
      const [runId, status, outcome, model, revision, steps, attempts, tools, cost] =
        run.split("|");
      await transcript.getByRole("button", { name: "Run details", exact: true }).click();
      const drawer = page.getByRole("complementary", { name: "Run drawer", exact: true });
      await drawer.getByText(`Status: ${status}`, { exact: true }).waitFor();
      for (const line of [
        `Outcome: ${outcome}`,
        `Model: ${model}`,
        `World revision: ${revision}`,
        `Model attempts: ${attempts}`,
        `Tool calls: ${tools}`,
        `Cost: ${cost}`,
      ])
        await drawer.getByText(line, { exact: true }).waitFor();
      expect(
        await drawer.getByRole("list", { name: "Steps" }).getByRole("listitem").allTextContents(),
      ).toEqual(steps.split(";"));
      await drawer.getByRole("button", { name: "Close run drawer", exact: true }).click();
      expect(await drawer.count()).toBe(0);

      // The world debugger lists the same run and its recorded journal.
      await page.getByText("World debugger", { exact: true }).click();
      const runs = page.getByRole("region", { name: "Debugger runs", exact: true });
      await runs.getByRole("button", { name: "Load runs", exact: true }).click();
      await runs.getByRole("button", { name: `Inspect run ${runId}`, exact: true }).click();
      await runs.getByText(`Model: ${model}`, { exact: true }).waitFor();
      const journal = page.getByRole("region", { name: "Debugger journal", exact: true });
      await journal.getByRole("button", { name: "Load journal", exact: true }).click();
      const head = await native.sql(
        "SELECT max(partition_sequence)::text FROM clockgrove.events WHERE privacy_class='public_scene'",
      );
      await journal.getByText(new RegExp(`^#${head} `, "u")).waitFor();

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
        await native.sql(
          `SELECT array_to_string(revoked_capabilities, ',') FROM clockgrove.actor_activation_policies WHERE actor_id='${ACTOR}'`,
        ),
      ).toBe("perception.list");

      // Another member's policy: its revocations show, but neither its budget nor a revoke.
      await native.sql(
        `UPDATE clockgrove.actor_activation_policies SET principal_id='principal-elsewhere' WHERE actor_id='${ACTOR}'`,
      );
      await openWorld(page, origin, native.scope);
      await page.getByLabel("Actor", { exact: true }).selectOption(ACTOR);
      await grants.getByText(/^Another member owns this actor's policy/u).waitFor();
      await capabilities.getByText(/ · revoked$/u).waitFor();
      expect(await grants.getByText(/^Model budget:/u).count()).toBe(0);
      expect(await grants.getByRole("button").count()).toBe(0);

      // Without the inspect and operate grants neither the run details nor the grants show.
      await grant(
        "array_remove(array_remove(grants,'runtime:world-inspect'),'runtime:world-operate')",
      );
      let inspected = 0;
      page.on("response", (response) => {
        if (response.url().endsWith("/v1/runtime/activations/inspect")) inspected += 1;
      });
      await openWorld(page, origin, native.scope);
      await page.getByLabel("Actor", { exact: true }).selectOption(ACTOR);
      await transcript.getByText(/Scripted fixture reply/u).waitFor();
      await expect.poll(() => inspected).toBeGreaterThanOrEqual(1);
      expect(await page.getByRole("button", { name: "Run details", exact: true }).count()).toBe(0);
      expect(await grants.count()).toBe(0);
      expect(await page.getByText("World debugger", { exact: true }).count()).toBe(0);
    },
    {
      prepare: `UPDATE clockgrove.world_memberships
          SET grants = ARRAY(SELECT DISTINCT unnest(grants || ARRAY['runtime:world-observe', 'runtime:world-command'])),
              persona_id = 'persona-caretaker',
              privacy_ceiling = '{"version":1,"allowedCategories":["public_scene","conversation","operator_evidence"]}'`,
    },
  );
});
