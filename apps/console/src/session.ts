import {
  ApiRefusal,
  type BrowserScope,
  ContractDecodeError,
  type CredentialProvider,
  decodeRunWalk,
  type EntitySelection,
  type EntitySelectionRequest,
  type EventId,
  type ObjectId,
  type PrivateGameCalls,
  PrivateGameClient,
  type PrivateGameEventWhy,
  type PrivateGameJournal,
  type PrivateGameList,
  type PrivateGamePrompt,
  type RecordedWhy,
  type RecordedWhyRequest,
  type Refused,
  type RunSummary,
  type UsagePage,
  type WorldAccess,
  WorldClient,
  type WorldDirectory,
} from "@clockgrove/client";
import type { CostTotal, Quantity } from "./cost.js";

export interface InternalGrant {
  readonly capability: string;
  readonly effect: string;
  readonly callsPerTurn: number;
  readonly commandTypes?: readonly string[];
  readonly revoked: boolean;
}
export interface ActorGrants {
  readonly grants: readonly InternalGrant[];
  readonly policy: {
    readonly allowModel: boolean;
    readonly modelBudget: number;
    readonly revokedCapabilities: readonly string[];
  };
  readonly modelCallsReserved: number;
  /** False when another member owns the actor's policy: no budget shown, no revoke offered. */
  readonly policyOwned: boolean;
}

function decodeActorGrants(body: unknown): ActorGrants | undefined {
  const value = body as Record<string, unknown> | undefined;
  const list = value?.grants;
  const policy = value?.policy as Record<string, unknown> | undefined;
  if (!Array.isArray(list) || !policy) return undefined;
  const revoked = Array.isArray(policy.revokedCapabilities)
    ? policy.revokedCapabilities.filter((item): item is string => typeof item === "string")
    : [];
  return {
    grants: list.flatMap((item: Record<string, unknown>) =>
      typeof item?.capability === "string" &&
      typeof item.effect === "string" &&
      typeof item.callsPerTurn === "number"
        ? [
            {
              capability: item.capability,
              effect: item.effect,
              callsPerTurn: item.callsPerTurn,
              ...(Array.isArray(item.commandTypes)
                ? {
                    commandTypes: item.commandTypes.filter(
                      (type): type is string => typeof type === "string",
                    ),
                  }
                : {}),
              revoked: item.revoked === true,
            },
          ]
        : [],
    ),
    policy: {
      allowModel: policy.allowModel === true,
      modelBudget: typeof policy.modelBudget === "number" ? policy.modelBudget : 0,
      revokedCapabilities: revoked,
    },
    modelCallsReserved:
      typeof value?.modelCallsReserved === "number" ? value.modelCallsReserved : 0,
    policyOwned: value?.policyOwned === true,
  };
}

export type CostTotalRead = CostTotal & { readonly lowerBound: boolean };
export interface CostBreakdown {
  readonly total: CostTotalRead;
  readonly byActor: readonly (CostTotalRead & { readonly actorId: string | null })[];
  readonly byFeature: readonly (CostTotalRead & { readonly feature: string })[];
}

const isQuantity = (value: unknown): value is Quantity =>
  (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) ||
  (typeof value === "string" && /^\d+$/.test(value));

function decodeCostTotal(body: unknown): CostTotalRead | undefined {
  const value = body as Record<string, unknown> | undefined;
  if (
    !isQuantity(value?.calls) ||
    !isQuantity(value.knownCostMicrousd) ||
    !isQuantity(value.unknownCalls) ||
    typeof value.lowerBound !== "boolean"
  )
    return undefined;
  return {
    calls: value.calls,
    knownCostMicrousd: value.knownCostMicrousd,
    unknownCalls: value.unknownCalls,
    lowerBound: value.lowerBound,
  };
}

function decodeCostBreakdown(body: unknown): CostBreakdown | undefined {
  const value = body as Record<string, unknown> | undefined;
  const total = decodeCostTotal(value?.total);
  if (!total || !Array.isArray(value?.byActor) || !Array.isArray(value.byFeature)) return undefined;
  const byActor = value.byActor.map((item: Record<string, unknown>) => {
    const read = decodeCostTotal(item);
    const actorId = item?.actorId;
    return read && (actorId === null || typeof actorId === "string")
      ? { ...read, actorId }
      : undefined;
  });
  const byFeature = value.byFeature.map((item: Record<string, unknown>) => {
    const read = decodeCostTotal(item);
    return read && typeof item?.feature === "string"
      ? { ...read, feature: item.feature }
      : undefined;
  });
  if (byActor.includes(undefined) || byFeature.includes(undefined)) return undefined;
  return {
    total,
    byActor: byActor.filter((item) => item !== undefined),
    byFeature: byFeature.filter((item) => item !== undefined),
  };
}

function decodeDailyCosts(body: unknown): (CostBreakdown & { readonly day: string })[] | undefined {
  const days = (body as { days?: unknown } | undefined)?.days;
  if (!Array.isArray(days)) return undefined;
  const decoded = days.map((item: Record<string, unknown>) => {
    const breakdown = decodeCostBreakdown(item);
    return breakdown && typeof item?.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.day)
      ? { ...breakdown, day: item.day }
      : undefined;
  });
  return decoded.includes(undefined) ? undefined : decoded.filter((item) => item !== undefined);
}

/** A recorded Talk call of one run; the search carries no text. */
export interface TalkCall {
  readonly callId: string;
  readonly alias: string | null;
  readonly traceId: string | null;
}
/** A recorded decision call; `text` is `redacted` when this owner may not read it. */
export interface DecisionCall {
  readonly callId: string;
  readonly alias: string | null;
  readonly model: string | null;
  readonly label: string | null;
  readonly confidence: number | null;
  readonly text:
    | "redacted"
    | { readonly request: string; readonly answer: Record<string, unknown> | null };
}
export interface RerunRequest {
  readonly feature: "talk" | "decision";
  readonly callId: string;
  readonly count: number;
  readonly alias?: string;
  readonly system?: string;
}
/** One model answer, recorded or re-run, with what it took. */
export interface RerunOutcome {
  readonly answer: Record<string, unknown> | null;
  readonly model: string | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly costMicrousd: number | null;
  readonly latencyMs: number | null;
}
export interface RerunResult {
  readonly original: RerunOutcome;
  readonly reruns: readonly RerunOutcome[];
  /** Decisions only: how often each label came back, overall and per named question. */
  readonly frequencies?: Readonly<Record<string, number>>;
  readonly namedFrequencies?: Readonly<Record<string, Readonly<Record<string, number>>>>;
}

const stringOrNull = (value: unknown) => (typeof value === "string" ? value : null);
const numberOrNull = (value: unknown) => (typeof value === "number" ? value : null);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function decodeCalls(body: unknown): unknown[] | undefined {
  const calls = (body as { calls?: unknown } | undefined)?.calls;
  return Array.isArray(calls) ? calls : undefined;
}

function decodeTalkCalls(body: unknown): TalkCall[] | undefined {
  return decodeCalls(body)?.flatMap((item) =>
    isRecord(item) && item.feature === "talk" && typeof item.callId === "string"
      ? [
          {
            callId: item.callId,
            alias: stringOrNull(item.alias),
            traceId: stringOrNull(item.traceId),
          },
        ]
      : [],
  );
}

function decodeDecisionCalls(body: unknown): DecisionCall[] | undefined {
  const calls = decodeCalls(body)?.map((item): DecisionCall | undefined => {
    if (!isRecord(item) || typeof item.callId !== "string") return undefined;
    const text = item.text;
    if (text !== "redacted" && !(isRecord(text) && typeof text.request === "string"))
      return undefined;
    return {
      callId: item.callId,
      alias: stringOrNull(item.alias),
      model: stringOrNull(item.model),
      label: stringOrNull(item.label),
      confidence: numberOrNull(item.confidence),
      text:
        text === "redacted"
          ? "redacted"
          : { request: text.request as string, answer: isRecord(text.answer) ? text.answer : null },
    };
  });
  return calls?.includes(undefined) ? undefined : calls?.filter((item) => item !== undefined);
}

function decodeRerunOutcome(body: unknown): RerunOutcome | undefined {
  if (!isRecord(body) || !isRecord(body.tokens)) return undefined;
  return {
    answer: isRecord(body.answer) ? body.answer : null,
    model: stringOrNull(body.model),
    inputTokens: numberOrNull(body.tokens.inputTokens),
    outputTokens: numberOrNull(body.tokens.outputTokens),
    costMicrousd: numberOrNull(body.costMicrousd),
    latencyMs: numberOrNull(body.latencyMs),
  };
}

const isCounts = (value: unknown): value is Record<string, number> =>
  isRecord(value) && Object.values(value).every((count) => typeof count === "number");

function decodeRerun(body: unknown): RerunResult | undefined {
  if (!isRecord(body) || !Array.isArray(body.reruns)) return undefined;
  const original = decodeRerunOutcome(body.original);
  const reruns = body.reruns.map(decodeRerunOutcome);
  if (!original || reruns.includes(undefined)) return undefined;
  const { frequencies, namedFrequencies } = body;
  if (frequencies !== undefined && !isCounts(frequencies)) return undefined;
  if (
    namedFrequencies !== undefined &&
    !(isRecord(namedFrequencies) && Object.values(namedFrequencies).every(isCounts))
  )
    return undefined;
  return {
    original,
    reruns: reruns.filter((item) => item !== undefined),
    ...(frequencies === undefined ? {} : { frequencies }),
    ...(namedFrequencies === undefined
      ? {}
      : { namedFrequencies: namedFrequencies as Record<string, Record<string, number>> }),
  };
}

/** The runtime's journal window (`/v1/runtime/journal`), as the world debugger reads it. */
export interface DebuggerJournalPage {
  readonly journalHead: string;
  readonly events: readonly {
    readonly eventId: EventId;
    readonly type: string;
    readonly partitionSequence: string;
    readonly simulationTime: string;
    readonly recordedAt: string;
    readonly privacyClass: string;
    readonly commandId: string;
    readonly causationId: string | null;
    readonly effectiveActorId: string;
    readonly causalRootActionId: string;
    readonly ruleFiringId: string | null;
    readonly decisionTraceId: string | null;
  }[];
  readonly beforeSequence: string | null;
  readonly replay?:
    | {
        readonly status: "replayed";
        readonly to: string;
        readonly start: string;
        readonly eventsApplied: number;
        readonly stateHash: string;
        readonly revision: string;
        readonly simulationTime: string;
        readonly rainIntensity: number;
        readonly matchesLive?: boolean;
        readonly entities: readonly {
          readonly objectId: string;
          readonly locationId: string | null;
          readonly selectedAction: string | null;
        }[];
      }
    | { readonly status: "unavailable"; readonly to: string; readonly reason: string };
}

/** Reads the world directory with the owner's credential provider; the runtime alone verifies it. */
export function readDirectory(
  origin: string,
  credential: CredentialProvider,
): Promise<WorldDirectory> {
  return new WorldClient(origin).readDirectory(credential, new AbortController().signal);
}

/**
 * One owner's authorized access to one world space: every read and decision goes through the
 * runtime's HTTP protocol with a fresh token from the signed-in credential provider, which the server
 * authorizes anew on each request. A new sign-in or scope is a new session.
 */
export class ConsoleSession {
  private readonly world: WorldClient;
  private readonly games: PrivateGameClient;
  constructor(
    private readonly origin: string,
    private readonly credential: CredentialProvider,
    readonly scope: BrowserScope,
    /** Called when the runtime refuses the credential itself (401, but not `issuer-unavailable`). */
    private readonly unauthorized: () => void = () => undefined,
  ) {
    this.world = new WorldClient(origin);
    this.games = new PrivateGameClient(origin, (input, init) => this.exchange(input, init));
  }
  private access(): WorldAccess {
    return { credential: this.credential, scope: this.scope, unauthorized: this.unauthorized };
  }
  /**
   * A runtime route the client package does not wrap, with a fresh token from the provider and no
   * cookies. A 401 signs the owner out as the client package's `unauthorized` does, except
   * `issuer-unavailable`: the token's issuer is down, the token is not refused.
   */
  private post(path: string, body: object): Promise<Response> {
    return this.send(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }
  private get(path: string): Promise<Response> {
    return this.send(path, { method: "GET" });
  }
  private async send(
    path: string,
    init: { method: string; headers?: Record<string, string>; body?: string },
  ): Promise<Response> {
    const token = await this.credential();
    return this.exchange(new URL(path, this.origin), {
      ...init,
      headers: { authorization: `Bearer ${token}`, ...init.headers },
    });
  }
  /** One request without cookies or cache; a refused credential signs the owner out. */
  private async exchange(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const response = await fetch(input, { ...init, cache: "no-store", credentials: "omit" });
    if (response.status === 401) {
      const answer = (await response
        .clone()
        .json()
        .catch(() => undefined)) as { reason?: unknown; error?: unknown } | undefined;
      if ((answer?.reason ?? answer?.error) !== "issuer-unavailable") this.unauthorized();
    }
    return response;
  }
  /** An MCP installation operation for this space; the server checks the installation grant. */
  async mcpRequest<T>(operation: string, payload: object = {}): Promise<T> {
    const response = await this.post(`/v1/runtime/mcp/${operation}`, {
      ...this.scope,
      ...payload,
      commandId: crypto.randomUUID(),
      issuedAt: new Date().toISOString(),
    });
    const result: unknown = await response.json();
    if (!response.ok) {
      const code =
        typeof result === "object" && result !== null && "error" in result
          ? result.error
          : undefined;
      throw new Error(
        typeof code === "string" && /^[a-z_]+$/.test(code) ? code : "MCP request refused",
      );
    }
    return result as T;
  }
  /**
   * An effect approval read or decision for this space, authorized anew on every request. The
   * answer is undecoded: each caller decodes it with its route's `@clockgrove/client` decoder.
   */
  async effectRequest(operation: string, payload: object = {}): Promise<unknown> {
    const response = await this.post(`/v1/runtime/effects/${operation}`, {
      ...this.scope,
      ...payload,
      commandId: crypto.randomUUID(),
    });
    if (!response.ok) throw new Error("Effect controls unavailable");
    return response.json();
  }
  /**
   * Whether the runtime-state read, the owner's evidence route, admits this session: `allowed` on 200,
   * `denied` on 401 or 403, otherwise the refusal (rate limit, unavailable runtime) to retry.
   */
  async debuggerAccess(): Promise<"allowed" | "denied" | { readonly unavailable: string }> {
    const answer = await this.ownerRead("/v1/runtime/runtime-state", {});
    if (answer.status === 200) return "allowed";
    if (answer.status === 401 || answer.status === 403) return "denied";
    return { unavailable: answer.refused };
  }
  /** One window of the space's journal, newest first, and optionally a replay to one position. */
  async readJournal(
    options: { readonly beforeSequence?: string; readonly replayTo?: string } = {},
  ): Promise<DebuggerJournalPage | Refused> {
    const answer = await this.ownerRead("/v1/runtime/journal", options);
    const page = answer.body as DebuggerJournalPage | undefined;
    if (answer.status !== 200 || !Array.isArray(page?.events)) return { refused: answer.refused };
    return page;
  }
  /** An owner inspection read (`schemaVersion` 1 and the scope) under the signed-in credential. */
  private async ownerRead(
    endpoint: "/v1/runtime/runtime-state" | "/v1/runtime/journal",
    body: object,
  ): Promise<{ status: number; body: unknown; refused: string }> {
    try {
      const response = await this.post(endpoint, { schemaVersion: 1, ...this.scope, ...body });
      const json: unknown = await response.json().catch(() => undefined);
      const error = (json as { error?: unknown } | undefined)?.error;
      return {
        status: response.status,
        body: json,
        refused: typeof error === "string" ? error : `status ${response.status}`,
      };
    } catch {
      return { status: 0, body: undefined, refused: "runtime unavailable" };
    }
  }
  /** The Recorded Why of one event. */
  readEventWhy(eventId: EventId): Promise<RecordedWhy> {
    const request: RecordedWhyRequest = { version: 1, ...this.scope, eventId };
    return this.world.readWhy(this.credential, request, new AbortController().signal);
  }
  /** An entity's selection; `cursor` pages its history back. */
  readEntity(
    objectId: ObjectId,
    cursor?: EntitySelectionRequest["cursor"],
  ): Promise<EntitySelection> {
    return this.world.readEntity(
      this.credential,
      { ...this.scope, objectId, ...(cursor ? { cursor } : {}) },
      new AbortController().signal,
    );
  }
  /** Whether this credential may read a conversation's run evidence; the server's role check decides. */
  async runAccess(sessionId: string): Promise<boolean> {
    const answer = await this.world.interact(this.access(), "/v1/runtime/runs/search", {
      sessionId,
      limit: 1,
    });
    return answer.status === 200;
  }
  /** The space's recent runs, newest first; the server's role check decides access. */
  async searchRuns(limit: number): Promise<readonly RunSummary[] | Refused> {
    const answer = await this.world.interact(this.access(), "/v1/runtime/runs/search", { limit });
    const runs = (answer.body as { runs?: unknown } | undefined)?.runs;
    if (answer.status !== 200 || !Array.isArray(runs)) return { refused: answer.refused };
    return runs.filter(
      (run): run is RunSummary =>
        typeof run?.runId === "string" &&
        typeof run.status === "string" &&
        typeof run.model === "string",
    );
  }
  inspectRun(runId: string) {
    return this.world.call(this.access(), "/v1/runtime/runs/inspect", { runId }, decodeRunWalk);
  }
  /** The run evidence of one conversation turn, named by its input message. */
  inspectConversationRun(sessionId: string, messageId: string) {
    return this.world.call(
      this.access(),
      "/v1/runtime/runs/inspect",
      { sessionId, messageId },
      decodeRunWalk,
    );
  }
  /** One page of the space's usage feed, oldest first after `after`. */
  readUsage(after?: string): Promise<UsagePage | Refused> {
    return this.world.readUsage(this.access(), after);
  }
  /** The space's model costs over `[fromMs, toMs)`, in Unix ms, by inhabitant and feature. */
  readWorldCosts(fromMs: number, toMs: number): Promise<CostBreakdown | Refused> {
    return this.costRead(
      () => this.post("/v1/runtime/model-costs/query", this.costQuery(fromMs, toMs, "world")),
      decodeCostBreakdown,
    );
  }
  /** The space's model costs per populated UTC day over `[fromMs, toMs)`, oldest first. */
  readDailyCosts(
    fromMs: number,
    toMs: number,
  ): Promise<readonly (CostBreakdown & { readonly day: string })[] | Refused> {
    return this.costRead(
      () => this.post("/v1/runtime/model-costs/query", this.costQuery(fromMs, toMs, "day")),
      decodeDailyCosts,
    );
  }
  /** One private game's model costs; only its owner may read them. */
  readGameCosts(gameId: string): Promise<CostBreakdown | Refused> {
    return this.costRead(
      () => this.get(`/v1/private-games/${encodeURIComponent(gameId)}/costs`),
      decodeCostBreakdown,
    );
  }
  /** One run's recorded Talk and decision calls; decision text only as far as this owner may read it. */
  async searchModelCalls(
    runId: string,
  ): Promise<
    { readonly talk: readonly TalkCall[]; readonly decisions: readonly DecisionCall[] } | Refused
  > {
    const search = (filter: { runId: string } | { traceId: string }, feature?: "decision") =>
      this.post("/v1/runtime/model-calls/search", {
        version: 1,
        ...this.scope,
        ...filter,
        limit: 20,
        ...(feature ? { feature } : {}),
      });
    const talk = await this.costRead(() => search({ runId }), decodeTalkCalls);
    if ("refused" in talk) return talk;
    // A turn's decisions carry its run, or at least the trace its Talk calls share.
    const traces = [...new Set(talk.flatMap((call) => (call.traceId ? [call.traceId] : [])))];
    const found = await Promise.all(
      [{ runId }, ...traces.map((traceId) => ({ traceId }))].map((filter) =>
        this.costRead(() => search(filter, "decision"), decodeDecisionCalls),
      ),
    );
    const refused = found.find((page) => "refused" in page);
    if (refused && "refused" in refused) return refused;
    const decisions = new Map<string, DecisionCall>();
    for (const page of found)
      if (!("refused" in page)) for (const call of page) decisions.set(call.callId, call);
    return { talk, decisions: [...decisions.values()] };
  }
  /** Runs a recorded call `count` times again; a budget refusal or unavailable engine is its code. */
  async rerunModelCall(request: RerunRequest): Promise<RerunResult | Refused> {
    const answer = await this.costRead(
      () => this.post("/v1/runtime/model-calls/rerun", { version: 1, ...this.scope, ...request }),
      (body) => body as { status?: unknown } | undefined,
    );
    if ("refused" in answer) return answer;
    if (answer.status !== "ok")
      return { refused: typeof answer.status === "string" ? answer.status : "malformed answer" };
    return decodeRerun(answer) ?? { refused: "malformed answer" };
  }
  /** One page of the world's retained private games, newest activity first. */
  listPrivateGames(cursor?: string): Promise<PrivateGameList | Refused> {
    return this.gameRead((token) =>
      this.games.list(token, { ...(cursor === undefined ? {} : { cursor }), limit: 50 }),
    );
  }
  /** One private game's whole journal and refusals; only its owner may read them. */
  readPrivateGameJournal(gameId: string): Promise<PrivateGameJournal | Refused> {
    return this.gameRead((token) => this.games.journal(gameId, token));
  }
  /** The journal event at `position` of one private game and the event that caused it. */
  readPrivateGameWhy(gameId: string, position: number): Promise<PrivateGameEventWhy | Refused> {
    return this.gameRead((token) => this.games.whyEvent(gameId, token, position));
  }
  /** One private game's client call records after sequence `after`, oldest first. */
  readPrivateGameCalls(
    gameId: string,
    after: number,
    limit: number,
  ): Promise<PrivateGameCalls | Refused> {
    return this.gameRead((token) => this.games.calls(gameId, token, { after, limit }));
  }
  /**
   * One model call's prompt or decision request (`callId` such as `2.1`) in this space, under the
   * owner's ceiling: the engine sends its text, or null with the reason it is withheld.
   */
  inspectPrivateGamePrompt(gameId: string, callId: string): Promise<PrivateGamePrompt | Refused> {
    return this.gameRead((token) => this.games.inspectPrompt(this.scope, gameId, callId, token));
  }
  private async gameRead<T>(read: (token: string) => Promise<T>): Promise<T | Refused> {
    try {
      return await read(await this.credential());
    } catch (error) {
      if (error instanceof ApiRefusal) return { refused: error.reason ?? `status ${error.status}` };
      if (error instanceof ContractDecodeError) return { refused: "malformed answer" };
      return { refused: "runtime unavailable" };
    }
  }
  private costQuery(fromMs: number, toMs: number, groupBy: "world" | "day") {
    return { version: 1, ...this.scope, fromMs, toMs, groupBy };
  }
  private async costRead<T>(
    request: () => Promise<Response>,
    decode: (body: unknown) => T | undefined,
  ): Promise<T | Refused> {
    let response: Response;
    try {
      response = await request();
    } catch {
      return { refused: "runtime unavailable" };
    }
    const json: unknown = await response.json().catch(() => undefined);
    if (response.status !== 200) {
      const error = (json as { error?: unknown } | undefined)?.error;
      return { refused: typeof error === "string" ? error : `status ${response.status}` };
    }
    return decode(json) ?? { refused: "malformed answer" };
  }
  /** Undefined when the server withheld grants: the person is not an operator. */
  async actorGrants(actorId: ObjectId): Promise<ActorGrants | undefined | Refused> {
    const answer = await this.world.interact(
      this.access(),
      "/v1/runtime/activations/inspect",
      { actorId },
      true,
    );
    if (answer.status !== 200)
      return answer.status === 403 ? undefined : { refused: answer.refused };
    return decodeActorGrants(answer.body);
  }
  async revokeCapability(actorId: ObjectId, capability: string): Promise<ActorGrants | Refused> {
    const current = await this.actorGrants(actorId);
    if (!current) return { refused: "not permitted" };
    if ("refused" in current) return current;
    if (!current.policyOwned) return { refused: "activation_not_found" };
    const { allowModel, modelBudget, revokedCapabilities } = current.policy;
    const answer = await this.world.interact(
      this.access(),
      "/v1/runtime/activations/configure",
      {
        actorId,
        policy: {
          allowModel,
          modelBudget,
          revokedCapabilities: [...new Set([...revokedCapabilities, capability])],
        },
      },
      true,
    );
    if (answer.status !== 200) return { refused: answer.refused };
    // Configure answers the policy; the grants and their revocations come from inspect.
    return (await this.actorGrants(actorId)) ?? { refused: "not permitted" };
  }
  listConversations(actorId: ObjectId) {
    return this.world.listConversations(this.access(), actorId);
  }
  readConversation(sessionId: string, afterSequence?: number) {
    return this.world.readConversation(this.access(), sessionId, afterSequence);
  }
}
