import type {
  PrivateGameCall,
  PrivateGameEventWhy,
  PrivateGameJournal,
  PrivateGameList,
  PrivateGameModelCallRecord,
  PrivateGamePrompt,
} from "@clockgrove/client";
import { useEffect, useState } from "react";
import type { ConsoleSession } from "../session.js";
import { Drawer } from "./run-drawer.js";

type Refused = { readonly refused: string };
type JournalEntry = PrivateGameJournal["journal"][number];
type GameSummary = PrivateGameList["games"][number];

/** At most 20 pages of 100 client calls per opened game, like the debugger's decision bound. */
const CALL_PAGES = 20;
const CALL_PAGE = 100;

export type TimelineRow =
  | { readonly kind: "call"; readonly call: PrivateGameCall }
  | {
      readonly kind: "command" | "event";
      readonly position: number;
      readonly entry: JournalEntry;
    }
  | {
      readonly kind: "model-call";
      readonly call: PrivateGameCall;
      readonly index: number;
      readonly modelCall: PrivateGameModelCallRecord;
    };

/** A micro-USD total as dollars, a lower bound when some calls have no known cost. */
function gameCost(cost: GameSummary["cost"]): string {
  const known = BigInt(cost.knownCostMicrousd);
  const unknown = BigInt(cost.unknownCalls);
  if (known === 0n && unknown > 0n) return "unknown";
  const digits = known.toString().padStart(7, "0");
  const dollars = `$${digits.slice(0, -6)}.${digits.slice(-6)}`;
  if (unknown === 0n) return dollars;
  return `${dollars} (at least; ${unknown} ${unknown === 1n ? "call" : "calls"} of unknown cost)`;
}

function gameText(game: GameSummary): string {
  return `Game ${game.gameId} · player ${game.playerPseudonym} · ${game.status} · turn ${game.turn} · cost ${gameCost(game.cost)} · last active ${new Date(game.lastActiveAtMs).toISOString()}`;
}

const place = (entry: { readonly place?: string }) =>
  entry.place === undefined ? "" : ` in ${entry.place}`;

/** One journal entry in words. */
export function entryText(entry: JournalEntry): string {
  switch (entry.kind) {
    case "started":
      return `started${place(entry)}`;
    case "action": {
      const { kind, ...operands } = entry.action;
      return [`action ${kind}`, ...Object.values(operands)].join(" ") + place(entry);
    }
    case "hearing":
      return `hearing ${entry.change}: ${entry.text} (cause ${entry.cause})`;
    case "point":
      return `point ${entry.id ?? "unnamed"} (cause ${entry.cause})`;
    case "undo":
      return `undo of ${entry.action ?? "nothing"}${place(entry)}`;
    case "start-over":
      return `start over${place(entry)}`;
  }
}

/** One client call in words; the player's words only when the owner's ceiling shows them. */
export function callText(call: PrivateGameCall): string {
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
 * The calls in sequence order, each followed by the journal entries it reached and its model calls;
 * entries before the first positioned call lead. When `complete` is false the last positioned call
 * takes only its own entry and the hearings and points directly after it.
 */
export function timelineRows(
  journal: PrivateGameJournal["journal"],
  calls: readonly PrivateGameCall[],
  complete: boolean,
): readonly TimelineRow[] {
  const ordered = [...calls].sort((a, b) => a.sequence - b.sequence);
  const positioned = ordered.filter((call) => call.journalPosition !== null);
  const rows: TimelineRow[] = [];
  let next = 1;
  const entries = (end: number) => {
    for (; next < end && next <= journal.length; next += 1) {
      const entry = journal[next - 1] as JournalEntry;
      rows.push({ kind: entry.kind === "action" ? "command" : "event", position: next, entry });
    }
  };
  entries(positioned[0]?.journalPosition ?? journal.length + 1);
  for (const call of ordered) {
    rows.push({ kind: "call", call });
    const at = positioned.indexOf(call);
    if (at >= 0) {
      const following = positioned[at + 1]?.journalPosition;
      if (following != null) entries(following);
      else if (complete) entries(journal.length + 1);
      else {
        let end = Math.max(next, call.journalPosition ?? next) + 1;
        while (journal[end - 1]?.kind === "hearing" || journal[end - 1]?.kind === "point") end += 1;
        entries(end);
      }
    }
    call.modelCalls.forEach((modelCall, index) => {
      rows.push({ kind: "model-call", call, index: index + 1, modelCall });
    });
  }
  return rows;
}

const costPart = (modelCall: PrivateGameModelCallRecord) =>
  modelCall.costUsd === null ? "unknown" : `$${modelCall.costUsd.toFixed(6)}`;

function whyText(position: number, why: PrivateGameEventWhy | Refused): string {
  if ("refused" in why) return `Why position ${position} refused: ${why.refused}`;
  const cause = why.cause === undefined ? "no recorded cause" : `caused by ${entryText(why.cause)}`;
  return `Why position ${position}: ${entryText(why.event)}; ${cause}`;
}

/** The world's retained private games; opening one shows its timeline. */
export function DebuggerGames({ session }: { readonly session: ConsoleSession }) {
  const [games, setGames] = useState<readonly GameSummary[]>();
  const [next, setNext] = useState<string | null>(null);
  const [refused, setRefused] = useState<string>();
  const [open, setOpen] = useState<string>();
  const load = (cursor?: string) => {
    void session.listPrivateGames(cursor).then((page) => {
      if ("refused" in page) return setRefused(page.refused);
      setRefused(undefined);
      setGames((current) =>
        cursor !== undefined && current !== undefined ? [...current, ...page.games] : page.games,
      );
      setNext(page.nextCursor);
    });
  };
  return (
    <section aria-label="Debugger games">
      <h3>Debugger games</h3>
      <button type="button" onClick={() => load()}>
        Load games
      </button>
      {refused !== undefined && <p>Games refused: {refused}</p>}
      {games !== undefined && games.length === 0 && <p>No private games retained.</p>}
      {games !== undefined && games.length > 0 && (
        <ul aria-label="Private games">
          {games.map((game) => (
            <li key={game.gameId}>
              {gameText(game)}
              <button type="button" onClick={() => setOpen(game.gameId)}>
                Open game {game.gameId}
              </button>
            </li>
          ))}
        </ul>
      )}
      {next !== null && (
        <button type="button" onClick={() => load(next)}>
          More games
        </button>
      )}
      {open !== undefined && <GameTimeline key={open} session={session} gameId={open} />}
    </section>
  );
}

interface Timeline {
  readonly rows: readonly TimelineRow[];
  readonly complete: boolean;
}

async function readTimeline(session: ConsoleSession, gameId: string): Promise<Timeline | Refused> {
  const journal = await session.readPrivateGameJournal(gameId);
  if ("refused" in journal) return journal;
  const calls: PrivateGameCall[] = [];
  let after = 0;
  for (let page = 0; page < CALL_PAGES; page += 1) {
    const read = await session.readPrivateGameCalls(gameId, after, CALL_PAGE);
    if ("refused" in read) return read;
    calls.push(...read.calls);
    if (read.calls.length < CALL_PAGE)
      return { rows: timelineRows(journal.journal, calls, true), complete: true };
    after = (read.calls[read.calls.length - 1] as PrivateGameCall).sequence;
  }
  return { rows: timelineRows(journal.journal, calls, false), complete: false };
}

function GameTimeline({
  session,
  gameId,
}: {
  readonly session: ConsoleSession;
  readonly gameId: string;
}) {
  const [timeline, setTimeline] = useState<Timeline | Refused>();
  const [whys, setWhys] = useState<ReadonlyMap<number, string>>(new Map());
  const [drawer, setDrawer] = useState<{
    readonly call: PrivateGameCall;
    readonly index: number;
  }>();
  useEffect(() => {
    let live = true;
    void readTimeline(session, gameId).then((result) => {
      if (live) setTimeline(result);
    });
    return () => {
      live = false;
    };
  }, [session, gameId]);
  const why = (position: number) => {
    void session.readPrivateGameWhy(gameId, position).then((result) => {
      setWhys((current) => new Map(current).set(position, whyText(position, result)));
    });
  };
  const label = `Game ${gameId} timeline`;
  return (
    <section aria-label={label}>
      <h4>{label}</h4>
      {timeline !== undefined && "refused" in timeline && (
        <p>Timeline refused: {timeline.refused}</p>
      )}
      {timeline !== undefined && "rows" in timeline && (
        <>
          {!timeline.complete && (
            <p>Read the first 2000 client calls; later calls are not shown.</p>
          )}
          <ol aria-label="Timeline rows">
            {timeline.rows.map((row) => {
              if (row.kind === "call")
                return (
                  <li key={`call-${row.call.sequence}`} data-row-kind="call">
                    {callText(row.call)}
                  </li>
                );
              if (row.kind === "model-call") {
                const name = `Model call ${row.modelCall.callId}`;
                const model = row.modelCall;
                return (
                  <li key={`model-${row.call.sequence}-${row.index}`} data-row-kind="model-call">
                    {`${name} · ${model.feature} · ${model.servedModel} · ${model.inputTokens} in / ${model.outputTokens} out tokens · cost ${costPart(model)} · ${model.latencyMs} ms`}
                    <button
                      type="button"
                      onClick={() => setDrawer({ call: row.call, index: row.index })}
                    >
                      {name} details
                    </button>
                  </li>
                );
              }
              const answer = whys.get(row.position);
              return (
                <li
                  key={`entry-${row.position}`}
                  data-row-kind={row.kind}
                  data-journal-position={row.position}
                >
                  {`${row.kind === "command" ? "Command" : "Event"} ${row.position} · ${entryText(row.entry)}`}
                  <button type="button" onClick={() => why(row.position)}>
                    Why position {row.position}
                  </button>
                  {answer !== undefined && <p>{answer}</p>}
                </li>
              );
            })}
          </ol>
        </>
      )}
      {drawer !== undefined && (
        <ModelCallDrawer
          key={`${drawer.call.sequence}.${drawer.index}`}
          session={session}
          gameId={gameId}
          {...drawer}
          onClose={() => setDrawer(undefined)}
        />
      )}
    </section>
  );
}

/** The prompt line of a model call's drawer: the engine's text, or its reason for withholding it. */
export function promptText(prompt: PrivateGamePrompt | Refused): string {
  if ("refused" in prompt) return `Prompt refused: ${prompt.refused}`;
  const run = prompt.runs[0];
  const payload = run.prompt as NonNullable<typeof run.prompt>;
  return payload.text === null
    ? `Prompt (${payload.privacyClass}): withheld, your ceiling lacks ${run.withheldReason}`
    : `Prompt (${payload.privacyClass}): ${payload.text}`;
}

/** A model call's recorded detail and, read on opening, its prompt or decision request. */
function ModelCallDrawer({
  session,
  gameId,
  call,
  index,
  onClose,
}: {
  readonly session: ConsoleSession;
  readonly gameId: string;
  readonly call: PrivateGameCall;
  readonly index: number;
  readonly onClose: () => void;
}) {
  const model = call.modelCalls[index - 1] as PrivateGameModelCallRecord;
  const [prompt, setPrompt] = useState<PrivateGamePrompt | Refused>();
  useEffect(() => {
    let live = true;
    void session.inspectPrivateGamePrompt(gameId, model.callId).then((result) => {
      if (live) setPrompt(result);
    });
    return () => {
      live = false;
    };
  }, [session, gameId, model.callId]);
  const run = prompt !== undefined && !("refused" in prompt) ? prompt.runs[0] : undefined;
  return (
    <Drawer label="Model call drawer" onClose={onClose}>
      <p>Model call {model.callId}</p>
      <p>Feature: {model.feature}</p>
      <p>Requested model: {model.requestedModel}</p>
      <p>Served model: {model.servedModel}</p>
      <p>
        Tokens: {model.inputTokens} in / {model.outputTokens} out
      </p>
      <p>Cost: {costPart(model)}</p>
      <p>Latency: {model.latencyMs} ms</p>
      <p>First text: {model.firstTextMs === null ? "not reported" : `${model.firstTextMs} ms`}</p>
      <p>
        Client call: {call.sequence} ({call.tool}, trace {call.traceId})
      </p>
      {run !== undefined && <p>Run: {run.runId}</p>}
      {run?.wordLength != null && <p>Player's words: {run.wordLength} characters</p>}
      <p>{prompt === undefined ? "Prompt: reading…" : promptText(prompt)}</p>
    </Drawer>
  );
}
