import { describe, expect, it } from "vitest";
import { shiftRange } from "./tree-pick";

describe("shiftRange", () => {
  it("returns inclusive slice in visual order, forward", () => {
    expect(shiftRange([0, 1, 2], 0, 2)).toEqual([0, 1, 2]);
  });

  it("works in reverse (anchor below target)", () => {
    expect(shiftRange([0, 1, 2], 2, 0)).toEqual([0, 1, 2]);
  });

  it("follows DOM order, not boxes[] push order (inside-out)", () => {
    // boxes pushed children-first, so visual order differs from index order
    expect(shiftRange([3, 1, 2, 0], 1, 0)).toEqual([1, 2, 0]);
  });

  it("single box when adjacent or same", () => {
    expect(shiftRange([0, 1, 2], 1, 1)).toEqual([1]);
    expect(shiftRange([0, 1, 2], 0, 1)).toEqual([0, 1]);
  });

  it("empty when anchor or target is stale/missing", () => {
    expect(shiftRange([0, 1, 2], 9, 1)).toEqual([]);
    expect(shiftRange([0, 1, 2], 0, 9)).toEqual([]);
  });
});
