import { beforeEach, describe, expect, it } from "vitest";
import { expirePendingTrips } from "../../../src/modules/trips/application/jobs";
import { prisma } from "../../../src/platform/db/prisma";
import { resetDatabase } from "../../support/database";
import { resetRedis } from "../../support/redis";
import {
  act,
  bookedTrip,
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
  json<{ code: string; tripStatus?: string; price?: string; field?: string }>(response);

const statusOf = async (id: string) =>
  (await prisma.trip.findUniqueOrThrow({ where: { id } })).status;

describe("the staff lifecycle", () => {
  let world: TripWorld;
  let staff: Agent;
  let staffId: string;
  let site: Agent;
  beforeEach(async () => {
    world = await tripWorld();
    const signedIn = await tripsStaff();
    staff = signedIn.agent;
    staffId = signedIn.staff.id;
    site = (await signedInCustomer()).agent;
  });

  it("confirms, starts, ends and completes, recording each move", async () => {
    const { trip } = await bookedTrip(site, world);
    const { driver, vehicle } = await fleet();

    const confirmed = await act(staff, trip.id, "confirm");
    expect(confirmed.status).toBe(200);
    expect(await json<TripBody>(confirmed)).toMatchObject({ status: "CONFIRMED" });

    const unassigned = await act(staff, trip.id, "start");
    expect(unassigned.status).toBe(409);
    expect((await problem(unassigned)).code).toBe("ASSIGNMENT_REQUIRED");

    await prisma.trip.update({
      where: { id: trip.id },
      data: { driverId: driver.id, vehicleId: vehicle.id },
    });
    expect((await act(staff, trip.id, "start")).status).toBe(200);
    expect((await act(staff, trip.id, "end")).status).toBe(200);
    const unreported = await act(staff, trip.id, "complete");
    expect(unreported.status).toBe(409);
    expect((await problem(unreported)).code).toBe("REPORT_REQUIRED");

    const now = new Date();
    await prisma.tripReport.create({
      data: {
        tripId: trip.id,
        startedAt: now,
        vehiclePickup: "Garage",
        startMileage: 100,
        pickupAt: now,
        dropoffAt: new Date(now.getTime() + 1 * 60_000),
        vehicleDropoff: "Garage",
        endedAt: new Date(now.getTime() + 2 * 60_000),
        endMileage: 300,
      },
    });
    const completed = await act(staff, trip.id, "complete");
    expect(await json<TripBody>(completed)).toMatchObject({ status: "COMPLETED" });

    const moves = (await events(trip.id)).slice(1);
    expect(moves.map((event) => [event.action, event.data, event.staffId])).toEqual([
      ["trip.confirmed", { from: "PENDING", to: "CONFIRMED" }, staffId],
      ["trip.started", { from: "CONFIRMED", to: "IN_PROGRESS" }, staffId],
      ["trip.ended", { from: "IN_PROGRESS", to: "AWAITING_REPORT" }, staffId],
      ["trip.completed", { from: "AWAITING_REPORT", to: "COMPLETED" }, staffId],
    ]);
  });

  it("starts an office trip without a driver or vehicle", async () => {
    const { trip } = await bookedTrip(site, world);
    const office = await prisma.office.create({
      data: { name: "Partner", contact: "Ali", phone: "+201000000009", address: "Cairo" },
    });
    await prisma.trip.update({
      where: { id: trip.id },
      data: { status: "CONFIRMED", officeId: office.id },
    });
    expect((await act(staff, trip.id, "start")).status).toBe(200);
  });

  it("refuses illegal moves with the current status", async () => {
    const { trip } = await bookedTrip(site, world);
    const cases: [string, string][] = [
      ["start", "PENDING"],
      ["end", "PENDING"],
      ["complete", "PENDING"],
      ["unstart", "PENDING"],
      ["reopen", "PENDING"],
    ];
    for (const [action, status] of cases) {
      const response = await act(staff, trip.id, action);
      expect(response.status).toBe(409);
      expect(await problem(response)).toMatchObject({
        code: "TRIP_STATUS_CONFLICT",
        tripStatus: status,
      });
    }
    await act(staff, trip.id, "confirm");
    expect((await problem(await act(staff, trip.id, "confirm"))).tripStatus).toBe("CONFIRMED");
    expect((await act(staff, "missing", "confirm")).status).toBe(404);

    await act(staff, trip.id, "cancel", { reason: "DUPLICATE" });
    for (const action of ["confirm", "start", "cancel"]) {
      const response = await act(staff, trip.id, action, { reason: "DUPLICATE" });
      expect(await problem(response)).toMatchObject({ tripStatus: "CANCELLED" });
    }
  });

  it("lets only one of two simultaneous moves win", async () => {
    const { trip } = await bookedTrip(site, world);
    const [first, second] = await Promise.all([
      act(staff, trip.id, "confirm"),
      act(staff, trip.id, "confirm"),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    expect(await events(trip.id)).toHaveLength(2);
  });

  it("confirms only a quoted or accepted price", async () => {
    const { trip } = await bookedTrip(site, world, {
      classId: world.vip.id,
      expectedPrice: undefined,
    });
    const response = await act(staff, trip.id, "confirm");
    expect(response.status).toBe(409);
    expect((await problem(response)).code).toBe("PRICE_NOT_ACCEPTED");
  });

  it("cancels pending, confirmed or in-progress trips with a reason", async () => {
    const { trip } = await bookedTrip(site, world);
    expect((await act(staff, trip.id, "cancel", { reason: "OTHER" })).status).toBe(400);
    expect((await act(staff, trip.id, "cancel", { reason: "LOST" })).status).toBe(400);

    await act(staff, trip.id, "confirm");
    const { driver, vehicle } = await fleet();
    await prisma.trip.update({
      where: { id: trip.id },
      data: { driverId: driver.id, vehicleId: vehicle.id },
    });
    await act(staff, trip.id, "start");
    const response = await act(staff, trip.id, "cancel", {
      reason: "OTHER",
      note: "Breakdown on the road",
    });
    expect(await json<TripBody>(response)).toMatchObject({ status: "CANCELLED" });
    expect((await events(trip.id)).at(-1)).toMatchObject({
      action: "trip.cancelled",
      data: {
        from: "IN_PROGRESS",
        to: "CANCELLED",
        reason: "OTHER",
        note: "Breakdown on the road",
      },
    });
  });

  it("cancels only the leg staff choose", async () => {
    const { trip, returnTrip } = await bookedTrip(site, world, {
      return: { pickupDate: pickupIn(72).toISOString(), expectedPrice: "1400" },
    });
    await act(staff, trip.id, "cancel", { reason: "CUSTOMER_REQUEST" });
    expect(await statusOf(returnTrip?.id ?? "")).toBe("PENDING");
  });

  it("undoes a start and reopens a completed trip until its month's report exists", async () => {
    const { trip } = await bookedTrip(site, world);
    const { driver, vehicle } = await fleet();
    await prisma.trip.update({
      where: { id: trip.id },
      data: { status: "IN_PROGRESS", driverId: driver.id, vehicleId: vehicle.id },
    });
    const undone = await act(staff, trip.id, "unstart");
    expect(await json<TripBody>(undone)).toMatchObject({ status: "CONFIRMED" });
    expect((await events(trip.id)).at(-1)).toMatchObject({
      action: "trip.start_undone",
      data: { from: "IN_PROGRESS", to: "CONFIRMED" },
    });

    await prisma.trip.update({ where: { id: trip.id }, data: { status: "COMPLETED" } });
    const reopened = await act(staff, trip.id, "reopen");
    expect(await json<TripBody>(reopened)).toMatchObject({ status: "AWAITING_REPORT" });

    await prisma.trip.update({
      where: { id: trip.id },
      data: { status: "COMPLETED", pickupDate: new Date("2026-10-31T22:30:00Z") },
    });
    // 00:30 on 1 November in Cairo: November's report.
    await prisma.analyticsDocument.create({
      data: { bucket: "b", key: "reports/2026-11.xlsx", year: 2026, month: 11, size: 1 },
    });
    const refused = await act(staff, trip.id, "reopen");
    expect(refused.status).toBe(409);
    expect((await problem(refused)).code).toBe("MONTH_REPORT_GENERATED");
  });

  it("refuses a second trip in progress for the same driver", async () => {
    const { trip } = await bookedTrip(site, world);
    const { trip: other } = await bookedTrip(site, world);
    const { driver, vehicle } = await fleet();
    const spare = await fleet();
    await prisma.trip.update({
      where: { id: trip.id },
      data: { status: "IN_PROGRESS", driverId: driver.id, vehicleId: vehicle.id },
    });
    await prisma.trip.update({
      where: { id: other.id },
      data: { status: "CONFIRMED", driverId: driver.id, vehicleId: spare.vehicle.id },
    });
    const response = await act(staff, other.id, "start");
    expect(response.status).toBe(409);
    expect(await problem(response)).toMatchObject({ code: "ASSIGNEE_BUSY", field: "driver" });
  });
});

// Alexandria to Cairo as a round trip: 1,700 each way on its own, 3,050 there and back, so the return is stored at 1,350.
describe("cancelling the outbound of a round trip", () => {
  let world: TripWorld;
  let staff: Agent;
  let staffId: string;
  beforeEach(async () => {
    world = await tripWorld();
    const signedIn = await tripsStaff();
    staff = signedIn.agent;
    staffId = signedIn.staff.id;
    const row = { classId: world.economy.id, car: "SEDAN" as const, price: "1700" };
    await prisma.pricing.createMany({
      data: [
        { ...row, fromId: world.alexandria.id, toId: world.cairo.id, roundTripPrice: "3050" },
        { ...row, fromId: world.cairo.id, toId: world.alexandria.id, roundTripPrice: "3050" },
      ],
    });
  });

  const roundTrip = (booked: Booked) => {
    if (!booked.returnTrip) throw new Error("The booking has no return.");
    expect([booked.trip.totalPrice, booked.returnTrip.totalPrice]).toEqual(["1700.00", "1350.00"]);
    return { trip: booked.trip, returnTrip: booked.returnTrip };
  };
  const route = { pickup: pins.alexandriaOnly, dropoff: pins.cairoOnly };
  const byCustomer = async () => {
    const { agent, customer } = await signedInCustomer();
    const booked = await bookedTrip(agent, world, {
      ...route,
      expectedPrice: "1700",
      return: { pickupDate: pickupIn(72).toISOString(), expectedPrice: "1350" },
    });
    return { ...roundTrip(booked), agent, customer };
  };
  const byStaff = async (overrides: Record<string, unknown> = {}) => {
    const response = await staffBook(staff, {
      ...route,
      classId: world.economy.id,
      car: "SEDAN",
      pickupDate: pickupIn(24).toISOString(),
      passengers: 1,
      clientName: "Sara Ali",
      clientPhone: "01005556667",
      return: { pickupDate: pickupIn(72).toISOString() },
      ...overrides,
    });
    expect(response.status).toBe(201);
    return roundTrip(await json<Booked>(response));
  };

  const preview = async (id: string) => {
    const response = await staff.request(`/v1/staff/trips/${id}/cancel-preview`);
    expect(response.status).toBe(200);
    return json<{ returnTrip: unknown }>(response);
  };
  const cancel = (id: string, repriceReturn?: boolean) =>
    act(staff, id, "cancel", {
      reason: "NO_VEHICLE",
      ...(repriceReturn !== undefined && { repriceReturn }),
    });
  const priceOf = async (id: string) => {
    const trip = await prisma.trip.findUniqueOrThrow({ where: { id } });
    return [trip.status, trip.priceState, trip.totalPrice?.toFixed(2)];
  };

  it("shows staff what the return costs on its own", async () => {
    const { trip, returnTrip } = await byCustomer();
    const left = {
      id: returnTrip.id,
      code: returnTrip.code,
      status: "PENDING",
      currentPrice: "1350.00",
      oneWayPrice: "1700.00",
      asksBooker: true,
      paidDifference: null,
    };
    expect(await preview(trip.id)).toEqual({ returnTrip: left });
    // Nothing is left behind by cancelling the return.
    expect(await preview(returnTrip.id)).toEqual({ returnTrip: null });

    await act(staff, returnTrip.id, "confirm");
    expect(await preview(trip.id)).toEqual({ returnTrip: { ...left, status: "CONFIRMED" } });
    await prisma.trip.update({ where: { id: returnTrip.id }, data: { status: "CANCELLED" } });
    expect(await preview(trip.id)).toEqual({ returnTrip: null });
  });

  it("says what's left to collect when the return is already paid", async () => {
    const { trip, returnTrip } = await byStaff();
    const paid = await staff.request(`/v1/staff/trips/${returnTrip.id}`, {
      method: "PATCH",
      json: { paymentMethod: "CASH_AT_OFFICE", paidAt: new Date().toISOString() },
    });
    expect(paid.status).toBe(200);
    expect(await preview(trip.id)).toMatchObject({
      returnTrip: { asksBooker: false, paidDifference: "350.00" },
    });

    // The price can still change, and the payment stays as recorded.
    expect((await cancel(trip.id, true)).status).toBe(200);
    expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "ACCEPTED", "1700.00"]);
    const after = await prisma.trip.findUniqueOrThrow({ where: { id: returnTrip.id } });
    expect(after.paidAt).not.toBeNull();
  });

  describe("on the return's own page", () => {
    const leftBehind = async (id: string) => {
      const response = await staff.request(`/v1/staff/trips/${id}`);
      expect(response.status).toBe(200);
      return (await json<{ leftBehind: unknown }>(response)).leftBehind;
    };
    const discounted = { oneWayPrice: "1700.00", currentPrice: "1350.00" };

    it("shows it once the outbound is cancelled with the return's price left alone", async () => {
      const { trip, returnTrip } = await byCustomer();
      expect(await leftBehind(returnTrip.id)).toBeNull();
      expect((await cancel(trip.id)).status).toBe(200);
      expect(await leftBehind(returnTrip.id)).toEqual(discounted);
      expect(await leftBehind(trip.id)).toBeNull();
      // Only told: the price is what the customer agreed to.
      expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "QUOTED", "1350.00"]);

      expect((await act(staff, returnTrip.id, "confirm")).status).toBe(200);
      expect(await leftBehind(returnTrip.id)).toEqual(discounted);
      expect((await cancel(returnTrip.id)).status).toBe(200);
      expect(await leftBehind(returnTrip.id)).toBeNull();
    });

    it("shows it when the outbound expired unconfirmed", async () => {
      const { trip, returnTrip } = await byCustomer();
      expect(await expirePendingTrips(pickupIn(30))).toBe(1);
      expect(await statusOf(trip.id)).toBe("CANCELLED");
      expect(await leftBehind(returnTrip.id)).toEqual(discounted);
    });

    it("shows it when the customer declined the outbound's new price", async () => {
      const { trip, returnTrip, agent } = await byCustomer();
      // Confirmed, so declining doesn't cancel it along with the outbound.
      expect((await act(staff, returnTrip.id, "confirm")).status).toBe(200);
      expect((await act(staff, trip.id, "price", { totalPrice: "1900" })).status).toBe(200);
      const declined = await agent.request(`/v1/site/trips/${trip.id}/price/decline`, {
        method: "POST",
        json: {},
      });
      expect(declined.status).toBe(200);
      expect([await statusOf(trip.id), await statusOf(returnTrip.id)]).toEqual([
        "CANCELLED",
        "CONFIRMED",
      ]);
      expect(await leftBehind(returnTrip.id)).toEqual(discounted);
    });

    it("doesn't show it without a price of its own, or when that isn't higher", async () => {
      const { trip, returnTrip } = await byStaff();
      expect((await cancel(trip.id)).status).toBe(200);
      const reverse = { fromId: world.cairo.id, toId: world.alexandria.id };
      await prisma.pricing.updateMany({
        where: reverse,
        data: { price: "1350", roundTripPrice: null },
      });
      expect(await leftBehind(returnTrip.id)).toBeNull();
      await prisma.pricing.deleteMany({ where: reverse });
      expect(await leftBehind(returnTrip.id)).toBeNull();
    });

    it("doesn't show it once staff have set the return's price since", async () => {
      // With the cancellation itself.
      const atOnce = await byStaff();
      expect((await cancel(atOnce.trip.id, true)).status).toBe(200);
      // Raised beyond that price since, which is no reason to ask about it again.
      await prisma.pricing.updateMany({
        where: { fromId: world.cairo.id, toId: world.alexandria.id },
        data: { price: "1800" },
      });
      expect(await leftBehind(atOnce.returnTrip.id)).toBeNull();

      // Proposed afterwards, below the one-way price.
      const proposed = await byCustomer();
      expect((await cancel(proposed.trip.id)).status).toBe(200);
      expect(
        (await act(staff, proposed.returnTrip.id, "price", { totalPrice: "1500" })).status,
      ).toBe(200);
      expect(await leftBehind(proposed.returnTrip.id)).toBeNull();

      // Edited on a confirmed return.
      const edited = await byStaff();
      expect((await act(staff, edited.returnTrip.id, "confirm")).status).toBe(200);
      expect((await cancel(edited.trip.id)).status).toBe(200);
      expect(await leftBehind(edited.returnTrip.id)).not.toBeNull();
      const patch = (body: unknown) =>
        staff.request(`/v1/staff/trips/${edited.returnTrip.id}`, { method: "PATCH", json: body });
      // Any other edit leaves the question open.
      expect((await patch({ notes: "Gate 3" })).status).toBe(200);
      expect(await leftBehind(edited.returnTrip.id)).not.toBeNull();
      expect((await patch({ totalPrice: "1600" })).status).toBe(200);
      expect(await leftBehind(edited.returnTrip.id)).toBeNull();
    });

    it("shows it when staff cancelled an outbound that was confirmed, or already on its way", async () => {
      const { driver, vehicle } = await fleet();
      for (const status of ["CONFIRMED", "IN_PROGRESS"] as const) {
        const { trip, returnTrip } = await byStaff();
        await prisma.trip.update({
          where: { id: trip.id },
          data: { status, driverId: driver.id, vehicleId: vehicle.id },
        });
        expect((await cancel(trip.id)).status).toBe(200);
        expect(await leftBehind(returnTrip.id)).toEqual(discounted);
      }
    });

    it("has nothing to show when the customer cancels online: both legs go, or neither", async () => {
      const cancelOnSite = (agent: Agent, id: string) =>
        agent.request(`/v1/site/trips/${id}/cancel`, { method: "POST", json: {} });

      const both = await byCustomer();
      expect((await cancelOnSite(both.agent, both.trip.id)).status).toBe(200);
      expect(await statusOf(both.returnTrip.id)).toBe("CANCELLED");
      expect(await leftBehind(both.returnTrip.id)).toBeNull();

      const neither = await byCustomer();
      expect((await act(staff, neither.returnTrip.id, "confirm")).status).toBe(200);
      expect((await cancelOnSite(neither.agent, neither.trip.id)).status).toBe(409);
      expect(await statusOf(neither.trip.id)).toBe("PENDING");
      expect(await leftBehind(neither.returnTrip.id)).toBeNull();
    });

    // What the button on the page does: it proposes the one-way price.
    it("goes once the one-way price is proposed, over a proposal still open from before", async () => {
      const { trip, returnTrip, agent } = await byCustomer();
      expect((await act(staff, returnTrip.id, "price", { totalPrice: "1500" })).status).toBe(200);
      expect((await cancel(trip.id)).status).toBe(200);
      expect(await leftBehind(returnTrip.id)).toEqual({ ...discounted, currentPrice: "1500.00" });

      expect(
        (await act(staff, returnTrip.id, "price", { totalPrice: discounted.oneWayPrice })).status,
      ).toBe(200);
      expect(await leftBehind(returnTrip.id)).toBeNull();
      expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "PROPOSED", "1700.00"]);
      const accepted = await agent.request(`/v1/site/trips/${returnTrip.id}/price/accept`, {
        method: "POST",
        json: { expectedPrice: "1700.00" },
      });
      expect(accepted.status).toBe(200);
      expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "ACCEPTED", "1700.00"]);
    });

    it("still shows it for a price staff set before the outbound was cancelled", async () => {
      const { trip, returnTrip } = await byStaff();
      expect((await act(staff, returnTrip.id, "price", { totalPrice: "1400" })).status).toBe(200);
      expect((await cancel(trip.id)).status).toBe(200);
      expect(await leftBehind(returnTrip.id)).toEqual({ ...discounted, currentPrice: "1400.00" });
    });
  });

  it("has nothing to show without a return, a reverse price or a higher one", async () => {
    const { agent } = await signedInCustomer();
    const { trip: alone } = await bookedTrip(agent, world);
    expect(await preview(alone.id)).toEqual({ returnTrip: null });

    const { trip } = await byStaff();
    const reverse = { fromId: world.cairo.id, toId: world.alexandria.id };
    await prisma.pricing.updateMany({
      where: reverse,
      data: { price: "1350", roundTripPrice: null },
    });
    expect(await preview(trip.id)).toEqual({ returnTrip: null });
    await prisma.pricing.deleteMany({ where: reverse });
    expect(await preview(trip.id)).toEqual({ returnTrip: null });

    // Nor to reprice, so nothing is cancelled.
    const response = await cancel(trip.id, true);
    expect(response.status).toBe(409);
    expect((await problem(response)).code).toBe("RETURN_NOT_REPRICEABLE");
    expect(await statusOf(trip.id)).toBe("PENDING");

    expect((await staff.request("/v1/staff/trips/missing/cancel-preview")).status).toBe(404);
  });

  it("gives a staff booking's return its one-way price at once", async () => {
    const { trip, returnTrip } = await byStaff();
    const response = await cancel(trip.id, true);
    expect(response.status).toBe(200);
    expect(await json<TripBody>(response)).toMatchObject({ id: trip.id, status: "CANCELLED" });
    expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "ACCEPTED", "1700.00"]);
    expect((await events(returnTrip.id)).at(-1)).toMatchObject({
      action: "trip.price_proposed",
      staffId,
      data: {
        withTripId: trip.id,
        changes: { totalPrice: { before: "1350.00", after: "1700.00" } },
      },
    });
    expect((await act(staff, returnTrip.id, "confirm")).status).toBe(200);
  });

  it("proposes it to a customer, who can accept it", async () => {
    const { trip, returnTrip, agent, customer } = await byCustomer();
    expect((await cancel(trip.id, true)).status).toBe(200);
    expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "PROPOSED", "1700.00"]);
    expect((await problem(await act(staff, returnTrip.id, "confirm"))).code).toBe(
      "PRICE_NOT_ACCEPTED",
    );
    expect(
      await prisma.notification.count({
        where: { customerId: customer.id, tripId: returnTrip.id, kind: "PRICE_PROPOSED" },
      }),
    ).toBe(1);

    const accepted = await agent.request(`/v1/site/trips/${returnTrip.id}/price/accept`, {
      method: "POST",
      json: { expectedPrice: "1700" },
    });
    expect(accepted.status).toBe(200);
    expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "ACCEPTED", "1700.00"]);
  });

  it("leaves the return's price alone unless asked", async () => {
    const { trip, returnTrip } = await byCustomer();
    expect((await cancel(trip.id)).status).toBe(200);
    expect(await statusOf(trip.id)).toBe("CANCELLED");
    expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "QUOTED", "1350.00"]);
    expect(await events(returnTrip.id)).toHaveLength(1);
  });

  it("cancels nothing when the return is confirmed", async () => {
    const { trip, returnTrip } = await byCustomer();
    await act(staff, returnTrip.id, "confirm");
    const response = await cancel(trip.id, true);
    expect(response.status).toBe(409);
    expect((await problem(response)).code).toBe("RETURN_NOT_REPRICEABLE");
    expect(await statusOf(trip.id)).toBe("PENDING");
    expect(await events(trip.id)).toHaveLength(1);
    expect(await priceOf(returnTrip.id)).toEqual(["CONFIRMED", "QUOTED", "1350.00"]);
  });

  it("reprices once when two staff cancel at the same moment", async () => {
    const { trip, returnTrip } = await byCustomer();
    const responses = await Promise.all([cancel(trip.id, true), cancel(trip.id, true)]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    const refused = responses.find((response) => response.status === 409);
    expect(refused && (await problem(refused)).code).toBe("TRIP_STATUS_CONFLICT");
    expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "PROPOSED", "1700.00"]);
    expect(await events(returnTrip.id)).toHaveLength(2);
  });

  it("keeps the outbound's price when the return is cancelled", async () => {
    const { trip, returnTrip } = await byCustomer();
    expect((await cancel(returnTrip.id)).status).toBe(200);
    expect(await priceOf(trip.id)).toEqual(["PENDING", "QUOTED", "1700.00"]);
  });

  it("refuses a return that's under way or over, and anything that isn't the outbound", async () => {
    const { trip, returnTrip, agent } = await byCustomer();
    const { driver, vehicle } = await fleet();
    const refused = async (id: string) => {
      const response = await cancel(id, true);
      expect(response.status).toBe(409);
      expect((await problem(response)).code).toBe("RETURN_NOT_REPRICEABLE");
    };
    for (const status of ["IN_PROGRESS", "AWAITING_REPORT", "COMPLETED", "CANCELLED"] as const) {
      await prisma.trip.update({
        where: { id: returnTrip.id },
        data: { status, driverId: driver.id, vehicleId: vehicle.id },
      });
      expect(await preview(trip.id)).toEqual({ returnTrip: null });
      await refused(trip.id);
      expect(await statusOf(trip.id)).toBe("PENDING");
      expect(await priceOf(returnTrip.id)).toEqual([status, "QUOTED", "1350.00"]);
    }
    await prisma.trip.update({ where: { id: returnTrip.id }, data: { status: "PENDING" } });

    // Named the other way round: the return has no return of its own.
    await refused(returnTrip.id);
    expect(await statusOf(returnTrip.id)).toBe("PENDING");

    const { trip: alone } = await bookedTrip(agent, world);
    await refused(alone.id);
    expect(await statusOf(alone.id)).toBe("PENDING");
    expect(await events(alone.id)).toHaveLength(1);
  });

  it("keeps the return's extras when its price changes", async () => {
    const { trip, returnTrip } = await byStaff({
      return: { pickupDate: pickupIn(72).toISOString(), extraStops: 2 },
    });
    const extrasOfReturn = async () => {
      const row = await prisma.trip.findUniqueOrThrow({ where: { id: returnTrip.id } });
      return [row.extraStops, row.extraStopRate.toFixed(2), row.extrasPrice.toFixed(2)];
    };
    const booked = await extrasOfReturn();
    expect(Number(booked[2])).toBeGreaterThan(0);

    // The preview compares and shows the price without the extras.
    expect(await preview(trip.id)).toMatchObject({
      returnTrip: { currentPrice: "1350.00", oneWayPrice: "1700.00" },
    });
    expect((await cancel(trip.id, true)).status).toBe(200);
    expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "ACCEPTED", "1700.00"]);
    expect(await extrasOfReturn()).toEqual(booked);
  });

  it("asks a customer when staff booked the round trip for them", async () => {
    const { agent, customer } = await signedInCustomer();
    const { trip, returnTrip } = await byStaff({ customerId: customer.id });
    expect((await cancel(trip.id, true)).status).toBe(200);
    expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "PROPOSED", "1700.00"]);
    const accepted = await agent.request(`/v1/site/trips/${returnTrip.id}/price/accept`, {
      method: "POST",
      json: { expectedPrice: "1700.00" },
    });
    expect(accepted.status).toBe(200);
  });

  // Staff can link a return they booked themselves to a customer's outbound, or the other way round.
  it("goes by who booked the return, not the outbound", async () => {
    const online = await byCustomer();
    const phoned = await byStaff();
    for (const { trip } of [online, phoned]) {
      const unlinked = await staff.request(`/v1/staff/trips/${trip.id}/link`, { method: "DELETE" });
      expect(unlinked.status).toBe(200);
    }
    for (const [outbound, back, asksBooker] of [
      [online.trip, phoned.returnTrip, false],
      [phoned.trip, online.returnTrip, true],
    ] as const) {
      const linked = await staff.request(`/v1/staff/trips/${outbound.id}/link`, {
        method: "POST",
        json: { returnTripId: back.id },
      });
      expect(linked.status).toBe(200);
      expect(await preview(outbound.id)).toMatchObject({ returnTrip: { id: back.id, asksBooker } });
      expect((await cancel(outbound.id, true)).status).toBe(200);
      expect(await priceOf(back.id)).toEqual([
        "PENDING",
        asksBooker ? "PROPOSED" : "ACCEPTED",
        "1700.00",
      ]);
    }
  });

  it("undoes the cancellation when saving the new price fails halfway", async () => {
    const { trip, returnTrip, customer } = await byCustomer();
    const notifications = () => prisma.notification.count({ where: { customerId: customer.id } });
    const before = await notifications();
    // The new price's event is refused: by then the outbound is cancelled, with its event and notification written.
    await prisma.$executeRawUnsafe(`
      CREATE FUNCTION test_refuse_proposal() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'refused by the test'; END $$`);
    try {
      await prisma.$executeRawUnsafe(`
        CREATE TRIGGER test_refuse_proposal BEFORE INSERT ON "TripEvent"
        FOR EACH ROW WHEN (NEW."action" = 'trip.price_proposed')
        EXECUTE FUNCTION test_refuse_proposal()`);
      expect((await cancel(trip.id, true)).status).toBe(500);
    } finally {
      await prisma.$executeRawUnsafe(`DROP FUNCTION test_refuse_proposal() CASCADE`);
    }
    expect(await statusOf(trip.id)).toBe("PENDING");
    expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "QUOTED", "1350.00"]);
    expect(await events(trip.id)).toHaveLength(1);
    expect(await events(returnTrip.id)).toHaveLength(1);
    expect(await notifications()).toBe(before);

    // Nothing is left locked or half done.
    expect((await cancel(trip.id, true)).status).toBe(200);
    expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "PROPOSED", "1700.00"]);
  });

  it("never confirms the return at a price nobody accepted while staff reprice it", async () => {
    const { trip, returnTrip } = await byCustomer();
    const [cancelled, confirmed] = await Promise.all([
      cancel(trip.id, true),
      act(staff, returnTrip.id, "confirm"),
    ]);
    if (cancelled.status === 200) {
      expect(confirmed.status).toBe(409);
      expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "PROPOSED", "1700.00"]);
    } else {
      expect(cancelled.status).toBe(409);
      expect((await problem(cancelled)).code).toBe("RETURN_NOT_REPRICEABLE");
      expect(confirmed.status).toBe(200);
      expect(await statusOf(trip.id)).toBe("PENDING");
      expect(await priceOf(returnTrip.id)).toEqual(["CONFIRMED", "QUOTED", "1350.00"]);
    }
  });

  it("lets either the customer's cancellation or the repricing one win", async () => {
    const { trip, returnTrip, agent } = await byCustomer();
    const [byStaffMember, byBooker] = await Promise.all([
      cancel(trip.id, true),
      agent.request(`/v1/site/trips/${trip.id}/cancel`, { method: "POST", json: {} }),
    ]);
    expect([byStaffMember.status, byBooker.status].sort()).toEqual([200, 409]);
    expect(await statusOf(trip.id)).toBe("CANCELLED");
    expect(await priceOf(returnTrip.id)).toEqual(
      byBooker.status === 200
        ? ["CANCELLED", "QUOTED", "1350.00"]
        : ["PENDING", "PROPOSED", "1700.00"],
    );
  });

  it("stays consistent when the return is cancelled while its outbound is", async () => {
    const { trip, returnTrip } = await byCustomer();
    const [outbound, back] = await Promise.all([cancel(trip.id, true), cancel(returnTrip.id)]);
    expect(back.status).toBe(200);
    expect([200, 409]).toContain(outbound.status);
    expect(await statusOf(returnTrip.id)).toBe("CANCELLED");
    expect(await statusOf(trip.id)).toBe(outbound.status === 200 ? "CANCELLED" : "PENDING");
  });

  // What the site's trip page is given once a proposal is left on a cancelled leg: it stays PROPOSED there, and only the
  // pending leg's counts.
  it("counts only the pending leg's proposal when a cancelled one still says PROPOSED", async () => {
    const { trip, returnTrip, agent } = await byCustomer();
    const proposed = await act(staff, trip.id, "price", { totalPrice: "1900" });
    expect(proposed.status).toBe(200);
    expect((await cancel(trip.id, true)).status).toBe(200);
    expect(await priceOf(trip.id)).toEqual(["CANCELLED", "PROPOSED", "1900.00"]);
    expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "PROPOSED", "1700.00"]);

    const accept = (expectedPrice: string) =>
      agent.request(`/v1/site/trips/${returnTrip.id}/price/accept`, {
        method: "POST",
        json: { expectedPrice },
      });
    const both = await accept("3600.00");
    expect(both.status).toBe(409);
    expect(await problem(both)).toMatchObject({ code: "PRICE_CHANGED", price: "1700.00" });
    expect((await accept("1700.00")).status).toBe(200);
  });

  it("has nothing to answer on the outbound once the return's price is declined", async () => {
    const { trip, returnTrip, agent } = await byCustomer();
    await act(staff, returnTrip.id, "price", { totalPrice: "1600" });
    const declined = await agent.request(`/v1/site/trips/${returnTrip.id}/price/decline`, {
      method: "POST",
      json: {},
    });
    expect(declined.status).toBe(200);
    const outbound = await agent.request(`/v1/site/trips/${trip.id}`);
    expect(await json<TripBody>(outbound)).toMatchObject({
      status: "PENDING",
      returnTripId: returnTrip.id,
    });
    const back = await agent.request(`/v1/site/trips/${returnTrip.id}`);
    expect(await json<TripBody>(back)).toMatchObject({
      status: "CANCELLED",
      priceState: "PROPOSED",
    });
    const accepted = await agent.request(`/v1/site/trips/${trip.id}/price/accept`, {
      method: "POST",
      json: { expectedPrice: "1600.00" },
    });
    expect(accepted.status).toBe(409);
    expect((await problem(accepted)).code).toBe("PRICE_NOT_PROPOSED");
  });

  it("needs the trips permission", async () => {
    const { trip } = await byStaff();
    const { agent } = await tripsStaff(["fleet"]);
    expect((await agent.request(`/v1/staff/trips/${trip.id}/cancel-preview`)).status).toBe(403);
    expect(
      (await act(agent, trip.id, "cancel", { reason: "NO_VEHICLE", repriceReturn: true })).status,
    ).toBe(403);
    expect(await statusOf(trip.id)).toBe("PENDING");
  });

  // A no-show or a breakdown: the outbound is cancelled after it started. One that's over can't be.
  it("reprices the return of an outbound under way, but not of one that's over", async () => {
    const { trip, returnTrip } = await byCustomer();
    const { driver, vehicle } = await fleet();
    const set = (status: "IN_PROGRESS" | "AWAITING_REPORT" | "COMPLETED" | "CANCELLED") =>
      prisma.trip.update({
        where: { id: trip.id },
        data: { status, driverId: driver.id, vehicleId: vehicle.id },
      });
    for (const status of ["AWAITING_REPORT", "COMPLETED", "CANCELLED"] as const) {
      await set(status);
      const response = await cancel(trip.id, true);
      expect(response.status).toBe(409);
      expect(await problem(response)).toMatchObject({
        code: "TRIP_STATUS_CONFLICT",
        tripStatus: status,
      });
      expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "QUOTED", "1350.00"]);
    }

    await set("IN_PROGRESS");
    expect((await cancel(trip.id, true)).status).toBe(200);
    expect(await statusOf(trip.id)).toBe("CANCELLED");
    expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "PROPOSED", "1700.00"]);
  });

  // A same-day round trip is what a run is for. Cancelling takes the outbound out of its run before the return is found
  // to be confirmed, so the refusal has to put the run back together too.
  it("leaves a run as it was when its confirmed return can't be repriced", async () => {
    const { trip, returnTrip } = await byCustomer();
    const { driver, vehicle } = await fleet();
    const crew = { driverId: driver.id, vehicleId: vehicle.id };
    const run = await prisma.run.create({ data: crew });
    await prisma.trip.updateMany({
      where: { id: { in: [trip.id, returnTrip.id] } },
      data: { ...crew, runId: run.id, status: "CONFIRMED" },
    });
    const runsOf = async () =>
      Promise.all(
        [trip.id, returnTrip.id].map(
          async (id) => (await prisma.trip.findUniqueOrThrow({ where: { id } })).runId,
        ),
      );

    const refused = await cancel(trip.id, true);
    expect(refused.status).toBe(409);
    expect((await problem(refused)).code).toBe("RETURN_NOT_REPRICEABLE");
    expect(await runsOf()).toEqual([run.id, run.id]);
    expect(await prisma.run.count()).toBe(1);
    expect(await events(trip.id)).toHaveLength(1);
    expect(await events(returnTrip.id)).toHaveLength(1);

    expect((await cancel(trip.id)).status).toBe(200);
    expect(await runsOf()).toEqual([null, null]);
    expect(await priceOf(returnTrip.id)).toEqual(["CONFIRMED", "QUOTED", "1350.00"]);
  });

  it("proposes it to a guest, who can accept it", async () => {
    const { agent } = await verifiedGuest();
    const { trip, returnTrip } = roundTrip(
      await bookedTrip(agent, world, {
        ...route,
        expectedPrice: "1700",
        return: { pickupDate: pickupIn(72).toISOString(), expectedPrice: "1350" },
      }),
    );
    expect(await preview(trip.id)).toMatchObject({ returnTrip: { asksBooker: true } });
    expect((await cancel(trip.id, true)).status).toBe(200);
    expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "PROPOSED", "1700.00"]);
    const accepted = await agent.request(`/v1/site/trips/${returnTrip.id}/price/accept`, {
      method: "POST",
      json: { expectedPrice: "1700.00" },
    });
    expect(accepted.status).toBe(200);
    expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "ACCEPTED", "1700.00"]);
  });

  it("cancels only the return when the customer declines its new price", async () => {
    const { trip, returnTrip, agent } = await byCustomer();
    expect((await cancel(trip.id, true)).status).toBe(200);
    const outboundEvents = (await events(trip.id)).length;
    const declined = await agent.request(`/v1/site/trips/${returnTrip.id}/price/decline`, {
      method: "POST",
      json: {},
    });
    expect(declined.status).toBe(200);
    expect(await statusOf(returnTrip.id)).toBe("CANCELLED");
    expect(await statusOf(trip.id)).toBe("CANCELLED");
    expect(await events(trip.id)).toHaveLength(outboundEvents);
    expect(await preview(trip.id)).toEqual({ returnTrip: null });
  });

  it("never takes an answer to an earlier price as acceptance of the one-way price", async () => {
    const { trip, returnTrip, agent } = await byCustomer();
    expect((await act(staff, returnTrip.id, "price", { totalPrice: "1600" })).status).toBe(200);
    const accept = () =>
      agent.request(`/v1/site/trips/${returnTrip.id}/price/accept`, {
        method: "POST",
        json: { expectedPrice: "1600.00" },
      });
    const [repriced, answered] = await Promise.all([cancel(trip.id, true), accept()]);
    expect(repriced.status).toBe(200);
    // Either order: an earlier acceptance is replaced by the new proposal, and a later one is refused.
    expect([200, 409]).toContain(answered.status);
    expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "PROPOSED", "1700.00"]);

    const stale = await accept();
    expect(stale.status).toBe(409);
    expect(await problem(stale)).toMatchObject({ code: "PRICE_CHANGED", price: "1700.00" });
    expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "PROPOSED", "1700.00"]);
  });

  it("reprices only if the cancellation that asked for it is the one that wins", async () => {
    const { trip, returnTrip } = await byCustomer();
    const [asking, plain] = await Promise.all([cancel(trip.id, true), cancel(trip.id)]);
    expect([asking.status, plain.status].sort()).toEqual([200, 409]);
    expect(await statusOf(trip.id)).toBe("CANCELLED");
    expect(await priceOf(returnTrip.id)).toEqual(
      asking.status === 200 ? ["PENDING", "PROPOSED", "1700.00"] : ["PENDING", "QUOTED", "1350.00"],
    );
  });

  it("has no price to offer once the class is archived, and can still cancel", async () => {
    const { trip, returnTrip } = await byCustomer();
    await prisma.tripClass.update({
      where: { id: world.economy.id },
      data: { archivedAt: new Date() },
    });
    expect(await preview(trip.id)).toEqual({ returnTrip: null });
    const refused = await cancel(trip.id, true);
    expect(refused.status).toBe(409);
    expect((await problem(refused)).code).toBe("RETURN_NOT_REPRICEABLE");
    expect(await statusOf(trip.id)).toBe("PENDING");
    expect((await cancel(trip.id)).status).toBe(200);
    expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "QUOTED", "1350.00"]);
  });
});

describe("cancelling on the site", () => {
  let world: TripWorld;
  beforeEach(async () => {
    world = await tripWorld();
  });

  const cancel = (agent: Agent, id: string, body: unknown = {}) =>
    agent.request(`/v1/site/trips/${id}/cancel`, { method: "POST", json: body });

  it("cancels a pending trip, with the booker as the actor", async () => {
    const { customer, agent } = await signedInCustomer();
    const { trip } = await bookedTrip(agent, world);
    const response = await cancel(agent, trip.id, { reason: "Plans changed" });
    expect(response.status).toBe(200);
    expect(await json<{ data: TripBody[] }>(response)).toMatchObject({
      data: [{ id: trip.id, status: "CANCELLED" }],
    });
    expect((await events(trip.id)).at(-1)).toMatchObject({
      action: "trip.cancelled",
      customerId: customer.id,
      data: { reason: "CUSTOMER_REQUEST", note: "Plans changed" },
    });
  });

  it("never cancels a confirmed trip online", async () => {
    const { agent } = await signedInCustomer();
    const { agent: staff } = await tripsStaff();
    const { trip } = await bookedTrip(agent, world);
    await act(staff, trip.id, "confirm");
    const response = await cancel(agent, trip.id);
    expect(response.status).toBe(409);
    expect((await problem(response)).code).toBe("CALL_TO_CANCEL");
    expect(await statusOf(trip.id)).toBe("CONFIRMED");
  });

  it("cancels the whole booking, or only the return once the outbound started", async () => {
    const { agent } = await signedInCustomer();
    const both = await bookedTrip(agent, world, {
      return: { pickupDate: pickupIn(72).toISOString(), expectedPrice: "1400" },
    });
    // Cancelling the return takes the outbound with it.
    const response = await cancel(agent, both.returnTrip?.id ?? "");
    expect((await json<{ data: TripBody[] }>(response)).data.map((trip) => trip.id)).toEqual([
      both.trip.id,
      both.returnTrip?.id,
    ]);

    const started = await bookedTrip(agent, world, {
      return: { pickupDate: pickupIn(72).toISOString(), expectedPrice: "1400" },
    });
    await prisma.trip.update({ where: { id: started.trip.id }, data: { status: "IN_PROGRESS" } });
    const onlyReturn = await cancel(agent, started.returnTrip?.id ?? "");
    expect((await json<{ data: TripBody[] }>(onlyReturn)).data.map((trip) => trip.id)).toEqual([
      started.returnTrip?.id,
    ]);
    expect(await statusOf(started.trip.id)).toBe("IN_PROGRESS");
  });

  it("won't cancel a booking with a confirmed leg", async () => {
    const { agent } = await signedInCustomer();
    const { trip, returnTrip } = await bookedTrip(agent, world, {
      return: { pickupDate: pickupIn(72).toISOString(), expectedPrice: "1400" },
    });
    await prisma.trip.update({ where: { id: trip.id }, data: { status: "CONFIRMED" } });
    const response = await cancel(agent, returnTrip?.id ?? "");
    expect((await problem(response)).code).toBe("CALL_TO_CANCEL");
    expect(await statusOf(returnTrip?.id ?? "")).toBe("PENDING");
  });

  it("lets a guest cancel a trip booked from another session with the same phone", async () => {
    const first = await verifiedGuest("+201112345602");
    const later = await verifiedGuest("+201112345602");
    const { trip } = await bookedTrip(first.agent, world);
    const response = await cancel(later.agent, trip.id);
    expect(response.status).toBe(200);
    expect((await events(trip.id)).at(-1)).toMatchObject({ guestSessionId: later.session.id });

    const stranger = await verifiedGuest("+201112345603");
    expect((await cancel(stranger.agent, trip.id)).status).toBe(404);
  });
});

describe("price on request", () => {
  let world: TripWorld;
  let staff: Agent;
  beforeEach(async () => {
    world = await tripWorld();
    staff = (await tripsStaff(["trips"])).agent;
  });

  const unpriced = { classId: undefined as string | undefined, expectedPrice: undefined };
  const propose = (id: string, body: unknown) =>
    staff.request(`/v1/staff/trips/${id}/price`, { method: "POST", json: body });
  const answer = (agent: Agent, id: string, verb: "accept" | "decline", body: unknown = {}) =>
    agent.request(`/v1/site/trips/${id}/price/${verb}`, { method: "POST", json: body });

  it("goes requested, proposed, re-proposed, accepted, then confirmable", async () => {
    const { customer, agent } = await signedInCustomer();
    const { trip } = await bookedTrip(agent, world, { ...unpriced, classId: world.vip.id });

    expect((await answer(agent, trip.id, "accept", { expectedPrice: "100" })).status).toBe(409);

    const proposed = await propose(trip.id, { totalPrice: "2000", note: "Long route" });
    expect(await json<TripBody>(proposed)).toMatchObject({
      priceState: "PROPOSED",
      totalPrice: "2000.00",
    });
    await propose(trip.id, { totalPrice: "1900" });
    expect((await act(staff, trip.id, "confirm")).status).toBe(409);

    const stale = await answer(agent, trip.id, "accept", { expectedPrice: "2000" });
    expect(stale.status).toBe(409);
    expect(await problem(stale)).toMatchObject({ code: "PRICE_CHANGED", price: "1900.00" });

    const accepted = await answer(agent, trip.id, "accept", { expectedPrice: "1900" });
    expect(accepted.status).toBe(200);
    expect(await json<{ data: TripBody[] }>(accepted)).toMatchObject({
      data: [{ id: trip.id, priceState: "ACCEPTED", totalPrice: "1900.00" }],
    });
    expect((await events(trip.id)).map((event) => event.action)).toEqual([
      "trip.created",
      "trip.price_proposed",
      "trip.price_proposed",
      "trip.price_accepted",
    ]);
    expect((await events(trip.id)).at(-1)).toMatchObject({ customerId: customer.id });

    expect((await act(staff, trip.id, "confirm")).status).toBe(200);
  });

  it("sends a new price for a pending site booking to the booker, who must accept it before it's confirmed", async () => {
    const { agent: site } = await signedInCustomer();
    const { trip } = await bookedTrip(site, world);

    const reproposed = await propose(trip.id, { totalPrice: "1800" });
    expect(await json<TripBody>(reproposed)).toMatchObject({
      priceState: "PROPOSED",
      totalPrice: "1800.00",
    });
    expect((await problem(await act(staff, trip.id, "confirm"))).code).toBe("PRICE_NOT_ACCEPTED");

    expect((await answer(site, trip.id, "accept", { expectedPrice: "1800" })).status).toBe(200);
    expect((await act(staff, trip.id, "confirm")).status).toBe(200);
    expect((await problem(await propose(trip.id, { totalPrice: "1700" }))).code).toBe(
      "PRICE_NOT_REQUESTED",
    );
  });

  it("accepts every proposed leg at once, by their total", async () => {
    const { agent } = await signedInCustomer();
    const { trip, returnTrip } = await bookedTrip(agent, world, {
      ...unpriced,
      classId: world.vip.id,
      return: { pickupDate: pickupIn(72).toISOString() },
    });
    await propose(trip.id, { totalPrice: "2000" });
    await propose(returnTrip?.id ?? "", { totalPrice: "1800" });

    expect((await answer(agent, trip.id, "accept", { expectedPrice: "2000" })).status).toBe(409);
    const accepted = await answer(agent, returnTrip?.id ?? "", "accept", {
      expectedPrice: "3800",
    });
    expect((await json<{ data: TripBody[] }>(accepted)).data.map((leg) => leg.priceState)).toEqual([
      "ACCEPTED",
      "ACCEPTED",
    ]);
  });

  it("declining cancels the trip, and declining the outbound cancels the return", async () => {
    const { agent } = await verifiedGuest();
    const { trip, returnTrip } = await bookedTrip(agent, world, {
      ...unpriced,
      classId: world.vip.id,
      return: { pickupDate: pickupIn(72).toISOString() },
    });
    expect((await answer(agent, trip.id, "decline")).status).toBe(409);
    await propose(trip.id, { totalPrice: "2000" });
    const declined = await answer(agent, trip.id, "decline", { reason: "Too expensive" });
    expect(declined.status).toBe(200);
    expect(await statusOf(trip.id)).toBe("CANCELLED");
    expect(await statusOf(returnTrip?.id ?? "")).toBe("CANCELLED");
    expect((await events(trip.id)).at(-1)).toMatchObject({
      action: "trip.price_declined",
      data: { from: "PENDING", to: "CANCELLED", reason: "PRICE_DECLINED", note: "Too expensive" },
    });
  });

  it("declining the return keeps the outbound", async () => {
    const { agent } = await signedInCustomer();
    const { trip, returnTrip } = await bookedTrip(agent, world, {
      return: {
        pickupDate: pickupIn(72).toISOString(),
        pickup: { latitude: 31.5, longitude: 29.6 },
      },
    });
    await propose(returnTrip?.id ?? "", { totalPrice: "1300" });
    await answer(agent, returnTrip?.id ?? "", "decline");
    expect(await statusOf(trip.id)).toBe("PENDING");
    expect(await statusOf(returnTrip?.id ?? "")).toBe("CANCELLED");
  });

  it("accepts a staff booking's price at once, and saves to the price list with pricing", async () => {
    const { customer } = await signedInCustomer();
    const booked = await json<Booked>(
      await staffBook(staff, {
        classId: world.vip.id,
        car: "SEDAN",
        pickup: { latitude: 29.96, longitude: 31.26 },
        dropoff: { latitude: 31.2, longitude: 29.95 },
        pickupDate: pickupIn(24).toISOString(),
        passengers: 1,
        customerId: customer.id,
      }),
    );
    // Booked for a customer: the customer answers, so it's proposed.
    expect(
      await json<TripBody>(await propose(booked.trip.id, { totalPrice: "2100" })),
    ).toMatchObject({ priceState: "PROPOSED" });

    const forbidden = await propose(booked.trip.id, { totalPrice: "2100", saveToPricing: true });
    expect(forbidden.status).toBe(403);

    const pricing = (await tripsStaff(["trips", "pricing"], "pricing@terhal.co")).agent;
    const saved = await pricing.request(`/v1/staff/trips/${booked.trip.id}/price`, {
      method: "POST",
      json: { totalPrice: "2200", saveToPricing: true },
    });
    expect(saved.status).toBe(200);
    expect(
      await prisma.pricing.findFirstOrThrow({
        where: { fromId: world.degla.id, toId: world.smouha.id, classId: world.vip.id },
      }),
    ).toMatchObject({ car: "SEDAN" });
    expect(await prisma.auditLog.count({ where: { action: "pricing.created" } })).toBe(1);

    // A staff member's own booking: they agreed on the phone.
    await prisma.trip.update({
      where: { id: booked.trip.id },
      data: {
        customerId: null,
        staffId: (await prisma.staff.findFirstOrThrow()).id,
        priceState: "REQUESTED",
        totalPrice: null,
      },
    });
    expect(
      await json<TripBody>(await propose(booked.trip.id, { totalPrice: "2100" })),
    ).toMatchObject({ priceState: "ACCEPTED" });
  });
});
