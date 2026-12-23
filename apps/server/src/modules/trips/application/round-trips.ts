import { tripEventActions, type TripDetail, type TripEvent } from "@terhal/contracts";
import { Prisma, type Trip } from "../../../../generated/prisma/client";
import { pricesFor } from "../../pricing/index";

// A return whose outbound is cancelled: it was booked with a round trip's discount, and may cost more on its own
// (docs/decisions.md, Round-trip prices). Its price never changes by itself: these only tell staff.

// What a return costs on its own when that's more than it's charged now, or null: it has no price of its own, or already
// costs as much.
export const higherOneWayPrice = async (
  back: Pick<Trip, "totalPrice" | "pickupId" | "dropoffId" | "classId" | "car">,
) => {
  if (back.totalPrice === null) return null;
  const { outbound } = await pricesFor({
    outbound: { pickupId: back.pickupId, dropoffId: back.dropoffId },
    back: null,
    classId: back.classId,
    car: back.car,
  });
  return outbound !== null && new Prisma.Decimal(outbound).gt(back.totalPrice) ? outbound : null;
};

// Staff put a price on the trip: a proposal (the same price again is a decision too), or an edit that changed it.
const setsPrice = ({ action, data }: TripEvent) =>
  action === tripEventActions.PRICE_PROPOSED ||
  (action === tripEventActions.UPDATED &&
    "totalPrice" in ((data?.changes ?? {}) as Record<string, unknown>));

// For the trip's own page: the one-way price of a return that lost its outbound, however it did (cancelled with the box
// unticked, expired, its price declined). Null once staff have set the return's price since, which includes in the same
// change as the cancellation.
export const leftBehind = async (
  back: Parameters<typeof higherOneWayPrice>[0] & Pick<Trip, "status">,
  events: TripEvent[],
  outbound: { status: string; cancelledAt: Date | undefined } | null,
): Promise<TripDetail["leftBehind"]> => {
  if (outbound?.status !== "CANCELLED" || back.totalPrice === null) return null;
  if (back.status !== "PENDING" && back.status !== "CONFIRMED") return null;
  const { cancelledAt } = outbound;
  const settled =
    cancelledAt !== undefined &&
    events.some((event) => setsPrice(event) && new Date(event.createdAt) >= cancelledAt);
  if (settled) return null;
  const oneWayPrice = await higherOneWayPrice(back);
  return oneWayPrice ? { oneWayPrice, currentPrice: back.totalPrice.toFixed(2) } : null;
};
