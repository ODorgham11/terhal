"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BOOKING_HORIZON_DAYS,
  BOOKING_LEAD_HOURS,
  earliestReturn,
  PICKUP_GRID_MINUTES,
  type QuoteOption,
  type SiteQuoteRequest,
} from "@terhal/contracts";
import { cairoInstant } from "@/components/staff/booking/cairo";
import { call, siteApi } from "@/lib/api";
import type { BookingDraft } from "./draft";

// What every class and car costs for the draft's route and load, once both ends are picked. The quote is stateless:
// booking checks the price again and answers PRICE_CHANGED if it moved.
export function useQuote(draft: BookingDraft) {
  const request = useMemo<SiteQuoteRequest | null>(
    () =>
      draft.pickup && draft.dropoff
        ? {
            pickup: draft.pickup.pin,
            dropoff: draft.dropoff.pin,
            passengers: draft.passengers,
            largeLuggage: draft.largeLuggage,
            mediumLuggage: draft.mediumLuggage,
            smallLuggage: draft.smallLuggage,
            ...(draft.withReturn && { return: {} }),
          }
        : null,
    [
      draft.pickup,
      draft.dropoff,
      draft.passengers,
      draft.largeLuggage,
      draft.mediumLuggage,
      draft.smallLuggage,
      draft.withReturn,
    ],
  );

  return useQuery({
    queryKey: ["site", "quote", request],
    queryFn: () =>
      request
        ? call(siteApi.quotes.$post({ json: request }))
        : Promise.reject(new Error("No route yet")),
    enabled: request !== null,
    staleTime: 60_000,
    retry: false,
  });
}

// One class with its car bodies, as the class step lists them.
export type ClassChoice = {
  id: string;
  nameEn: string;
  nameAr: string;
  descriptionEn: string | null;
  descriptionAr: string | null;
  options: QuoteOption[];
  // The cheapest body the load fits in, for "from EGP …", there and back when there's a way back; null when every body that fits is priced on request.
  from: string | null;
  // Some body fits the passengers and luggage.
  fits: boolean;
};

export function classChoices(options: QuoteOption[], withReturn: boolean): ClassChoice[] {
  const byClass = new Map<string, ClassChoice>();
  for (const option of options) {
    const choice = byClass.get(option.class.id) ?? {
      ...option.class,
      options: [],
      from: null,
      fits: false,
    };
    choice.options.push(option);
    if (option.fits) {
      choice.fits = true;
      const total = optionTotal(option, withReturn);
      if (total !== null && (choice.from === null || total < Number(choice.from))) {
        choice.from = String(total);
      }
    }
    byClass.set(option.class.id, choice);
  }
  return [...byClass.values()];
}

// What an option costs for the whole booking: the way there, plus the way back when there is one. Null when either leg
// has no price (booked on request).
export function optionTotal(option: QuoteOption, withReturn: boolean): number | null {
  if (option.price === null) return null;
  if (!withReturn) return Number(option.price);
  return option.returnPrice === null ? null : Number(option.price) + Number(option.returnPrice);
}

// The pickup instant the draft names, and whether the API will take it: 2 hours to 90 days ahead, on a quarter hour.
export function pickupInstant(date: string | null, time: string | null) {
  return date && time ? cairoInstant(date, time) : null;
}

export type PickupProblem =
  "missing" | "tooSoon" | "tooFar" | "offGrid" | "beforeOutbound" | "beforeArrival";

export function pickupProblem(at: Date | null, after?: Date | null): PickupProblem | null {
  if (!at) return "missing";
  const now = Date.now();
  // UTC minutes: Cairo is a whole number of hours off UTC, and the browser may not be.
  if (at.getUTCMinutes() % PICKUP_GRID_MINUTES !== 0) return "offGrid";
  if (after && at.getTime() <= after.getTime()) return "beforeOutbound";
  if (at.getTime() < now + BOOKING_LEAD_HOURS * 3_600_000) return "tooSoon";
  if (at.getTime() > now + BOOKING_HORIZON_DAYS * 86_400_000) return "tooFar";
  return null;
}

// The first time the way back can start: once the car could have reached the drop-off.
export function returnFrom(draft: BookingDraft): Date | null {
  const outbound = pickupInstant(draft.date, draft.time);
  if (!outbound || !draft.pickup || !draft.dropoff) return outbound;
  return earliestReturn(outbound, draft.pickup.pin, draft.dropoff.pin);
}

export function returnProblem(draft: BookingDraft): PickupProblem | null {
  const at = pickupInstant(draft.returnDate, draft.returnTime);
  const problem = pickupProblem(at, pickupInstant(draft.date, draft.time));
  if (problem) return problem;
  const from = returnFrom(draft);
  return at && from && at < from ? "beforeArrival" : null;
}
