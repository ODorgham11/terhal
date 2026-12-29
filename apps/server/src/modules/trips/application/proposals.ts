import { tripEventActions } from "@terhal/contracts";
import type { Prisma, Trip } from "../../../../generated/prisma/client";
import type { AppError } from "../../../platform/errors/app-error";
import { changeTrip, type TripEventData } from "./events";

// Whether a trip's booker has to accept a new price before the trip can be confirmed. Not on a trip a staff member
// booked: they agreed it with the customer on the phone, so it goes straight to ACCEPTED.
export const asksBooker = (trip: Pick<Trip, "staffId">) => trip.staffId === null;

// Staff putting a new price on a pending trip, wherever it comes from (a proposal, a return that lost its outbound).
export const proposeOn = (
  tx: Prisma.TransactionClient,
  {
    tripId,
    staffId,
    totalPrice,
    refuse,
    data,
  }: {
    tripId: string;
    staffId: string;
    totalPrice: string;
    // What to throw when the trip isn't pending.
    refuse: (trip: Trip) => AppError;
    data?: TripEventData;
  },
) =>
  changeTrip(tx, {
    tripId,
    actor: { staffId },
    action: tripEventActions.PRICE_PROPOSED,
    from: ["PENDING"],
    refuse,
    set: (current) => ({
      totalPrice,
      priceState: asksBooker(current) ? "PROPOSED" : "ACCEPTED",
    }),
    data,
    always: true,
  });
