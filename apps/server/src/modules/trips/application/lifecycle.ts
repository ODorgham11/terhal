import {
  tripEventActions,
  type CancelPreview,
  type CancelTrip,
  type TripStatus,
} from "@terhal/contracts";
import { Prisma, type Trip } from "../../../../generated/prisma/client";
import { prisma } from "../../../platform/db/prisma";
import { AppError } from "../../../platform/errors/app-error";
import type { Booker } from "../../../platform/http/authenticate";
import { hasMonthReport } from "../../analytics/index";
import { pricesFor } from "../../pricing/index";
import { cairoMonth, isAssigned } from "../domain/rules";
import { changeTrip, type TripActor } from "./events";
import { onTripCompleted, onTripReopened } from "./hooks";
import { asksBooker, proposeOn } from "./proposals";
import { visibleTo } from "./queries";
import { lockTrip, statusConflict, toSiteTrip, toTrip, tripNotFound, tripSelect } from "./shared";

// The status lifecycle (docs/domains.md, T): one action per route (X9), each a conditional move on the current
// status that writes its event.

export const readTrip = async (id: string) =>
  toTrip(await prisma.trip.findUniqueOrThrow({ where: { id }, select: tripSelect }));

const move = async (
  id: string,
  actor: TripActor,
  {
    action,
    from,
    to,
    check,
    data,
    after,
  }: {
    action: Parameters<typeof changeTrip>[1]["action"];
    from: readonly TripStatus[];
    to: TripStatus;
    check?: (trip: Trip) => void | Promise<void>;
    data?: Parameters<typeof changeTrip>[1]["data"];
    after?: (tx: Prisma.TransactionClient, trip: Trip) => Promise<void>;
  },
) => {
  await prisma.$transaction(async (tx) => {
    const { trip } = await changeTrip(tx, {
      tripId: id,
      actor,
      action,
      from,
      check,
      set: { status: to },
      data,
    });
    await after?.(tx, trip);
  });
  return readTrip(id);
};

// T1 a: staff accept the booking. Only with a price the booker has seen (Trip_priced_before_confirmed backs this up).
export const confirmTrip = (id: string, staffId: string) =>
  move(
    id,
    { staffId },
    {
      action: tripEventActions.CONFIRMED,
      from: ["PENDING"],
      to: "CONFIRMED",
      check: (trip) => {
        if (trip.priceState !== "QUOTED" && trip.priceState !== "ACCEPTED") {
          throw new AppError({
            code: "PRICE_NOT_ACCEPTED",
            status: 409,
            detail: "The booker hasn't accepted a price for this trip yet.",
            extensions: { priceState: trip.priceState },
          });
        }
      },
    },
  );

// T2 a: a driver and a vehicle, or an office. A driver or vehicle already on a trip in progress is refused by the
// database (ASSIGNEE_BUSY). Staff start a trip, or the driver from the report link (T3 d), whose token `guard` checks on
// the locked trip.
export const startTrip = (id: string, actor: TripActor, guard?: (trip: Trip) => void) =>
  move(id, actor, {
    action: tripEventActions.STARTED,
    from: ["CONFIRMED"],
    to: "IN_PROGRESS",
    check: (trip) => {
      guard?.(trip);
      if (!isAssigned(trip)) {
        throw new AppError({
          code: "ASSIGNMENT_REQUIRED",
          status: 409,
          detail: "Assign a driver and a vehicle, or an office, before starting the trip.",
        });
      }
    },
  });

export const endTrip = (id: string, actor: TripActor, guard?: (trip: Trip) => void) =>
  move(id, actor, {
    action: tripEventActions.ENDED,
    from: ["IN_PROGRESS"],
    to: "AWAITING_REPORT",
    check: guard,
  });

// T4 a: staff review the report and complete the trip; the driver ledger hooks in here (D8 a). A trip with a driver needs
// its report first (staff can fill it in); an office trip may complete without one (D9 a).
export const completeTrip = (id: string, staffId: string) =>
  move(
    id,
    { staffId },
    {
      action: tripEventActions.COMPLETED,
      from: ["AWAITING_REPORT"],
      to: "COMPLETED",
      check: async (trip) => {
        if (trip.officeId) return;
        const report = await prisma.tripReport.findUnique({
          where: { tripId: trip.id },
          select: { id: true },
        });
        if (!report) {
          throw new AppError({
            code: "REPORT_REQUIRED",
            status: 409,
            detail: "This trip needs its report before it can be completed.",
          });
        }
      },
      after: (tx, trip) => onTripCompleted(tx, trip, { staffId }),
    },
  );

// --- Cancelling, and the return left on its own (docs/decisions.md, Round-trip prices) ---

// What a return costs on its own when that's more than it's charged now (it was booked with a round trip's discount),
// or null: it has no price of its own, or already costs as much.
const higherOneWayPrice = async (back: Trip) => {
  if (back.totalPrice === null) return null;
  const { outbound } = await pricesFor({
    outbound: { pickupId: back.pickupId, dropoffId: back.dropoffId },
    back: null,
    classId: back.classId,
    car: back.car,
  });
  return outbound !== null && new Prisma.Decimal(outbound).gt(back.totalPrice) ? outbound : null;
};

// What cancelling this trip leaves behind: its return, while that's still to come and costs more on its own. Staff then
// choose whether it takes that price.
export const cancelPreview = async (id: string): Promise<CancelPreview> => {
  const trip = await prisma.trip.findUnique({ where: { id }, include: { subsequentTrip: true } });
  if (!trip) throw tripNotFound();
  const back = trip.subsequentTrip;
  if (!back?.totalPrice || (back.status !== "PENDING" && back.status !== "CONFIRMED")) {
    return { returnTrip: null };
  }
  const oneWayPrice = await higherOneWayPrice(back);
  return {
    returnTrip: oneWayPrice
      ? {
          id: back.id,
          code: back.code,
          status: back.status,
          currentPrice: back.totalPrice.toFixed(2),
          oneWayPrice,
          asksBooker: asksBooker(back),
        }
      : null,
  };
};

const returnNotRepriceable = () =>
  new AppError({
    code: "RETURN_NOT_REPRICEABLE",
    status: 409,
    detail:
      "This trip has no pending return that costs more on its own, so its price can't change. Nothing was cancelled.",
  });

// T7 a: pending, confirmed or in progress (a no-show, a breakdown), with a reason. With `repriceReturn` its pending
// return also takes its one-way price, worked out here: both happen, or neither.
export const cancelTrip = async (
  id: string,
  staffId: string,
  { reason, note, repriceReturn }: CancelTrip,
) => {
  await prisma.$transaction(async (tx) => {
    let back: Trip | undefined;
    if (repriceReturn) {
      const trip = await tx.trip.findUnique({ where: { id } });
      if (!trip) throw tripNotFound();
      back = (await lockBooking(tx, trip)).find((leg) => leg.previousTripId === id);
    }
    await changeTrip(tx, {
      tripId: id,
      actor: { staffId },
      action: tripEventActions.CANCELLED,
      from: ["PENDING", "CONFIRMED", "IN_PROGRESS"],
      set: { status: "CANCELLED" },
      data: { reason, ...(note && { note }) },
    });
    if (!repriceReturn) return;

    // Anything thrown from here undoes the cancellation too.
    if (back?.status !== "PENDING") throw returnNotRepriceable();
    const oneWayPrice = await higherOneWayPrice(back);
    if (!oneWayPrice) throw returnNotRepriceable();
    await proposeOn(tx, {
      tripId: back.id,
      staffId,
      totalPrice: oneWayPrice,
      refuse: returnNotRepriceable,
      data: { withTripId: id },
    });
  });
  return readTrip(id);
};

// T8 a: undoing a start made by mistake.
export const unstartTrip = (id: string, staffId: string) =>
  move(
    id,
    { staffId },
    {
      action: tripEventActions.START_UNDONE,
      from: ["IN_PROGRESS"],
      to: "CONFIRMED",
    },
  );

// T8 a: reopening a completed trip's report, until its month's report (AnalyticsDocument, by the pickup's Cairo month)
// is generated. What completing wrote to the ledger is reversed through the hook.
export const reopenTrip = (id: string, staffId: string) =>
  move(
    id,
    { staffId },
    {
      action: tripEventActions.REOPENED,
      from: ["COMPLETED"],
      to: "AWAITING_REPORT",
      check: async (trip) => {
        const month = cairoMonth(trip.pickupDate);
        if (await hasMonthReport(month)) {
          throw new AppError({
            code: "MONTH_REPORT_GENERATED",
            status: 409,
            detail: "This trip's month already has its report, so the trip can't be reopened.",
            extensions: month,
          });
        }
      },
      after: (tx, trip) => onTripReopened(tx, trip, { staffId }),
    },
  );

// --- The booking a trip belongs to: the trip, the one it returns from and its return ---

// The legs of a booking, outbound first, locked in a fixed order so two changes to one booking can't deadlock.
export const lockBooking = async (tx: Prisma.TransactionClient, trip: Trip) => {
  const ids = new Set([trip.id]);
  if (trip.previousTripId) ids.add(trip.previousTripId);
  const next = await tx.trip.findUnique({
    where: { previousTripId: trip.id },
    select: { id: true },
  });
  if (next) ids.add(next.id);
  for (const id of [...ids].sort()) await lockTrip(tx, id);
  const legs = await tx.trip.findMany({ where: { id: { in: [...ids] } } });
  return legs.sort((a, b) => a.pickupDate.getTime() - b.pickupDate.getTime());
};

// A trip the booker can see, or a 404.
export const findVisible = async (booker: Booker, id: string) => {
  const trip = await prisma.trip.findFirst({ where: { id, ...(await visibleTo(booker)) } });
  if (!trip) throw tripNotFound();
  return trip;
};

const callToCancel = () =>
  new AppError({
    code: "CALL_TO_CANCEL",
    status: 409,
    detail: "This trip is confirmed, so it can't be cancelled online. Please call us to cancel it.",
  });

const STARTED: readonly TripStatus[] = ["IN_PROGRESS", "AWAITING_REPORT", "COMPLETED"];

// A customer or a guest cancelling on the site (T6, R3 a). Only pending trips: a confirmed one has to be cancelled by
// phone. The whole booking goes, both legs, or only the return when the outbound has already started.
export const cancelOnline = async (booker: Booker, id: string, reason?: string) => {
  const found = await findVisible(booker, id);
  const actor: TripActor = booker;
  const cancelled = await prisma.$transaction(async (tx) => {
    const legs = await lockBooking(tx, found);
    const target = legs.find((leg) => leg.id === id) ?? found;
    if (target.status === "CONFIRMED") throw callToCancel();
    if (target.status !== "PENDING")
      throw statusConflict(target.status, "Only a pending trip can be cancelled.");

    // A leg that started (the outbound, say) stays as it is; the rest goes.
    const going = legs.filter((leg) => leg.status !== "CANCELLED" && !STARTED.includes(leg.status));
    if (going.some((leg) => leg.status === "CONFIRMED")) throw callToCancel();

    for (const leg of going) {
      await changeTrip(tx, {
        tripId: leg.id,
        actor,
        action: tripEventActions.CANCELLED,
        from: ["PENDING"],
        set: { status: "CANCELLED" },
        data: {
          reason: "CUSTOMER_REQUEST",
          ...(reason && { note: reason }),
          ...(leg.id !== id && { withTripId: id }),
        },
      });
    }
    return going.map((leg) => leg.id);
  });
  const rows = await prisma.trip.findMany({
    where: { id: { in: cancelled } },
    orderBy: { pickupDate: "asc" },
    select: tripSelect,
  });
  return { data: rows.map(toSiteTrip) };
};
