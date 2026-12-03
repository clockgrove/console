import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { axeViolations, CREDENTIAL, withConsole } from "./world.mjs";

const FILE = "tests/e2e/mcp-access.journey.browser.test.mjs";
/** The runtime's configured origin in the engine's harness, where an MCP client registers. */
const AUTH_ORIGIN = "https://auth.example.test";
const CLIENT_CALLBACK = "https://browser-client.test/callback";

it("issues and revokes a member MCP token and grants and revokes an MCP client's consent", async () => {
  await withConsole(
    FILE,
    async ({ native, origin, page }) => {
      const count = (table) => native.sql(`SELECT count(*) FROM clockgrove_auth.${table}`);
      const showTokens = async () => {
        await page.goto(`${origin}/mcp/tokens`);
        await page.getByLabel("Member session credential", { exact: true }).fill(CREDENTIAL);
        await page.getByRole("button", { name: "Show my tokens", exact: true }).click();
      };

      // A member token is shown once, stored only as a hash, and revoked from the same page.
      await showTokens();
      await page.getByLabel("Token name", { exact: true }).fill("Browser MCP client");
      await page.getByRole("button", { name: "Create token", exact: true }).click();
      const issued = page.getByLabel("New API token", { exact: true });
      await issued.waitFor();
      const token = await issued.textContent();
      expect(token.startsWith("cg_member_")).toBe(true);
      expect(await count("apikey")).toBe("1");
      expect(await native.sql("SELECT key FROM clockgrove_auth.apikey")).not.toBe(token);
      expect(
        await page.evaluate(() => JSON.stringify([localStorage, sessionStorage])),
      ).not.toContain(token);
      expect(await axeViolations(page, "Member API tokens")).toEqual([]);
      await page.getByRole("button", { name: "Hide token", exact: true }).click();
      expect(await issued.count()).toBe(0);
      await page.getByRole("button", { name: "Revoke Browser MCP client", exact: true }).click();
      await expect.poll(() => count("apikey")).toBe("0");
      expect(await page.locator("body").textContent()).not.toContain(token);

      // An MCP client's authorization sends the member to the console's sign-in and consent pages.
      const registered = await native.fetch(
        new Request(`${AUTH_ORIGIN}/api/auth/oauth2/register`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            client_name: "Browser OAuth client",
            redirect_uris: [CLIENT_CALLBACK],
          }),
        }),
      );
      expect(registered.status).toBe(201);
      const { client_id: clientId } = await registered.json();
      const verifier = "browser-fixture-verifier-abcdefghijklmnopqrstuvwxyz0123456789";
      const authorization = new URLSearchParams({
        client_id: clientId,
        redirect_uri: CLIENT_CALLBACK,
        response_type: "code",
        scope: "clockgrove:mcp",
        state: "browser-state",
        resource: `${AUTH_ORIGIN}/mcp`,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
      });
      const login = await native.fetch(
        new Request(`${AUTH_ORIGIN}/api/auth/oauth2/authorize?${authorization}`, {
          headers: { accept: "application/json" },
        }),
      );
      expect(login.status).toBe(200);
      const signIn = new URL((await login.json()).url, AUTH_ORIGIN);
      expect(signIn.pathname).toBe("/sign-in");
      await page.goto(`${origin}${signIn.pathname}${signIn.search}`);
      await page.getByLabel("Member session credential", { exact: true }).fill(CREDENTIAL);
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await page.getByRole("heading", { name: "Allow an MCP client", exact: true }).waitFor();
      expect(await page.getByRole("region", { name: "MCP consent" }).textContent()).toContain(
        clientId,
      );
      await page.route(`${CLIENT_CALLBACK}**`, (route) =>
        route.fulfill({ contentType: "text/html", body: "Consent callback received" }),
      );
      await page.getByRole("button", { name: "Allow", exact: true }).click();
      await page.waitForURL(`${CLIENT_CALLBACK}**`);
      expect(new URL(page.url()).searchParams.get("state")).toBe("browser-state");
      expect(new URL(page.url()).searchParams.has("code")).toBe(true);
      expect(await count('"oauthConsent"')).toBe("1");

      // The member revokes the client's access from the tokens page.
      await showTokens();
      await page.getByRole("button", { name: "Revoke client access", exact: true }).click();
      await expect.poll(() => count('"oauthConsent"')).toBe("0");
      expect(await page.getByRole("alert").count()).toBe(0);
    },
    { mcp: true },
  );
});
