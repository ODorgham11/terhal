import { describe, expect, it } from "vitest";
import { markOf, passed, stretchStart } from "../../../src/modules/analytics/domain/mileage";

describe("mileage report rules", () => {
  it("count a trip toward the first mark at or past where it ends", () => {
    expect(markOf(47_500)).toBe(50_000);
    expect(markOf(50_000)).toBe(50_000);
    expect(markOf(50_001)).toBe(60_000);
    expect(markOf(0)).toBe(10_000);
  });

  it("start a stretch at the previous mark, or at the car's first reading", () => {
    expect(stretchStart(60_000, 47_300)).toBe(50_000);
    expect(stretchStart(50_000, 47_300)).toBe(47_300);
  });

  it("only count a mark the car went past with us", () => {
    expect(passed(50_000, 47_300, 50_200)).toBe(true);
    expect(passed(50_000, 47_300, 50_000)).toBe(true);
    expect(passed(50_000, 47_300, 49_900)).toBe(false);
    expect(passed(50_000, 50_000, 58_000)).toBe(false);
  });
});
