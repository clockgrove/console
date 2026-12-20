import { expect, it } from "vitest";
import { costText, openWorld, withConsole } from "./world.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;
/** One scripted client model call; the journey's turn records three of them. */
const MODEL_CALL = {
  requestedModel: "scripted",
  servedModel: "scripted",
  inputTokens: 12,
  outputTokens: 2,
  latencyMs: 15,
  firstTextMs: null,
  // What the model was shown; the engine keeps it with each private-game model call.
  input: { privacyClass: "private_cognition", text: "The keeper weighs the turn." },
};

it("shows the same model cost total for a private game, its day and its world in the debugger", async () => {
  await withConsole(
    async ({ ready, origin, page }) => {
      const owner = ready.owner.credential;
      /** A protocol response; anything but 200 fails the journey. */
      const call = async (method, route, token, body) => {
        const response = await fetch(new URL(route, ready.origin), {
          method,
          headers: {
            ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
            ...(body === undefined ? {} : { "content-type": "application/json" }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        expect(response.status, `${method} ${route}`).toBe(200);
        return response;
      };

      // A guest plays one turn of a private game, and its client records three model calls for it.
      const started = await (await call("POST", "/v1/private-games")).json();
      const { gameId } = started.answer;
      const guest = started.token;
      const game = `/v1/private-games/${encodeURIComponent(gameId)}`;
      const acted = await call("POST", `${game}/act`, guest, { kind: "listen" });
      const sequence = acted.headers.get("clockgrove-call-sequence");
      expect(sequence).toMatch(/^\d+$/u);
      await call("POST", `${game}/calls/${sequence}/complete`, guest, {
        answerBytes: 28,
        elapsedMs: 21,
        modelCalls: [
          { ...MODEL_CALL, feature: "parse", costUsd: 0.000025 },
          { ...MODEL_CALL, feature: "reply", costUsd: 0.000017 },
          { ...MODEL_CALL, feature: "hint", costUsd: null },
        ],
      });

      // The engine's reads of the game, its day and its world, under the owner's credential.
      const midnight = Math.floor(Date.now() / DAY_MS) * DAY_MS;
      const day = (ms) => new Date(ms).toISOString().slice(0, 10);
      const today = day(midnight);
      const query = async (groupBy, fromMs) =>
        (
          await call("POST", "/v1/runtime/model-costs/query", owner, {
            version: 1,
            ...ready.scope,
            fromMs,
            toMs: midnight + DAY_MS,
            groupBy,
          })
        ).json();
      const gameCosts = await (await call("GET", `${game}/costs`, owner)).json();
      const worldCosts = await query("world", 0);
      const { days } = await query("day", midnight - 6 * DAY_MS);
      const todayCosts = days.find((entry) => entry.day === today);
      expect(gameCosts.total).toMatchObject({
        knownCostMicrousd: 42,
        calls: 3,
        unknownCalls: 1,
        lowerBound: true,
      });
      // The fresh world makes no other model calls: the game, its day and its world agree.
      for (const costs of [gameCosts, todayCosts, worldCosts])
        expect(costText(costs.total)).toBe("at least $0.000042 (1 call of unknown cost)");

      // The world debugger's costs, with the game added.
      await openWorld(page, origin, ready, owner);
      await page.getByText("World debugger", { exact: true }).click();
      const panel = page.getByRole("region", { name: "Debugger costs", exact: true });
      await panel.getByLabel("Game ID", { exact: true }).fill(gameId);
      await panel.getByRole("button", { name: "Add game", exact: true }).click();
      await panel.getByRole("button", { name: "Load costs", exact: true }).click();
      for (const [label, costs] of [
        ["World", worldCosts],
        ["Today", todayCosts],
        [`Game ${gameId}`, gameCosts],
      ]) {
        const region = page.getByRole("region", { name: `${label} cost`, exact: true });
        await region.getByText(`${label}: ${costText(costs.total)}`, { exact: true }).waitFor();
        expect(
          await region
            .getByRole("list", { name: `${label} cost by inhabitant`, exact: true })
            .getByRole("listitem")
            .allTextContents(),
        ).toEqual(
          costs.byActor.map((item) => `${item.actorId ?? "no inhabitant"}: ${costText(item)}`),
        );
        expect(
          await region
            .getByRole("list", { name: `${label} cost by feature`, exact: true })
            .getByRole("listitem")
            .allTextContents(),
        ).toEqual(costs.byFeature.map((item) => `${item.feature}: ${costText(item)}`));
      }
      const gameFeatures = await page
        .getByRole("list", { name: `Game ${gameId} cost by feature`, exact: true })
        .getByRole("listitem")
        .allTextContents();
      expect(gameFeatures).toContain("hint: unknown");
      expect(gameFeatures).toContain("parse: $0.000025");

      // The six previous UTC days, each with its total or none.
      for (let back = 1; back <= 6; back += 1) {
        const date = day(midnight - back * DAY_MS);
        const entry = days.find((item) => item.day === date);
        await page
          .getByRole("region", { name: `Day ${date} cost`, exact: true })
          .getByText(`Day ${date}: ${entry ? costText(entry.total) : "no model calls"}`, {
            exact: true,
          })
          .waitFor();
      }
      expect(
        await page.getByRole("region", { name: /^Day \d{4}-\d{2}-\d{2} cost$/u }).count(),
      ).toBe(6);
    },
    { privateGames: true },
  );
});
