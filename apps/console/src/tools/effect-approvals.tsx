import type { EffectApproval, EffectApprovalState } from "@clockgrove/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ConsoleSession } from "../session.js";

interface ApprovalPreview {
  readonly approval: {
    readonly approvalId: string;
    readonly worldId: string;
    readonly timelineId: string;
    readonly spaceId: string;
    readonly effectId: string;
    readonly state: string;
    readonly expiresAt: string;
    readonly decidedBy: string | null;
  };
  readonly capability?: string;
  readonly arguments: unknown;
}
interface UncertainWrite {
  readonly effectId: string;
  readonly callId: string;
  readonly attemptId: string;
  readonly outcomeCode: string;
  readonly retryAllowed: boolean;
}
/** An approval decided through this view, kept once it leaves the pending list. */
interface DecidedApproval {
  readonly approvalId: string;
  readonly capability: string;
  readonly arguments: unknown;
  readonly state: EffectApprovalState;
}

const FINAL: readonly EffectApprovalState[] = ["consumed", "denied", "revoked", "expired"];
const OUTCOME: Readonly<Record<EffectApprovalState, string>> = {
  pending: "Awaiting approval",
  approved: "Approved: the call has not run yet.",
  // The engine consumes an approval when it reserves the approved call to run.
  consumed: "Approved: the call was sent.",
  denied: "Denied: the call was refused.",
  revoked: "Revoked: the call will not run.",
  expired: "Expired: the call will not run.",
};

/** Previews and decisions are server-authorized anew on every request. */
export function EffectApprovals({
  session,
  sessionId,
  operator = false,
}: {
  readonly session: ConsoleSession;
  readonly sessionId?: string | undefined;
  readonly operator?: boolean;
}) {
  const [approvals, setApprovals] = useState<ApprovalPreview[]>([]);
  const [uncertain, setUncertain] = useState<UncertainWrite[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [decided, setDecided] = useState<DecidedApproval[]>([]);
  const decidedRef = useRef(decided);
  const remember = (next: DecidedApproval[]) => {
    decidedRef.current = next;
    setDecided(next);
  };
  const refresh = useCallback(async () => {
    const result = await session.effectRequest<{ approvals: ApprovalPreview[] }>(
      "approvals",
      sessionId ? { sessionId } : {},
    );
    setApprovals(result.approvals);
    if (operator || sessionId) {
      const unresolved = await session.effectRequest<{ uncertain: UncertainWrite[] }>(
        "uncertain",
        sessionId ? { sessionId } : {},
      );
      setUncertain(unresolved.uncertain);
    }
    const read = await Promise.all(
      decidedRef.current.map(async (entry) =>
        FINAL.includes(entry.state)
          ? entry
          : {
              ...entry,
              state: (
                await session.effectRequest<EffectApproval>("approval", {
                  approvalId: entry.approvalId,
                })
              ).state,
            },
      ),
    );
    decidedRef.current = decidedRef.current.map(
      (entry) => read.find(({ approvalId }) => approvalId === entry.approvalId) ?? entry,
    );
    setDecided(decidedRef.current);
  }, [session, sessionId, operator]);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      try {
        await refresh();
      } catch {
        if (active) setError("Effect controls unavailable");
      }
      // Match turn status cadence without overlapping slow protected-preview reads.
      if (active) timer = setTimeout(() => void read(), 1_000);
    };
    void read();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [refresh]);
  const act = async (action: string, payload: object, done?: (answer: EffectApproval) => void) => {
    setBusy(true);
    setError("");
    try {
      const answer = await session.effectRequest<EffectApproval>(action, payload);
      done?.(answer);
      await refresh();
    } catch {
      setError("Effect controls unavailable. Refresh to read the recorded decision.");
    } finally {
      setBusy(false);
    }
  };
  const decide = (
    { approval, capability, arguments: args }: ApprovalPreview,
    decision: "approved" | "denied",
  ) =>
    void act("decide", { approvalId: approval.approvalId, decision }, ({ state }) =>
      remember([
        ...decidedRef.current.filter(({ approvalId }) => approvalId !== approval.approvalId),
        {
          approvalId: approval.approvalId,
          capability: capability ?? approval.effectId,
          arguments: args,
          state,
        },
      ]),
    );
  return (
    <aside aria-label={operator ? "Operator approvals" : "Call approvals"}>
      {operator && <h2>Approvals and uncertain writes</h2>}
      {approvals.map((preview) => {
        const { approval, capability, arguments: args } = preview;
        return (
          <section key={approval.approvalId} aria-label={`Approval ${approval.approvalId}`}>
            <p>Proposed call: {capability ?? approval.effectId}</p>
            <p>Effect: {approval.effectId}</p>
            <p>
              Scope: {approval.worldId} / {approval.timelineId} / {approval.spaceId}
            </p>
            <p>
              {approval.state === "pending" ? "Awaiting approval" : `Approval ${approval.state}`}
            </p>
            <section aria-label="Exact call arguments">
              <pre>{JSON.stringify(args, null, 2)}</pre>
            </section>
            <p>
              Expires <time dateTime={approval.expiresAt}>{approval.expiresAt}</time>
            </p>
            {approval.state === "pending" && (
              <>
                <button type="button" disabled={busy} onClick={() => decide(preview, "approved")}>
                  Approve exact call
                </button>
                <button type="button" disabled={busy} onClick={() => decide(preview, "denied")}>
                  Deny call
                </button>
              </>
            )}
            {(approval.state === "pending" || approval.state === "approved") && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void act("revoke", { approvalId: approval.approvalId })}
              >
                Revoke approval
              </button>
            )}
          </section>
        );
      })}
      {decided.map((entry) => (
        <section key={entry.approvalId} aria-label={`Decided approval ${entry.approvalId}`}>
          <p>Decided call: {entry.capability}</p>
          <pre>{JSON.stringify(entry.arguments, null, 2)}</pre>
          <p>{OUTCOME[entry.state]}</p>
        </section>
      ))}
      {uncertain.map((write) => (
        <section key={write.effectId} aria-label={`Uncertain write ${write.callId}`}>
          <p>
            Uncertain write: {write.callId} ({write.outcomeCode}). Check the provider before
            recording a resolution.
          </p>
          {operator && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => void act("resolve", { ...write, disposition: "done" })}
              >
                Mark done after checking provider
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void act("resolve", { ...write, disposition: "failed" })}
              >
                Mark failed after checking provider
              </button>
              {write.retryAllowed ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void act("retry", { effectId: write.effectId })}
                >
                  Propose safe retry for fresh approval
                </button>
              ) : (
                <p>Retry unavailable: this call has no safe idempotency declaration.</p>
              )}
            </>
          )}
        </section>
      ))}
      {error && <p role="status">{error}</p>}
    </aside>
  );
}
