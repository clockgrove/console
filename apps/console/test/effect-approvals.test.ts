import { describe, expect, it } from "vitest";
import { decidedState, readState } from "../src/tools/effect-approvals.js";

const approval = {
  tenantId: "tenant",
  worldId: "world",
  timelineId: "timeline",
  spaceId: "space",
  approvalId: "approval",
  effectId: "effect",
  principalId: "keeper",
  approverPrincipalId: "owner",
  argumentsHash: "hash",
  effectHash: "effect-hash",
  argumentsArtifactId: "artifact",
  expirySeconds: 600,
  createdAt: "2026-12-04T00:00:00Z",
  expiresAt: "2026-12-04T00:10:00Z",
  state: "consumed",
  decision: "approved",
  decidedBy: "owner",
  decidedAt: "2026-12-04T00:01:00Z",
  revokedBy: null,
  revokedAt: null,
  consumedBy: "keeper",
  consumedAt: "2026-12-04T00:01:01Z",
};

describe("decided approval outcomes", () => {
  it("reads the state from the approval route's preview answer, not its top level", () => {
    expect(readState({ approval, capability: "mcp:fixture:lookup", arguments: {} })).toBe(
      "consumed",
    );
  });
  it("reads the state of the approval decide answers with", () => {
    expect(decidedState({ ...approval, state: "denied", decision: "denied" })).toBe("denied");
  });
  it("refuses an answer with no known state rather than show an empty outcome", () => {
    expect(() => decidedState({ ...approval, state: undefined })).toThrow();
    expect(() => readState({ approval: { ...approval, state: "lost" }, arguments: {} })).toThrow();
  });
});
