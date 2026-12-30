import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../../../src/platform/db/prisma";
import { resetDatabase } from "../../support/database";
import { resetRedis } from "../../support/redis";
import { signedInStaff } from "../../support/staff-agents";
import {
  act,
  book,
  bookedTrip,
  booking,
  fleet,
  json,
  pickupIn,
  pins,
  signedInCustomer,
  staffBook,
  tripWorld,
  tripsStaff,
  type Booked,
  type TripBody,
} from "../../support/trips";

beforeEach(async () => {
  await Promise.all([resetDatabase(), resetRedis()]);
});

const problem = (response: Response) =>
  json<{
    code: string;
    reason?: string;
    leg?: string;
    end?: string;
    price?: string | null;
    legs?: { id: string; price: string | null }[];
    errors?: { path: string; message: string }[];
  }>(response);

const reportPayload = (overrides: Record<string, unknown> = {}) => {
  const start = new Date();
  const at = (hours: number) => new Date(start.getTime() + hours * 60 * 60 * 1000).toISOString();
  return {
    startedAt: at(0),
    vehiclePickup: "Maadi garage",
    startMileage: 10000,
    pickupAt: at(1),
    dropoffAt: at(4),
    vehicleDropoff: "Maadi garage",
    endedAt: at(5),
    endMileage: 10200,
    cashCollected: "0",
    stops: [],
    expenses: [],
    ...overrides,
  };
};

describe("prices and quotes — edge cases, rounding and ways to pay less", () => {
  // Rule: docs/decisions.md, "Extras (2026-12-14)" ("a trip charges totalPrice + extrasPrice") and
  // docs/domains.md, U (customer detail shows total spent across completed trips).
  it("counts extrasPrice in a customer's totalSpent on completed trips", async () => {
    const world = await tripWorld();
    const { agent: staff } = await tripsStaff(["trips", "customers"]);
    const { customer } = await signedInCustomer();
    const { driver, vehicle } = await fleet();

    const created = await staffBook(staff, {
      classId: world.economy.id,
      car: "SEDAN",
      pickup: pins.degla,
      dropoff: pins.smouha,
      pickupDate: pickupIn(24).toISOString(),
      passengers: 2,
      customerId: customer.id,
      extraStops: 2,
    });
    expect(created.status).toBe(201);
    const { trip } = await json<Booked>(created);

    expect((await act(staff, trip.id, "confirm")).status).toBe(200);
    expect(
      (
        await staff.request(`/v1/staff/trips/${trip.id}/assignment`, {
          method: "PUT",
          json: { driverId: driver.id, vehicleId: vehicle.id },
        })
      ).status,
    ).toBe(200);
    expect((await act(staff, trip.id, "start")).status).toBe(200);
    expect((await act(staff, trip.id, "end")).status).toBe(200);

    // 2 booked stops (200.00) + 65 billable waiting minutes at 150/h (162.50 -> 165.00) = 365.00 extras.
    const reported = await staff.request(`/v1/staff/trips/${trip.id}/report`, {
      method: "PUT",
      json: reportPayload({ waitingMinutes: 245 }),
    });
    expect(reported.status).toBe(200);
    expect((await act(staff, trip.id, "complete")).status).toBe(200);
    expect(
      (await prisma.trip.findUniqueOrThrow({ where: { id: trip.id } })).extrasPrice.toFixed(2),
    ).toBe("365.00");

    const detail = await staff.request(`/v1/staff/customers/${customer.id}`);
    expect(detail.status).toBe(200);
    expect(await json<{ totalSpent: string }>(detail)).toMatchObject({ totalSpent: "1865.00" });
  });

  // Rule: docs/domains.md, X3 (each price <= 1,000,000) and Q3 / docs/decisions.md,
  // "Trips: the details the spec left open" (accepting covers every proposed leg, expectedPrice is their total).
  it("lets a booker accept two proposed legs whose combined total exceeds 1,000,000 EGP", async () => {
    const world = await tripWorld();
    const { agent: site } = await signedInCustomer();
    const { agent: staff } = await tripsStaff(["trips"]);

    const { trip, returnTrip } = await bookedTrip(site, world, {
      classId: world.vip.id,
      expectedPrice: undefined,
      return: { pickupDate: pickupIn(72).toISOString() },
    });
    if (!returnTrip) throw new Error("Expected a return trip.");

    expect((await act(staff, trip.id, "price", { totalPrice: "600000.00" })).status).toBe(200);
    expect((await act(staff, returnTrip.id, "price", { totalPrice: "600000.00" })).status).toBe(
      200,
    );

    const accepted = await site.request(`/v1/site/trips/${trip.id}/price/accept`, {
      method: "POST",
      json: { expectedPrice: "1200000.00" },
    });
    expect(accepted.status).toBe(200);
    const body = await json<{ data: TripBody[] }>(accepted);
    expect(body.data.map((leg) => leg.priceState)).toEqual(["ACCEPTED", "ACCEPTED"]);
  });

  // Rule: docs/decisions.md, "Customers can book a whole governorate (2026-12-22)" ("stored at the
  // governorate's own pin, never at the coordinates sent with its name") and "Trips: the details the
  // spec left open" (online return cannot pick up before the car could have arrived, BEFORE_ARRIVAL).
  it("checks earliestReturn against a flexible governorate's own pin, not client-supplied coordinates", async () => {
    const world = await tripWorld();
    const { agent: site } = await signedInCustomer();
    await prisma.location.updateMany({
      where: { id: { in: [world.alexandria.id, world.cairo.id] } },
      data: { flexible: true },
    });
    await prisma.pricing.createMany({
      data: [
        {
          fromId: world.alexandria.id,
          toId: world.cairo.id,
          classId: world.economy.id,
          car: "SEDAN",
          price: "1700",
          roundTripPrice: "3050",
        },
        {
          fromId: world.alexandria.id,
          toId: world.degla.id,
          classId: world.economy.id,
          car: "SEDAN",
          price: "1700",
          roundTripPrice: "3050",
        },
      ],
    });

    const out = pickupIn(24);
    const plusHours = (hours: number) =>
      new Date(out.getTime() + hours * 60 * 60 * 1000).toISOString();

    // Alexandria (31.2, 29.9) to Cairo (30.0, 31.25) is ~185 km (~2h45m drive).
    // Sending forged identical coordinates must not bypass BEFORE_ARRIVAL for a 1-hour return.
    const forgedClose = await book(
      site,
      booking(world, {
        pickup: { latitude: 30, longitude: 31.25, locationId: world.alexandria.id },
        dropoff: { latitude: 30, longitude: 31.25, locationId: world.cairo.id },
        pickupDate: out.toISOString(),
        expectedPrice: "1700.00",
        notes: "12 Fouad Street, Alexandria",
        return: { pickupDate: plusHours(1), expectedPrice: "1350.00" },
      }),
    );
    expect(forgedClose.status).toBe(422);
    expect(await problem(forgedClose)).toMatchObject({
      code: "PICKUP_TIME_INVALID",
      reason: "BEFORE_ARRIVAL",
      leg: "return",
    });

    // Sending placeholder (0, 0) coordinates with a valid 4-hour return must not be rejected.
    const placeholderFar = await book(
      site,
      booking(world, {
        pickup: { latitude: 0, longitude: 0, locationId: world.alexandria.id },
        dropoff: pins.degla,
        pickupDate: out.toISOString(),
        expectedPrice: "1700.00",
        notes: "12 Fouad Street, Alexandria",
        return: { pickupDate: plusHours(4), expectedPrice: "1350.00" },
      }),
    );
    expect(placeholderFar.status).toBe(201);
  });

  // Rule: docs/decisions.md, "Linked return prices (2026-12-06)" ("changing the way back reworks
  // the way there (÷ multiplier)") and "Round-trip prices (2026-12-14)".
  it("does not drift a linked way-there price when only the way-back's roundTripPrice is edited", async () => {
    const world = await tripWorld();
    const { agent } = await signedInStaff(["pricing"]);

    // 100.05 × 0.50 = 50.025, rounded half up to 50.03.
    const created = await agent.request("/v1/staff/pricing", {
      method: "POST",
      json: {
        fromId: world.cairo.id,
        toId: world.alexandria.id,
        classId: world.economy.id,
        car: "SEDAN",
        price: "100.05",
        bothWays: true,
        multiplier: "0.50",
      },
    });
    expect(created.status).toBe(201);
    const { data } = await json<{ data: { id: string; price: string }[] }>(created);
    const there = data[0];
    const back = data[1];
    if (!there || !back) throw new Error("Expected both linked rows.");
    expect([there.price, back.price]).toEqual(["100.05", "50.03"]);

    // Adding a roundTripPrice to the way back without changing its price or multiplier must leave the way there alone.
    const patched = await agent.request(`/v1/staff/pricing/${back.id}`, {
      method: "PATCH",
      json: { price: "50.03", roundTripPrice: "90.00" },
    });
    expect(patched.status).toBe(200);
    expect(
      (await prisma.pricing.findUniqueOrThrow({ where: { id: there.id } })).price.toFixed(2),
    ).toBe("100.05");
  });

  // Rule: docs/decisions.md, "Locations, pricing and quotes: details the spec left open"
  // (archived classes and deleted places are VALIDATION_FAILED when adding a price) and docs/domains.md, C3.
  it("refuses saveToPricing when proposing a price on a trip whose class was archived", async () => {
    const world = await tripWorld();
    const { agent: site } = await signedInCustomer();
    const { agent: staff } = await tripsStaff(["trips", "pricing"]);

    const { trip } = await bookedTrip(site, world, {
      classId: world.vip.id,
      expectedPrice: undefined,
    });
    expect(
      (await staff.request(`/v1/staff/trip-classes/${world.vip.id}/archive`, { method: "POST" }))
        .status,
    ).toBe(200);

    const response = await act(staff, trip.id, "price", {
      totalPrice: "2200.00",
      saveToPricing: true,
    });
    expect(response.status).toBe(400);
    expect(await problem(response)).toMatchObject({ code: "VALIDATION_FAILED" });
    expect(await prisma.pricing.count({ where: { classId: world.vip.id } })).toBe(0);
  });
});
