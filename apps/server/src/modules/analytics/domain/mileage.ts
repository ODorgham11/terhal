import { MILEAGE_STEP } from "@terhal/contracts";

// The mileage reports' rules (docs/decisions.md, Mileage reports). Pure: the application reads the readings.

// The mark a trip counts toward: the first at or past where its report ends. A trip ending at 50,000 counts toward
// 50,000; one ending at 50,200, crossing it, toward 60,000.
export const markOf = (endMileage: number) =>
  Math.max(1, Math.ceil(endMileage / MILEAGE_STEP)) * MILEAGE_STEP;

// Where the stretch ending at `milestone` starts: the previous mark, or the car's first reading if it came in later.
export const stretchStart = (milestone: number, firstReading: number) =>
  Math.max(milestone - MILEAGE_STEP, firstReading);

// Whether the car passed `milestone` with us: it read below the mark once and has since reached it. A car first read at
// 50,000 never passed 50,000 with us.
export const passed = (milestone: number, firstReading: number, highestReading: number) =>
  firstReading < milestone && highestReading >= milestone;
