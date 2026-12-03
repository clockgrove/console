import type { ObjectId } from "@clockgrove/client";
import type { ConversationMessage, ConversationSession } from "@clockgrove/contracts";
import { useCallback, useEffect, useState } from "react";
import type { ConsoleSession } from "../session.js";
import { EffectApprovals } from "./effect-approvals.js";
import { RunDrawer } from "./run-drawer.js";

/** A reply's message ID names its turn's input message with a `:reply` suffix. */
const inputIdOf = (messageId: string) =>
  messageId.endsWith(":reply") ? messageId.slice(0, -6) : messageId;

/**
 * The actor's conversations this credential takes part in, read-only: the transcript, each turn's
 * run evidence when the server's role check admits it, and the session's pending call approvals.
 */
export function Conversations({
  session,
  actorId,
}: {
  readonly session: ConsoleSession;
  readonly actorId: ObjectId;
}) {
  const [sessions, setSessions] = useState<readonly ConversationSession[]>();
  const [selected, setSelected] = useState<string>();
  const [messages, setMessages] = useState<readonly ConversationMessage[]>([]);
  const [refusal, setRefusal] = useState("");
  const [runAccess, setRunAccess] = useState(false);
  const [drawerFor, setDrawerFor] = useState<string>();
  const load = useCallback(() => {
    setRefusal("");
    void session.listConversations(actorId).then((list) => {
      if ("refused" in list) return setRefusal(list.refused);
      setSessions(list.sessions);
      setSelected((current) => current ?? list.sessions[0]?.sessionId);
    });
  }, [session, actorId]);
  useEffect(load, [load]);
  useEffect(() => {
    setMessages([]);
    setDrawerFor(undefined);
    setRunAccess(false);
    if (selected === undefined) return;
    let live = true;
    void session.runAccess(selected).then((allowed) => live && setRunAccess(allowed));
    void session.readConversation(selected).then((page) => {
      if (!live) return;
      if ("refused" in page) setRefusal(page.refused);
      else setMessages(page.messages);
    });
    return () => {
      live = false;
    };
  }, [session, selected]);
  const revoked = useCallback(() => {
    setRunAccess(false);
    setDrawerFor(undefined);
  }, []);
  return (
    <section aria-label="Conversations">
      <h3>Conversations</h3>
      <button type="button" onClick={load}>
        Refresh conversations
      </button>
      {sessions?.length === 0 && <p>No conversations with this actor.</p>}
      {sessions !== undefined && sessions.length > 0 && (
        <label>
          Conversation{" "}
          <select value={selected ?? ""} onChange={(event) => setSelected(event.target.value)}>
            {sessions.map((item) => (
              <option key={item.sessionId} value={item.sessionId}>
                {`${item.title || item.sessionId} (${item.state}, ${item.messageCount} messages)`}
              </option>
            ))}
          </select>
        </label>
      )}
      {selected !== undefined && (
        <>
          <ol aria-label="Transcript">
            {messages.map((message) => (
              <li key={message.messageId}>
                <p>
                  <strong>{message.role === "caretaker" ? "Member" : message.authorId}</strong>:{" "}
                  {message.text}
                </p>
                {message.role === "actor" && runAccess && (
                  <button type="button" onClick={() => setDrawerFor(inputIdOf(message.messageId))}>
                    Run details
                  </button>
                )}
              </li>
            ))}
          </ol>
          {runAccess && drawerFor !== undefined && (
            <RunDrawer
              key={drawerFor}
              session={session}
              sessionId={selected}
              inputMessageId={drawerFor}
              onClose={() => setDrawerFor(undefined)}
              onRevoked={revoked}
            />
          )}
          <EffectApprovals key={selected} session={session} sessionId={selected} />
        </>
      )}
      {refusal && <p role="status">Conversations refused: {refusal}</p>}
    </section>
  );
}
