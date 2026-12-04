import { expect, it } from "vitest";
import { axeViolations, openWorld, withConsole } from "./world.mjs";

const ACTOR = "fixture.keeper";
/** A second actor of the fixture world, whose policy the player owns. */
const COMPANION = "fixture.companion";
const CAPABILITY = "perception.list";
/** A pattern matching exactly `text`. */
const exactly = (text) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}$`, "u");

it("lists the grants scenario's internal grant, revokes it from the keyboard, and keeps another member's policy read-only", async () => {
  await withConsole(
    async ({ ready, world, origin, page, talk }) => {
      const owner = ready.owner.credential;
      /** The keeper's grant as `/v1/runtime/activations/inspect` answers it to the owner. */
      const inspected = async () => {
        const answer = await world.interact(
          { credential: async () => owner, scope: ready.scope },
          "/v1/runtime/activations/inspect",
          { actorId: ACTOR },
          true,
        );
        expect(answer.status, `inspect: ${answer.refused}`).toBe(200);
        return {
          grant: answer.body.grants.find((grant) => grant.capability === CAPABILITY),
          revoked: answer.body.policy.revokedCapabilities,
        };
      };
      const before = await inspected();
      expect(before.grant?.revoked).toBe(false);
      const { capability, effect, callsPerTurn, commandTypes } = before.grant;
      const line = [
        capability,
        effect,
        `${callsPerTurn} ${callsPerTurn === 1 ? "call" : "calls"} per turn`,
        ...(commandTypes ? [commandTypes.join(", ")] : []),
      ].join(" · ");

      await openWorld(page, origin, ready, owner);
      await page.getByLabel("Actor", { exact: true }).selectOption(ACTOR);
      const grants = page.getByRole("region", { name: "Internal grants", exact: true });
      const capabilities = grants.getByRole("list", { name: "Internal capabilities" });
      const item = capabilities.getByRole("listitem").filter({ hasText: capability });
      await item.getByRole("button", { name: `Revoke ${capability}`, exact: true }).waitFor();
      expect(await item.textContent()).toBe(`${line}Revoke ${capability}`);
      await grants.getByText(/^Model budget: \d+ of \d+ used/u).waitFor();
      expect(await axeViolations(page, "Internal grants")).toEqual([]);

      // Revoked from the keyboard: the console shows it revoked, as inspect then answers it.
      await grants.getByRole("button", { name: `Revoke ${capability}`, exact: true }).focus();
      await page.keyboard.press("Enter");
      await capabilities
        .getByRole("listitem")
        .filter({ hasText: exactly(`${line} · revoked`) })
        .waitFor();
      expect(await item.getByRole("button").count()).toBe(0);
      const after = await inspected();
      expect([after.grant.revoked, after.revoked]).toEqual([true, [capability]]);

      // Another member's policy: the player configures a second actor first, on its own conversation
      // (a configuration needs only the command grant), so the policy is the player's. The owner then
      // sees its revocations, but neither its budget nor a revoke.
      const player = ready.player.credential;
      const companionSession = await talk(player).open(COMPANION);
      const configured = await world.interact(
        { credential: async () => player, scope: ready.scope },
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
          policy: { allowModel: false, modelBudget: 0, revokedCapabilities: [CAPABILITY] },
        },
        true,
      );
      expect(configured.status, `configure: ${configured.refused}`).toBe(200);
      await openWorld(page, origin, ready, owner);
      await page.getByLabel("Actor", { exact: true }).selectOption(COMPANION);
      await grants.getByText(/^Another member owns this actor's policy/u).waitFor();
      await capabilities
        .getByRole("listitem")
        .filter({ hasText: exactly(`${line} · revoked`) })
        .waitFor();
      expect(await grants.getByText(/^Model budget:/u).count()).toBe(0);
      expect(await grants.getByRole("button").count()).toBe(0);
    },
    { scenario: "grants" },
  );
});
