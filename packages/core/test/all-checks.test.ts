import { describe, expect, it } from "vitest";
import { createChecks, createWorkerClient, FEED_CHECK_IDS } from "../src";

const worker = createWorkerClient("http://localhost:0");

describe("createChecks (STY-FR-40: one check list for the extension and the evaluation)", () => {
  it("runs every check, in the extension's order, with feeds on", () => {
    expect(createChecks({ worker }).map((c) => c.id)).toEqual([
      "red_flags",
      "safebrowsing",
      "openphish",
      "lookalike",
      "homograph",
      "brand_misuse",
      "known_site",
    ]);
  });

  it.each([
    ["feeds: false", { worker, feeds: false }],
    ["no Worker", {}],
  ])("leaves out every feed check with %s", (_, opts) => {
    const ids = createChecks(opts).map((c) => c.id);
    expect(ids).toHaveLength(5);
    expect(ids.some((id) => FEED_CHECK_IDS.includes(id))).toBe(false);
  });
});
