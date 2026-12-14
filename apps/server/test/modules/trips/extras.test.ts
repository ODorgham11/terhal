import { extrasOf } from "@terhal/contracts";
import { describe, expect, it } from "vitest";

// What extras come to (docs/decisions.md, Extras): no database needed.
describe("extras", () => {
  const rates = { extraStopRate: "100.00", waitingHourRate: "150.00" };

  it("charge each extra pickup point at its rate", () => {
    expect(extrasOf({ ...rates, stops: 2, waitingMinutes: 0 })).toEqual({
      stopsPrice: "200.00",
      chargedWaitingMinutes: 0,
      waitingPrice: "0.00",
      total: "200.00",
    });
  });

  it("include 3 hours of waiting, then charge by the minute to the nearest 5 pounds", () => {
    const waiting = (waitingMinutes: number) =>
      extrasOf({ ...rates, stops: 0, waitingMinutes }).waitingPrice;
    expect(waiting(180)).toBe("0.00");
    // 5 minutes at 150 an hour is 12.50: 15.
    expect(waiting(185)).toBe("15.00");
    // 1 minute is 2.50: 5. An hour is 150.
    expect(waiting(181)).toBe("5.00");
    expect(waiting(240)).toBe("150.00");
    // 65 minutes is 162.50: 165.
    expect(waiting(245)).toBe("165.00");
    expect(extrasOf({ ...rates, stops: 1, waitingMinutes: 245 })).toMatchObject({
      chargedWaitingMinutes: 65,
      total: "265.00",
    });
  });

  it("charge nothing at a rate of zero", () => {
    expect(
      extrasOf({ extraStopRate: "0.00", waitingHourRate: "0.00", stops: 3, waitingMinutes: 600 })
        .total,
    ).toBe("0.00");
  });
});
