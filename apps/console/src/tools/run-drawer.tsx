import type { RunWalk } from "@clockgrove/client";
import { type ReactNode, useEffect, useState } from "react";
import { runCost } from "../cost.js";
import type { ConsoleSession, DecisionCall, TalkCall } from "../session.js";
import { answerText, RerunPanel } from "./model-rerun.js";

/** Run evidence for one turn, read through the authorized runs route; a refusal closes it. */
export function RunDrawer({
  session,
  sessionId,
  inputMessageId,
  onClose,
  onRevoked,
  refresh = "",
}: {
  readonly session: ConsoleSession;
  readonly sessionId: string;
  readonly inputMessageId: string;
  readonly onClose: () => void;
  readonly onRevoked: () => void;
  /** Changes as the open turn moves, so the drawer re-reads its run while it is shown. */
  readonly refresh?: string;
}) {
  const [walk, setWalk] = useState<RunWalk>();
  useEffect(() => {
    let live = true;
    void refresh;
    void session.inspectConversationRun(sessionId, inputMessageId).then((result) => {
      if (!live) return;
      if ("refused" in result) onRevoked();
      else setWalk(result);
    });
    return () => {
      live = false;
    };
  }, [session, sessionId, inputMessageId, onRevoked, refresh]);
  return (
    <Drawer label="Run drawer" onClose={onClose}>
      {walk?.runs.map((run) => (
        <div key={run.runId}>
          <p>Status: {run.status}</p>
          <p>Outcome: {run.outcomeCode ?? "none"}</p>
          <p>Model: {run.model}</p>
          <p>World revision: {run.inputRevision}</p>
          <p>Steps</p>
          <ol aria-label="Steps">
            {run.steps.map((step) => (
              <li key={step.step}>
                {step.kind} · {step.status}
                {step.model !== null && ` · ${step.model}`}
                {step.tool !== null && ` · ${step.tool}`}
                {step.outcomeCode !== null && ` · ${step.outcomeCode}`}
              </li>
            ))}
          </ol>
          <p>Model attempts: {run.steps.filter((step) => step.kind === "model_attempt").length}</p>
          <p>
            Tool calls:{" "}
            {run.steps.some((step) => step.kind === "tool_execution")
              ? run.steps.filter((step) => step.kind === "tool_execution").length
              : run.steps.filter((step) => step.kind === "tool_proposal").length}
          </p>
          <p>Cost: {runCost(run.steps)}</p>
          <RunModelCalls session={session} runId={run.runId} />
        </div>
      ))}
    </Drawer>
  );
}

/** One run's Talk and decision calls, each with "Run again" where this owner may read its text. */
function RunModelCalls({
  session,
  runId,
}: {
  readonly session: ConsoleSession;
  readonly runId: string;
}) {
  const [calls, setCalls] = useState<
    | { readonly talk: readonly TalkCall[]; readonly decisions: readonly DecisionCall[] }
    | { readonly refused: string }
  >();
  useEffect(() => {
    let live = true;
    void session.searchModelCalls(runId).then((result) => {
      if (live) setCalls(result);
    });
    return () => {
      live = false;
    };
  }, [session, runId]);
  if (!calls) return null;
  return (
    <>
      <h4>Model calls</h4>
      {"refused" in calls ? (
        <p role="status">Model calls refused: {calls.refused}</p>
      ) : (
        <>
          {calls.talk.map((call) => (
            <section key={call.callId} aria-label={`Talk call ${call.callId}`}>
              <p>Talk call alias: {call.alias ?? "unknown"}</p>
              <RerunPanel
                session={session}
                feature="talk"
                callId={call.callId}
                alias={call.alias}
              />
            </section>
          ))}
          {calls.decisions.map((call) => (
            <section key={call.callId} aria-label={`Decision ${call.callId}`}>
              <p>Decision alias: {call.alias ?? "unknown"}</p>
              <p>Decision label: {call.label ?? "none"}</p>
              <p>Decision confidence: {call.confidence ?? "unknown"}</p>
              <p>Decision model: {call.model ?? "unknown"}</p>
              {call.text === "redacted" ? (
                <p>Decision text withheld.</p>
              ) : (
                <>
                  <p>Decision request: {call.text.request}</p>
                  <p>Decision answer: {answerText("decision", call.text.answer)}</p>
                  <RerunPanel
                    session={session}
                    feature="decision"
                    callId={call.callId}
                    alias={call.alias}
                  />
                </>
              )}
            </section>
          ))}
        </>
      )}
    </>
  );
}

/** The drawer shell: a labelled aside with its heading and close button. */
export function Drawer({
  label,
  onClose,
  children,
}: {
  readonly label: string;
  readonly onClose: () => void;
  readonly children?: ReactNode;
}) {
  return (
    <aside aria-label={label}>
      <h3>{label}</h3>
      <button type="button" onClick={onClose}>
        Close {label.charAt(0).toLowerCase() + label.slice(1)}
      </button>
      {children}
    </aside>
  );
}
