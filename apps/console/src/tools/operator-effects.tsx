import { useState } from "react";
import type { ConsoleSession } from "../session.js";
import { EffectApprovals } from "./effect-approvals.js";

export function OperatorEffects({ session }: { readonly session: ConsoleSession }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Operator approvals</summary>
      {open && <EffectApprovals session={session} operator />}
    </details>
  );
}
