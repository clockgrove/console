import { useState } from "react";
import { costText } from "../cost.js";
import type { ConsoleSession, RerunOutcome, RerunResult } from "../session.js";

/** "Run again" for one recorded model call: its answers beside the original's. */
export function RerunPanel({
  session,
  feature,
  callId,
  alias,
}: {
  readonly session: ConsoleSession;
  readonly feature: "talk" | "decision";
  readonly callId: string;
  /** The recorded alias; sent only when the owner picks another. */
  readonly alias: string | null;
}) {
  const [count, setCount] = useState(1);
  const [modelAlias, setModelAlias] = useState(alias ?? "");
  const [system, setSystem] = useState("");
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<RerunResult | { readonly refused: string }>();
  const countValid = Number.isInteger(count) && count >= 1 && count <= 20;
  const run = async () => {
    setRunning(true);
    const chosenAlias = modelAlias.trim();
    setResult(
      await session.rerunModelCall({
        feature,
        callId,
        count,
        ...(chosenAlias !== "" && chosenAlias !== alias ? { alias: chosenAlias } : {}),
        ...(system !== "" ? { system } : {}),
      }),
    );
    setRunning(false);
  };
  return (
    <section aria-label={`Run again ${callId}`}>
      <label>
        Count{" "}
        <input
          type="number"
          min={1}
          max={20}
          value={Number.isNaN(count) ? "" : count}
          onChange={(event) => setCount(event.target.valueAsNumber)}
        />
      </label>
      <label>
        Model alias{" "}
        <input
          type="text"
          value={modelAlias}
          onChange={(event) => setModelAlias(event.target.value)}
        />
      </label>
      <label>
        System text{" "}
        <textarea
          value={system}
          placeholder="Empty reuses the recorded text"
          onChange={(event) => setSystem(event.target.value)}
        />
      </label>
      <button type="button" disabled={running || !countValid} onClick={() => void run()}>
        Run again
      </button>
      {result && "refused" in result && <p role="status">Run again refused: {result.refused}</p>}
      {result && !("refused" in result) && <RerunResults feature={feature} result={result} />}
    </section>
  );
}

function RerunResults({
  feature,
  result,
}: {
  readonly feature: "talk" | "decision";
  readonly result: RerunResult;
}) {
  const rows: [string, RerunOutcome][] = [
    ["Original", result.original],
    ...result.reruns.map((outcome, index): [string, RerunOutcome] => [`Run ${index + 1}`, outcome]),
  ];
  return (
    <>
      <table aria-label="Run again results">
        <thead>
          <tr>
            <th scope="col">Call</th>
            <th scope="col">Answer</th>
            <th scope="col">Model</th>
            <th scope="col">Tokens</th>
            <th scope="col">Cost</th>
            <th scope="col">Latency</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, outcome]) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td>{answerText(feature, outcome.answer)}</td>
              <td>{outcome.model ?? "unknown"}</td>
              <td>
                {`${outcome.inputTokens ?? "unknown"} in / ${outcome.outputTokens ?? "unknown"} out`}
              </td>
              <td>
                {costText({
                  calls: 1,
                  unknownCalls: outcome.costMicrousd === null ? 1 : 0,
                  knownCostMicrousd: outcome.costMicrousd ?? 0,
                })}
              </td>
              <td>{outcome.latencyMs === null ? "unknown" : `${outcome.latencyMs} ms`}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {feature === "decision" && (
        <ul aria-label="Label counts">
          {Object.entries(result.frequencies ?? {}).map(([label, count]) => (
            <li key={label}>{`${label}: ${count}`}</li>
          ))}
          {Object.entries(result.namedFrequencies ?? {}).flatMap(([question, counts]) =>
            Object.entries(counts).map(([label, count]) => (
              <li key={`${question}\u0000${label}`}>{`${question} ${label}: ${count}`}</li>
            )),
          )}
        </ul>
      )}
    </>
  );
}

/** A decision answer as its label and confidence; any other answer as compact JSON. */
export function answerText(
  feature: "talk" | "decision",
  answer: Readonly<Record<string, unknown>> | null,
): string {
  if (answer === null) return "none";
  if (feature === "decision" && typeof answer.label === "string")
    return `${answer.label} (${String(answer.confidence)})`;
  return JSON.stringify(answer);
}
