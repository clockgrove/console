import {
  ApiRefusal,
  type CredentialProvider,
  type LivingScene,
  type ObjectId,
  SceneProjectionClient,
  type SceneStreamStatus,
  sameSceneScope,
  sceneSocket,
} from "@clockgrove/client";
import type { BrowserScope, WorldDirectory } from "@clockgrove/contracts";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { ConsoleSession, readDirectory } from "./session.js";
import { Conversations } from "./tools/conversations.js";
import { InternalGrants } from "./tools/internal-grants.js";
import { McpCapabilities } from "./tools/mcp-capabilities.js";
import { OperatorEffects } from "./tools/operator-effects.js";
import { WorldDebugger } from "./tools/world-debugger.js";
import { parseWorldRoute, worldRoutePath } from "./world-route.js";

type Directory =
  | {
      readonly status: "signed out" | "signing in" | "refused" | "unavailable" | "token lost";
    }
  | {
      readonly status: "ready";
      readonly origin: string;
      readonly credential: CredentialProvider;
      readonly directory: WorldDirectory;
    };

/**
 * The world the sign-in field names by default: `CLOCKGROVE_WORLD_ORIGIN` where the console was
 * served or built (apps/console/vite.config.ts), else empty.
 */
const DEFAULT_WORLD_ORIGIN = __CLOCKGROVE_WORLD_ORIGIN__;

/** The scene feed of the chosen space, through the engine's scene protocol, for its entity list. */
function useScene(
  origin: string | undefined,
  credential: CredentialProvider | undefined,
  scope: BrowserScope | undefined,
) {
  const [state, setState] = useState<{
    readonly status: SceneStreamStatus;
    readonly scene: LivingScene | undefined;
  }>();
  useEffect(() => {
    setState(undefined);
    if (origin === undefined || credential === undefined || scope === undefined) return;
    const client = new SceneProjectionClient(
      scope,
      () => sceneSocket(scope, credential, origin),
      (status, scene) => setState({ status, scene }),
    );
    void client.connect();
    return () => void client.disconnect();
  }, [origin, credential, scope]);
  return state;
}

/**
 * The owner console: sign in with a token from the game's identity provider, choose a world space
 * from the directory the runtime answers, then use the owner tools on it. The runtime authorizes
 * every request; this shell holds the token only in memory, behind the one credential provider every
 * request takes it from, and signs the owner out once the world refuses it.
 */
export function ConsoleApp() {
  const [worldInput, setWorldInput] = useState(DEFAULT_WORLD_ORIGIN);
  const [input, setInput] = useState("");
  const [directory, setDirectory] = useState<Directory>({ status: "signed out" });
  const [path, setPath] = useState(location.pathname);
  const [capabilitiesOpen, setCapabilitiesOpen] = useState(false);
  const [actor, setActor] = useState<ObjectId>();
  useEffect(() => {
    const changed = () => setPath(location.pathname);
    addEventListener("popstate", changed);
    return () => removeEventListener("popstate", changed);
  }, []);
  const route = parseWorldRoute(path);
  const signedIn = directory.status === "ready" ? directory : undefined;
  const entry =
    signedIn && route.kind === "world"
      ? signedIn.directory.entries.find((candidate) => sameSceneScope(candidate, route.scope))
      : undefined;
  const origin = signedIn?.origin;
  const credential = signedIn?.credential;
  const scope = useMemo<BrowserScope | undefined>(
    () =>
      entry && {
        tenantId: entry.tenantId,
        worldId: entry.worldId,
        timelineId: entry.timelineId,
        spaceId: entry.spaceId,
      },
    [entry],
  );
  const session = useMemo(
    () =>
      origin && credential && scope
        ? new ConsoleSession(origin, credential, scope, () =>
            setDirectory({ status: "token lost" }),
          )
        : undefined,
    [origin, credential, scope],
  );
  const feed = useScene(origin, credential, scope);
  const lost = feed?.status === "authorization_lost";
  useEffect(() => {
    if (lost) setDirectory({ status: "token lost" });
  }, [lost]);
  const scene = feed?.scene;
  const actors = scene?.entities ?? [];
  const chosenActor = actors.find((entity) => entity.objectId === actor)?.objectId;
  const signIn = (event: FormEvent) => {
    event.preventDefault();
    const token = input;
    setInput("");
    let world: string;
    try {
      world = new URL(worldInput).origin;
    } catch {
      setDirectory({ status: "unavailable" });
      return;
    }
    // The one credential provider of this sign-in: every request takes its token from here.
    const credential: CredentialProvider = async () => token;
    setDirectory({ status: "signing in" });
    readDirectory(world, credential).then(
      (read) => setDirectory({ status: "ready", origin: world, credential, directory: read }),
      (error) =>
        setDirectory({
          status:
            error instanceof ApiRefusal && (error.status === 401 || error.status === 403)
              ? "refused"
              : "unavailable",
        }),
    );
  };
  const choose = (next: string) => {
    history.pushState(null, "", next);
    setPath(next);
    setActor(undefined);
    setCapabilitiesOpen(false);
  };
  return (
    <div className="cg-console">
      <header className="cg-header">
        <h1>Clockgrove console</h1>
        {signedIn && (
          <nav aria-label="World selector">
            <label htmlFor="world">World</label>
            <select
              id="world"
              value={entry ? worldRoutePath(entry) : ""}
              onChange={(event) => choose(event.target.value)}
            >
              <option value="" disabled>
                Choose a world
              </option>
              {[
                // The directory may list one space under more than one entry; it is one choice.
                ...new Map(
                  signedIn.directory.entries.map((candidate) => [
                    worldRoutePath(candidate),
                    candidate,
                  ]),
                ),
              ].map(([path, candidate]) => (
                <option key={path} value={path}>
                  {`${candidate.worldLabel} / ${candidate.spaceLabel}`}
                </option>
              ))}
            </select>
          </nav>
        )}
        {signedIn && entry && (
          <button
            type="button"
            aria-expanded={capabilitiesOpen}
            onClick={() => setCapabilitiesOpen(!capabilitiesOpen)}
          >
            Capabilities
          </button>
        )}
        {signedIn && (
          <button type="button" onClick={() => setDirectory({ status: "signed out" })}>
            Sign out
          </button>
        )}
      </header>
      <main className="cg-main">
        {!signedIn && (
          <form onSubmit={signIn}>
            <label htmlFor="world-origin">World origin</label>
            <input
              id="world-origin"
              type="url"
              required
              value={worldInput}
              onChange={(event) => setWorldInput(event.target.value)}
            />
            <label htmlFor="credential">Token</label>
            <input
              id="credential"
              type="password"
              autoComplete="off"
              required
              value={input}
              onChange={(event) => setInput(event.target.value)}
            />
            <button type="submit" disabled={directory.status === "signing in"}>
              Sign in
            </button>
          </form>
        )}
        {directory.status === "refused" && <p role="alert">Sign-in refused.</p>}
        {directory.status === "token lost" && (
          <p role="alert">Signed out: the world no longer accepts this token.</p>
        )}
        {directory.status === "unavailable" && (
          <p role="alert">World directory unavailable. Sign in again to retry.</p>
        )}
        {signedIn && !entry && (
          <p>
            {route.kind === "world"
              ? "This world is not in your directory."
              : "Choose a world from the selector."}
          </p>
        )}
        {session && entry && (
          <>
            <h2>{`${entry.worldLabel} / ${entry.spaceLabel}`}</h2>
            <p id="cg-scene-status" data-scene-status={feed?.status ?? "connecting"}>
              {scene
                ? `Scene ${feed?.status}: revision ${scene.revision}, ${scene.entities.length} entities.`
                : `Scene ${feed?.status ?? "connecting"}.`}
            </p>
            {capabilitiesOpen && (
              <McpCapabilities key={`capabilities:${worldRoutePath(entry)}`} session={session} />
            )}
            <OperatorEffects key={`operator:${worldRoutePath(entry)}`} session={session} />
            {scene && (
              <WorldDebugger
                key={`debugger:${worldRoutePath(entry)}`}
                session={session}
                scene={scene}
              />
            )}
            <section aria-label="Actor tools">
              <h2>Actor tools</h2>
              <label htmlFor="actor">Actor</label>{" "}
              <select
                id="actor"
                value={chosenActor ?? ""}
                onChange={(event) => setActor(event.target.value as ObjectId)}
              >
                <option value="" disabled>
                  Choose an actor
                </option>
                {actors.map((entity) => (
                  <option key={entity.objectId} value={entity.objectId}>
                    {entity.presentation.label || entity.objectId}
                  </option>
                ))}
              </select>
              {chosenActor !== undefined && (
                <>
                  <InternalGrants
                    key={`grants:${chosenActor}`}
                    session={session}
                    actorId={chosenActor}
                  />
                  <Conversations
                    key={`conversations:${chosenActor}`}
                    session={session}
                    actorId={chosenActor}
                  />
                </>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
