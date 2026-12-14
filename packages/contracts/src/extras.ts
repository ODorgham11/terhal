import { z } from "zod";
import { MAX_PRICE } from "./pricing";

// Extras (docs/decisions.md, Extras): charged on top of a trip's price and paid with it. An extra pickup point costs a
// flat rate; waiting is free for the first hours, then charged by the minute at an hourly rate, to the nearest 5 EGP.

export const EXTRA_STOPS_MAX = 10;
export const WAITING_MAX_MINUTES = 24 * 60;
export const WAITING_INCLUDED_MINUTES = 3 * 60;
// Until the owner saves rates of their own.
export const DEFAULT_EXTRA_STOP_RATE = "100.00";
export const DEFAULT_WAITING_HOUR_RATE = "150.00";
// Waiting is rounded to this many pounds.
const WAITING_ROUNDING = 5;

const piastres = (amount: string) => Math.round(Number(amount) * 100);
const pounds = (value: number) => (value / 100).toFixed(2);

export interface ExtrasInput {
  stops: number;
  waitingMinutes: number;
  extraStopRate: string;
  waitingHourRate: string;
}

// What the extras come to, each as a decimal string: the extra pickup points at their rate, and the waiting past the
// included hours, pro rata at the hourly rate (5 minutes at 150 an hour is 12.50, so 15).
export const extrasOf = ({
  stops,
  waitingMinutes,
  extraStopRate,
  waitingHourRate,
}: ExtrasInput) => {
  const stopsPrice = stops * piastres(extraStopRate);
  const charged = Math.max(0, waitingMinutes - WAITING_INCLUDED_MINUTES);
  const step = WAITING_ROUNDING * 100;
  const waitingPrice = Math.round((charged * piastres(waitingHourRate)) / 60 / step) * step;
  return {
    stopsPrice: pounds(stopsPrice),
    chargedWaitingMinutes: charged,
    waitingPrice: pounds(waitingPrice),
    total: pounds(stopsPrice + waitingPrice),
  };
};

export const ExtraStops = z
  .int({ error: "Extra pickup points must be a whole number." })
  .min(0, "Extra pickup points can't be negative.")
  .max(EXTRA_STOPS_MAX, `${String(EXTRA_STOPS_MAX)} extra pickup points at most.`)
  .meta({ description: "Pickup points beyond the first, each charged at the extra stop rate." });

export const WaitingMinutes = z
  .int({ error: "Waiting time must be a whole number of minutes." })
  .min(0, "Waiting time can't be negative.")
  .max(WAITING_MAX_MINUTES, "Waiting time can be a day at most.")
  .meta({
    description: `Minutes the driver waited. The first ${String(WAITING_INCLUDED_MINUTES)} are included.`,
  });

// A rate in EGP: zero turns that extra's charge off.
const Rate = (label: string) =>
  z
    .string({ error: `${label} must be a decimal string, e.g. "100.00".` })
    .trim()
    .regex(/^\d{1,7}(\.\d{1,2})?$/, `${label} must be a number of pounds with at most 2 decimals.`)
    .transform((value) => Number(value).toFixed(2))
    .refine((value) => Number(value) <= MAX_PRICE, `${label} must be 1,000,000 at most.`);

export const ExtraRates = z
  .object({
    extraStop: z.string().meta({ example: "100.00", description: "EGP per extra pickup point." }),
    waitingHour: z.string().meta({
      example: "150.00",
      description: "EGP per hour of waiting past the included hours, charged by the minute.",
    }),
    includedWaitingMinutes: z.int().meta({ example: WAITING_INCLUDED_MINUTES }),
    updatedAt: z.iso.datetime().nullable().meta({ description: "Null while the defaults apply." }),
  })
  .meta({ id: "ExtraRates" });
export type ExtraRates = z.infer<typeof ExtraRates>;

export const UpdateExtraRates = z
  .object({ extraStop: Rate("Extra stop rate"), waitingHour: Rate("Waiting rate") })
  .meta({ id: "UpdateExtraRates" });
export type UpdateExtraRates = z.output<typeof UpdateExtraRates>;

// A trip's extras as charged: the pickup points (the driver's count once reported, otherwise the booked one), the
// waiting, the rates copied at booking, and the total charged on top of the trip's price.
export const TripExtras = z
  .object({
    stops: z.int(),
    extraStopRate: z.string().meta({ example: "100.00" }),
    stopsPrice: z.string().meta({ example: "200.00" }),
    waitingMinutes: z.int(),
    chargedWaitingMinutes: z.int().meta({ description: "Past the included hours." }),
    waitingHourRate: z.string().meta({ example: "150.00" }),
    waitingPrice: z.string().meta({ example: "75.00" }),
    total: z.string().meta({ example: "275.00" }),
  })
  .meta({ id: "TripExtras" });
export type TripExtras = z.infer<typeof TripExtras>;
