import { PrivateGameClient, playPrivateGameTurn } from "@clockgrove/client";
import { expect, it } from "vitest";
import { openWorld, withConsole } from "./world.mjs";

const NOTE = { app: "journey", version: "1" };
/** What the scripted model reports for each call. */
const USAGE = {
  servedModel: "scripted-1",
  inputTokens: 12,
  outputTokens: 2,
  costUsd: 0.000025,
  latencyMs: 15,
  firstTextMs: null,
};
const DECISION = { question: "What does the player do?", options: ["listen", "touch"] };
const REFLECTION = "The keeper weighs what the player heard.";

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

/** The UI contract's prompt line for the engine's answer to one model call's prompt read. */
function promptText({ runs: [run] }) {
  return run.prompt.text === null
    ? `Prompt (${run.prompt.privacyClass}): withheld, your ceiling lacks ${run.withheldReason}`
    : `Prompt (${run.prompt.privacyClass}): ${run.prompt.text}`;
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
      // The player's client: each request carries its client-call note through the SDK.
      const player = new PrivateGameClient(ready.origin);
      const say = (tool, words) => ({ call: { tool, ...NOTE, words } });

      const started = await player.start(undefined, say("start", "Begin"));
      const { gameId } = started.answer;
      const guest = started.token;

      // A turn with two model calls: a decision the player's words lead to, and a reflection on
      // what the game answered, kept as private cognition. The helper records what each was shown.
      const turn = await playPrivateGameTurn({
        origin: ready.origin,
        gameId,
        token: guest,
        note: { tool: "listen", ...NOTE, words: "Listen closely" },
        async decide(model) {
          const kind = await model({
            feature: "decision",
            requestedModel: "scripted",
            privacyClass: "conversation",
            request: DECISION,
            execute: async () => ({ ...USAGE, value: "listen" }),
          });
          return { kind };
        },
        answer: (_answer, model) =>
          model({
            feature: "reflect",
            requestedModel: "scripted",
            privacyClass: "private_cognition",
            request: REFLECTION,
            execute: async (text) => ({ ...USAGE, value: text }),
          }),
      });
      expect(turn.answer.refusal).toBeUndefined();

      const misunderstood = await player.recordCall(gameId, guest, {
        tool: "say",
        ...NOTE,
        words: "Dance a jig",
      });
      expect(misunderstood).toEqual({ sequence: expect.any(Number) });

      const walked = await player.act(
        gameId,
        guest,
        { kind: "move", exit: "north" },
        say("walk", "Go north"),
      );
      expect(walked.refusal?.code).toBe("no-exit");
      const moveSequence = walked.callSequence;
      expect(moveSequence).toEqual(expect.any(Number));

      const touched = await player.act(
        gameId,
        guest,
        { kind: "touch" },
        say("touch", "Touch the wall"),
      );
      expect(touched.refusal).toBeUndefined();

      // The engine's truth, read with the owner's credential (owner reads record no calls).
      const inspector = new PrivateGameClient(ready.origin);
      const { journal } = await inspector.journal(gameId, owner);
      const { calls } = await inspector.calls(gameId, owner, { after: 0, limit: 100 });
      expect(calls.map((item) => item.tool)).toEqual(["start", "listen", "say", "walk", "touch"]);
      const listenCall = calls.find((item) => item.tool === "listen");
      const listenSequence = listenCall.sequence;
      const jigCall = calls.find((item) => item.sequence === misunderstood.sequence);
      const moveCall = calls.find((item) => item.sequence === moveSequence);
      expect(jigCall.outcome).toBe("not-understood");
      expect(moveCall).toMatchObject({ outcome: "no-exit", journalPosition: null });
      expect(moveCall.rule).not.toBeNull();
      expect(listenCall.modelCalls.map((model) => [model.callId, model.feature])).toEqual([
        [`${listenSequence}.1`, "decision"],
        [`${listenSequence}.2`, "reflect"],
      ]);
      // What each model call was shown, as the engine answers the owner.
      const prompts = await Promise.all(
        listenCall.modelCalls.map((model) =>
          inspector.inspectPrompt(ready.scope, gameId, model.callId, owner),
        ),
      );
      const [decisionPrompt] = prompts;
      expect(decisionPrompt.runs[0].prompt.privacyClass).toBe("conversation");
      expect(prompts[1].runs[0].prompt.privacyClass).toBe("private_cognition");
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
      const modelRows = rows.and(page.locator('[data-row-kind="model-call"]'));
      expect(await modelRows.allTextContents()).toEqual(
        listenCall.modelCalls.map((model) =>
          expect.stringContaining(
            `Model call ${model.callId} · ${model.feature} · scripted-1 · 12 in / 2 out tokens · cost $0.000025 · 15 ms`,
          ),
        ),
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

      // Each model call's detail, from its own row: the decision's request in the drawer, and the
      // reflection shown or marked withheld as the engine answers under the owner's ceiling.
      const drawer = page.getByRole("complementary", { name: "Model call drawer", exact: true });
      const decisionText = promptText(decisionPrompt);
      if (decisionPrompt.runs[0].prompt.text !== null)
        expect(decisionText).toBe(`Prompt (conversation): ${JSON.stringify(DECISION)}`);
      await modelRows
        .nth(0)
        .getByRole("button", { name: `Model call ${listenSequence}.1 details`, exact: true })
        .click();
      for (const line of [
        `Model call ${listenSequence}.1`,
        "Feature: decision",
        "Requested model: scripted",
        "Served model: scripted-1",
        "Tokens: 12 in / 2 out",
        "Cost: $0.000025",
        "Latency: 15 ms",
        "First text: not reported",
        `Client call: ${listenSequence} (listen, trace ${listenCall.traceId})`,
        `Run: ${decisionPrompt.runs[0].runId}`,
        decisionText,
      ])
        await drawer.getByText(line, { exact: true }).waitFor();
      if (redacted) expect(decisionPrompt.runs[0].withheldReason, ceiling).toBe("conversation");
      await modelRows
        .nth(1)
        .getByRole("button", { name: `Model call ${listenSequence}.2 details`, exact: true })
        .click();
      await drawer.getByText(`Model call ${listenSequence}.2`, { exact: true }).waitFor();
      await drawer.getByText(promptText(prompts[1]), { exact: true }).waitFor();
      await drawer.getByRole("button", { name: "Close model call drawer", exact: true }).click();
      await drawer.waitFor({ state: "detached" });
    },
    { privateGames: true },
  );
});
