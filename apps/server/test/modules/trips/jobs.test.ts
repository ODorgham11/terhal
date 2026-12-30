import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  advanceOverdueTrips,
  endDueTrips,
  expirePendingTrips,
  startDueTrips,
} from "../../../src/modules/trips/application/jobs";
import { processTripJob } from "../../../src/modules/trips/index";
import { prisma } from "../../../src/platform/db/prisma";
import { resetDatabase } from "../../support/database";
import { resetRedis } from "../../support/redis";
import { createTrip } from "../../support/fleet";
import { events, fleet } from "../../support/trips";

beforeEach(async () => {
  await Promise.all([resetDatabase(), resetRedis()]);
});

const HOUR = 60 * 60 * 1000;

const statusOf = async (id: string) =>
  (await prisma.trip.findUniqueOrThrow({ where: { id } })).status;

describe("expire-pending-trips", () => {
  it("cancels pending trips at their pickup time, once, as the system", async () => {
    const now = new Date();
    const due = await createTrip({ status: "PENDING", pickupDate: new Date(now.getTime() - 1000) });
    const unpriced = await createTrip({
      status: "PENDING",
      pickupDate: new Date(now.getTime() - HOUR),
    });
    await prisma.trip.update({
      where: { id: unpriced.id },
      data: {
        totalPrice: null,
        priceState: "REQUESTED",
        createdAt: new Date(now.getTime() - 5 * HOUR),
      },
    });
    await prisma.trip.update({
      where: { id: due.id },
      data: { createdAt: new Date(now.getTime() - 5 * HOUR) },
    });
    const later = await createTrip({
      status: "PENDING",
      pickupDate: new Date(now.getTime() + HOUR),
    });
    const confirmed = await createTrip({
      status: "CONFIRMED",
      pickupDate: new Date(now.getTime() - HOUR),
    });
    // Booked after its pickup time (backdated by staff): left alone.
    const backdated = await createTrip({
      status: "PENDING",
      pickupDate: new Date(now.getTime() - 2 * HOUR),
    });

    expect(await expirePendingTrips(now)).toBe(2);
    expect(await statusOf(due.id)).toBe("CANCELLED");
    expect(await statusOf(unpriced.id)).toBe("CANCELLED");
    expect(await statusOf(later.id)).toBe("PENDING");
    expect(await statusOf(confirmed.id)).toBe("CONFIRMED");
    expect(await statusOf(backdated.id)).toBe("PENDING");

    expect(await events(due.id)).toMatchObject([
      {
        action: "trip.cancelled",
        system: "expire-pending-trips",
        data: { from: "PENDING", to: "CANCELLED", reason: "NOT_CONFIRMED" },
      },
    ]);
    expect((await events(unpriced.id))[0]?.data).toMatchObject({ reason: "PRICE_NOT_SETTLED" });

    // Idempotent: running again (or a retry) changes nothing.
    expect(await expirePendingTrips(now)).toBe(0);
    expect(await events(due.id)).toHaveLength(1);
  });
});

describe("advance-overdue-trips", () => {
  it("moves assigned trips not ended 12 hours after pickup to awaiting report", async () => {
    const now = new Date();
    const { driver, vehicle } = await fleet();
    const spare = await fleet();
    const office = await prisma.office.create({
      data: { name: "Partner", contact: "Ali", phone: "+201000000009", address: "Cairo" },
    });
    const old = new Date(now.getTime() - 13 * HOUR);

    const started = await createTrip({
      status: "IN_PROGRESS",
      pickupDate: old,
      driverId: driver.id,
      vehicleId: vehicle.id,
    });
    const confirmed = await createTrip({
      status: "CONFIRMED",
      pickupDate: old,
      driverId: spare.driver.id,
      vehicleId: spare.vehicle.id,
    });
    const handedOff = await createTrip({
      status: "CONFIRMED",
      pickupDate: old,
      officeId: office.id,
    });
    const unassigned = await createTrip({ status: "CONFIRMED", pickupDate: old });
    const recent = await createTrip({
      status: "CONFIRMED",
      pickupDate: new Date(now.getTime() - 11 * HOUR),
      officeId: office.id,
    });

    expect(await advanceOverdueTrips(now)).toBe(3);
    for (const trip of [started, confirmed, handedOff]) {
      expect(await statusOf(trip.id)).toBe("AWAITING_REPORT");
    }
    expect(await statusOf(unassigned.id)).toBe("CONFIRMED");
    expect(await statusOf(recent.id)).toBe("CONFIRMED");
    expect(await events(started.id)).toMatchObject([
      {
        action: "trip.ended",
        system: "advance-overdue-trips",
        data: { from: "IN_PROGRESS", to: "AWAITING_REPORT", reason: "OVERDUE" },
      },
    ]);

    expect(await advanceOverdueTrips(now)).toBe(0);
  });

  it("runs through the worker's processor by job name", async () => {
    const trip = await createTrip({
      status: "PENDING",
      pickupDate: new Date(Date.now() - 1000),
    });
    await prisma.trip.update({
      where: { id: trip.id },
      data: { createdAt: new Date(Date.now() - HOUR) },
    });
    await processTripJob({ name: "expire-pending-trips" } as Parameters<typeof processTripJob>[0]);
    expect(await statusOf(trip.id)).toBe("CANCELLED");
    await expect(
      processTripJob({ name: "unknown" } as Parameters<typeof processTripJob>[0]),
    ).rejects.toThrow();
  });
});

describe("start-due-trips", () => {
  it("starts confirmed, assigned automatic trips with a duration at their pickup, as the system", async () => {
    const now = new Date();
    const past = new Date(now.getTime() - 60_000);
    const office = await prisma.office.create({
      data: { name: "Partner", contact: "Ali", phone: "+201000000009", address: "Cairo" },
    });
    const own = await fleet();
    const due = await createTrip({
      pickupDate: past,
      driverId: own.driver.id,
      vehicleId: own.vehicle.id,
      durationMinutes: 90,
    });
    const handedOff = await createTrip({
      pickupDate: past,
      officeId: office.id,
      durationMinutes: 60,
    });
    const later = await createTrip({
      pickupDate: new Date(now.getTime() + HOUR),
      officeId: office.id,
      durationMinutes: 60,
    });
    const manual = await createTrip({
      pickupDate: past,
      officeId: office.id,
      autoRun: false,
      durationMinutes: 60,
    });
    // On, but no duration given yet (booked on the site): left alone.
    const noDuration = await createTrip({ pickupDate: past, officeId: office.id });
    const unassigned = await createTrip({ pickupDate: past, durationMinutes: 60 });
    const pending = await createTrip({
      status: "PENDING",
      pickupDate: past,
      officeId: office.id,
      durationMinutes: 60,
    });

    expect(await startDueTrips(now)).toBe(2);
    expect(await statusOf(due.id)).toBe("IN_PROGRESS");
    expect(await statusOf(handedOff.id)).toBe("IN_PROGRESS");
    for (const trip of [later, manual, noDuration, unassigned]) {
      expect(await statusOf(trip.id)).toBe("CONFIRMED");
    }
    expect(await statusOf(pending.id)).toBe("PENDING");
    expect(await events(due.id)).toMatchObject([
      {
        action: "trip.started",
        system: "start-due-trips",
        data: { from: "CONFIRMED", to: "IN_PROGRESS", reason: "AUTOMATIC" },
      },
    ]);

    expect(await startDueTrips(now)).toBe(0);
  });

  it("leaves a trip whose driver is still on another trip, and starts the rest", async () => {
    const now = new Date();
    const { driver, vehicle } = await fleet();
    const spare = await fleet();
    await createTrip({
      status: "IN_PROGRESS",
      pickupDate: new Date(now.getTime() - 2 * HOUR),
      driverId: driver.id,
      vehicleId: vehicle.id,
    });
    const blocked = await createTrip({
      pickupDate: new Date(now.getTime() - 60_000),
      driverId: driver.id,
      vehicleId: spare.vehicle.id,
      durationMinutes: 60,
    });
    const free = await createTrip({
      pickupDate: new Date(now.getTime() - 60_000),
      driverId: spare.driver.id,
      vehicleId: (await fleet()).vehicle.id,
      durationMinutes: 60,
    });

    expect(await startDueTrips(now)).toBe(1);
    expect(await statusOf(blocked.id)).toBe("CONFIRMED");
    expect(await statusOf(free.id)).toBe("IN_PROGRESS");
  });
});

describe("end-due-trips", () => {
  it("ends started automatic trips once their duration has passed, as the system", async () => {
    const now = new Date();
    const office = await prisma.office.create({
      data: { name: "Partner", contact: "Ali", phone: "+201000000009", address: "Cairo" },
    });
    const trip = (minutesAgo: number, extra: { autoRun?: boolean; durationMinutes?: number }) =>
      createTrip({
        status: "IN_PROGRESS",
        pickupDate: new Date(now.getTime() - minutesAgo * 60_000),
        officeId: office.id,
        ...extra,
      });
    const done = await trip(91, { durationMinutes: 90 });
    const exactly = await trip(90, { durationMinutes: 90 });
    const running = await trip(89, { durationMinutes: 90 });
    const manual = await trip(200, { durationMinutes: 90, autoRun: false });
    const noDuration = await trip(200, {});

    expect(await endDueTrips(now)).toBe(2);
    expect(await statusOf(done.id)).toBe("AWAITING_REPORT");
    expect(await statusOf(exactly.id)).toBe("AWAITING_REPORT");
    for (const left of [running, manual, noDuration]) {
      expect(await statusOf(left.id)).toBe("IN_PROGRESS");
    }
    expect(await events(done.id)).toMatchObject([
      {
        action: "trip.ended",
        system: "end-due-trips",
        data: { from: "IN_PROGRESS", to: "AWAITING_REPORT", reason: "AUTOMATIC" },
      },
    ]);

    expect(await endDueTrips(now)).toBe(0);
  });

  it("leaves one that staff made longer after the job listed it", async () => {
    const now = new Date();
    const { driver, vehicle } = await fleet();
    const trip = await createTrip({
      status: "IN_PROGRESS",
      pickupDate: new Date(now.getTime() - 2 * HOUR),
      driverId: driver.id,
      vehicleId: vehicle.id,
      autoRun: true,
      durationMinutes: 60,
    });

    // The change holds the trip while the job lists it, still due, and waits for it.
    let ending: Promise<number> | undefined;
    await prisma.$transaction(async (tx) => {
      await tx.trip.update({ where: { id: trip.id }, data: { durationMinutes: 600 } });
      ending = endDueTrips(now);
      await vi.waitFor(async () => {
        const [row] = await tx.$queryRaw<{ waiting: number }[]>`
          SELECT COUNT(*)::int AS waiting FROM pg_locks WHERE NOT granted`;
        expect(row?.waiting).toBeGreaterThan(0);
      });
    });
    expect(await ending).toBe(0);
    expect(await statusOf(trip.id)).toBe("IN_PROGRESS");
  });
});
