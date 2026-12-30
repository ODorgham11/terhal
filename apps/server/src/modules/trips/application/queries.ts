import {
  normalizeSearch,
  type ListCustomerTrips,
  type ListFleetTrips,
  type ListSiteTrips,
  type ListTrips,
  type TripDetail,
  type TripEvent,
  type TripEventAction,
  type TripOverview,
  type TripOverviewTrips,
} from "@terhal/contracts";
import { Prisma } from "../../../../generated/prisma/client";
import { cached } from "../../../platform/cache/cache";
import { POLLED_TAG, POLLED_TTL } from "../../../platform/cache/tags";
import { prisma } from "../../../platform/db/prisma";
import type { Booker } from "../../../platform/http/authenticate";
import { sameGuest } from "../../../platform/http/guest-identity";
import { LIVE_STATUSES, cairoDayStart } from "../domain/rules";
import { leftBehind } from "./round-trips";
import { runLinkSelect, toRunTripLink } from "./run-links";
import {
  customerTripSelect,
  fleetTripSelect,
  pageArgs,
  toCustomerTrip,
  toFleetTrip,
  toPage,
  toSiteTrip,
  toTrip,
  tripNotFound,
  tripSelect,
} from "./shared";

const order = [
  { pickupDate: "desc" },
  { id: "desc" },
] satisfies Prisma.TripOrderByWithRelationInput[];

const soonest = [
  { pickupDate: "asc" },
  { id: "asc" },
] satisfies Prisma.TripOrderByWithRelationInput[];

// --- On the site ---

// A customer sees the trips they booked (staff bookings for them included); a verified guest, every guest trip booked
// with the same confirmed contact (B11 b), from any session.
export const visibleTo = (booker: Booker): Prisma.TripWhereInput =>
  "customerId" in booker
    ? { customerId: booker.customerId }
    : { guestSession: sameGuest(booker.identity) };

export const listSiteTrips = async (booker: Booker, { status, cursor, limit }: ListSiteTrips) => {
  const rows = await prisma.trip.findMany({
    where: { ...visibleTo(booker), status },
    orderBy: order,
    ...pageArgs(limit, cursor),
    select: tripSelect,
  });
  return toPage(rows, limit, toSiteTrip);
};

export const getSiteTrip = async (booker: Booker, id: string) => {
  const row = await prisma.trip.findFirst({
    where: { id, ...visibleTo(booker) },
    select: tripSelect,
  });
  if (!row) throw tripNotFound();
  return toSiteTrip(row);
};

// --- In the dashboard ---

const UNASSIGNED: Prisma.TripWhereInput = {
  status: { in: ["PENDING", "CONFIRMED"] },
  officeId: null,
  OR: [{ driverId: null }, { vehicleId: null }],
};

// Newest pickup first, or soonest first for `upcoming`. Every word of `q` must match the code, the passenger's name or
// their phone.
export const listTrips = async (
  {
    status,
    from,
    to,
    q,
    driverId,
    vehicleId,
    officeId,
    unassigned,
    upcoming,
    cursor,
    limit,
  }: ListTrips,
  now = new Date(),
) => {
  const words = q ? normalizeSearch(q).split(" ").filter(Boolean) : [];
  const since = from ? new Date(from) : upcoming ? cairoDayStart(now) : undefined;
  const rows = await prisma.trip.findMany({
    where: {
      status,
      driverId,
      vehicleId,
      officeId,
      ...((since ?? to) && {
        pickupDate: { ...(since && { gte: since }), ...(to && { lt: new Date(to) }) },
      }),
      AND: [
        ...(upcoming ? [{ status: { notIn: ["COMPLETED" as const, "CANCELLED" as const] } }] : []),
        ...words.map((word) => ({
          OR: [
            { code: { contains: word, mode: "insensitive" as const } },
            { clientName: { contains: word, mode: "insensitive" as const } },
            { clientPhone: { contains: word } },
            { clientSecondPhone: { contains: word } },
          ],
        })),
        ...(unassigned ? [UNASSIGNED] : []),
      ],
    },
    orderBy: upcoming ? soonest : order,
    ...pageArgs(limit, cursor),
    select: tripSelect,
  });
  return toPage(rows, limit, toTrip);
};

const name = (who: { firstName: string; lastName: string } | null) =>
  who ? `${who.firstName} ${who.lastName}` : "";

const toEvent = (
  row: Prisma.TripEventGetPayload<{
    include: {
      staff: { select: { firstName: true; lastName: true } };
      customer: { select: { firstName: true; lastName: true } };
      guestSession: { select: { firstName: true; lastName: true } };
      driver: { select: { firstName: true; lastName: true } };
    };
  }>,
): TripEvent => {
  const actor: TripEvent["actor"] = row.staffId
    ? { type: "STAFF", id: row.staffId, name: name(row.staff) }
    : row.customerId
      ? { type: "CUSTOMER", id: row.customerId, name: name(row.customer) }
      : row.guestSessionId
        ? { type: "GUEST", id: row.guestSessionId, name: name(row.guestSession) }
        : row.driverId
          ? { type: "DRIVER", id: row.driverId, name: name(row.driver) }
          : { type: "SYSTEM", id: null, name: row.system ?? "" };
  return {
    id: row.id,
    action: row.action as TripEventAction,
    actor,
    data: (row.data ?? null) as Record<string, unknown> | null,
    createdAt: row.createdAt.toISOString(),
  };
};

const linkSelect = { id: true, code: true, status: true, pickupDate: true } as const;

const toLink = (row: Prisma.TripGetPayload<{ select: typeof linkSelect }> | null) =>
  row && {
    id: row.id,
    code: row.code,
    status: row.status,
    pickupDate: row.pickupDate.toISOString(),
  };

// The trip with its linked trips, the driver's report and its run, in one statement (relation joins), and its history
// (oldest first) beside it.
const detailSelect = {
  ...tripSelect,
  previousTrip: {
    select: {
      ...linkSelect,
      // When it was cancelled, however that happened (leftBehind).
      events: {
        where: { data: { path: ["to"], equals: "CANCELLED" } },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { createdAt: true },
      },
    },
  },
  subsequentTrip: { select: linkSelect },
  report: { include: { expenses: true } },
  run: {
    select: {
      id: true,
      submittedAt: true,
      trips: {
        select: runLinkSelect,
        orderBy: [{ pickupDate: "asc" }, { id: "asc" }],
      },
    },
  },
} satisfies Prisma.TripSelect;

const actorName = { select: { firstName: true, lastName: true } };

export const getTrip = async (id: string): Promise<TripDetail> => {
  const [row, events] = await Promise.all([
    prisma.trip.findUnique({ where: { id }, select: detailSelect }),
    prisma.tripEvent.findMany({
      where: { tripId: id },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      include: {
        staff: actorName,
        customer: actorName,
        guestSession: actorName,
        driver: actorName,
      },
    }),
  ]);
  if (!row) throw tripNotFound();
  const { previousTrip, subsequentTrip: returnTrip, report, run } = row;
  const history = events.map(toEvent);

  return {
    ...toTrip(row),
    events: history,
    previousTrip: toLink(previousTrip),
    returnTrip: toLink(returnTrip),
    run: run && {
      id: run.id,
      submitted: run.submittedAt !== null,
      trips: run.trips.map(toRunTripLink),
    },
    phoneUnverified: row.guestSession?.verifyBy === "EMAIL",
    leftBehind: await leftBehind(
      row,
      history,
      previousTrip && {
        status: previousTrip.status,
        cancelledAt: previousTrip.events[0]?.createdAt,
      },
    ),
    report: report && {
      startedAt: report.startedAt.toISOString(),
      vehiclePickup: report.vehiclePickup,
      startMileage: report.startMileage,
      pickupAt: report.pickupAt.toISOString(),
      dropoffAt: report.dropoffAt.toISOString(),
      vehicleDropoff: report.vehicleDropoff,
      endedAt: report.endedAt.toISOString(),
      endMileage: report.endMileage,
      extraStops: report.extraStops,
      waitingMinutes: report.waitingMinutes,
      expenses: report.expenses.map((expense) => ({
        id: expense.id,
        type: expense.type,
        amount: expense.amount.toFixed(2),
        notes: expense.notes,
      })),
      updatedAt: report.updatedAt.toISOString(),
    },
  };
};

// The dashboard's front page: what needs attention now. Days are Cairo's (X4).
export const overview = (now = new Date()): Promise<TripOverview> => {
  const today = cairoDayStart(now);
  return cached(
    `overview:counts:${today.toISOString()}`,
    { ttl: POLLED_TTL, tags: [POLLED_TAG.trips] },
    () => countOverview(now),
  );
};

const countOverview = async (now: Date): Promise<TripOverview> => {
  const today = cairoDayStart(now);
  const tomorrow = cairoDayStart(now, 1);
  const dayAfter = cairoDayStart(now, 2);
  const notCancelled = { not: "CANCELLED" } as const;

  const [todays, tomorrows, unassigned, inProgress, awaitingReport, overdue, priceRequests] =
    await Promise.all([
      prisma.trip.count({
        where: { status: notCancelled, pickupDate: { gte: today, lt: tomorrow } },
      }),
      prisma.trip.count({
        where: { status: notCancelled, pickupDate: { gte: tomorrow, lt: dayAfter } },
      }),
      prisma.trip.count({ where: UNASSIGNED }),
      prisma.trip.count({ where: { status: "IN_PROGRESS" } }),
      prisma.trip.count({ where: { status: "AWAITING_REPORT" } }),
      prisma.trip.count({
        where: { status: { in: ["PENDING", "CONFIRMED"] }, pickupDate: { lt: now } },
      }),
      prisma.trip.count({ where: { status: "PENDING", priceState: "REQUESTED" } }),
    ]);

  return {
    today: todays,
    tomorrow: tomorrows,
    unassigned,
    inProgress,
    awaitingReport,
    overdue,
    priceRequests,
  };
};

// The front page's lists, in one request and cached like its counts.
export const overviewTrips = (now = new Date()): Promise<TripOverviewTrips> => {
  const today = cairoDayStart(now);
  return cached(
    `overview:trips:${today.toISOString()}`,
    { ttl: POLLED_TTL, tags: [POLLED_TAG.trips] },
    async () => {
      const [needsAction, todays, onTheRoad] = await Promise.all([
        prisma.trip.findMany({
          where: {
            OR: [
              { status: { in: ["PENDING", "AWAITING_REPORT"] } },
              { status: "CONFIRMED", driverId: null, officeId: null },
            ],
          },
          orderBy: soonest,
          take: 6,
          select: tripSelect,
        }),
        prisma.trip.findMany({
          where: {
            status: { not: "CANCELLED" },
            pickupDate: { gte: today, lt: cairoDayStart(now, 1) },
          },
          orderBy: soonest,
          take: 100,
          select: tripSelect,
        }),
        prisma.trip.findMany({
          where: { status: "IN_PROGRESS" },
          orderBy: soonest,
          take: 20,
          select: tripSelect,
        }),
      ]);
      return {
        needsAction: needsAction.map(toTrip),
        today: todays.map(toTrip),
        onTheRoad: onTheRoad.map(toTrip),
      };
    },
  );
};

// --- For the fleet and customers modules ---

// The trips handed to an office that are still live, soonest first (at most 100).
export const liveOfficeTrips = async (officeId: string) => {
  const rows = await prisma.trip.findMany({
    where: { officeId, status: { in: [...LIVE_STATUSES] } },
    orderBy: [{ pickupDate: "asc" }, { id: "asc" }],
    take: 100,
    select: fleetTripSelect,
  });
  return rows.map(toFleetTrip);
};

// A driver's trips, newest pickup first, a page at a time.
export const driverTrips = async (driverId: string, { limit, cursor, status }: ListFleetTrips) => {
  const rows = await prisma.trip.findMany({
    where: { driverId, status },
    orderBy: order,
    ...pageArgs(limit, cursor),
    select: fleetTripSelect,
  });
  return toPage(rows, limit, toFleetTrip);
};

const noTrips = () => ({
  tripCount: 0,
  completedCount: 0,
  cancelledCount: 0,
  totalSpent: "0.00",
  lastTripAt: null as string | null,
});

// For each customer: how many trips they booked, completed and cancelled, what the completed ones came to, and the
// latest completed pickup. One grouped query for a whole page of customers.
export const customerTripTotals = async (customerIds: string[]) => {
  const groups = await prisma.trip.groupBy({
    by: ["customerId", "status"],
    where: { customerId: { in: customerIds } },
    _count: { _all: true },
    _sum: { totalPrice: true, extrasPrice: true },
    _max: { pickupDate: true },
  });
  const totals = new Map(customerIds.map((id) => [id, noTrips()]));
  for (const group of groups) {
    const total = group.customerId ? totals.get(group.customerId) : undefined;
    if (!total) continue;
    total.tripCount += group._count._all;
    if (group.status === "CANCELLED") total.cancelledCount += group._count._all;
    // Grouped by status too, so a customer has one completed group: its sum and latest pickup are theirs.
    if (group.status === "COMPLETED") {
      total.completedCount = group._count._all;
      // A trip charges its price and its extras.
      total.totalSpent = new Prisma.Decimal(group._sum.totalPrice ?? 0)
        .plus(group._sum.extrasPrice ?? 0)
        .toFixed(2);
      total.lastTripAt = group._max.pickupDate?.toISOString() ?? null;
    }
  }
  return (customerId: string) => totals.get(customerId) ?? noTrips();
};

// The trips a customer booked (staff bookings for them included), newest pickup first, a page at a time.
export const customerTrips = async (
  customerId: string,
  { status, cursor, limit }: ListCustomerTrips,
) => {
  const rows = await prisma.trip.findMany({
    where: { customerId, status },
    orderBy: order,
    ...pageArgs(limit, cursor),
    select: customerTripSelect,
  });
  return toPage(rows, limit, toCustomerTrip);
};

// A driver's completed trips whose report ended in [start, end), and the kilometres driven on them.
export const driverCompletedTrips = async (driverId: string, start: Date, end: Date) => {
  const rows = await prisma.trip.findMany({
    where: { driverId, status: "COMPLETED", report: { endedAt: { gte: start, lt: end } } },
    select: { report: { select: { startMileage: true, endMileage: true } } },
  });
  const kilometres = rows.reduce(
    (total, { report }) => total + (report ? report.endMileage - report.startMileage : 0),
    0,
  );
  return { tripsCompleted: rows.length, kilometres };
};
