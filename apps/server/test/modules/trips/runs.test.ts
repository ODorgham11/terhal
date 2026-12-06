import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../../../src/platform/db/prisma";
import { splitByWeight } from "../../../src/modules/trips/application/runs";
import { resetDatabase } from "../../support/database";
import { SITE_ORIGIN, createAgent } from "../../support/http";
import { resetRedis } from "../../support/redis";
import {
  act,
  bookedTrip,
  events,
  fleet,
  json,
  pickupIn,
  signedInCustomer,
  tripWorld,
  tripsStaff,
  type Agent,
  type TripWorld,
} from "../../support/trips";

// Runs (docs/decisions.md, Runs): trips one driver does in one outing with one car, reported as one.

beforeEach(async () => {
  await Promise.all([resetDatabase(), resetRedis()]);
});

interface DriverView {
  code: string;
  status: string;
  run: {
    trips: { code: string; status: string }[];
    report: {
      trips: { code: string; dropoffMileage: number; report: { expenses: unknown[] } }[];
      sharedExpenses: unknown[];
    } | null;
    open: boolean;
  } | null;
  nextTrips: { code: string }[];
}

const problem = (response: Response) =>
  json<{ code: string; errors?: { path: string }[] }>(response);

let world: TripWorld;
let staff: Agent;
let site: Agent;
let driverAgent: Agent;

beforeEach(async () => {
  world = await tripWorld();
  staff = (await tripsStaff(["trips", "fleet"])).agent;
  site = (await signedInCustomer()).agent;
  driverAgent = createAgent(SITE_ORIGIN);
});

const asDriver = (token: string, path = "", init: RequestInit & { json?: unknown } = {}) =>
  driverAgent.request(`/v1/site/driver/report${path}`, {
    ...init,
    headers: { "Report-Token": token },
  });

const assign = (id: string, body: unknown) =>
  staff.request(`/v1/staff/trips/${id}/assignment`, { method: "PUT", json: body });

// A confirmed trip given to `crew`, and its link's token.
const tripFor = async (crew: { driverId: string; vehicleId: string }, hours: number) => {
  const { trip } = await bookedTrip(site, world, { pickupDate: pickupIn(hours).toISOString() });
  expect((await act(staff, trip.id, "confirm")).status).toBe(200);
  expect((await assign(trip.id, crew)).status).toBe(200);
  const link = await json<{ url: string }>(
    await staff.request(`/v1/staff/trips/${trip.id}/report-link`),
  );
  return { ...trip, token: link.url.split("#")[1] ?? "" };
};

// Two trips for one driver and car, six hours apart.
const pair = async () => {
  const { driver, vehicle } = await fleet();
  const crew = { driverId: driver.id, vehicleId: vehicle.id };
  const first = await tripFor(crew, 24);
  const second = await tripFor(crew, 30);
  return { driver, vehicle, crew, first, second };
};

const join = (token: string, code: string) =>
  asDriver(token, "/run", { method: "POST", json: { code } });

const hour = (from: Date, hours: number) =>
  new Date(from.getTime() + hours * 60 * 60 * 1000).toISOString();

// The outing: 1000 km on the clock, 200 km to the first drop-off, 300 more to the second, 100 back.
const runReport = (codes: [string, string], overrides: Record<string, unknown> = {}) => {
  const start = new Date();
  return {
    startedAt: hour(start, 0),
    vehiclePickup: "The garage in Maadi",
    startMileage: 1000,
    trips: [
      {
        code: codes[0],
        pickupAt: hour(start, 1),
        dropoffAt: hour(start, 3),
        dropoffMileage: 1200,
        cashCollected: "0",
        stops: [],
        expenses: [{ type: "OTHER", amount: "20", notes: "Parking" }],
      },
      {
        code: codes[1],
        pickupAt: hour(start, 4),
        dropoffAt: hour(start, 6),
        dropoffMileage: 1500,
        cashCollected: "0",
        stops: [],
        expenses: [],
      },
    ],
    sharedExpenses: [{ type: "FUEL", amount: "300.01", notes: "Full tank" }],
    vehicleDropoff: "The garage in Maadi",
    endedAt: hour(start, 7),
    endMileage: 1600,
    ...overrides,
  };
};

describe("splitting a shared cost", () => {
  it("splits by kilometres in whole piastres that add up, evenly when nothing was driven", () => {
    expect(splitByWeight("300.00", [200, 400])).toEqual(["100.00", "200.00"]);
    expect(splitByWeight("100.00", [1, 1, 1])).toEqual(["33.34", "33.33", "33.33"]);
    expect(splitByWeight("10.00", [0, 0])).toEqual(["5.00", "5.00"]);
  });
});

describe("a driver's run", () => {
  it("puts a trip with the link's, shown on both links, with what else could join", async () => {
    const { first, second } = await pair();
    const before = await json<DriverView>(await asDriver(first.token));
    expect(before.run).toBeNull();
    expect(before.nextTrips.map((trip) => trip.code)).toEqual([second.code]);

    const joined = await join(first.token, second.code);
    expect(joined.status).toBe(200);
    const view = await json<DriverView>(joined);
    expect(view.run?.trips.map((trip) => trip.code)).toEqual([first.code, second.code]);
    expect(view.run?.open).toBe(true);
    expect(view.nextTrips).toEqual([]);

    const other = await json<DriverView>(await asDriver(second.token));
    expect(other.run?.trips.map((trip) => trip.code)).toEqual([first.code, second.code]);
    expect((await events(second.id)).map((event) => event.action)).toContain("trip.run_joined");
  });

  it("refuses a trip of another driver, too far apart, or the trip itself", async () => {
    const { first, crew } = await pair();
    const { driver, vehicle } = await fleet();
    const theirs = await tripFor({ driverId: driver.id, vehicleId: vehicle.id }, 26);
    const later = await tripFor(crew, 60);
    for (const code of [theirs.code, later.code, first.code]) {
      const response = await join(first.token, code);
      expect(response.status).toBe(422);
      expect((await problem(response)).code).toBe("RUN_NOT_JOINABLE");
    }
  });

  it("starts and ends each trip of the run from one link, and no trip outside it", async () => {
    const { first, second, crew } = await pair();
    const outside = await tripFor(crew, 34);
    await join(first.token, second.code);
    expect(
      (await asDriver(first.token, `/start?code=${second.code}`, { method: "POST" })).status,
    ).toBe(200);
    const ended = await asDriver(first.token, `/end?code=${second.code}`, { method: "POST" });
    expect(
      (await json<DriverView>(ended)).run?.trips.find((trip) => trip.code === second.code)?.status,
    ).toBe("AWAITING_REPORT");
    expect(
      (await asDriver(first.token, `/start?code=${outside.code}`, { method: "POST" })).status,
    ).toBe(401);
  });

  it("ends when it's left with one trip", async () => {
    const { first, second } = await pair();
    await join(first.token, second.code);
    const left = await asDriver(first.token, "/run/leave", {
      method: "POST",
      json: { code: second.code },
    });
    expect(left.status).toBe(200);
    expect((await json<DriverView>(left)).run).toBeNull();
    expect(await prisma.run.count()).toBe(0);
    expect(await prisma.trip.count({ where: { runId: { not: null } } })).toBe(0);
  });

  it("is reported as one: each trip gets its part, and the shared costs split by kilometres", async () => {
    const { first, second } = await pair();
    await join(first.token, second.code);
    await asDriver(first.token, "/start", { method: "POST" });
    await asDriver(first.token, "/end", { method: "POST" });
    // The second is started but not ended: sending the report ends it.
    expect(
      (await asDriver(first.token, `/start?code=${second.code}`, { method: "POST" })).status,
    ).toBe(200);

    // Its trips' own reports aren't sent one by one.
    const single = await asDriver(first.token, "", { method: "PUT", json: {} });
    expect(single.status).toBe(400);

    const sent = await asDriver(first.token, "/run", {
      method: "PUT",
      json: runReport([first.code, second.code]),
    });
    expect(sent.status).toBe(200);
    const view = await json<DriverView>(sent);
    expect(view.run?.open).toBe(false);
    expect(view.run?.report?.trips.map((trip) => trip.dropoffMileage)).toEqual([1200, 1500]);

    const reports = await prisma.tripReport.findMany({
      where: { tripId: { in: [first.id, second.id] } },
      include: { expenses: { orderBy: { amount: "asc" } } },
    });
    const byTrip = new Map(reports.map((row) => [row.tripId, row]));
    const one = byTrip.get(first.id);
    const two = byTrip.get(second.id);
    // The first trip: from the garage to its drop-off, where the car stayed for the second.
    expect([one?.startMileage, one?.endMileage, one?.vehicleDropoff]).toEqual([
      1000,
      1200,
      `Stayed for ${second.code}`,
    ]);
    // The second: from the first's drop-off back to the garage.
    expect([two?.startMileage, two?.endMileage, two?.vehiclePickup]).toEqual([
      1200,
      1600,
      `Stayed after ${first.code}`,
    ]);
    // 300.01 of fuel over 200 and 400 km; the parking was the first trip's own.
    expect(one?.expenses.map((row) => [row.type, row.amount.toFixed(2)])).toEqual([
      ["OTHER", "20.00"],
      ["FUEL", "100.00"],
    ]);
    expect(two?.expenses.map((row) => [row.type, row.amount.toFixed(2)])).toEqual([
      ["FUEL", "200.01"],
    ]);
    for (const trip of [first, second]) {
      expect((await prisma.trip.findUniqueOrThrow({ where: { id: trip.id } })).status).toBe(
        "AWAITING_REPORT",
      );
      expect((await events(trip.id)).map((event) => event.action)).toContain(
        "trip.report_submitted",
      );
    }

    // Locked for the driver once sent, and closed to new trips.
    const again = await asDriver(first.token, "/run", {
      method: "PUT",
      json: runReport([first.code, second.code]),
    });
    expect(again.status).toBe(409);
    const left = await asDriver(first.token, "/run/leave", {
      method: "POST",
      json: { code: second.code },
    });
    expect(left.status).toBe(422);
  });

  it("refuses a run's report that lists its trips out of order, or a trip's own report", async () => {
    const { first, second } = await pair();
    await join(first.token, second.code);
    const swapped = await asDriver(first.token, "/run", {
      method: "PUT",
      json: runReport([second.code, first.code]),
    });
    expect(swapped.status).toBe(400);
    expect(await prisma.tripReport.count()).toBe(0);
  });
});

describe("staff and runs", () => {
  const candidates = (id: string) => staff.request(`/v1/staff/trips/${id}/run-candidates`);
  const staffJoin = (id: string, tripId: string) =>
    staff.request(`/v1/staff/trips/${id}/run`, { method: "POST", json: { tripId } });

  it("add a trip to a run, see it on the trip, and take it out", async () => {
    const { first, second } = await pair();
    expect(
      (await json<{ data: { code: string }[] }>(await candidates(first.id))).data.map(
        (t) => t.code,
      ),
    ).toEqual([second.code]);
    const joined = await staffJoin(first.id, second.id);
    expect(joined.status).toBe(200);
    expect((await json<{ trips: { code: string }[] }>(joined)).trips.map((t) => t.code)).toEqual([
      first.code,
      second.code,
    ]);
    const detail = await json<{ run: { submitted: boolean } | null }>(
      await staff.request(`/v1/staff/trips/${second.id}`),
    );
    expect(detail.run?.submitted).toBe(false);

    expect(
      (await staff.request(`/v1/staff/trips/${second.id}/run`, { method: "DELETE" })).status,
    ).toBe(204);
    expect(await prisma.run.count()).toBe(0);
  });

  it("taking a trip's driver away takes it out of its run", async () => {
    const { first, second } = await pair();
    await staffJoin(first.id, second.id);
    const { driver, vehicle } = await fleet();
    expect((await assign(second.id, { driverId: driver.id, vehicleId: vehicle.id })).status).toBe(
      200,
    );
    expect(await prisma.run.count()).toBe(0);
    expect((await events(second.id)).map((event) => event.action)).toContain("trip.run_left");
  });

  it("fill in the run's report once its trips have ended, and complete each trip", async () => {
    const { first, second } = await pair();
    await staffJoin(first.id, second.id);
    for (const trip of [first, second]) {
      await act(staff, trip.id, "start");
      await act(staff, trip.id, "end");
    }
    // A trip of a run has no report of its own to fill in.
    const own = await staff.request(`/v1/staff/trips/${first.id}/report`, {
      method: "PUT",
      json: {},
    });
    expect(own.status).toBe(400);

    const put = await staff.request(`/v1/staff/trips/${second.id}/run-report`, {
      method: "PUT",
      json: runReport([first.code, second.code]),
    });
    expect(put.status).toBe(200);
    // Corrected: the trips' shares follow.
    const corrected = await staff.request(`/v1/staff/trips/${first.id}/run-report`, {
      method: "PUT",
      json: runReport([first.code, second.code], {
        sharedExpenses: [{ type: "FUEL", amount: "600" }],
      }),
    });
    expect(corrected.status).toBe(200);
    // Each trip's own costs come back apart from its shares, to edit the report again.
    const sent = await json<{ trips: { expenses: { type: string }[] }[] }>(corrected);
    expect(sent.trips.map((trip) => trip.expenses.map((row) => row.type))).toEqual([
      ["OTHER"],
      [],
    ]);
    expect(
      (
        await prisma.tripExpense.findMany({ where: { type: "FUEL" }, orderBy: { amount: "asc" } })
      ).map((row) => row.amount.toFixed(2)),
    ).toEqual(["200.00", "400.00"]);
    for (const trip of [first, second]) {
      expect((await act(staff, trip.id, "complete")).status).toBe(200);
    }
  });
});
