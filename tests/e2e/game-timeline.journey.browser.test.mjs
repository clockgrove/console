import { PrivateGameClient } from "@clockgrove/client";
import { expect, it } from "vitest";
import { openWorld, withConsole } from "./world.mjs";

const NOTE = { app: "journey", version: "1" };
const MODEL_CALL = {
  feature: "parse",
  requestedModel: "scripted",
  servedModel: "scripted-1",
  inputTokens: 12,
  outputTokens: 2,
  costUsd: 0.000025,
  latencyMs: 15,
  firstTextMs: null,
};

/** The UI contract's text for one journal entry. */
function entryText(entry) {
  const place = entry.place === undefined ? "" : ` in ${entry.place}`;
  switch (entry.kind) {
    case "started":
      return `started${place}`;
    case "action": {
      const operands = Object.entries(entry.action)
        .filter(([key]) => key !== "kind")
        .map(([, value]) => ` ${value}`)
        .join("");
      return `action ${entry.action.kind}${operands}${place}`;
    }
    case "hearing":
      return `hearing ${entry.change}: ${entry.text} (cause ${entry.cause})`;
    case "point":
      return `point ${entry.id ?? "unnamed"} (cause ${entry.cause})`;
    case "undo":
      return `undo of ${entry.action ?? "nothing"}${place}`;
    case "start-over":
      return `start over${place}`;
    default:
      throw new Error(`unknown journal entry kind ${entry.kind}`);
  }
}

/** The UI contract's text for one client call. */
function callText(call) {
  const app = call.app === null ? "no client app" : `${call.app} ${call.version}`;
  const outcome = call.rule === null ? call.outcome : `${call.outcome} (rule ${call.rule})`;
  const answer =
    call.answerBytes === null ? "answer not reported" : `answer ${call.answerBytes} bytes`;
  const time = call.elapsedMs === null ? "time not reported" : `${call.elapsedMs} ms`;
  const command = call.commandId === null ? "" : `command ${call.commandId} · `;
  const position =
    call.journalPosition === null
      ? "no journal position"
      : `journal position ${call.journalPosition}`;
  const words =
    call.words === null
      ? "no words"
      : call.words === "redacted"
        ? `words withheld (${call.wordLength} characters)`
        : `words "${call.words}"`;
  return `Call ${call.sequence} · ${call.tool} · ${app} · ${outcome} · ${answer} · ${time} · ${command}${position} · ${words}`;
}

/**
 * The contract's row order for a complete call list: journal entries no call reaches, then each call,
 * the entries from its journal position to the next positioned call's, and its model calls.
 */
function expectedRows(journal, calls) {
  const rows = [];
  const entry = (position) => ({
    kind: journal[position - 1].kind === "action" ? "command" : "event",
    position,
  });
  const positioned = calls.filter((call) => call.journalPosition !== null);
  const first = positioned[0]?.journalPosition ?? journal.length + 1;
  for (let position = 1; position < first; position += 1) rows.push(entry(position));
  for (const call of calls) {
    rows.push({ kind: "call", position: null });
    if (call.journalPosition !== null) {
      const next =
        positioned.find((later) => later.sequence > call.sequence)?.journalPosition ??
        journal.length + 1;
      for (let position = call.journalPosition; position < next; position += 1)
        rows.push(entry(position));
    }
    rows.push(...call.modelCalls.map(() => ({ kind: "model-call", position: null })));
  }
  return rows;
}

it("shows a private game's client calls, journal and model calls as one timeline", async () => {
  await withConsole(
    async ({ ready, origin, page }) => {
      const owner = ready.owner.credential;
      // The player's client: every request carries the note set before it, and the engine answers
      // with the call's sequence.
      let note;
      let sequence;
      const noted = async (input, init = {}) => {
        const headers = new Headers(init.headers);
        if (note !== undefined)
          headers.set(
            "clockgrove-call",
            Buffer.from(JSON.stringify(note), "utf8").toString("base64url"),
          );
        const response = await fetch(input, { ...init, headers });
        sequence = response.headers.get("clockgrove-call-sequence");
        return response;
      };
      const player = new PrivateGameClient(ready.origin, noted);
      const say = (tool, words) => {
        note = { tool, ...NOTE, words };
      };
      /** A protocol request the SDK does not wrap; anything but 200 fails the journey. */
      const call = async (method, route, token, body) => {
        const response = await noted(new URL(route, ready.origin), {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            ...(body === undefined ? {} : { "content-type": "application/json" }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        expect(response.status, `${method} ${route}`).toBe(200);
        return response.json();
      };

      say("start", "Begin");
      const started = await player.start();
      const { gameId } = started.answer;
      const guest = started.token;
      const game = `/v1/private-games/${encodeURIComponent(gameId)}`;

      say("listen", "Listen closely");
      const began = Date.now();
      const heard = await player.act(gameId, guest, { kind: "listen" });
      expect(heard.refusal).toBeUndefined();
      const listenSequence = Number(sequence);
      note = undefined;
      await call("POST", `${game}/calls/${listenSequence}/complete`, guest, {
        answerBytes: Buffer.byteLength(JSON.stringify(heard), "utf8"),
        elapsedMs: Date.now() - began,
        modelCalls: [MODEL_CALL],
      });

      say("say", "Dance a jig");
      const misunderstood = await call("POST", `${game}/calls`, guest, {});
      expect(misunderstood).toEqual({ sequence: expect.any(Number) });

      say("walk", "Go north");
      const walked = await player.act(gameId, guest, { kind: "move", exit: "north" });
      expect(walked.refusal?.code).toBe("no-exit");
      const moveSequence = Number(sequence);

      say("touch", "Touch the wall");
      expect((await player.act(gameId, guest, { kind: "touch" })).refusal).toBeUndefined();
      note = undefined;

      // The engine's truth, read with the owner's credential (owner reads record no calls).
      const inspector = new PrivateGameClient(ready.origin);
      const { journal } = await inspector.journal(gameId, owner);
      const { calls } = await call("GET", `${game}/calls?after=0&limit=100`, owner);
      expect(calls.map((item) => item.tool)).toEqual(["start", "listen", "say", "walk", "touch"]);
      const listenCall = calls.find((item) => item.sequence === listenSequence);
      const jigCall = calls.find((item) => item.sequence === misunderstood.sequence);
      const moveCall = calls.find((item) => item.sequence === moveSequence);
      expect(jigCall.outcome).toBe("not-understood");
      expect(moveCall).toMatchObject({ outcome: "no-exit", journalPosition: null });
      expect(moveCall.rule).not.toBeNull();
      expect(listenCall.modelCalls).toHaveLength(1);
      const listenPosition = listenCall.journalPosition;
      expect(journal[listenPosition - 1]).toMatchObject({
        kind: "action",
        action: { kind: "listen" },
      });
      // The owner without the conversation ceiling gets the words redacted, with their length kept.
      const redacted = listenCall.words === "redacted";
      const ceiling = redacted ? "an owner without conversation" : "an owner with conversation";
      if (redacted) expect(listenCall.wordLength, ceiling).toBe("Listen closely".length);
      else expect(listenCall.words, ceiling).toBe("Listen closely");

      // The game's timeline in the world debugger.
      await openWorld(page, origin, ready, owner);
      await page.getByText("World debugger", { exact: true }).click();
      const games = page.getByRole("region", { name: "Debugger games", exact: true });
      await games.getByRole("button", { name: "Load games", exact: true }).click();
      await games.getByRole("button", { name: `Open game ${gameId}`, exact: true }).click();
      const timeline = page.getByRole("region", { name: `Game ${gameId} timeline`, exact: true });
      const rows = timeline
        .getByRole("list", { name: "Timeline rows", exact: true })
        .locator(":scope > li");
      const expected = expectedRows(journal, calls);
      await rows.nth(expected.length - 1).waitFor();
      const shown = await rows.evaluateAll((items) =>
        items.map((item) => ({
          kind: item.getAttribute("data-row-kind"),
          position: item.hasAttribute("data-journal-position")
            ? Number(item.getAttribute("data-journal-position"))
            : null,
        })),
      );
      expect(shown).toEqual(expected);
      expect(
        shown
          .filter((row) => row.kind === "command" || row.kind === "event")
          .map((row) => row.position),
      ).toEqual(journal.map((_, index) => index + 1));
      const callRows = rows.and(page.locator('[data-row-kind="call"]'));
      const callTexts = await callRows.allTextContents();
      expect(callTexts.map((text) => Number(/^Call (\d+) · /u.exec(text)?.[1]))).toEqual(
        calls.map((item) => item.sequence),
      );
      for (const [index, item] of calls.entries())
        expect(callTexts[index]).toContain(callText(item));
      const textOf = (item) => callTexts[calls.indexOf(item)];
      expect(textOf(jigCall)).toContain(" · not-understood · ");
      expect(textOf(moveCall)).toContain(` · no-exit (rule ${moveCall.rule}) · `);
      expect(textOf(moveCall)).toContain(" · no journal position · ");
      expect(textOf(listenCall), ceiling).toContain(
        redacted ? "words withheld (14 characters)" : 'words "Listen closely"',
      );
      expect(textOf(moveCall), ceiling).toContain(
        redacted ? "words withheld (8 characters)" : 'words "Go north"',
      );
      const modelRow = rows.and(page.locator('[data-row-kind="model-call"]'));
      expect(await modelRow.textContent()).toContain(
        `Model call ${listenSequence}.1 · parse · scripted-1 · 12 in / 2 out tokens · cost $0.000025 · 15 ms`,
      );

      // Why, from the listen command's row.
      const why = await inspector.whyEvent(gameId, owner, listenPosition);
      const listenRow = rows.and(page.locator(`[data-journal-position="${listenPosition}"]`));
      expect(await listenRow.getAttribute("data-row-kind")).toBe("command");
      expect(await listenRow.textContent()).toContain(
        `Command ${listenPosition} · ${entryText(journal[listenPosition - 1])}`,
      );
      await listenRow
        .getByRole("button", { name: `Why position ${listenPosition}`, exact: true })
        .click();
      await listenRow
        .getByText(
          `Why position ${listenPosition}: ${entryText(why.event)}; ${
            why.cause === undefined ? "no recorded cause" : `caused by ${entryText(why.cause)}`
          }`,
          { exact: true },
        )
        .waitFor();

      // The model call's detail, from its own row.
      await modelRow
        .getByRole("button", { name: `Model call ${listenSequence}.1 details`, exact: true })
        .click();
      const drawer = page.getByRole("complementary", { name: "Model call drawer", exact: true });
      for (const line of [
        `Model call ${listenSequence}.1`,
        "Feature: parse",
        "Requested model: scripted",
        "Served model: scripted-1",
        "Tokens: 12 in / 2 out",
        "Cost: $0.000025",
        "Latency: 15 ms",
        "First text: not reported",
        `Client call: ${listenSequence} (listen, trace ${listenCall.traceId})`,
        redacted
          ? "Prompt: withheld (your ceiling lacks conversation)"
          : "Prompt: not recorded (a private game's client sends no prompts)",
      ])
        await drawer.getByText(line, { exact: true }).waitFor();
      await drawer.getByRole("button", { name: "Close model call drawer", exact: true }).click();
      await drawer.waitFor({ state: "detached" });
    },
    { privateGames: true },
  );
});
