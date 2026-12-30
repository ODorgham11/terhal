import { tripEventActions } from "@terhal/contracts";
import type { Job } from "bullmq";
import type { Trip } from "../../../../generated/prisma/client";
import { prisma } from "../../../platform/db/prisma";
import { AppError } from "../../../platform/errors/app-error";
import { runGated } from "../../../platform/jobs/gate";
import { logger } from "../../../platform/logger/logger";
import { isAssigned, overdueAt, overdueBefore } from "../domain/rules";
import { changeTrip, TRIPS_SIGNAL, type SystemJob } from "./events";
import { statusConflict } from "./shared";

// The trips' background jobs, run by the worker on a schedule. Each is idempotent: it moves only trips still in the
// status it looks for, one conditional change per trip, so a retry or a second run in parallel changes nothing twice.

// A trip someone moved meanwhile is skipped, not an error; so are the other codes given.
const skipMoved = async (change: () => Promise<unknown>, skip: readonly string[] = []) => {
  try {
    await change();
    return 1;
  } catch (error) {
    if (
      error instanceof AppError &&
      (error.code === "TRIP_STATUS_CONFLICT" || skip.includes(error.code))
    ) {
      return 0;
    }
    throw error;
  }
};

// A job lists the trips that are due, then changes them one by one, so staff may have moved, unassigned or switched one
// off since. Asked again on the locked trip: one that's no longer due is skipped.
const stillDue = (due: (trip: Trip) => boolean) => (trip: Trip) => {
  if (!due(trip)) throw statusConflict(trip.status, "The trip isn't due any more.");
};

const BATCH = 200;

// T5 a and Q3: a pending trip still unconfirmed (or still without an accepted price) at its pickup time is cancelled.
// A trip booked after its pickup time (staff recording one that already happened, `backdated`) is left alone.
const expirable = () => ({
  status: "PENDING" as const,
  createdAt: { lt: prisma.trip.fields.pickupDate },
});

export const expirePendingTrips = async (now = new Date()) => {
  const system: SystemJob = "expire-pending-trips";
  let moved = 0;
  for (;;) {
    const due = await prisma.trip.findMany({
      where: { ...expirable(), pickupDate: { lte: now } },
      orderBy: { pickupDate: "asc" },
      take: BATCH,
      select: { id: true },
    });
    for (const trip of due) {
      moved += await skipMoved(() =>
        prisma.$transaction((tx) =>
          changeTrip(tx, {
            tripId: trip.id,
            actor: { system },
            action: tripEventActions.CANCELLED,
            from: ["PENDING"],
            check: stillDue(
              ({ createdAt, pickupDate }) => createdAt < pickupDate && pickupDate <= now,
            ),
            set: { status: "CANCELLED" },
            data: ({ priceState }) => ({
              reason:
                priceState === "REQUESTED" || priceState === "PROPOSED"
                  ? "PRICE_NOT_SETTLED"
                  : "NOT_CONFIRMED",
            }),
          }),
        ),
      );
    }
    if (due.length < BATCH) break;
  }
  logger.info({ job: system, moved }, "expired pending trips");
  return moved;
};

// T3 d: an assigned trip, confirmed or in progress, not ended 12 hours after its pickup moves to awaiting report, so
// nothing gets stuck when nobody ends it.
const advanceable = () => ({
  status: { in: ["CONFIRMED" as const, "IN_PROGRESS" as const] },
  OR: [{ officeId: { not: null } }, { driverId: { not: null }, vehicleId: { not: null } }],
});

export const advanceOverdueTrips = async (now = new Date()) => {
  const system: SystemJob = "advance-overdue-trips";
  let moved = 0;
  for (;;) {
    const due = await prisma.trip.findMany({
      where: { ...advanceable(), pickupDate: { lte: overdueBefore(now) } },
      orderBy: { pickupDate: "asc" },
      take: BATCH,
      select: { id: true },
    });
    for (const trip of due) {
      moved += await skipMoved(() =>
        prisma.$transaction((tx) =>
          changeTrip(tx, {
            tripId: trip.id,
            actor: { system },
            action: tripEventActions.ENDED,
            from: ["CONFIRMED", "IN_PROGRESS"],
            check: stillDue((due) => isAssigned(due) && due.pickupDate <= overdueBefore(now)),
            set: { status: "AWAITING_REPORT" },
            data: { reason: "OVERDUE" },
          }),
        ),
      );
    }
    if (due.length < BATCH) break;
  }
  logger.info({ job: system, moved }, "advanced overdue trips");
  return moved;
};

// Automatic trips (docs/decisions.md, Automatic trips): with autoRun on and a duration, a confirmed, assigned trip is
// started at its pickup, and a started one ended its duration after the pickup. A trip whose driver or vehicle is still
// on another trip in progress is left for now: that trip ending is a change, so the job looks again then.
const startable = () => ({
  ...advanceable(),
  status: "CONFIRMED" as const,
  autoRun: true,
  durationMinutes: { not: null },
});

export const startDueTrips = async (now = new Date()) => {
  const system: SystemJob = "start-due-trips";
  let moved = 0;
  const waiting: string[] = [];
  for (;;) {
    const due = await prisma.trip.findMany({
      where: { ...startable(), pickupDate: { lte: now }, id: { notIn: waiting } },
      orderBy: { pickupDate: "asc" },
      take: BATCH,
      select: { id: true },
    });
    for (const trip of due) {
      const started = await skipMoved(
        () =>
          prisma.$transaction((tx) =>
            changeTrip(tx, {
              tripId: trip.id,
              actor: { system },
              action: tripEventActions.STARTED,
              from: ["CONFIRMED"],
              check: stillDue(
                (due) =>
                  due.autoRun &&
                  due.durationMinutes !== null &&
                  isAssigned(due) &&
                  due.pickupDate <= now,
              ),
              set: { status: "IN_PROGRESS" },
              data: { reason: "AUTOMATIC" },
            }),
          ),
        ["ASSIGNEE_BUSY"],
      );
      if (started === 0) waiting.push(trip.id);
      moved += started;
    }
    if (due.length < BATCH) break;
  }
  logger.info({ job: system, moved, waiting: waiting.length }, "started due trips");
  return moved;
};

// Started automatic trips whose pickup plus duration has passed, earliest first. Prisma can't add a column to a date in
// a filter, so this one is SQL. The columns are UTC timestamps without a zone, so `now` goes in as one too.
const endable = (now: Date, take: number) => prisma.$queryRaw<{ id: string }[]>`
  SELECT "id" FROM "Trip"
  WHERE "status" = 'IN_PROGRESS' AND "autoRun" AND "durationMinutes" IS NOT NULL
    AND "pickupDate" + make_interval(mins => "durationMinutes")
      <= (to_timestamp(${now.getTime()} / 1000.0) AT TIME ZONE 'UTC')
  ORDER BY "pickupDate" ASC, "id" ASC
  LIMIT ${take}`;

export const endDueTrips = async (now = new Date()) => {
  const system: SystemJob = "end-due-trips";
  let moved = 0;
  for (;;) {
    const due = await endable(now, BATCH);
    for (const trip of due) {
      moved += await skipMoved(() =>
        prisma.$transaction((tx) =>
          changeTrip(tx, {
            tripId: trip.id,
            actor: { system },
            action: tripEventActions.ENDED,
            from: ["IN_PROGRESS"],
            check: stillDue(
              ({ autoRun, durationMinutes, pickupDate }) =>
                autoRun &&
                durationMinutes !== null &&
                pickupDate.getTime() + durationMinutes * 60_000 <= now.getTime(),
            ),
            set: { status: "AWAITING_REPORT" },
            data: { reason: "AUTOMATIC" },
          }),
        ),
      );
    }
    if (due.length < BATCH) break;
  }
  logger.info({ job: system, moved }, "ended due trips");
  return moved;
};

// When each job next has work without any trip changing: the earliest pickup still pending, the earliest assigned trip
// becoming overdue. One left behind (a conflict skipped it) is already due, so the job runs again next time.
const nextExpiry = async () =>
  (
    await prisma.trip.findFirst({
      where: expirable(),
      orderBy: { pickupDate: "asc" },
      select: { pickupDate: true },
    })
  )?.pickupDate ?? null;

const nextOverdue = async () => {
  const trip = await prisma.trip.findFirst({
    where: advanceable(),
    orderBy: { pickupDate: "asc" },
    select: { pickupDate: true },
  });
  return trip ? overdueAt(trip.pickupDate) : null;
};

// The next automatic start still ahead. One already due is either started by now or waits on another trip, whose change
// wakes the job.
const nextStart = async (now = new Date()) =>
  (
    await prisma.trip.findFirst({
      where: { ...startable(), pickupDate: { gt: now } },
      orderBy: { pickupDate: "asc" },
      select: { pickupDate: true },
    })
  )?.pickupDate ?? null;

const nextEnd = async () => {
  const [row] = await prisma.$queryRaw<{ endsAt: Date }[]>`
    SELECT MIN("pickupDate" + make_interval(mins => "durationMinutes")) AS "endsAt" FROM "Trip"
    WHERE "status" = 'IN_PROGRESS' AND "autoRun" AND "durationMinutes" IS NOT NULL`;
  return row?.endsAt ?? null;
};

// What the worker schedules: each job by name, how often it runs, what it does, and when it next has work. The
// scheduler ids are the job names, so redeploying replaces the schedule instead of adding another. Each run goes through
// the job gate: it only queries Postgres if a trip changed or a trip is due (platform/jobs/gate.ts).
export const tripJobs = {
  "expire-pending-trips": { every: 60_000, run: expirePendingTrips, next: nextExpiry },
  "advance-overdue-trips": { every: 5 * 60_000, run: advanceOverdueTrips, next: nextOverdue },
  "start-due-trips": { every: 60_000, run: startDueTrips, next: nextStart },
  "end-due-trips": { every: 60_000, run: endDueTrips, next: nextEnd },
} satisfies Record<
  SystemJob,
  { every: number; run: () => Promise<number>; next: () => Promise<Date | null> }
>;

export const processTripJob = async (job: Job) => {
  const name = job.name as SystemJob;
  const entry = tripJobs[name] as (typeof tripJobs)[SystemJob] | undefined;
  if (!entry) throw new Error(`Unknown trips job: ${job.name}`);
  await runGated({ job: name, signal: TRIPS_SIGNAL }, async () => {
    await entry.run();
    return entry.next();
  });
};
