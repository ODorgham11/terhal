import { z } from "zod";
import { CarBody } from "./cars";
import { ExtraStops, WaitingMinutes } from "./extras";
import { Latitude, Longitude } from "./locations";
import { Locale } from "./locale";
import { MAX_PRICE, Price } from "./pricing";
import { TripPlace, TripStatus } from "./trips";

// The driver report (docs/domains.md, D): the per-trip link a driver opens, what they see and submit through it, and
// the report as staff read and correct it.

// --- The link ---

// A link works until 7 days after the trip's pickup (D1 b).
export const REPORT_LINK_VALID_DAYS = 7;

// The report page reads the token from the URL fragment (`/report#<token>`), which never reaches a server, and sends it
// in this header.
export const ReportTokenHeader = z.object({
  "report-token": z
    .string({ error: "The Report-Token header is required." })
    .trim()
    .min(20, "The Report-Token header isn't a report link's token.")
    .max(200, "The Report-Token header isn't a report link's token.")
    .meta({ description: "The token from the report link's fragment, after `#`." }),
});

export const ReportLinkQuery = z.object({
  locale: Locale.default("ar").meta({
    description: "The language of the prefilled WhatsApp message. Arabic by default.",
  }),
});

export const ReportLink = z
  .object({
    url: z.string().meta({
      description: "The link to copy and send to the driver.",
      example: "https://terhal.co/report#3q2-...",
    }),
    whatsappUrl: z.string().meta({
      description: "A wa.me click-to-chat link to the driver's phone, with the message prefilled.",
    }),
    message: z.string().meta({ description: "The prefilled message, with the link in it." }),
    expiresAt: z.iso.datetime(),
    driver: z.object({
      id: z.string(),
      firstName: z.string(),
      lastName: z.string(),
      phone: z.string(),
    }),
  })
  .meta({ id: "ReportLink" });
export type ReportLink = z.infer<typeof ReportLink>;

// --- The report ---

export const expenseTypes = [
  "INTERCITY_TOLL",
  "FUEL",
  "CAR_MAINTENANCE",
  "DRIVER_FEE",
  "OFFICE_FEE",
  "OTHER",
] as const;
export const ExpenseType = z.enum(expenseTypes, { error: "Unknown expense type." }).meta({
  id: "ExpenseType",
  description:
    "DRIVER_FEE is the driver's fee for the trip, for every driver (paid per trip); OFFICE_FEE is what an office is paid for it (staff only, never reimbursed to the driver).",
});
export type ExpenseType = z.infer<typeof ExpenseType>;

// Expenses the driver can't enter themselves: what an office is paid is the company's business (O1 b).
export const STAFF_ONLY_EXPENSES: readonly ExpenseType[] = ["OFFICE_FEE"];

export const REPORT_MAX_STOPS = 20;
export const REPORT_MAX_EXPENSES = 30;

const Instant = (label: string) =>
  z.iso.datetime({ error: `${label} must be an ISO-8601 instant, e.g. 2026-12-01T08:00:00Z.` });

const Place = (label: string) =>
  z
    .string({ error: `${label} is required.` })
    .trim()
    .min(1, `${label} is required.`)
    .max(200, `${label} must contain 200 characters at most.`);

const Mileage = (label: string) =>
  z
    .number({ error: `${label} must be a number.` })
    .int(`${label} must be a whole number of kilometers.`)
    .min(0, `${label} can't be negative.`)
    .max(9_999_999, `${label} must be 9,999,999 at most.`);

const Notes = z.string().trim().max(500, "Notes must contain 500 characters at most.");

// Zero or more pounds: what the driver collected in cash ("0" when nothing).
const Cash = z
  .string({ error: 'Cash collected must be a decimal string, e.g. "1250.00".' })
  .trim()
  .pipe(
    z
      .string()
      .regex(
        /^\d{1,7}(\.\d{1,2})?$/,
        "Cash collected must be a number of pounds with at most 2 decimals.",
      ),
  )
  .transform((value) => Number(value).toFixed(2))
  .refine((value) => Number(value) <= MAX_PRICE, "Cash collected must be 1,000,000 at most.")
  .meta({ example: "1500.00", description: "EGP collected from the customer; 0 when none." });

const time = (value: string) => new Date(value).getTime();

// A stop is an address or a pin, exactly one (D4, TripStop_address_or_pin).
export const ReportStop = z
  .object({
    address: Place("Address").optional(),
    latitude: Latitude.optional(),
    longitude: Longitude.optional(),
    startedAt: Instant("Stop start"),
    endedAt: Instant("Stop end"),
    notes: Notes.optional(),
  })
  .superRefine((stop, ctx) => {
    const pin = stop.latitude !== undefined || stop.longitude !== undefined;
    if ((stop.latitude === undefined) !== (stop.longitude === undefined)) {
      ctx.addIssue({
        code: "custom",
        path: [stop.latitude === undefined ? "latitude" : "longitude"],
        message: "A pin needs both its latitude and its longitude.",
      });
    }
    if (pin === (stop.address !== undefined)) {
      ctx.addIssue({
        code: "custom",
        path: ["address"],
        message: "A stop is either an address or a pin, not both or neither.",
      });
    }
    if (time(stop.endedAt) < time(stop.startedAt)) {
      ctx.addIssue({
        code: "custom",
        path: ["endedAt"],
        message: "A stop can't end before it starts.",
        params: { rule: "stopEnd" },
      });
    }
  })
  .meta({ id: "ReportStop" });

export const ReportExpense = z
  .object({ type: ExpenseType, amount: Price, notes: Notes.optional() })
  .meta({ id: "ReportExpense" });

// Stops fall between the pickup and the drop-off, one after another in the order they're listed.
const checkStops = (
  trip: { pickupAt: string; dropoffAt: string; stops: { startedAt: string; endedAt: string }[] },
  ctx: z.RefinementCtx,
  at: (string | number)[] = [],
) => {
  trip.stops.forEach((stop, index) => {
    const previous = trip.stops[index - 1];
    if (time(stop.startedAt) < time(trip.pickupAt) || time(stop.endedAt) > time(trip.dropoffAt)) {
      ctx.addIssue({
        code: "custom",
        path: [...at, "stops", index, "startedAt"],
        message: "A stop must fall between the pickup and the drop-off.",
        params: { rule: "stopWithinTrip" },
      });
    } else if (previous && time(stop.startedAt) < time(previous.endedAt)) {
      ctx.addIssue({
        code: "custom",
        path: [...at, "stops", index, "startedAt"],
        message: "A stop can't start before the one before it ends.",
        params: { rule: "stopSequence" },
      });
    }
  });
};

const Stops = z
  .array(ReportStop, { error: "Stops are required (an empty list when none)." })
  .max(REPORT_MAX_STOPS, `A report has ${String(REPORT_MAX_STOPS)} stops at most.`);
// The driver's extras: the extra pickup points made (left out keeps the booked count) and the time spent waiting.
const reportExtras = {
  extraStops: ExtraStops.nullable()
    .optional()
    .meta({ description: "Extra pickup points made. Left out or null, the booked count stands." }),
  waitingMinutes: WaitingMinutes.default(0),
};

const Expenses = z
  .array(ReportExpense, { error: "Expenses are required (an empty list when none)." })
  .max(REPORT_MAX_EXPENSES, `A report has ${String(REPORT_MAX_EXPENSES)} expenses at most.`);

// The whole report, every field required (D3 a): drafts stay in the browser, so what's sent is final. The times run in
// the order a trip does: the car is taken at or before the pickup, the passenger is dropped off after the pickup, and
// the car goes back after the drop-off. Stops are on the way, so they fall between the pickup and the drop-off, one
// after another in the order they're listed. The odometer never goes back (TripReport_chronology, TripReport_mileage).
// Each problem names its rule in `params.rule`, so a form can say which one in its own words.
export const SubmitReport = z
  .object({
    startedAt: Instant("Start time"),
    vehiclePickup: Place("Where the vehicle was picked up"),
    startMileage: Mileage("Start mileage"),
    pickupAt: Instant("Pickup time"),
    dropoffAt: Instant("Drop-off time"),
    vehicleDropoff: Place("Where the vehicle was returned"),
    endedAt: Instant("End time"),
    endMileage: Mileage("End mileage"),
    cashCollected: Cash,
    ...reportExtras,
    stops: Stops,
    expenses: Expenses,
  })
  .superRefine((report, ctx) => {
    // [field, the step before it, whether the two may be the same minute, message]
    const steps = [
      ["pickupAt", report.startedAt, true, "The pickup can't be before the car was taken."],
      ["dropoffAt", report.pickupAt, false, "The drop-off has to be after the pickup."],
      ["endedAt", report.dropoffAt, false, "The car has to be returned after the drop-off."],
    ] as const;
    for (const [field, before, same, message] of steps) {
      const gap = time(report[field]) - time(before);
      if (same ? gap < 0 : gap <= 0) {
        ctx.addIssue({ code: "custom", path: [field], message, params: { rule: "order" } });
      }
    }
    if (report.endMileage < report.startMileage) {
      ctx.addIssue({
        code: "custom",
        path: ["endMileage"],
        message: "End mileage can't be less than start mileage.",
      });
    }
    checkStops(report, ctx);
  })
  .meta({ id: "SubmitReport" });
export type SubmitReport = z.output<typeof SubmitReport>;

export const TripReport = z
  .object({
    startedAt: z.iso.datetime(),
    vehiclePickup: z.string(),
    startMileage: z.int(),
    pickupAt: z.iso.datetime(),
    dropoffAt: z.iso.datetime(),
    vehicleDropoff: z.string(),
    endedAt: z.iso.datetime(),
    endMileage: z.int(),
    cashCollected: z.string().meta({ example: "1500.00" }),
    extraStops: z.int().nullable(),
    waitingMinutes: z.int(),
    stops: z.array(
      z.object({
        id: z.string(),
        address: z.string().nullable(),
        latitude: z.number().nullable(),
        longitude: z.number().nullable(),
        startedAt: z.iso.datetime(),
        endedAt: z.iso.datetime(),
        notes: z.string().nullable(),
      }),
    ),
    expenses: z.array(
      z.object({
        id: z.string(),
        type: ExpenseType,
        amount: z.string().meta({ example: "120.00" }),
        notes: z.string().nullable(),
      }),
    ),
    submittedAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "TripReport" });
export type TripReport = z.infer<typeof TripReport>;

// --- What the driver sees through the link ---

// --- Runs (docs/decisions.md, Runs) ---

// A run is two or more trips one driver does in one outing with one car, back to back.
export const RUN_MAX_TRIPS = 6;
// The trips a driver can add to a run pick up within a day of the trip whose link they opened.
export const RUN_WINDOW_HOURS = 24;

// Shared costs are the car's: fuel, maintenance, other. A driver's fee and an office's fee are a trip's own.
export const RUN_SHARED_EXPENSES: readonly ExpenseType[] = [
  "FUEL",
  "CAR_MAINTENANCE",
  "INTERCITY_TOLL",
  "OTHER",
];

// One trip's part of a run's report: its own times, the odometer at its drop-off, the cash it collected, its stops and
// its own costs (the driver's fee, a toll on its way).
export const RunTripReport = z
  .object({
    code: z
      .string({ error: "Trip code is required." })
      .trim()
      .min(1, "Trip code is required.")
      .max(20),
    pickupAt: Instant("Pickup time"),
    dropoffAt: Instant("Drop-off time"),
    dropoffMileage: Mileage("Drop-off mileage"),
    cashCollected: Cash,
    ...reportExtras,
    stops: Stops,
    expenses: Expenses,
  })
  .superRefine((trip, ctx) => {
    if (time(trip.dropoffAt) <= time(trip.pickupAt)) {
      ctx.addIssue({
        code: "custom",
        path: ["dropoffAt"],
        message: "The drop-off has to be after the pickup.",
        params: { rule: "order" },
      });
    }
    checkStops(trip, ctx);
  })
  .meta({ id: "RunTripReport" });

// The run's report, sent once for all its trips: the car taken, each trip in pickup order, the shared costs and the car
// brought back. Each trip picks up after the one before drops off; the odometer never goes back.
export const SubmitRunReport = z
  .object({
    startedAt: Instant("Start time"),
    vehiclePickup: Place("Where the vehicle was picked up"),
    startMileage: Mileage("Start mileage"),
    trips: z
      .array(RunTripReport, { error: "Trips are required." })
      .min(2, "A run has two trips at least.")
      .max(RUN_MAX_TRIPS, `A run has ${String(RUN_MAX_TRIPS)} trips at most.`),
    sharedExpenses: Expenses,
    vehicleDropoff: Place("Where the vehicle was returned"),
    endedAt: Instant("End time"),
    endMileage: Mileage("End mileage"),
  })
  .superRefine((report, ctx) => {
    let start = report.startedAt;
    let reading = report.startMileage;
    report.trips.forEach((trip, index) => {
      const first = index === 0;
      if (time(trip.pickupAt) < time(start)) {
        ctx.addIssue({
          code: "custom",
          path: ["trips", index, "pickupAt"],
          message: first
            ? "The pickup can't be before the car was taken."
            : "A trip can't be picked up before the one before it is dropped off.",
          params: { rule: first ? "order" : "afterPreviousTrip" },
        });
      }
      if (trip.dropoffMileage < reading) {
        ctx.addIssue({
          code: "custom",
          path: ["trips", index, "dropoffMileage"],
          message: first
            ? "Drop-off mileage can't be less than start mileage."
            : "Drop-off mileage can't be less than the trip before's.",
          params: { rule: "mileage" },
        });
      }
      start = trip.dropoffAt;
      reading = Math.max(reading, trip.dropoffMileage);
    });
    if (time(report.endedAt) <= time(start)) {
      ctx.addIssue({
        code: "custom",
        path: ["endedAt"],
        message: "The car has to be returned after the last drop-off.",
        params: { rule: "order" },
      });
    }
    if (report.endMileage < reading) {
      ctx.addIssue({
        code: "custom",
        path: ["endMileage"],
        message: "End mileage can't be less than the last drop-off's.",
        params: { rule: "mileage" },
      });
    }
    report.sharedExpenses.forEach((expense, index) => {
      if (!RUN_SHARED_EXPENSES.includes(expense.type)) {
        ctx.addIssue({
          code: "custom",
          path: ["sharedExpenses", index, "type"],
          message: "A driver's or an office's fee belongs to one trip, not the run.",
          params: { rule: "sharedType" },
        });
      }
    });
  })
  .meta({ id: "SubmitRunReport" });
export type SubmitRunReport = z.output<typeof SubmitRunReport>;

const ExpenseRow = z.object({
  id: z.string(),
  type: ExpenseType,
  amount: z.string().meta({ example: "120.00" }),
  notes: z.string().nullable(),
});

// A run's report as sent, with each trip's generated report (its share of the shared costs included).
export const RunReport = z
  .object({
    startedAt: z.iso.datetime(),
    vehiclePickup: z.string(),
    startMileage: z.int(),
    vehicleDropoff: z.string(),
    endedAt: z.iso.datetime(),
    endMileage: z.int(),
    sharedExpenses: z.array(ExpenseRow),
    trips: z.array(
      z.object({
        code: z.string(),
        dropoffMileage: z.int(),
        // The trip's own costs as entered; `report.expenses` adds its shares of the shared ones.
        expenses: z.array(ExpenseRow),
        report: TripReport,
      }),
    ),
    submittedAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "RunReport" });
export type RunReport = z.infer<typeof RunReport>;

// A trip the driver could add to their run: their own, with the same car, picking up within a day, not started.
export const RunCandidate = z
  .object({
    code: z.string(),
    pickupDate: z.iso.datetime(),
    pickup: TripPlace,
    dropoff: TripPlace,
  })
  .meta({ id: "RunCandidate" });

export const RunTripCode = z
  .object({
    code: z
      .string({ error: "Trip code is required." })
      .trim()
      .min(1, "Trip code is required.")
      .max(20, "Trip code must contain 20 characters at most."),
  })
  .meta({ id: "RunTripCode" });

// Which of the run's trips a start or an end is for; the link's own trip when left out.
export const DriverTripQuery = z.object({
  code: z.string().trim().max(20).optional().meta({
    description: "One of the run's trips, by code. The link's own trip when left out.",
  }),
});

const DriverTripBase = z.object({
  code: z.string().meta({ example: "TRH-7K3Q9P" }),
  status: TripStatus,
  pickupDate: z.iso.datetime(),
  pickup: TripPlace,
  dropoff: TripPlace,
  clientName: z.string(),
  clientPhone: z.string(),
  clientSecondPhone: z.string().nullable(),
  passengers: z.int(),
  largeLuggage: z.int(),
  mediumLuggage: z.int(),
  smallLuggage: z.int(),
  extraStops: z.int().meta({ description: "Extra pickup points booked, to prefill the report." }),
  car: CarBody,
  class: z.object({ nameEn: z.string(), nameAr: z.string() }),
  notes: z.string().nullable(),
  driver: z.object({ firstName: z.string(), lastName: z.string() }),
  vehicle: z
    .object({ make: z.string(), model: z.string(), color: z.string(), plateNumber: z.string() })
    .nullable(),
  startedAt: z.iso.datetime().nullable().meta({
    description: "When the trip was started (by the driver or staff), to prefill the report.",
  }),
  endedAt: z.iso.datetime().nullable().meta({
    description: "When the trip was ended, to prefill the report.",
  }),
  linkExpiresAt: z.iso.datetime(),
  report: TripReport.nullable().meta({
    description: "The submitted report. Once there is one, it can't be changed through the link.",
  }),
});

export const DriverRunTrip = DriverTripBase.meta({ id: "DriverRunTrip" });
export type DriverRunTrip = z.infer<typeof DriverRunTrip>;

export const DriverTrip = DriverTripBase.extend({
  run: z
    .object({
      trips: z
        .array(DriverRunTrip)
        .meta({ description: "In pickup order, this link's trip among them." }),
      report: RunReport.nullable(),
      open: z.boolean().meta({
        description: "Trips can still be added or removed: the run's report hasn't been sent.",
      }),
    })
    .nullable()
    .meta({ description: "Set while this trip is one of a run's; its report is then the run's." }),
  nextTrips: z.array(RunCandidate).meta({
    description: "The driver's other trips this one could be done with in one outing.",
  }),
}).meta({ id: "DriverTrip" });
export type DriverTrip = z.infer<typeof DriverTrip>;
