import { beforeEach, describe, expect, it } from "vitest";
import { toSiteTrip, toTrip, tripSelect } from "../../../src/modules/trips/application/shared";
import { prisma } from "../../../src/platform/db/prisma";
import { resetDatabase } from "../../support/database";
import { SITE_ORIGIN, createAgent } from "../../support/http";
import { resetRedis } from "../../support/redis";
import {
  act,
  book,
  bookedTrip,
  booking,
  events,
  fleet,
  json,
  pickupIn,
  pins,
  signedInCustomer,
  staffBook,
  tripWorld,
  tripsStaff,
  verifiedGuest,
  type Agent,
  type Booked,
  type TripBody,
  type TripWorld,
} from "../../support/trips";

beforeEach(async () => {
  await Promise.all([resetDatabase(), resetRedis()]);
});

const problem = (response: Response) =>
  json<{
    code: string;
    reason?: string;
    leg?: string;
    price?: string | null;
    tripId?: string;
    errors?: unknown[];
  }>(response);

describe("the passenger's second phone", () => {
  let world: TripWorld;
  beforeEach(async () => {
    world = await tripWorld();
  });
  const second = "+201009998877";
  const stored = async (id: string) =>
    (await prisma.trip.findUniqueOrThrow({ where: { id } })).clientSecondPhone;

  it("is the customer's own when they ride, on both legs, and nobody's when someone else does", async () => {
    const { agent } = await signedInCustomer();
    const saved = await agent.request("/v1/site/account", {
      method: "PATCH",
      json: { secondPhone: "0100 999 8877" },
    });
    expect(await json(saved)).toMatchObject({ secondPhone: second });
    // Staff find the customer by it.
    expect(await prisma.customer.count({ where: { search: { contains: "9998877" } } })).toBe(1);

    const mine = await json<Booked>(
      await book(
        agent,
        booking(world, {
          return: { pickupDate: pickupIn(72).toISOString(), expectedPrice: "1400.00" },
        }),
      ),
    );
    expect(await stored(mine.trip.id)).toBe(second);
    expect(await stored(mine.returnTrip?.id ?? "")).toBe(second);

    const theirs = await json<Booked>(
      await book(agent, booking(world, { clientName: "Sara Ali", clientPhone: "01005556667" })),
    );
    expect(await stored(theirs.trip.id)).toBeNull();

    const removed = await agent.request("/v1/site/account", {
      method: "PATCH",
      json: { secondPhone: null },
    });
    expect(await json(removed)).toMatchObject({ secondPhone: null });
  });

  it("is set, found, changed and removed by staff for a client without an account", async () => {
    const { agent } = await tripsStaff();
    const { trip } = await json<Booked>(
      await staffBook(agent, {
        ...booking(world),
        clientName: "Sara Ali",
        clientPhone: "01005556667",
        clientSecondPhone: "01009998877",
      }),
    );
    expect(trip).toMatchObject({ clientPhone: "+201005556667", clientSecondPhone: second });
    const found = await json<{ data: unknown[] }>(await agent.request("/v1/staff/trips?q=9998877"));
    expect(found.data).toHaveLength(1);

    // The driver sees it, but the site never shows a driver's own second number.
    const { driver, vehicle } = await fleet();
    await prisma.driver.update({
      where: { id: driver.id },
      data: { secondPhone: "+201090000001" },
    });
    await act(agent, trip.id, "confirm");
    await agent.request(`/v1/staff/trips/${trip.id}/assignment`, {
      method: "PUT",
      json: { driverId: driver.id, vehicleId: vehicle.id },
    });
    const row = await prisma.trip.findUniqueOrThrow({ where: { id: trip.id }, select: tripSelect });
    expect(toTrip(row).driver).toMatchObject({ secondPhone: "+201090000001" });
    expect(JSON.stringify(toSiteTrip(row))).not.toContain("+201090000001");

    const patch = (clientSecondPhone: string | null) =>
      agent.request(`/v1/staff/trips/${trip.id}`, { method: "PATCH", json: { clientSecondPhone } });
    expect(await json(await patch("+201112223334"))).toMatchObject({
      clientSecondPhone: "+201112223334",
    });
    expect((await patch("12")).status).toBe(400);
    expect(await json(await patch(null))).toMatchObject({ clientSecondPhone: null });
  });

  it("isn't the first number again", async () => {
    const { agent } = await tripsStaff();
    const { trip } = await json<Booked>(
      await staffBook(agent, {
        ...booking(world),
        clientName: "Sara Ali",
        clientPhone: "01005556667",
        clientSecondPhone: "+201005556667",
      }),
    );
    expect(trip).toMatchObject({ clientSecondPhone: null });
  });
});

describe("booking on the site", () => {
  let world: TripWorld;
  beforeEach(async () => {
    world = await tripWorld();
  });

  it("books a priced trip for a customer, with a code, snapshots and a created event", async () => {
    const { customer, agent } = await signedInCustomer();
    const response = await book(agent, booking(world, { notes: "Two suitcases" }));
    expect(response.status).toBe(201);
    const { trip, returnTrip } = await json<Booked>(response);

    expect(returnTrip).toBeNull();
    expect(trip.code).toMatch(/^TRH-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
    expect(trip).toMatchObject({
      status: "PENDING",
      priceState: "QUOTED",
      totalPrice: "1500.00",
      clientName: "Mona Adel",
      clientPhone: customer.phone,
      class: { id: world.economy.id, nameEn: "Economy", nameAr: "اقتصادي" },
      pickup: { id: world.degla.id, nameEn: "Degla", nameAr: "دجلة", latitude: 29.96 },
      dropoff: { id: world.smouha.id, nameEn: "Smouha", nameAr: "سموحة" },
      notes: "Two suitcases",
      assignment: null,
    });

    const stored = await prisma.trip.findUniqueOrThrow({ where: { id: trip.id } });
    expect(stored).toMatchObject({ customerId: customer.id, source: "CUSTOMER" });
    const [created] = await events(trip.id);
    expect(created).toMatchObject({
      action: "trip.created",
      customerId: customer.id,
      data: { to: "PENDING", priceState: "QUOTED", totalPrice: "1500.00" },
    });

    // Renaming the class or the place later doesn't rewrite the trip.
    await prisma.tripClass.update({ where: { id: world.economy.id }, data: { nameEn: "Basic" } });
    const read = await agent.request(`/v1/site/trips/${trip.id}`);
    expect(await json<TripBody>(read)).toMatchObject({ class: { nameEn: "Economy" } });
  });

  it("lets someone book for another passenger", async () => {
    const { agent } = await signedInCustomer();
    const { trip } = await bookedTrip(agent, world, {
      clientName: "Sara Ali",
      clientPhone: "01005556667",
    });
    expect(trip).toMatchObject({ clientName: "Sara Ali", clientPhone: "+201005556667" });
  });

  it("books for a verified guest, and refuses an unverified one or nobody", async () => {
    const { session, agent } = await verifiedGuest();
    const { trip } = await bookedTrip(agent, world);
    expect(trip.clientName).toBe("Karim Fathy");
    expect(await prisma.trip.findUniqueOrThrow({ where: { id: trip.id } })).toMatchObject({
      guestSessionId: session.id,
    });

    const unverified = await verifiedGuest("+201112345600", false);
    const refused = await book(unverified.agent, booking(world));
    expect(refused.status).toBe(403);
    expect((await problem(refused)).code).toBe("VERIFICATION_REQUIRED");

    const anonymous = await book(createAgent(SITE_ORIGIN), booking(world));
    expect(anonymous.status).toBe(401);
  });

  it("enforces the pickup time rules: lead time, grid, horizon", async () => {
    const { agent } = await signedInCustomer();
    const cases: [Date, string][] = [
      [pickupIn(1), "TOO_SOON"],
      [new Date(pickupIn(24).getTime() + 5 * 60 * 1000), "OFF_GRID"],
      [pickupIn(24 * 91), "TOO_FAR"],
    ];
    for (const [pickupDate, reason] of cases) {
      const response = await book(agent, booking(world, { pickupDate: pickupDate.toISOString() }));
      expect(response.status).toBe(422);
      expect(await problem(response)).toMatchObject({
        code: "PICKUP_TIME_INVALID",
        reason,
        leg: "outbound",
      });
    }
    // Just over 2 hours and just under 90 days are fine.
    expect(
      (await book(agent, booking(world, { pickupDate: pickupIn(2.25).toISOString() }))).status,
    ).toBe(201);
    expect(
      (await book(agent, booking(world, { pickupDate: pickupIn(24 * 89.9).toISOString() }))).status,
    ).toBe(201);
  });

  it("needs both ends covered and not the same place", async () => {
    const { agent } = await signedInCustomer();
    const outside = await book(agent, booking(world, { dropoff: pins.sea }));
    expect(outside.status).toBe(422);
    expect(await problem(outside)).toMatchObject({ code: "OUT_OF_COVERAGE" });

    const same = await book(
      agent,
      booking(world, { dropoff: { latitude: 29.961, longitude: 31.261 } }),
    );
    expect(same.status).toBe(422);
    expect(await problem(same)).toMatchObject({ code: "QUOTE_SAME_PLACE" });
  });

  it("refuses a load that doesn't fit the body", async () => {
    const { agent } = await signedInCustomer();
    const response = await book(agent, booking(world, { passengers: 5 }));
    expect(response.status).toBe(422);
    expect((await problem(response)).code).toBe("LOAD_DOES_NOT_FIT");

    const luggage = await book(agent, booking(world, { largeLuggage: 3 }));
    expect((await problem(luggage)).code).toBe("LOAD_DOES_NOT_FIT");
  });

  it("refuses an unknown or archived class", async () => {
    const { agent } = await signedInCustomer();
    await prisma.tripClass.update({
      where: { id: world.economy.id },
      data: { archivedAt: new Date() },
    });
    const response = await book(agent, booking(world));
    expect(response.status).toBe(400);
    expect(await problem(response)).toMatchObject({
      code: "VALIDATION_FAILED",
      errors: [{ path: "classId" }],
    });
  });

  it("fails with PRICE_CHANGED and the current price, including none", async () => {
    const { agent } = await signedInCustomer();
    const changed = await book(agent, booking(world, { expectedPrice: "1200" }));
    expect(changed.status).toBe(409);
    expect(await problem(changed)).toMatchObject({
      code: "PRICE_CHANGED",
      price: "1500.00",
      leg: "outbound",
    });

    // A priced route booked as if it had no price.
    const missing = await book(agent, booking(world, { expectedPrice: undefined }));
    expect(await problem(missing)).toMatchObject({ code: "PRICE_CHANGED", price: "1500.00" });

    // A route without a price, booked at a price the customer saw earlier.
    const unpriced = await book(
      agent,
      booking(world, { classId: world.vip.id, expectedPrice: "1500" }),
    );
    expect(unpriced.status).toBe(409);
    expect(await problem(unpriced)).toMatchObject({ code: "PRICE_CHANGED", price: null });
    expect(await prisma.trip.count()).toBe(0);
  });

  it("books an unpriced option on request", async () => {
    const { agent } = await signedInCustomer();
    const { trip } = await bookedTrip(agent, world, {
      classId: world.vip.id,
      expectedPrice: undefined,
    });
    expect(trip).toMatchObject({ status: "PENDING", priceState: "REQUESTED", totalPrice: null });
  });

  it("caps pending trips at 3 per customer, counting both legs of a return", async () => {
    const { agent } = await signedInCustomer();
    await bookedTrip(agent, world);
    await bookedTrip(agent, world, {
      return: { pickupDate: pickupIn(48).toISOString(), expectedPrice: "1400" },
    });
    const fourth = await book(agent, booking(world));
    expect(fourth.status).toBe(409);
    expect(await problem(fourth)).toMatchObject({ code: "PENDING_TRIP_LIMIT" });

    // Another customer isn't affected; a cancelled trip frees a place.
    const other = await signedInCustomer();
    expect((await book(other.agent, booking(world))).status).toBe(201);
    const first = await prisma.trip.findFirstOrThrow({ where: { previousTripId: null } });
    await prisma.trip.update({ where: { id: first.id }, data: { status: "CANCELLED" } });
    expect((await book(agent, booking(world))).status).toBe(201);
  });

  it("caps a guest's pending trips across sessions with the same phone", async () => {
    const first = await verifiedGuest("+201112345601");
    const second = await verifiedGuest("+201112345601");
    await bookedTrip(first.agent, world);
    await bookedTrip(first.agent, world);
    await bookedTrip(second.agent, world);
    const response = await book(second.agent, booking(world));
    expect((await problem(response)).code).toBe("PENDING_TRIP_LIMIT");
  });

  it("holds the cap when bookings arrive at once", async () => {
    const { agent } = await signedInCustomer();
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => book(agent, booking(world))),
    );
    expect(responses.filter((response) => response.status === 201)).toHaveLength(3);
    expect(responses.filter((response) => response.status === 409)).toHaveLength(2);
    expect(await prisma.trip.count({ where: { status: "PENDING" } })).toBe(3);
  });

  it("requires an Idempotency-Key and returns the first booking on a replay", async () => {
    const { agent } = await signedInCustomer();
    const missing = await agent.request("/v1/site/trips", {
      method: "POST",
      json: booking(world),
    });
    expect(missing.status).toBe(400);
    expect(await problem(missing)).toMatchObject({ code: "VALIDATION_FAILED" });

    const first = await book(agent, booking(world), "key-000001");
    expect(first.status).toBe(201);
    const replay = await book(agent, booking(world), "key-000001");
    expect(replay.status).toBe(200);
    expect((await json<Booked>(replay)).trip.id).toBe((await json<Booked>(first)).trip.id);
    expect(await prisma.trip.count()).toBe(1);

    // Two at once with one key still make one trip.
    const racing = await Promise.all([
      book(agent, booking(world), "key-000002"),
      book(agent, booking(world), "key-000002"),
    ]);
    const ids = await Promise.all(racing.map(async (r) => (await json<Booked>(r)).trip.id));
    expect(new Set(ids).size).toBe(1);
    expect(await prisma.trip.count()).toBe(2);

    // Another booker's key never matches.
    const other = await signedInCustomer();
    expect((await book(other.agent, booking(world), "key-000001")).status).toBe(201);
  });

  it("refuses the same Idempotency-Key with other details, naming the trip it booked", async () => {
    const { agent } = await signedInCustomer();
    const { trip } = await json<Booked>(await book(agent, booking(world), "key-000001"));

    // The first answer was lost, and the customer moved the trip before trying again.
    const changed = booking(world, { pickupDate: pickupIn(48).toISOString() });
    const refused = await book(agent, changed, "key-000001");
    expect(refused.status).toBe(409);
    expect(await problem(refused)).toMatchObject({ code: "ALREADY_BOOKED", tripId: trip.id });
    expect(await prisma.trip.count()).toBe(1);

    const { agent: staff } = await tripsStaff();
    const body = { ...booking(world), clientName: "Sara Ali", clientPhone: "01005556667" };
    const staffBooked = await staffBook(staff, body, "key-staff-01");
    expect(staffBooked.status).toBe(201);
    const other = await staffBook(staff, { ...body, clientName: "Omar Ali" }, "key-staff-01");
    expect(await problem(other)).toMatchObject({ code: "ALREADY_BOOKED" });
  });

  it("still takes a retry for one after staff changed the trip, and for a trip from before details were kept", async () => {
    const { agent } = await signedInCustomer();
    const body = booking(world);
    const { trip } = await json<Booked>(await book(agent, body, "key-000001"));
    await prisma.trip.update({ where: { id: trip.id }, data: { pickupDate: pickupIn(72) } });
    expect((await book(agent, body, "key-000001")).status).toBe(200);

    await prisma.trip.update({ where: { id: trip.id }, data: { requestHash: null } });
    expect((await book(agent, body, "key-000001")).status).toBe(200);
  });

  it("answers a round trip sent three times at once with the one booking, not the cap", async () => {
    const { agent } = await signedInCustomer();
    const body = booking(world, {
      return: { pickupDate: pickupIn(72).toISOString(), expectedPrice: "1400.00" },
    });
    const answers = await Promise.all([1, 2, 3].map(() => book(agent, body, "key-000001")));
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 200, 201]);
    expect(await prisma.trip.count()).toBe(2);
  });

  it("books a return as a second linked trip, reversed and priced from the reverse route", async () => {
    const { agent } = await signedInCustomer();
    const { trip, returnTrip } = await bookedTrip(agent, world, {
      return: { pickupDate: pickupIn(72).toISOString(), expectedPrice: "1400.00" },
    });
    expect(returnTrip).toMatchObject({
      status: "PENDING",
      totalPrice: "1400.00",
      previousTripId: trip.id,
      pickup: { id: world.smouha.id },
      dropoff: { id: world.degla.id },
      class: { id: world.economy.id },
      car: "SEDAN",
      passengers: 2,
    });
    expect(returnTrip?.code).not.toBe(trip.code);
    const read = await json<TripBody>(await agent.request(`/v1/site/trips/${trip.id}`));
    expect(read.returnTripId).toBe(returnTrip?.id);
  });

  it("prices a return that comes back the same way from the route's round trip", async () => {
    const { agent } = await signedInCustomer();
    await prisma.pricing.updateMany({
      where: { fromId: world.degla.id, toId: world.smouha.id },
      data: { roundTripPrice: "2700" },
    });
    // The reverse route's own price is now the wrong one to expect.
    const stale = await book(
      agent,
      booking(world, { return: { pickupDate: pickupIn(72).toISOString(), expectedPrice: "1400" } }),
    );
    expect(stale.status).toBe(409);
    expect(await problem(stale)).toMatchObject({
      code: "PRICE_CHANGED",
      price: "1200.00",
      leg: "return",
    });

    const { trip, returnTrip } = await bookedTrip(agent, world, {
      return: { pickupDate: pickupIn(72).toISOString(), expectedPrice: "1200" },
    });
    expect(trip.totalPrice).toBe("1500.00");
    expect(returnTrip?.totalPrice).toBe("1200.00");
  });

  it("lets the return start or end elsewhere, and checks its own price and time", async () => {
    const { agent } = await signedInCustomer();
    const elsewhere = await bookedTrip(agent, world, {
      return: {
        pickupDate: pickupIn(72).toISOString(),
        pickup: pins.alexandriaOnly,
      },
    });
    expect(elsewhere.returnTrip).toMatchObject({
      priceState: "REQUESTED",
      pickup: { id: world.alexandria.id },
      dropoff: { id: world.degla.id },
    });

    const wrongPrice = await book(
      agent,
      booking(world, { return: { pickupDate: pickupIn(72).toISOString(), expectedPrice: "1500" } }),
    );
    expect(await problem(wrongPrice)).toMatchObject({
      code: "PRICE_CHANGED",
      price: "1400.00",
      leg: "return",
    });

    const before = await book(
      agent,
      booking(world, { return: { pickupDate: pickupIn(12).toISOString(), expectedPrice: "1400" } }),
    );
    expect(await problem(before)).toMatchObject({
      code: "PICKUP_TIME_INVALID",
      reason: "BEFORE_OUTBOUND",
      leg: "return",
    });
  });

  it("doesn't let the return start before the car could have arrived", async () => {
    const { agent } = await signedInCustomer();
    // Degla to Smouha is over 180 km in a straight line: nobody is there two hours later.
    const stillDriving = await book(
      agent,
      booking(world, { return: { pickupDate: pickupIn(26).toISOString(), expectedPrice: "1400" } }),
    );
    expect(await problem(stillDriving)).toMatchObject({
      code: "PICKUP_TIME_INVALID",
      reason: "BEFORE_ARRIVAL",
      leg: "return",
    });
    const arrived = await book(
      agent,
      booking(world, { return: { pickupDate: pickupIn(27).toISOString(), expectedPrice: "1400" } }),
    );
    expect(arrived.status).toBe(201);
  });
});

// The whole of Alexandria to Degla, for a customer who picked the governorate by name.
describe("booking a whole governorate on the site", () => {
  let world: TripWorld;
  let agent: Agent;
  const address = "12 Fouad Street, second floor";
  beforeEach(async () => {
    world = await tripWorld();
    agent = (await signedInCustomer()).agent;
    await prisma.location.update({
      where: { id: world.alexandria.id },
      data: { flexible: true },
    });
    const row = { classId: world.economy.id, car: "SEDAN" as const };
    await prisma.pricing.createMany({
      data: [
        { ...row, fromId: world.alexandria.id, toId: world.degla.id, price: "1000" },
        { ...row, fromId: world.degla.id, toId: world.alexandria.id, price: "900" },
      ],
    });
  });

  // Named with a pin of the client's own choosing: Smouha, a dearer area.
  const alexandria = () => ({ ...pins.smouha, locationId: world.alexandria.id });
  const whole = (overrides: Record<string, unknown> = {}) =>
    booking(world, {
      pickup: alexandria(),
      dropoff: pins.degla,
      expectedPrice: "1000",
      notes: address,
      ...overrides,
    });
  const spots = async (id: string) => {
    const trip = await prisma.trip.findUniqueOrThrow({ where: { id } });
    return {
      pickup: [trip.pickupId, trip.pickupLatitude.toNumber(), trip.pickupLongitude.toNumber()],
      dropoff: [trip.dropoffId, trip.dropoffLatitude.toNumber(), trip.dropoffLongitude.toNumber()],
    };
  };

  it("stores the governorate's own pin, not the one sent, and the address", async () => {
    const response = await book(agent, whole());
    expect(response.status).toBe(201);
    const { trip } = await json<Booked>(response);
    expect(trip).toMatchObject({
      status: "PENDING",
      totalPrice: "1000.00",
      pickup: { id: world.alexandria.id, nameEn: "Alexandria" },
      notes: address,
    });
    expect(await spots(trip.id)).toEqual({
      pickup: [world.alexandria.id, 31.2, 29.9],
      dropoff: [world.degla.id, pins.degla.latitude, pins.degla.longitude],
    });
  });

  it("takes the return back to the whole governorate, at its pin", async () => {
    const response = await book(
      agent,
      whole({ return: { pickupDate: pickupIn(72).toISOString(), expectedPrice: "900" } }),
    );
    expect(response.status).toBe(201);
    const { returnTrip } = await json<Booked>(response);
    expect(await spots(returnTrip?.id ?? "")).toEqual({
      pickup: [world.degla.id, pins.degla.latitude, pins.degla.longitude],
      dropoff: [world.alexandria.id, 31.2, 29.9],
    });
  });

  it("needs the exact address in the notes, whichever end or leg names it", async () => {
    const requests = [
      whole({ notes: undefined }),
      whole({ notes: "   " }),
      whole({ pickup: pins.degla, dropoff: alexandria(), notes: undefined }),
      booking(world, {
        return: {
          pickupDate: pickupIn(72).toISOString(),
          pickup: alexandria(),
          expectedPrice: "1000",
        },
      }),
    ];
    for (const request of requests) {
      const response = await book(agent, request);
      expect(response.status).toBe(400);
      expect(await problem(response)).toMatchObject({
        code: "VALIDATION_FAILED",
        errors: [{ path: "notes" }],
      });
    }
    expect(await prisma.trip.count()).toBe(0);
  });

  it("stores its pin for a return that alone names it, however far the pin sent", async () => {
    const far = (pin: { latitude: number; longitude: number }) => ({
      ...pin,
      locationId: world.alexandria.id,
    });
    const own = [world.alexandria.id, 31.2, 29.9];
    const degla = [world.degla.id, pins.degla.latitude, pins.degla.longitude];
    // The return starts somewhere else: anywhere in Alexandria, sent with a pin in the sea.
    const from = await book(
      agent,
      booking(world, {
        notes: address,
        return: {
          pickupDate: pickupIn(72).toISOString(),
          pickup: far(pins.sea),
          dropoff: pins.degla,
          expectedPrice: "1000",
        },
      }),
    );
    expect(from.status).toBe(201);
    const first = await json<Booked>(from);
    expect(await spots(first.returnTrip?.id ?? "")).toEqual({ pickup: own, dropoff: degla });

    // And ends somewhere else, with a pin in Cairo. Another customer: one may only have 3 trips waiting.
    const to = await book(
      (await signedInCustomer()).agent,
      booking(world, {
        pickup: pins.smouha,
        dropoff: pins.degla,
        expectedPrice: "1400",
        notes: address,
        return: {
          pickupDate: pickupIn(72).toISOString(),
          dropoff: far(pins.cairoOnly),
          expectedPrice: "900",
        },
      }),
    );
    expect(to.status).toBe(201);
    const second = await json<Booked>(to);
    expect(await spots(second.returnTrip?.id ?? "")).toEqual({ pickup: degla, dropoff: own });
  });

  it("takes no white space, null or missing notes for an address", async () => {
    const requests = [
      whole({ notes: "" }),
      whole({ notes: "\n\t \n" }),
      whole({ notes: "\u00a0\u3000" }),
      whole({ notes: null }),
      booking(world, {
        return: {
          pickupDate: pickupIn(72).toISOString(),
          dropoff: alexandria(),
          expectedPrice: "900",
        },
      }),
    ];
    for (const request of requests) {
      const response = await book(agent, request);
      expect(response.status).toBe(400);
      expect(await problem(response)).toMatchObject({
        code: "VALIDATION_FAILED",
        errors: [{ path: "notes" }],
      });
    }
    expect(await prisma.trip.count()).toBe(0);
  });

  it("charges the governorate's price for a dearer district, until staff read the address", async () => {
    // Smouha to Degla is 1400; the whole of Alexandria to Degla is 1000.
    const dearer = await book(agent, whole({ expectedPrice: "1400" }));
    expect(dearer.status).toBe(409);
    expect(await problem(dearer)).toMatchObject({ code: "PRICE_CHANGED", price: "1000.00" });

    const notes = "5 Victor Emanuel Square, Smouha";
    const { trip } = await json<Booked>(await book(agent, whole({ notes })));
    expect(trip).toMatchObject({ status: "PENDING", priceState: "QUOTED" });

    const { agent: staff } = await tripsStaff();
    const seen = await staff.request(`/v1/staff/trips/${trip.id}`);
    expect(await json<TripBody>(seen)).toMatchObject({ notes });
    expect((await act(staff, trip.id, "price", { totalPrice: "1400" })).status).toBe(200);
    const early = await act(staff, trip.id, "confirm");
    expect(await problem(early)).toMatchObject({ code: "PRICE_NOT_ACCEPTED" });
    const accepted = await agent.request(`/v1/site/trips/${trip.id}/price/accept`, {
      method: "POST",
      json: { expectedPrice: "1400.00" },
    });
    expect(accepted.status).toBe(200);
    expect((await act(staff, trip.id, "confirm")).status).toBe(200);
  });

  it("books on request a governorate without a price, whatever the district in its pin costs", async () => {
    await prisma.location.update({ where: { id: world.cairo.id }, data: { flexible: true } });
    // Smouha to Degla has a price; Smouha to the whole of Cairo has none.
    const response = await book(
      agent,
      booking(world, {
        pickup: pins.smouha,
        dropoff: { ...pins.degla, locationId: world.cairo.id },
        expectedPrice: undefined,
        notes: address,
      }),
    );
    expect(response.status).toBe(201);
    const { trip } = await json<Booked>(response);
    expect(trip).toMatchObject({
      priceState: "REQUESTED",
      totalPrice: null,
      dropoff: { id: world.cairo.id },
    });
  });

  it("holds a guest to the same address and pin", async () => {
    const { agent: guest } = await verifiedGuest();
    const blank = await book(guest, whole({ notes: "  " }));
    expect(blank.status).toBe(400);
    const response = await book(guest, whole());
    expect(response.status).toBe(201);
    const { trip } = await json<Booked>(response);
    expect((await spots(trip.id)).pickup).toEqual([world.alexandria.id, 31.2, 29.9]);
  });

  it("refuses one that isn't flexible, and prices a place by its pin without notes", async () => {
    await prisma.location.update({
      where: { id: world.alexandria.id },
      data: { flexible: false },
    });
    const refused = await book(agent, whole());
    expect(refused.status).toBe(422);
    expect(await problem(refused)).toMatchObject({ code: "LOCATION_NOT_FLEXIBLE" });

    const { trip } = await bookedTrip(agent, world);
    expect(trip).toMatchObject({ totalPrice: "1500.00", notes: null });
  });

  it("refuses a deleted governorate, and the same one at both ends", async () => {
    const same = await book(agent, whole({ dropoff: alexandria() }));
    expect(same.status).toBe(422);
    expect(await problem(same)).toMatchObject({ code: "QUOTE_SAME_PLACE" });

    await prisma.location.update({
      where: { id: world.alexandria.id },
      data: { deletedAt: new Date(), deletedWithId: world.alexandria.id },
    });
    const deleted = await book(agent, whole());
    expect(deleted.status).toBe(422);
    expect(await problem(deleted)).toMatchObject({ code: "LOCATION_NOT_FLEXIBLE" });
    expect(await prisma.trip.count()).toBe(0);
  });

  // The route the pre-launch testing used: a round trip between two whole governorates, then its outbound cancelled.
  it("offers the one-way price for a round trip between whole governorates", async () => {
    await prisma.location.update({ where: { id: world.cairo.id }, data: { flexible: true } });
    const row = {
      classId: world.economy.id,
      car: "SEDAN" as const,
      price: "1700",
      roundTripPrice: "3050",
    };
    await prisma.pricing.createMany({
      data: [
        { ...row, fromId: world.alexandria.id, toId: world.cairo.id },
        { ...row, fromId: world.cairo.id, toId: world.alexandria.id },
      ],
    });
    const { trip, returnTrip } = await json<Booked>(
      await book(
        agent,
        whole({
          dropoff: { ...pins.degla, locationId: world.cairo.id },
          expectedPrice: "1700",
          return: { pickupDate: pickupIn(72).toISOString(), expectedPrice: "1350" },
        }),
      ),
    );
    const back = returnTrip?.id ?? "";
    const booked = await spots(back);
    expect(booked).toEqual({
      pickup: [world.cairo.id, 30, 31.25],
      dropoff: [world.alexandria.id, 31.2, 29.9],
    });

    const { agent: staff } = await tripsStaff();
    const preview = await staff.request(`/v1/staff/trips/${trip.id}/cancel-preview`);
    expect(await json(preview)).toMatchObject({
      returnTrip: { id: back, currentPrice: "1350.00", oneWayPrice: "1700.00" },
    });
    const cancelled = await act(staff, trip.id, "cancel", {
      reason: "NO_VEHICLE",
      repriceReturn: true,
    });
    expect(cancelled.status).toBe(200);
    expect(await prisma.trip.findUniqueOrThrow({ where: { id: back } })).toMatchObject({
      status: "PENDING",
      priceState: "PROPOSED",
      notes: address,
    });
    expect(await spots(back)).toEqual(booked);
  });

  // Staff read the address and may correct the other end: the governorate end mustn't slide to a district.
  it("stays on the whole governorate when staff change the other end", async () => {
    const { trip } = await json<Booked>(await book(agent, whole()));
    const { agent: staff } = await tripsStaff();
    const edited = await staff.request(`/v1/staff/trips/${trip.id}`, {
      method: "PATCH",
      json: { dropoff: pins.maadiOnly },
    });
    expect(edited.status).toBe(200);
    expect(await spots(trip.id)).toEqual({
      pickup: [world.alexandria.id, 31.2, 29.9],
      dropoff: [world.maadi.id, pins.maadiOnly.latitude, pins.maadiOnly.longitude],
    });
  });
});

describe("seeing trips on the site", () => {
  it("shows a customer only their own trips", async () => {
    const world = await tripWorld();
    const mona = await signedInCustomer();
    const other = await signedInCustomer();
    const { trip } = await bookedTrip(mona.agent, world);
    await bookedTrip(other.agent, world);

    const list = await json<{ data: TripBody[] }>(await mona.agent.request("/v1/site/trips"));
    expect(list.data.map((item) => item.id)).toEqual([trip.id]);
    expect((await other.agent.request(`/v1/site/trips/${trip.id}`)).status).toBe(404);
  });

  it("shows a verified guest every guest trip booked with the same verified phone", async () => {
    const world = await tripWorld();
    const first = await verifiedGuest("+201112345602");
    const later = await verifiedGuest("+201112345602");
    const stranger = await verifiedGuest("+201112345603");
    const { trip } = await bookedTrip(first.agent, world);

    const list = await json<{ data: TripBody[] }>(await later.agent.request("/v1/site/trips"));
    expect(list.data.map((item) => item.id)).toEqual([trip.id]);
    expect((await later.agent.request(`/v1/site/trips/${trip.id}`)).status).toBe(200);
    expect((await stranger.agent.request(`/v1/site/trips/${trip.id}`)).status).toBe(404);
  });

  it("shows the driver and vehicle once the trip is confirmed and assigned", async () => {
    const world = await tripWorld();
    const { agent } = await signedInCustomer();
    const { trip } = await bookedTrip(agent, world);
    const driver = await prisma.driver.create({
      data: {
        firstName: "Hany",
        lastName: "Said",
        phone: "+201220000001",
        licenseNumber: "LIC-1",
        licenseExpiresAt: new Date("2030-01-01"),
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: { make: "Kia", model: "Cerato", plateNumber: "ABC 1", color: "Blue", body: "SEDAN" },
    });
    await prisma.trip.update({
      where: { id: trip.id },
      data: { driverId: driver.id, vehicleId: vehicle.id },
    });
    const pending = await json<TripBody>(await agent.request(`/v1/site/trips/${trip.id}`));
    expect(pending.assignment).toBeNull();

    await prisma.trip.update({ where: { id: trip.id }, data: { status: "CONFIRMED" } });
    const confirmed = await json<TripBody>(await agent.request(`/v1/site/trips/${trip.id}`));
    expect(confirmed.assignment).toEqual({
      driver: { firstName: "Hany", phone: "+201220000001" },
      vehicle: { make: "Kia", model: "Cerato", color: "Blue", plateNumber: "ABC 1" },
      partner: false,
    });
  });
});
