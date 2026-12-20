import {
  decodePrivateGameJournal,
  type PrivateGameCall,
  type PrivateGameModelCallRecord,
} from "@clockgrove/client";
import { expect, it } from "vitest";
import { callText, timelineRows } from "../src/tools/game-timeline.js";

const { journal } = decodePrivateGameJournal({
  journal: [
    { kind: "started", gameId: "g", guestId: "u", place: "hall" },
    { kind: "action", action: { kind: "move", exit: "north" }, place: "yard" },
    { kind: "action", action: { kind: "listen" } },
    { kind: "hearing", cause: 3, text: "a bell", change: "sound-returned" },
    { kind: "point", cause: 3, id: "bell" },
    { kind: "action", action: { kind: "touch" } },
  ],
  refusals: [],
});

const model: PrivateGameModelCallRecord = {
  feature: "words",
  requestedModel: "m",
  servedModel: "m",
  inputTokens: 10,
  outputTokens: 2,
  costUsd: 0.000042,
  latencyMs: 300,
  firstTextMs: null,
  callId: "2.1",
};
const call = (
  sequence: number,
  outcome: string,
  journalPosition: number | null,
  modelCalls: readonly PrivateGameModelCallRecord[] = [],
): PrivateGameCall => ({
  sequence,
  tool: "act",
  app: null,
  version: null,
  words: null,
  wordLength: null,
  outcome,
  rule: null,
  commandId: journalPosition === null ? null : String(journalPosition),
  journalPosition,
  points: [],
  traceId: "t",
  answerBytes: 100,
  elapsedMs: 5,
  modelCalls,
});

// Engine order: a refusal (no position), the move with its model call, a not-understood call,
// then the listen whose hearing and point follow, then the touch.
const calls = [
  call(4, "accepted", 6),
  call(1, "refused", null),
  call(3, "accepted", 3),
  call(2, "accepted", 2, [model]),
  call(5, "not-understood", null),
];
const shape = (rows: ReturnType<typeof timelineRows>) =>
  rows.map((row) =>
    row.kind === "call"
      ? `call ${row.call.sequence}`
      : row.kind === "model-call"
        ? `model ${row.call.sequence}.${row.index}`
        : `${row.kind} ${row.position}`,
  );

it("lays out one game's calls with their journal entries and model calls in journal order", () => {
  const rows = timelineRows(journal, calls, true);
  expect(shape(rows)).toEqual([
    "event 1",
    "call 1",
    "call 2",
    "command 2",
    "model 2.1",
    "call 3",
    "command 3",
    "event 4",
    "event 5",
    "call 4",
    "command 6",
    "call 5",
  ]);
});

it("gives the last positioned call only its entry and its consequences when the calls were cut", () => {
  const rows = timelineRows(journal, calls.slice(1, 4), false);
  expect(shape(rows)).toEqual([
    "event 1",
    "call 1",
    "call 2",
    "command 2",
    "model 2.1",
    "call 3",
    "command 3",
    "event 4",
    "event 5",
  ]);
});

it("shows the player's words only when the ceiling allows, otherwise their length", () => {
  const base = call(7, "accepted", 2);
  expect(callText({ ...base, words: "go north", wordLength: 8 })).toBe(
    'Call 7 · act · no client app · accepted · answer 100 bytes · 5 ms · command 2 · journal position 2 · words "go north"',
  );
  expect(callText({ ...base, words: "redacted", wordLength: 8 })).toMatch(
    / · words withheld \(8 characters\)$/,
  );
  expect(callText(base)).toMatch(/ · no words$/);
});
