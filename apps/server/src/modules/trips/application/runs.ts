import {
  RUN_MAX_TRIPS,
  RUN_WINDOW_HOURS,
  STAFF_ONLY_EXPENSES,
  tripEventActions,
  type DriverTrip,
  type RunReport,
  type RunTripLink,
  type SubmitRunReport,
  type TripRun,
  type TripStatus,
} from "@terhal/contracts";
import type { Prisma, Trip } from "../../../../generated/prisma/client";
import { prisma } from "../../../platform/db/prisma";
import { AppError } from "../../../platform/errors/app-error";
import { validationFailed } from "../../../platform/errors/validation";
import { changeTrip, recordTripEvent, type TripActor } from "./events";
import {
  driverTripViews,
  recordCashPayment,
  reportInclude,
  toReport,
  writeReport,
  type ReportFields,
} from "./report";
import { checkReportToken, linkInvalid, tripForToken } from "./report-link";
import { lockTrip, statusConflict, tripNotFound } from "./shared";

// Runs (docs/decisions.md, Runs): two or more trips one driver does in one outing with one car, back to back. The run
// holds the outing (the car taken and brought back, the mileage, the shared costs); each trip keeps its own status,
// times, cash and fee, and its own report, generated from the run's when that's sent. The driver puts trips together
// from the link; staff can too, also once the run is under way, until its report is sent.

type Tx = Prisma.TransactionClient;
type Client = Tx | typeof prisma;

const HOUR = 60 * 60 * 1000;

// Trips that can be in a run: the driver has them and hasn't reported them yet.
const RUN_STATUSES: readonly TripStatus[] = ["CONFIRMED", "IN_PROGRESS", "AWAITING_REPORT"];

export const runReportRequired = () =>
  new AppError({
    code: "RUN_REPORT_REQUIRED",
    status: 409,
    detail: "This trip is one of a run's: its report is the run's, sent or changed as one.",
  });

const notJoinable = (detail: string) =>
  new AppError({ code: "RUN_NOT_JOINABLE", status: 422, detail });

// Trips in pickup order, the order the driver does them in.
const inOrder = {
  orderBy: [{ pickupDate: "asc" }, { id: "asc" }],
} satisfies Prisma.TripFindManyArgs;

const runTrips = (client: Client, runId: string) =>
  client.trip.findMany({ where: { runId }, ...inOrder });

// Locks a run's trips, in id order so two changes to one run wait for each other instead of deadlocking.
const lockRun = async (tx: Tx, runId: string) => {
  await tx.$queryRaw`SELECT "id" FROM "Trip" WHERE "runId" = ${runId} ORDER BY "id" FOR UPDATE`;
};

const hasReport = async (client: Client, tripId: string) =>
  (await client.tripReport.findUnique({ where: { tripId }, select: { id: true } })) !== null;

// Why `other` can't be done in one outing with `trip`, or null when it can.
const joinProblem = async (client: Client, trip: Trip, other: Trip) => {
  if (trip.id === other.id) return "A trip can't join itself.";
  for (const [which, candidate] of [
    ["This trip", trip],
    [other.code, other],
  ] as const) {
    if (!candidate.driverId) return `${which} has no driver.`;
    if (candidate.officeId) return `${which} is handed to an office.`;
    if (!RUN_STATUSES.includes(candidate.status))
      return `${which} is ${candidate.status.toLowerCase()}.`;
    if (!candidate.runId && (await hasReport(client, candidate.id))) {
      return `${which} already has its report.`;
    }
  }
  if (trip.driverId !== other.driverId) return `${other.code} has another driver.`;
  if (trip.vehicleId !== other.vehicleId) return `${other.code} has another car.`;
  if (Math.abs(trip.pickupDate.getTime() - other.pickupDate.getTime()) > RUN_WINDOW_HOURS * HOUR) {
    return `${other.code} picks up more than ${String(RUN_WINDOW_HOURS)} hours apart.`;
  }
  if (trip.runId && other.runId && trip.runId !== other.runId) {
    return `${other.code} is already in another run.`;
  }
  return null;
};

// Puts `otherId` in the same run as `tripId`, starting one when neither is in a run. Each trip that joins gets a
// RUN_JOINED event.
export const joinRun = async (tx: Tx, tripId: string, otherId: string, actor: TripActor) => {
  for (const id of [tripId, otherId].sort()) {
    if (!(await lockTrip(tx, id))) throw tripNotFound();
  }
  const [trip, other] = await Promise.all([
    tx.trip.findUniqueOrThrow({ where: { id: tripId } }),
    tx.trip.findUniqueOrThrow({ where: { id: otherId } }),
  ]);
  const problem = await joinProblem(tx, trip, other);
  if (problem) throw notJoinable(problem);

  const existing = trip.runId ?? other.runId;
  if (existing && trip.runId === other.runId) return existing;
  let runId = existing;
  if (runId) {
    await lockRun(tx, runId);
    const run = await tx.run.findUniqueOrThrow({
      where: { id: runId },
      select: { submittedAt: true, _count: { select: { trips: true } } },
    });
    if (run.submittedAt) throw notJoinable("The run's report was already sent.");
    if (run._count.trips >= RUN_MAX_TRIPS) {
      throw notJoinable(`A run has ${String(RUN_MAX_TRIPS)} trips at most.`);
    }
  } else {
    runId = (
      await tx.run.create({
        data: { driverId: trip.driverId ?? "", vehicleId: trip.vehicleId },
        select: { id: true },
      })
    ).id;
  }
  for (const joining of [trip, other]) {
    if (joining.runId === runId) continue;
    await tx.trip.update({ where: { id: joining.id }, data: { runId } });
    await recordTripEvent(tx, {
      tripId: joining.id,
      actor,
      action: tripEventActions.RUN_JOINED,
      data: { runId },
    });
  }
  return runId;
};

// Takes a trip out of its run; a run left with one trip ends, and that trip is on its own again. Only before the run's
// report is sent.
const departRun = async (
  tx: Tx,
  trip: Pick<Trip, "id" | "runId">,
  actor: TripActor,
  reason?: string,
) => {
  if (!trip.runId) return;
  const runId = trip.runId;
  await tx.trip.update({ where: { id: trip.id }, data: { runId: null } });
  await recordTripEvent(tx, {
    tripId: trip.id,
    actor,
    action: tripEventActions.RUN_LEFT,
    data: { runId, ...(reason && { reason }) },
  });
  const remaining = await runTrips(tx, runId);
  if (remaining.length >= 2) return;
  for (const alone of remaining) {
    await tx.trip.update({ where: { id: alone.id }, data: { runId: null } });
    await recordTripEvent(tx, {
      tripId: alone.id,
      actor,
      action: tripEventActions.RUN_LEFT,
      data: { runId, reason: "The run's other trips left it." },
    });
  }
  await tx.run.delete({ where: { id: runId } });
};

export const leaveRun = async (tx: Tx, tripId: string, actor: TripActor) => {
  if (!(await lockTrip(tx, tripId))) throw tripNotFound();
  const trip = await tx.trip.findUniqueOrThrow({ where: { id: tripId } });
  if (!trip.runId) return;
  await lockRun(tx, trip.runId);
  const run = await tx.run.findUniqueOrThrow({
    where: { id: trip.runId },
    select: { submittedAt: true },
  });
  if (run.submittedAt)
    throw notJoinable("The run's report was already sent: its trips stay together.");
  await departRun(tx, trip, actor);
};

// Before any change to a trip (changeTrip): a new driver, car or office, or a cancellation, takes it out of its run,
// since a run's trips share the driver and the car.
export const leaveRunIfChanged = async (
  tx: Tx,
  trip: Trip,
  set: Partial<Record<"driverId" | "vehicleId" | "officeId" | "status", unknown>>,
  actor: TripActor,
) => {
  if (!trip.runId) return;
  const moved = (["driverId", "vehicleId", "officeId"] as const).some(
    (field) => set[field] !== undefined && set[field] !== trip[field],
  );
  if (!moved && set.status !== "CANCELLED") return;
  await departRun(
    tx,
    trip,
    actor,
    set.status === "CANCELLED" ? "The trip was cancelled." : "The trip's driver or car changed.",
  );
};

// --- What the driver and staff see ---

// The trips `trip`'s driver could do with it in one outing: theirs, with the same car, picking up within a day, not
// reported yet and in no other run. None once its run's report is sent.
export const runCandidates = async (trip: Trip, client: Client = prisma) => {
  if (!trip.driverId || trip.officeId || !RUN_STATUSES.includes(trip.status)) return [];
  if (trip.runId) {
    const run = await client.run.findUnique({
      where: { id: trip.runId },
      select: { submittedAt: true },
    });
    if (run?.submittedAt) return [];
  } else if (await hasReport(client, trip.id)) {
    return [];
  }
  return client.trip.findMany({
    where: {
      id: { not: trip.id },
      driverId: trip.driverId,
      vehicleId: trip.vehicleId,
      officeId: null,
      status: { in: [...RUN_STATUSES] },
      runId: null,
      report: null,
      pickupDate: {
        gte: new Date(trip.pickupDate.getTime() - RUN_WINDOW_HOURS * HOUR),
        lte: new Date(trip.pickupDate.getTime() + RUN_WINDOW_HOURS * HOUR),
      },
    },
    ...inOrder,
    take: 20,
  });
};

const place = (trip: Trip, end: "pickup" | "dropoff") => ({
  id: end === "pickup" ? trip.pickupId : trip.dropoffId,
  nameEn: end === "pickup" ? trip.pickupSnapshot : trip.dropoffSnapshot,
  nameAr: end === "pickup" ? trip.pickupSnapshotAr : trip.dropoffSnapshotAr,
  latitude: (end === "pickup" ? trip.pickupLatitude : trip.dropoffLatitude).toNumber(),
  longitude: (end === "pickup" ? trip.pickupLongitude : trip.dropoffLongitude).toNumber(),
});

export const toCandidate = (trip: Trip): DriverTrip["nextTrips"][number] => ({
  code: trip.code,
  pickupDate: trip.pickupDate.toISOString(),
  pickup: place(trip, "pickup"),
  dropoff: place(trip, "dropoff"),
});

// What a run's trip shows beside another (toRunTripLink).
export const runLinkSelect = {
  id: true,
  code: true,
  status: true,
  pickupDate: true,
  pickupSnapshot: true,
  pickupSnapshotAr: true,
  dropoffSnapshot: true,
  dropoffSnapshotAr: true,
} satisfies Prisma.TripSelect;

export const toRunTripLink = (
  trip: Prisma.TripGetPayload<{ select: typeof runLinkSelect }>,
): RunTripLink => ({
  id: trip.id,
  code: trip.code,
  status: trip.status,
  pickupDate: trip.pickupDate.toISOString(),
  pickup: { nameEn: trip.pickupSnapshot, nameAr: trip.pickupSnapshotAr },
  dropoff: { nameEn: trip.dropoffSnapshot, nameAr: trip.dropoffSnapshotAr },
});

// The run's report as sent, with each trip's generated report; null until it's sent.
// The run's trips can be passed in when the caller has them already.
const loadRunReport = async (
  client: Client,
  runId: string,
  known?: Trip[],
): Promise<RunReport | null> => {
  const run = await client.run.findUniqueOrThrow({
    where: { id: runId },
    include: { expenses: { orderBy: { id: "asc" } } },
  });
  if (
    !run.submittedAt ||
    !run.startedAt ||
    !run.endedAt ||
    run.vehiclePickup === null ||
    run.vehicleDropoff === null ||
    run.startMileage === null ||
    run.endMileage === null
  ) {
    return null;
  }
  const trips = known ?? (await runTrips(client, runId));
  const rows = await client.tripReport.findMany({
    where: { tripId: { in: trips.map((trip) => trip.id) } },
    include: reportInclude,
  });
  const rowOf = new Map(rows.map((row) => [row.tripId, row]));
  const reports = trips.map((trip) => {
    const row = rowOf.get(trip.id);
    return row
      ? {
          code: trip.code,
          dropoffMileage: row.dropoffMileage ?? 0,
          // The trip's own costs, without its shares of the run's.
          expenses: row.expenses
            .filter((expense) => expense.runExpenseId === null)
            .map((expense) => ({
              id: expense.id,
              type: expense.type,
              amount: expense.amount.toFixed(2),
              notes: expense.notes,
            })),
          report: toReport(row),
        }
      : null;
  });
  return {
    startedAt: run.startedAt.toISOString(),
    vehiclePickup: run.vehiclePickup,
    startMileage: run.startMileage,
    vehicleDropoff: run.vehicleDropoff,
    endedAt: run.endedAt.toISOString(),
    endMileage: run.endMileage,
    sharedExpenses: run.expenses.map((expense) => ({
      id: expense.id,
      type: expense.type,
      amount: expense.amount.toFixed(2),
      notes: expense.notes,
    })),
    trips: reports.filter((report) => report !== null),
    submittedAt: run.submittedAt.toISOString(),
    updatedAt: run.updatedAt.toISOString(),
  };
};

// The run as the driver sees it through any of its trips' links.
export const driverRun = async (trip: Trip): Promise<DriverTrip["run"]> => {
  if (!trip.runId) return null;
  const trips = await runTrips(prisma, trip.runId);
  const [views, report] = await Promise.all([
    driverTripViews(trips),
    loadRunReport(prisma, trip.runId, trips),
  ]);
  return { trips: views, report, open: report === null };
};

// The run as staff see it beside a trip.
export const tripRun = async (client: Client, runId: string | null): Promise<TripRun | null> => {
  if (!runId) return null;
  const [run, trips] = await Promise.all([
    client.run.findUnique({ where: { id: runId }, select: { submittedAt: true } }),
    runTrips(client, runId),
  ]);
  if (!run) return null;
  return { id: runId, submitted: run.submittedAt !== null, trips: trips.map(toRunTripLink) };
};

// --- The run's report ---

// Amounts are split in whole piastres, so the shares add up to the amount exactly.
const toPiastres = (amount: string) => Math.round(Number(amount) * 100);
const toPounds = (piastres: number) => (piastres / 100).toFixed(2);

// An amount split by weight (each trip's kilometres): the largest remainders get the leftover piastres. Evenly when
// nothing was driven.
export const splitByWeight = (amount: string, weights: number[]) => {
  const total = toPiastres(amount);
  const sum = weights.reduce((all, weight) => all + Math.max(weight, 0), 0);
  const shares = weights.map((weight) =>
    sum === 0 ? total / weights.length : (total * Math.max(weight, 0)) / sum,
  );
  const whole = shares.map(Math.floor);
  let left = total - whole.reduce((all, piastres) => all + piastres, 0);
  const byRemainder = shares
    .map((share, index) => ({ index, remainder: share - Math.floor(share) }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { index } of byRemainder) {
    if (left <= 0) break;
    whole[index] = (whole[index] ?? 0) + 1;
    left -= 1;
  }
  return whole.map(toPounds);
};

// Each trip's part of the outing, as a report of its own: it starts where the trip before dropped off (or with the car
// taken, for the first), and ends at its drop-off (or with the car brought back, for the last). The kilometres of each
// part are what the shared costs are split by.
export const runSegments = (input: SubmitRunReport) =>
  input.trips.map((trip, index): ReportFields => {
    const previous = input.trips[index - 1];
    const next = input.trips[index + 1];
    return {
      startedAt: previous ? previous.dropoffAt : input.startedAt,
      vehiclePickup: previous ? `Stayed after ${previous.code}` : input.vehiclePickup,
      startMileage: previous ? previous.dropoffMileage : input.startMileage,
      pickupAt: trip.pickupAt,
      dropoffAt: trip.dropoffAt,
      vehicleDropoff: next ? `Stayed for ${next.code}` : input.vehicleDropoff,
      endedAt: next ? trip.dropoffAt : input.endedAt,
      endMileage: next ? trip.dropoffMileage : input.endMileage,
      dropoffMileage: trip.dropoffMileage,
      cashCollected: trip.cashCollected,
      stops: trip.stops,
      expenses: trip.expenses,
    };
  });

// Writes the run's report and every trip's generated one: each trip's own costs, plus its share of each shared cost by
// its kilometres. Records each trip's REPORT_SUBMITTED (or REPORT_EDITED) and settles an unpaid trip by the cash it
// collected. `trips` are the run's, locked, in pickup order, matching `input.trips`.
const saveRunReport = async (
  tx: Tx,
  runId: string,
  trips: Trip[],
  input: SubmitRunReport,
  actor: TripActor,
) => {
  const run = await tx.run.findUniqueOrThrow({
    where: { id: runId },
    select: { submittedAt: true },
  });
  const replaced = run.submittedAt !== null;
  await tx.run.update({
    where: { id: runId },
    data: {
      startedAt: new Date(input.startedAt),
      vehiclePickup: input.vehiclePickup,
      startMileage: input.startMileage,
      vehicleDropoff: input.vehicleDropoff,
      endedAt: new Date(input.endedAt),
      endMileage: input.endMileage,
      submittedAt: run.submittedAt ?? new Date(),
    },
  });
  // Removing the old shared costs removes the trips' shares of them too (TripExpense_runExpenseId_fkey cascades).
  await tx.runExpense.deleteMany({ where: { runId } });
  const shared = await tx.runExpense.createManyAndReturn({
    data: input.sharedExpenses.map((expense) => ({
      runId,
      type: expense.type,
      amount: expense.amount,
      notes: expense.notes ?? null,
    })),
  });

  const segments = runSegments(input);
  const weights = segments.map((segment) => segment.endMileage - segment.startMileage);
  const shares = shared.map((expense) => splitByWeight(expense.amount.toFixed(2), weights));

  for (const [index, trip] of trips.entries()) {
    const segment = segments[index];
    if (!segment) continue;
    const { reportId } = await writeReport(tx, trip.id, segment);
    await tx.tripExpense.createMany({
      data: shared.flatMap((expense, which) => {
        const amount = shares[which]?.[index] ?? "0.00";
        return Number(amount) > 0
          ? [
              {
                reportId,
                type: expense.type,
                amount,
                notes: expense.notes,
                runExpenseId: expense.id,
              },
            ]
          : [];
      }),
    });
    await recordTripEvent(tx, {
      tripId: trip.id,
      actor,
      action: replaced ? tripEventActions.REPORT_EDITED : tripEventActions.REPORT_SUBMITTED,
      data: { runId },
    });
    await recordCashPayment(
      tx,
      trip,
      { cashCollected: segment.cashCollected, endedAt: segment.dropoffAt },
      actor,
    );
  }
};

// The run's trips, locked, checked against the report: the same trips, listed in pickup order.
const lockedRunTrips = async (tx: Tx, runId: string, input: SubmitRunReport) => {
  await lockRun(tx, runId);
  const trips = await runTrips(tx, runId);
  const codes = trips.map((trip) => trip.code);
  if (codes.join(",") !== input.trips.map((trip) => trip.code).join(",")) {
    throw validationFailed([
      {
        in: "json",
        path: "trips",
        code: "custom",
        message: `List the run's trips in pickup order: ${codes.join(", ")}.`,
      },
    ]);
  }
  return trips;
};

// --- The driver, through the link ---

// The trip a driver's action is for: the link's own, or another of its run's by code. `guard` checks it again on the
// locked trip, so a link replaced or a trip taken out of the run a moment ago can't act.
export const driverTarget = async (token: string, code?: string) => {
  const link = await tripForToken(prisma, token);
  if (!code || code === link.code) {
    return {
      id: link.id,
      driverId: link.driverId,
      guard: (trip: Trip) => {
        checkReportToken(trip, token);
      },
    };
  }
  const other = await prisma.trip.findUnique({ where: { code } });
  if (!other || !link.runId || other.runId !== link.runId) throw linkInvalid();
  return {
    id: other.id,
    driverId: link.driverId,
    guard: (trip: Trip) => {
      if (trip.runId !== link.runId || trip.driverId !== link.driverId) throw linkInvalid();
    },
  };
};

export const driverJoin = async (token: string, code: string) => {
  const link = await tripForToken(prisma, token);
  const other = await prisma.trip.findUnique({ where: { code }, select: { id: true } });
  if (!other) throw notJoinable(`There's no trip ${code}.`);
  await prisma.$transaction((tx) => joinRun(tx, link.id, other.id, { driverId: link.driverId }));
};

export const driverLeave = async (token: string, code: string) => {
  const { id, driverId } = await driverTarget(token, code);
  await prisma.$transaction((tx) => leaveRun(tx, id, { driverId }));
};

// The driver sends the run's report, once, for all its trips. Trips still in progress are ended by it; each must have
// been started.
export const driverSubmitRun = async (token: string, input: SubmitRunReport) => {
  const staffOnly = input.trips.flatMap((trip, which) =>
    trip.expenses.flatMap((expense, index) =>
      STAFF_ONLY_EXPENSES.includes(expense.type)
        ? [
            {
              in: "json" as const,
              path: `trips.${String(which)}.expenses.${String(index)}.type`,
              code: "custom",
              message: "Office fees are entered by staff.",
            },
          ]
        : [],
    ),
  );
  if (staffOnly.length > 0) throw validationFailed(staffOnly);
  const link = await tripForToken(prisma, token);
  if (!link.runId) throw notJoinable("This trip isn't in a run: send its own report.");
  const runId = link.runId;
  await prisma.$transaction(async (tx) => {
    const trips = await lockedRunTrips(tx, runId, input);
    checkReportToken(trips.find((trip) => trip.id === link.id) ?? null, token);
    const run = await tx.run.findUniqueOrThrow({
      where: { id: runId },
      select: { submittedAt: true },
    });
    if (run.submittedAt) {
      throw new AppError({
        code: "REPORT_ALREADY_SUBMITTED",
        status: 409,
        detail: "The run's report was already sent. Only staff can change it now.",
      });
    }
    const actor = { driverId: link.driverId };
    const ended: Trip[] = [];
    for (const trip of trips) {
      if (trip.driverId !== link.driverId) throw linkInvalid();
      let current = trip;
      if (trip.status === "IN_PROGRESS") {
        current = (
          await changeTrip(tx, {
            tripId: trip.id,
            actor,
            action: tripEventActions.ENDED,
            from: ["IN_PROGRESS"],
            set: { status: "AWAITING_REPORT" },
          })
        ).trip;
      }
      if (current.status !== "AWAITING_REPORT") {
        throw statusConflict(
          current.status,
          `Start and end ${trip.code} before sending the run's report.`,
        );
      }
      ended.push(current);
    }
    await saveRunReport(tx, runId, ended, input, actor);
  });
};

// --- Staff ---

const runIdOf = async (tripId: string) => {
  const trip = await prisma.trip.findUnique({ where: { id: tripId }, select: { runId: true } });
  if (!trip) throw tripNotFound();
  if (!trip.runId) {
    throw new AppError({ code: "NOT_FOUND", status: 404, detail: "This trip isn't in a run." });
  }
  return trip.runId;
};

export const staffRunCandidates = async (tripId: string) => {
  const trip = await prisma.trip.findUnique({ where: { id: tripId } });
  if (!trip) throw tripNotFound();
  return { data: (await runCandidates(trip)).map(toRunTripLink) };
};

export const staffJoinRun = async (tripId: string, otherId: string, staffId: string) => {
  const runId = await prisma.$transaction((tx) => joinRun(tx, tripId, otherId, { staffId }));
  const run = await tripRun(prisma, runId);
  if (!run) throw tripNotFound();
  return run;
};

export const staffLeaveRun = async (tripId: string, staffId: string) => {
  await prisma.$transaction((tx) => leaveRun(tx, tripId, { staffId }));
};

export const getRunReport = async (tripId: string): Promise<RunReport> => {
  const report = await loadRunReport(prisma, await runIdOf(tripId));
  if (!report) {
    throw new AppError({ code: "NOT_FOUND", status: 404, detail: "The run has no report yet." });
  }
  return report;
};

// Staff fill in the run's report or correct it while every trip in it awaits its report (also after reopening).
export const putRunReport = async (tripId: string, staffId: string, input: SubmitRunReport) => {
  const runId = await runIdOf(tripId);
  await prisma.$transaction(async (tx) => {
    const trips = await lockedRunTrips(tx, runId, input);
    const waiting = trips.find((trip) => trip.status !== "AWAITING_REPORT");
    if (waiting) {
      throw statusConflict(
        waiting.status,
        `The run's report can be changed while all its trips await it; ${waiting.code} doesn't.`,
      );
    }
    await saveRunReport(tx, runId, trips, input, { staffId });
  });
  return getRunReport(tripId);
};
