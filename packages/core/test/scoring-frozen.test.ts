// STY-76 (STY-FR-23): the scoring weights and thresholds are frozen. This fails if anyone
// changes scoring.json, so a change has to be deliberate: update FROZEN_HASH in the same PR,
// say why in docs/decisions.md, and get it reviewed. Final numbers (NFR-03, NFR-04) are only
// valid for the frozen weights.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import scoring from "../src/scoring.json";

/** sha256 of JSON.stringify(scoring.json), as frozen on 2026-12-02. */
const FROZEN_HASH = "08fc9468b11b2c41576cd4ac003e7bff0f1395b54ee72db63c552c3ea6be4926";

describe("frozen scoring weights (STY-76)", () => {
  it("scoring.json is unchanged since the freeze", () => {
    const hash = createHash("sha256").update(JSON.stringify(scoring)).digest("hex");
    expect(hash).toBe(FROZEN_HASH);
  });
});
