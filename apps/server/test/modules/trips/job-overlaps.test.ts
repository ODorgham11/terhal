import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  advanceOverdueTrips,
  expirePendingTrips,
  startDueTrips,
} from "../../../src/modules/trips/application/jobs";
import { prisma } from "../../../src/platform/db/prisma";
import { resetDatabase } from "../../support/database";
import { createTrip } from "../../support/fleet";
import { resetRedis } from "../../support/redis";
import {
  act,
  bookedTrip,
  events,
  fleet,
  pickupIn,
  signedInCustomer,
  tripWorld,
  tripsStaff,
} from "../../support/trips";

beforeEach(async () => {
  await Promise.all([resetDatabase(), resetRedis()]);
});

afterEach(() => {
  vi.useRealTimers();
});

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

describe("expiring pending trips: money and price on request", () => {
  // Rule: docs/domains.md Q3 follow-ups ("A proposal lasts until the pickup time, with a reminder
  // 24 hours before") & T5 a.
  it("refuses accepting a proposed price once the pickup time arrives even before expirePendingTrips runs, while still accepting 1 ms before", async () => {
    const t0 = new Date("2026-12-30T10:00:00.000Z");
    vi.useFakeTimers({ toFake: ["Date"], now: t0 });

    const world = await tripWorld();
    const { agent: staff } = await tripsStaff();
    const { agent: site } = await signedInCustomer();

    const { trip: beforePickup } = await bookedTrip(site, world, {
      classId: world.vip.id,
      expectedPrice: undefined,
      pickupDate: pickupIn(24).toISOString(),
    });
    const { trip: atPickup } = await bookedTrip(site, world, {
      classId: world.vip.id,
      expectedPrice: undefined,
      pickupDate: pickupIn(24).toISOString(),
    });
    expect((await act(staff, beforePickup.id, "price", { totalPrice: "2000" })).status).toBe(200);
    expect((await act(staff, atPickup.id, "price", { totalPrice: "2000" })).status).toBe(200);

    // Move both non-backdated trips' pickups just ahead of t0 so the customer's access token stays valid.
    const pickup = new Date(t0.getTime() + 5_000);
    await prisma.trip.updateMany({
      where: { id: { in: [beforePickup.id, atPickup.id] } },
      data: { createdAt: new Date(t0.getTime() - 2 * HOUR), pickupDate: pickup },
    });

    // 1 ms before pickup: the proposal is still open and can be accepted.
    vi.setSystemTime(new Date(pickup.getTime() - 1));
    const onTime = await site.request(`/v1/site/trips/${beforePickup.id}/price/accept`, {
      method: "POST",
      json: { expectedPrice: "2000.00" },
    });
    expect(onTime.status).toBe(200);
    expect(
      (await prisma.trip.findUniqueOrThrow({ where: { id: beforePickup.id } })).priceState,
    ).toBe("ACCEPTED");

    // At the pickup time, before expirePendingTrips has run: the proposal has ended and must be refused.
    vi.setSystemTime(pickup);
    const late = await site.request(`/v1/site/trips/${atPickup.id}/price/accept`, {
      method: "POST",
      json: { expectedPrice: "2000.00" },
    });
    expect(late.status).toBe(409);
    const stored = await prisma.trip.findUniqueOrThrow({ where: { id: atPickup.id } });
    expect(stored.status).toBe("PENDING");
    expect(stored.priceState).toBe("PROPOSED");
  });
});

describe("double runs, concurrent actions, reminders and pending cap", () => {
  // Rule: docs/domains.md T5 a ("cancels PENDING trips still unconfirmed at their pickup time")
  // & B10 a (staff can change pickup date while pending).
  it("never cancels a pending trip that staff rescheduled to the future while expirePendingTrips is processing a batch", async () => {
    const world = await tripWorld();
    const { agent: staff } = await tripsStaff();
    const { agent: site } = await signedInCustomer();
    const pickup = pickupIn(24);
    const tomorrow = new Date(pickup.getTime() + 24 * HOUR);

    // Earlier due trips keep expirePendingTrips busy in its loop while PATCH reschedules the target trip.
    for (let i = 15; i >= 1; i -= 1) {
      await createTrip({
        status: "PENDING",
        pickupDate: new Date(pickup.getTime() - i * MINUTE),
      });
    }
    const { trip: target } = await bookedTrip(site, world, { pickupDate: pickup.toISOString() });

    const expiring = expirePendingTrips(pickup);
    const patch = staff.request(`/v1/staff/trips/${target.id}`, {
      method: "PATCH",
      json: { pickupDate: tomorrow.toISOString() },
    });
    const [, patchRes] = await Promise.all([expiring, patch]);

    const stored = await prisma.trip.findUniqueOrThrow({ where: { id: target.id } });
    if (patchRes.status === 200) {
      // Rescheduled to tomorrow: must NOT have been expired for today's pickup time.
      expect(stored.pickupDate.getTime()).toBe(tomorrow.getTime());
      expect(stored.status).toBe("PENDING");
    } else {
      expect(patchRes.status).toBe(409);
      expect(stored.status).toBe("CANCELLED");
    }
  });

  // Rule: docs/domains.md Q3 & T5 a; docs/decisions.md ("Trips: the details the spec left open":
  // "Expired trips record reason NOT_CONFIRMED or PRICE_NOT_SETTLED").
  it("never records PRICE_NOT_SETTLED when the customer accepted the proposed price while expirePendingTrips is processing a batch", async () => {
    const world = await tripWorld();
    const { agent: staff } = await tripsStaff();
    const { agent: site } = await signedInCustomer();
    const pickup = pickupIn(24);

    for (let i = 15; i >= 1; i -= 1) {
      await createTrip({
        status: "PENDING",
        pickupDate: new Date(pickup.getTime() - i * MINUTE),
      });
    }
    const { trip: target } = await bookedTrip(site, world, {
      classId: world.vip.id,
      expectedPrice: undefined,
      pickupDate: pickup.toISOString(),
    });
    expect((await act(staff, target.id, "price", { totalPrice: "2000" })).status).toBe(200);

    const expiring = expirePendingTrips(pickup);
    const accept = site.request(`/v1/site/trips/${target.id}/price/accept`, {
      method: "POST",
      json: { expectedPrice: "2000.00" },
    });
    const [, acceptRes] = await Promise.all([expiring, accept]);

    const stored = await prisma.trip.findUniqueOrThrow({ where: { id: target.id } });
    expect(stored.status).toBe("CANCELLED");
    const cancelled = (await events(target.id)).find((event) => event.action === "trip.cancelled");
    if (acceptRes.status === 200) {
      expect(stored.priceState).toBe("ACCEPTED");
      expect(cancelled?.data).toMatchObject({ reason: "NOT_CONFIRMED" });
    } else {
      expect(acceptRes.status).toBe(409);
      expect(stored.priceState).toBe("PROPOSED");
      expect(cancelled?.data).toMatchObject({ reason: "PRICE_NOT_SETTLED" });
    }
  });

  // Rule: docs/domains.md T2 a ("Starting requires a driver and a vehicle, or an office");
  // docs/decisions.md ("Automatic trips": starts a confirmed, assigned trip with autoRun on).
  it("never starts a confirmed trip that staff unassigned and turned off autoRun while startDueTrips is processing a batch", async () => {
    const world = await tripWorld();
    const { agent: staff } = await tripsStaff();
    const { agent: site } = await signedInCustomer();
    const pickup = pickupIn(24);
    const office = await prisma.office.create({
      data: { name: "Partner", contact: "Ali", phone: "+201000000009", address: "Cairo" },
    });

    for (let i = 15; i >= 1; i -= 1) {
      await createTrip({
        status: "CONFIRMED",
        pickupDate: new Date(pickup.getTime() - i * MINUTE),
        officeId: office.id,
        autoRun: true,
        durationMinutes: 60,
      });
    }
    const { trip: target } = await bookedTrip(site, world, { pickupDate: pickup.toISOString() });
    const { driver, vehicle } = await fleet();
    expect((await act(staff, target.id, "confirm")).status).toBe(200);
    expect(
      (
        await staff.request(`/v1/staff/trips/${target.id}/assignment`, {
          method: "PUT",
          json: { driverId: driver.id, vehicleId: vehicle.id, autoRun: true, durationMinutes: 60 },
        })
      ).status,
    ).toBe(200);

    const starting = startDueTrips(pickup);
    const unassign = staff.request(`/v1/staff/trips/${target.id}/assignment`, {
      method: "PUT",
      json: { autoRun: false },
    });
    const [, unassignRes] = await Promise.all([starting, unassign]);

    const stored = await prisma.trip.findUniqueOrThrow({ where: { id: target.id } });
    if (unassignRes.status === 200) {
      // Unassigned and autoRun turned off: must NEVER be started into IN_PROGRESS.
      expect(stored.driverId).toBeNull();
      expect(stored.vehicleId).toBeNull();
      expect(stored.autoRun).toBe(false);
      expect(stored.status).toBe("CONFIRMED");
    } else {
      expect(unassignRes.status).toBe(409);
      expect(stored.status).toBe("IN_PROGRESS");
      expect(stored.driverId).toBe(driver.id);
    }
  });

  // Rule: docs/decisions.md ("Automatic trips": "`start-due-trips` starts a confirmed, assigned
  // trip with the switch on and a duration at its pickup") & docs/domains.md B10 a.
  it("never starts a confirmed automatic trip that staff rescheduled to the future while startDueTrips is processing a batch", async () => {
    const world = await tripWorld();
    const { agent: staff } = await tripsStaff();
    const { agent: site } = await signedInCustomer();
    const pickup = pickupIn(24);
    const tomorrow = new Date(pickup.getTime() + 24 * HOUR);
    const office = await prisma.office.create({
      data: { name: "Partner", contact: "Ali", phone: "+201000000009", address: "Cairo" },
    });

    for (let i = 15; i >= 1; i -= 1) {
      await createTrip({
        status: "CONFIRMED",
        pickupDate: new Date(pickup.getTime() - i * MINUTE),
        officeId: office.id,
        autoRun: true,
        durationMinutes: 60,
      });
    }
    const { trip: target } = await bookedTrip(site, world, { pickupDate: pickup.toISOString() });
    const { driver, vehicle } = await fleet();
    expect((await act(staff, target.id, "confirm")).status).toBe(200);
    expect(
      (
        await staff.request(`/v1/staff/trips/${target.id}/assignment`, {
          method: "PUT",
          json: { driverId: driver.id, vehicleId: vehicle.id, autoRun: true, durationMinutes: 60 },
        })
      ).status,
    ).toBe(200);

    const starting = startDueTrips(pickup);
    const patch = staff.request(`/v1/staff/trips/${target.id}`, {
      method: "PATCH",
      json: { pickupDate: tomorrow.toISOString() },
    });
    const [, patchRes] = await Promise.all([starting, patch]);

    const stored = await prisma.trip.findUniqueOrThrow({ where: { id: target.id } });
    if (patchRes.status === 200) {
      expect(stored.pickupDate.getTime()).toBe(tomorrow.getTime());
      expect(stored.status).toBe("CONFIRMED");
    } else {
      expect(patchRes.status).toBe(409);
      expect(stored.status).toBe("IN_PROGRESS");
    }
  });

  // Rule: docs/decisions.md ("Automatic trips": "Off: staff or the driver start and end the trip
  // as before").
  it("never starts a confirmed trip whose autoRun staff turned off while keeping its driver and vehicle during a startDueTrips batch", async () => {
    const world = await tripWorld();
    const { agent: staff } = await tripsStaff();
    const { agent: site } = await signedInCustomer();
    const pickup = pickupIn(24);
    const office = await prisma.office.create({
      data: { name: "Partner", contact: "Ali", phone: "+201000000009", address: "Cairo" },
    });

    for (let i = 15; i >= 1; i -= 1) {
      await createTrip({
        status: "CONFIRMED",
        pickupDate: new Date(pickup.getTime() - i * MINUTE),
        officeId: office.id,
        autoRun: true,
        durationMinutes: 60,
      });
    }
    const { trip: target } = await bookedTrip(site, world, { pickupDate: pickup.toISOString() });
    const { driver, vehicle } = await fleet();
    expect((await act(staff, target.id, "confirm")).status).toBe(200);
    expect(
      (
        await staff.request(`/v1/staff/trips/${target.id}/assignment`, {
          method: "PUT",
          json: { driverId: driver.id, vehicleId: vehicle.id, autoRun: true, durationMinutes: 60 },
        })
      ).status,
    ).toBe(200);

    const starting = startDueTrips(pickup);
    const disableAuto = staff.request(`/v1/staff/trips/${target.id}/assignment`, {
      method: "PUT",
      json: { driverId: driver.id, vehicleId: vehicle.id, autoRun: false, durationMinutes: 60 },
    });
    const [, disableRes] = await Promise.all([starting, disableAuto]);

    const stored = await prisma.trip.findUniqueOrThrow({ where: { id: target.id } });
    if (disableRes.status === 200) {
      // Driver and vehicle are still assigned, but automatic start was turned off.
      expect(stored.driverId).toBe(driver.id);
      expect(stored.vehicleId).toBe(vehicle.id);
      expect(stored.autoRun).toBe(false);
      expect(stored.status).toBe("CONFIRMED");
    } else {
      expect(disableRes.status).toBe(409);
      expect(stored.status).toBe("IN_PROGRESS");
    }
  });

  // Rule: docs/domains.md T3 d ("a CONFIRMED, assigned trip still not ended 12 hours after its
  // pickup time moves to AWAITING_REPORT") & B10 a (staff can change pickup date while confirmed).
  it("never advances a confirmed trip that staff rescheduled to the future while advanceOverdueTrips is processing a batch", async () => {
    const world = await tripWorld();
    const { agent: staff } = await tripsStaff();
    const { agent: site } = await signedInCustomer();
    const now = new Date();
    const overduePickup = new Date(now.getTime() - 12 * HOUR);
    const tomorrow = new Date(now.getTime() + 24 * HOUR);
    const office = await prisma.office.create({
      data: { name: "Partner", contact: "Ali", phone: "+201000000009", address: "Cairo" },
    });

    for (let i = 15; i >= 1; i -= 1) {
      await createTrip({
        status: "CONFIRMED",
        pickupDate: new Date(overduePickup.getTime() - i * MINUTE),
        officeId: office.id,
        autoRun: false,
      });
    }
    const { trip: target } = await bookedTrip(site, world, {
      pickupDate: pickupIn(24).toISOString(),
    });
    const { driver, vehicle } = await fleet();
    expect((await act(staff, target.id, "confirm")).status).toBe(200);
    expect(
      (
        await staff.request(`/v1/staff/trips/${target.id}/assignment`, {
          method: "PUT",
          json: { driverId: driver.id, vehicleId: vehicle.id, autoRun: false },
        })
      ).status,
    ).toBe(200);
    await prisma.trip.update({
      where: { id: target.id },
      data: { pickupDate: overduePickup },
    });

    const advancing = advanceOverdueTrips(now);
    const patch = staff.request(`/v1/staff/trips/${target.id}`, {
      method: "PATCH",
      json: { pickupDate: tomorrow.toISOString() },
    });
    const [, patchRes] = await Promise.all([advancing, patch]);

    const stored = await prisma.trip.findUniqueOrThrow({ where: { id: target.id } });
    if (patchRes.status === 200) {
      // Rescheduled to tomorrow: must NOT be moved to AWAITING_REPORT as overdue.
      expect(stored.pickupDate.getTime()).toBe(tomorrow.getTime());
      expect(stored.status).toBe("CONFIRMED");
    } else {
      expect(patchRes.status).toBe(409);
      expect(stored.status).toBe("AWAITING_REPORT");
    }
  });

  // Rule: docs/domains.md T3 d ("an assigned trip, confirmed or in progress, not ended 12 hours
  // after its pickup moves to awaiting report") & A1 a; docs/decisions.md ("The driver report":
  // "Every non-office trip that reaches awaiting report has a driver").
  it("never advances a confirmed trip that staff unassigned while advanceOverdueTrips is processing a batch", async () => {
    const world = await tripWorld();
    const { agent: staff } = await tripsStaff();
    const { agent: site } = await signedInCustomer();
    const now = new Date();
    const overduePickup = new Date(now.getTime() - 12 * HOUR);
    const office = await prisma.office.create({
      data: { name: "Partner", contact: "Ali", phone: "+201000000009", address: "Cairo" },
    });

    for (let i = 15; i >= 1; i -= 1) {
      await createTrip({
        status: "CONFIRMED",
        pickupDate: new Date(overduePickup.getTime() - i * MINUTE),
        officeId: office.id,
        autoRun: false,
      });
    }
    const { trip: target } = await bookedTrip(site, world, {
      pickupDate: pickupIn(24).toISOString(),
    });
    const { driver, vehicle } = await fleet();
    expect((await act(staff, target.id, "confirm")).status).toBe(200);
    expect(
      (
        await staff.request(`/v1/staff/trips/${target.id}/assignment`, {
          method: "PUT",
          json: { driverId: driver.id, vehicleId: vehicle.id, autoRun: false },
        })
      ).status,
    ).toBe(200);
    await prisma.trip.update({
      where: { id: target.id },
      data: { pickupDate: overduePickup },
    });

    const advancing = advanceOverdueTrips(now);
    const unassign = staff.request(`/v1/staff/trips/${target.id}/assignment`, {
      method: "PUT",
      json: {},
    });
    const [, unassignRes] = await Promise.all([advancing, unassign]);

    const stored = await prisma.trip.findUniqueOrThrow({ where: { id: target.id } });
    if (unassignRes.status === 200) {
      // Unassigned before its turn: must NOT move to AWAITING_REPORT without a driver, vehicle or office.
      expect(stored.driverId).toBeNull();
      expect(stored.vehicleId).toBeNull();
      expect(stored.officeId).toBeNull();
      expect(stored.status).toBe("CONFIRMED");
    } else {
      expect(unassignRes.status).toBe(409);
      expect(stored.status).toBe("AWAITING_REPORT");
      expect(stored.driverId).toBe(driver.id);
    }
  });
});
