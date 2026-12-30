import { beforeEach, describe, expect, it } from "vitest";
import type { Prisma } from "../../../generated/prisma/client";
import { prisma } from "../../../src/platform/db/prisma";
import { resetDatabase } from "../../support/database";
import { resetRedis } from "../../support/redis";
import {
  act,
  bookedTrip,
  json,
  pickupIn,
  pins,
  signedInCustomer,
  tripWorld,
  tripsStaff,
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
    tripStatus?: string;
    price?: string;
    legs?: { id: string; price: string | null }[];
  }>(response);

const statusOf = async (id: string) =>
  (await prisma.trip.findUniqueOrThrow({ where: { id } })).status;

const priceOf = async (id: string) => {
  const trip = await prisma.trip.findUniqueOrThrow({ where: { id } });
  return [trip.status, trip.priceState, trip.totalPrice?.toFixed(2) ?? null];
};

describe("cancelling and repricing round trips", () => {
  let world: TripWorld;
  let staff: Agent;

  beforeEach(async () => {
    world = await tripWorld();
    const signedIn = await tripsStaff();
    staff = signedIn.agent;
    // Alexandria <-> Cairo: 1,700 one way, 3,050 round trip (return stored at 1,350).
    const row = { classId: world.economy.id, car: "SEDAN" as const, price: "1700" };
    await prisma.pricing.createMany({
      data: [
        { ...row, fromId: world.alexandria.id, toId: world.cairo.id, roundTripPrice: "3050" },
        { ...row, fromId: world.cairo.id, toId: world.alexandria.id, roundTripPrice: "3050" },
      ],
    });
  });

  const route = { pickup: pins.alexandriaOnly, dropoff: pins.cairoOnly };

  const roundTrip = (booked: Booked) => {
    if (!booked.returnTrip) throw new Error("The booking has no return.");
    expect([booked.trip.totalPrice, booked.returnTrip.totalPrice]).toEqual(["1700.00", "1350.00"]);
    return { trip: booked.trip, returnTrip: booked.returnTrip };
  };

  const byCustomer = async (overrides: Record<string, unknown> = {}) => {
    const { agent, customer } = await signedInCustomer();
    const booked = await bookedTrip(agent, world, {
      ...route,
      expectedPrice: "1700",
      return: { pickupDate: pickupIn(72).toISOString(), expectedPrice: "1350" },
      ...overrides,
    });
    return { ...roundTrip(booked), agent, customer };
  };

  const cancel = (id: string, repriceReturn?: boolean) =>
    act(staff, id, "cancel", {
      reason: "NO_VEHICLE",
      ...(repriceReturn !== undefined && { repriceReturn }),
    });

  const cancelOnSite = (agent: Agent, id: string, body: unknown = {}) =>
    agent.request(`/v1/site/trips/${id}/cancel`, { method: "POST", json: body });

  const acceptOnSite = (agent: Agent, id: string, expectedPrice: string) =>
    agent.request(`/v1/site/trips/${id}/price/accept`, {
      method: "POST",
      json: { expectedPrice },
    });

  // Holds FOR UPDATE locks on both legs so `action` reads the old link and parks on `lockBooking`'s (or `changeTrip`'s)
  // lock, then commits `whileWaiting` before releasing the locks.
  const runAfterCommittedChange = async <T>(
    tripIds: [string, string],
    whileWaiting: (tx: Prisma.TransactionClient) => Promise<void>,
    action: () => Promise<T>,
  ): Promise<T> => {
    let pending: Promise<T> | undefined;
    let settled = false;
    try {
      await prisma.$transaction(
        async (tx) => {
          for (const id of [...tripIds].sort()) {
            await tx.$queryRaw`SELECT "id" FROM "Trip" WHERE "id" = ${id} FOR UPDATE`;
          }
          const [{ pid } = { pid: 0 }] = await tx.$queryRaw<{ pid: number }[]>`
            SELECT pg_backend_pid() AS pid`;
          pending = action().finally(() => {
            settled = true;
          });
          const deadline = Date.now() + 5_000;
          let blocked = false;
          while (!settled && Date.now() < deadline) {
            const waiters = await prisma.$queryRaw<{ pid: number }[]>`
              SELECT pid FROM pg_stat_activity
              WHERE ${pid}::int4 = ANY(pg_blocking_pids(pid))`;
            if (waiters.length > 0) {
              blocked = true;
              break;
            }
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          expect(blocked).toBe(true);
          await whileWaiting(tx);
        },
        { timeout: 10_000 },
      );
    } catch (error) {
      await pending?.catch(() => undefined);
      throw error;
    }
    if (!pending) throw new Error("Action never started.");
    return pending;
  };

  // --- Money ---

  // --- Seeing other people's data and unauthorized actions ---

  // --- Lost or double actions (concurrency) ---

  // Rule: docs/domains.md (R3 a, R4 b) and docs/decisions.md ("Trips: the details the spec left open"):
  // Unlinking separates the two legs. If unlink commits between online cancel's first read and its lock when starting
  // from the return, only the return may be cancelled—the separate outbound must stay pending.
  it("cancels only the return online when unlink commits between read and lock", async () => {
    const { trip, returnTrip, agent } = await byCustomer();
    const cancelled = await runAfterCommittedChange(
      [trip.id, returnTrip.id],
      async (tx) => {
        await tx.trip.update({ where: { id: returnTrip.id }, data: { previousTripId: null } });
      },
      () => cancelOnSite(agent, returnTrip.id),
    );

    expect(cancelled.status).toBe(200);
    expect((await json<{ data: TripBody[] }>(cancelled)).data.map((leg) => leg.id)).toEqual([
      returnTrip.id,
    ]);
    expect(await statusOf(returnTrip.id)).toBe("CANCELLED");
    expect(await statusOf(trip.id)).toBe("PENDING");
  });

  // Rule: docs/domains.md (R3 a, R4 b) and docs/decisions.md ("Trips: the details the spec left open"):
  // Symmetrically, if unlink commits between online cancel's first read and its lock when starting from the outbound,
  // only the outbound may be cancelled—the separate return must stay pending.
  it("cancels only the outbound online when unlink commits between read and lock", async () => {
    const { trip, returnTrip, agent } = await byCustomer();
    const cancelled = await runAfterCommittedChange(
      [trip.id, returnTrip.id],
      async (tx) => {
        await tx.trip.update({ where: { id: returnTrip.id }, data: { previousTripId: null } });
      },
      () => cancelOnSite(agent, trip.id),
    );

    expect(cancelled.status).toBe(200);
    expect((await json<{ data: TripBody[] }>(cancelled)).data.map((leg) => leg.id)).toEqual([
      trip.id,
    ]);
    expect(await statusOf(trip.id)).toBe("CANCELLED");
    expect(await statusOf(returnTrip.id)).toBe("PENDING");
  });

  // Rule: docs/domains.md (T6, R3 a, R4 b) and docs/decisions.md ("Trips: the details the spec left open"):
  // Once unlinked, a confirmed outbound belongs to a different booking and must not block cancelling the pending return
  // with CALL_TO_CANCEL even if unlink and outbound confirmation commit between cancelOnline's read and its lock.
  it("never refuses to cancel an unlinked pending return when unlink and outbound confirmation commit between read and lock", async () => {
    const { trip, returnTrip, agent } = await byCustomer();
    const cancelled = await runAfterCommittedChange(
      [trip.id, returnTrip.id],
      async (tx) => {
        await tx.trip.update({ where: { id: returnTrip.id }, data: { previousTripId: null } });
        await tx.trip.update({ where: { id: trip.id }, data: { status: "CONFIRMED" } });
      },
      () => cancelOnSite(agent, returnTrip.id),
    );

    expect(cancelled.status).toBe(200);
    expect((await json<{ data: TripBody[] }>(cancelled)).data.map((leg) => leg.id)).toEqual([
      returnTrip.id,
    ]);
    expect(await statusOf(returnTrip.id)).toBe("CANCELLED");
    expect(await statusOf(trip.id)).toBe("CONFIRMED");
  });

  // Rule: docs/domains.md (Q3, R4 b) and docs/decisions.md ("Trips: the details the spec left open"):
  // Accepting a price covers only legs still linked to the booking once locked. If unlink commits between accept's
  // first read and its lock, accepting the return must succeed at its own price and leave the unlinked outbound proposed.
  it("accepts only the return at its own price when unlink commits between online accept's read and lock", async () => {
    const { trip, returnTrip, agent } = await byCustomer();
    expect((await act(staff, trip.id, "price", { totalPrice: "1900" })).status).toBe(200);
    expect((await act(staff, returnTrip.id, "price", { totalPrice: "1500" })).status).toBe(200);

    const accepted = await runAfterCommittedChange(
      [trip.id, returnTrip.id],
      async (tx) => {
        await tx.trip.update({ where: { id: returnTrip.id }, data: { previousTripId: null } });
      },
      () => acceptOnSite(agent, returnTrip.id, "1500.00"),
    );

    expect(accepted.status).toBe(200);
    expect((await json<{ data: TripBody[] }>(accepted)).data.map((leg) => leg.id)).toEqual([
      returnTrip.id,
    ]);
    expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "ACCEPTED", "1500.00"]);
    expect(await priceOf(trip.id)).toEqual(["PENDING", "PROPOSED", "1900.00"]);
  });

  // Rule: docs/domains.md (Q3, R4 b) and docs/decisions.md ("Trips: the details the spec left open"):
  // Symmetrically, if unlink commits between accept's first read and its lock when accepting the outbound with the old
  // combined total, the unlinked return must not be counted or accepted (must fail with PRICE_CHANGED for the outbound alone).
  it("refuses the stale combined total and leaves the unlinked return proposed when unlink commits before accepting the outbound", async () => {
    const { trip, returnTrip, agent } = await byCustomer();
    expect((await act(staff, trip.id, "price", { totalPrice: "1900" })).status).toBe(200);
    expect((await act(staff, returnTrip.id, "price", { totalPrice: "1500" })).status).toBe(200);

    const stale = await runAfterCommittedChange(
      [trip.id, returnTrip.id],
      async (tx) => {
        await tx.trip.update({ where: { id: returnTrip.id }, data: { previousTripId: null } });
      },
      () => acceptOnSite(agent, trip.id, "3400.00"),
    );

    expect(stale.status).toBe(409);
    expect(await problem(stale)).toMatchObject({
      code: "PRICE_CHANGED",
      price: "1900.00",
      legs: [{ id: trip.id, price: "1900.00" }],
    });
    expect(await priceOf(trip.id)).toEqual(["PENDING", "PROPOSED", "1900.00"]);
    expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "PROPOSED", "1500.00"]);
  });

  // Rule: docs/decisions.md ("Round-trip prices", "Cancelling only the outbound" and "Trips: the details the spec left open"):
  // Unlinking works from either trip, and cancel-with-reprice is all-or-nothing under booking locks. Unlinking a round
  // trip concurrently with staff cancelling and repricing the outbound must never deadlock (500) or leave half-applied state.
  it("never deadlocks or leaves half-applied state when staff unlink while another cancels and reprices the outbound", async () => {
    for (let round = 0; round < 5; round += 1) {
      const { trip, returnTrip } = await byCustomer();
      // Unlink from the leg with the higher id so unlinkTrip's first lock is opposite to lockBooking's sorted order.
      const unlinkTarget = trip.id < returnTrip.id ? returnTrip.id : trip.id;
      const [unlinked, cancelled] = await Promise.all([
        staff.request(`/v1/staff/trips/${unlinkTarget}/link`, { method: "DELETE" }),
        cancel(trip.id, true),
      ]);

      expect(unlinked.status).toBe(200);
      expect([200, 409]).toContain(cancelled.status);
      if (cancelled.status === 409) {
        expect((await problem(cancelled)).code).toBe("RETURN_NOT_REPRICEABLE");
        expect(await statusOf(trip.id)).toBe("PENDING");
        expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "QUOTED", "1350.00"]);
      } else {
        expect(await statusOf(trip.id)).toBe("CANCELLED");
        expect(await priceOf(returnTrip.id)).toEqual(["PENDING", "PROPOSED", "1700.00"]);
      }
    }
  });

  // --- Edge cases ---
});
