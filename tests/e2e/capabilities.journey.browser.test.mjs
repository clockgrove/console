import { expect, it } from "vitest";
import { openWorld, signIn, withConsole, worldPath } from "./world.mjs";

/** The inhabitant the reviewed tool is bound to. */
const ACTOR = "fixture.keeper";

it("connects the world's fixture MCP servers, reviews their tools, binds one to an inhabitant and revokes it, with no credential in the page", async () => {
  await withConsole(async ({ ready, origin, page }) => {
    const owner = ready.owner.credential;
    const { mcp } = ready;
    // Every URL the page requests and every line it logs, checked for credentials at the end.
    const urls = [];
    const logs = [];
    page.on("request", (request) => urls.push(request.url()));
    page.on("console", (message) => logs.push(message.text()));
    page.on("pageerror", (error) => logs.push(String(error)));

    await openWorld(page, origin, ready, owner);
    await page.getByRole("button", { name: "Capabilities", exact: true }).click();
    const screen = page.getByRole("region", { name: "Capabilities", exact: true });
    const installation = (url) =>
      screen
        .getByRole("article")
        .filter({ has: page.getByRole("heading", { name: url, exact: true }) });
    const connected = async (url) => {
      await screen
        .getByText("Connected. Discovered candidates are disabled until reviewed.", { exact: true })
        .waitFor();
      await installation(url)
        .getByText(/Status: active$/u)
        .waitFor();
    };

    // Anonymous, then a static token: the server credential field is a password and is emptied.
    await screen.getByLabel("Server URL").fill(mcp.anonymous);
    await screen.getByLabel("Authentication").selectOption("anonymous");
    await screen.getByRole("button", { name: "Connect server", exact: true }).click();
    await connected(mcp.anonymous);
    await screen.getByLabel("Server URL").fill(mcp.static.url);
    await screen.getByLabel("Authentication").selectOption("static");
    const token = screen.getByLabel("Server credential");
    expect(await token.getAttribute("type")).toBe("password");
    await token.fill(mcp.static.token);
    await screen.getByRole("button", { name: "Connect server", exact: true }).click();
    await connected(mcp.static.url);
    // Compared as a boolean, so a failure never prints the token.
    expect((await token.inputValue()) === "").toBe(true);

    // OAuth: the console sends the owner to the issuer's authorization URL, which no browser can
    // open (`.test`). Standing in for the issuer, the journey sends the browser back to the console
    // with that URL's state, the fixture issuer as `iss` and a code, as an issuer's redirect does;
    // the console finishes the installation once the owner signs in again.
    const issuer = new URL(mcp.oauth.issuer);
    await page.route(
      (url) => url.origin === issuer.origin,
      (route) => {
        const back = new URL(worldPath(ready), origin);
        back.searchParams.set("state", new URL(route.request().url()).searchParams.get("state"));
        back.searchParams.set("iss", mcp.oauth.issuer);
        back.searchParams.set("code", "fixture-authorization-code");
        return route.fulfill({ status: 302, headers: { location: back.href } });
      },
    );
    await screen.getByLabel("Server URL").fill(mcp.oauth.url);
    await screen.getByLabel("Authentication").selectOption("oauth");
    await screen.getByRole("button", { name: "Connect with OAuth", exact: true }).click();
    await page.waitForURL((url) => url.origin === origin && url.searchParams.has("state"));
    await signIn(page, owner);
    await page.getByRole("button", { name: "Capabilities", exact: true }).click();
    await installation(mcp.oauth.url)
      .getByText(/Status: active$/u)
      .waitFor();
    // The callback's parameters leave the address once the console has used them.
    expect(new URL(page.url()).search === "").toBe(true);

    // Each server's tools start disabled; the owner reviews each as a read and enables it.
    for (const url of [mcp.anonymous, mcp.static.url, mcp.oauth.url]) {
      const candidates = installation(url).getByRole("region", { name: /^Candidate /u });
      expect(await candidates.count()).toBeGreaterThan(0);
      for (const candidate of await candidates.all()) {
        await candidate.getByText(/^Kind: tool\. Class: external-write\. Disabled$/u).waitFor();
        await candidate.getByLabel("Effect class").selectOption("read");
        await candidate
          .getByRole("button", { name: "Review and enable tool", exact: true })
          .click();
        await candidate.getByText(/^Kind: tool\. Class: read\. Enabled$/u).waitFor();
      }
    }

    // The static server's tool is bound to an inhabitant, then that binding is revoked.
    const bound = installation(mcp.static.url);
    const tool = bound.getByRole("region", { name: /^Candidate /u }).first();
    await tool.getByLabel("Actor ID").fill(ACTOR);
    await tool.getByRole("button", { name: "Bind actor", exact: true }).click();
    const binding = bound.getByRole("region", { name: /^Binding /u });
    await binding.getByText(/: actor fixture\.keeper\. Binding enabled$/u).waitFor();
    await binding.getByRole("button", { name: "Revoke binding", exact: true }).click();
    await binding.getByText(/: actor fixture\.keeper\. Binding disabled$/u).waitFor();

    // The runtime holds what the screens show: three active installations, each tool reviewed and
    // enabled as a read, and the one binding to the keeper disabled.
    const response = await fetch(new URL("/v1/runtime/mcp/list", ready.origin), {
      method: "POST",
      headers: { authorization: `Bearer ${owner}`, "content-type": "application/json" },
      body: JSON.stringify({ ...ready.scope, commandId: crypto.randomUUID() }),
    });
    expect(response.status).toBe(200);
    const { installations } = await response.json();
    expect(
      installations
        .map((entry) => ({
          url: entry.url,
          status: entry.status,
          reviews: Object.values(entry.reviews).map((review) => [
            review.effectClass,
            review.enabled,
          ]),
          bindings: entry.bindings.map((entry) => [entry.scopeType, entry.scopeId, entry.enabled]),
        }))
        .sort((a, b) => a.url.localeCompare(b.url)),
    ).toEqual(
      [
        { url: mcp.anonymous, bindings: [] },
        { url: mcp.static.url, bindings: [["actor", ACTOR, false]] },
        { url: mcp.oauth.url, bindings: [] },
      ]
        .map((entry) => ({ ...entry, status: "active", reviews: [["read", true]] }))
        .sort((a, b) => a.url.localeCompare(b.url)),
    );

    // No credential reaches the page, its storage, the URLs it requested or its console. Only
    // whether each appears is compared, so a failure never prints one.
    const html = await page.content();
    const storage = await page.evaluate(() =>
      JSON.stringify([{ ...sessionStorage }, { ...localStorage }]),
    );
    const seen = [html, storage, ...urls, ...logs].join("\n");
    expect(
      [owner, ready.player.credential, mcp.static.token].map((secret) => seen.includes(secret)),
    ).toEqual([false, false, false]);
  });
});
