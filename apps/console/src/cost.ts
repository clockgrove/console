/** A count or amount from the engine: a number, or a decimal string above the safe integer range. */
export type Quantity = number | string;

export interface CostTotal {
  readonly calls: Quantity;
  readonly knownCostMicrousd: Quantity;
  readonly unknownCalls: Quantity;
}

/** Microdollars as dollars with exactly six decimals, exact at any size. */
function dollars(microusd: bigint): string {
  const sign = microusd < 0n ? "-" : "";
  const digits = (microusd < 0n ? -microusd : microusd).toString().padStart(7, "0");
  return `${sign}$${digits.slice(0, -6)}.${digits.slice(-6)}`;
}

/** The one cost rule: a total with calls of unknown cost is a lower bound and says so. */
export function costText(total: CostTotal): string {
  const calls = BigInt(total.calls);
  const unknown = BigInt(total.unknownCalls);
  if (calls === 0n) return "no model calls";
  if (unknown === calls) return "unknown";
  const known = dollars(BigInt(total.knownCostMicrousd));
  if (unknown === 0n) return known;
  return `at least ${known} (${unknown} ${unknown === 1n ? "call" : "calls"} of unknown cost)`;
}

/** The step kinds that carry a cost (the ones issue 329 meters); a null cost elsewhere is no cost. */
const PRICED_KINDS: ReadonlySet<string> = new Set(["model_attempt", "tool_execution"]);

/** A run's cost from its priced steps, by the same rule as the engine's totals. */
export function runCost(
  steps: readonly { readonly kind: string; readonly costMicrousd: number | null }[],
): string {
  const priced = steps.filter((step) => step.costMicrousd !== null || PRICED_KINDS.has(step.kind));
  const known = priced.filter((step) => step.costMicrousd !== null);
  return costText({
    calls: priced.length,
    unknownCalls: priced.length - known.length,
    knownCostMicrousd: known
      .reduce((sum, step) => sum + BigInt(step.costMicrousd ?? 0), 0n)
      .toString(),
  });
}
