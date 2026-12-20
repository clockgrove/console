// The third party's path: the published `clockgrove` toolchain, installed from npm at the pinned version in
// an empty directory with no engine checkout (tests/toolchain.setup.mjs), runs a local world from a
// pack outside this repository with the console's origin allowed. The console, served with no world
// of its own, signs in with the typed world origin and the printed owner credential, keeps both in
// memory only, and shows the timeline of a private game played through @clockgrove/client.
import { PrivateGameClient } from "@clockgrove/client";
import { expect, inject, it } from "vitest";
import { signIn, withConsole, worldPath } from "./world.mjs";

const NOTE = { app: "journey", version: "1" };

it("signs in to a world started from the installed toolchain and shows a private game's timeline, keeping the credential in memory", async () => {
  await withConsole(
    async ({ ready, origin, page }) => {
      const owner = ready.owner.credential;
      // Every URL the page requests and every line it logs, checked for credentials at the end.
      const urls = [];
      const logs = [];
      page.on("request", (request) => urls.push(request.url()));
      page.on("console", (message) => logs.push(message.text()));
      page.on("pageerror", (error) => logs.push(String(error)));

      // A player's client plays a short private game through the SDK.
      const player = new PrivateGameClient(ready.origin);
      const started = await player.start(undefined, {
        call: { tool: "start", ...NOTE, words: "Begin" },
      });
      const { gameId } = started.answer;
      await player.act(
        gameId,
        started.token,
        { kind: "touch" },
        { call: { tool: "touch", ...NOTE, words: "Touch the wall" } },
      );
      const inspector = new PrivateGameClient(ready.origin);
      const { journal } = await inspector.journal(gameId, owner);
      const { calls } = await inspector.calls(gameId, owner, { after: 0, limit: 100 });
      expect(journal.length).toBeGreaterThan(0);
      expect(calls.map((call) => call.tool)).toEqual(["start", "touch"]);

      // The console knows no world until the owner names one.
      await page.goto(`${origin}${worldPath(ready)}`);
      expect(await page.getByLabel("World origin", { exact: true }).inputValue()).toBe("");
      await signIn(page, owner, ready.origin);

      await page.getByText("World debugger", { exact: true }).click();
      const games = page.getByRole("region", { name: "Debugger games", exact: true });
      await games.getByRole("button", { name: "Load games", exact: true }).click();
      await games.getByRole("button", { name: `Open game ${gameId}`, exact: true }).click();
      const timeline = page.getByRole("region", { name: `Game ${gameId} timeline`, exact: true });
      const rows = timeline
        .getByRole("list", { name: "Timeline rows", exact: true })
        .locator(":scope > li");
      await rows.and(page.locator(`[data-journal-position="${journal.length}"]`)).waitFor();
      const shown = await rows.evaluateAll((items) =>
        items.map((item) => ({
          kind: item.getAttribute("data-row-kind"),
          position: item.hasAttribute("data-journal-position")
            ? Number(item.getAttribute("data-journal-position"))
            : null,
        })),
      );
      expect(
        shown
          .filter((row) => row.kind === "command" || row.kind === "event")
          .map((row) => row.position),
      ).toEqual(journal.map((_, index) => index + 1));
      expect(shown.filter((row) => row.kind === "call")).toHaveLength(calls.length);

      // No credential reaches the page, its storage, its cookies, its address, the URLs it
      // requested or its console. Only whether each appears is compared, so a failure never prints
      // one.
      const secrets = [owner, ready.player.credential];
      const exposed = async () => {
        const html = await page.content();
        const storage = await page.evaluate(() =>
          JSON.stringify([{ ...sessionStorage }, { ...localStorage }, document.cookie]),
        );
        const cookies = JSON.stringify(await page.context().cookies());
        const seen = [html, storage, cookies, page.url(), ...urls, ...logs].join("\n");
        return secrets.map((secret) => seen.includes(secret));
      };
      expect(await exposed()).toEqual([false, false]);

      // Memory only: a reload forgets the sign-in, its world origin and its credential.
      await page.reload();
      const token = page.getByLabel("Token", { exact: true });
      await token.waitFor();
      expect((await token.inputValue()) === "").toBe(true);
      expect(await page.getByLabel("World origin", { exact: true }).inputValue()).toBe("");
      await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
      expect(await exposed()).toEqual([false, false]);
    },
    { toolchain: inject("toolchain") },
  );
});
