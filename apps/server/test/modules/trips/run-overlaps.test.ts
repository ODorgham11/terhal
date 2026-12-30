import { beforeEach, describe, expect, it } from "vitest";
import { startTrip } from "../../../src/modules/trips/application/lifecycle";
import { driverTarget } from "../../../src/modules/trips/application/runs";
import { prisma } from "../../../src/platform/db/prisma";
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

beforeEach(async () => {
  await Promise.all([resetDatabase(), resetRedis()]);
});

const problem = (response: Response) =>
  json<{
    code: string;
    detail?: string;
    tripStatus?: string;
    field?: string;
    errors?: { path: string }[];
  }>(response);

interface Link {
  url: string;
  whatsappUrl: string;
  message: string;
  expiresAt: string;
  driver: { id: string; phone: string };
}

let world: TripWorld;
let staff: Agent;
let site: Agent;
let driverAgent: Agent;

beforeEach(async () => {
  world = await tripWorld();
  const signedIn = await tripsStaff(["trips", "fleet"]);
  staff = signedIn.agent;
  const customer = await signedInCustomer();
  site = customer.agent;
  driverAgent = createAgent(SITE_ORIGIN);
});

const assign = (id: string, body: unknown) =>
  staff.request(`/v1/staff/trips/${id}/assignment`, { method: "PUT", json: body });

const getLink = (id: string, locale?: string) =>
  staff.request(`/v1/staff/trips/${id}/report-link${locale ? `?locale=${locale}` : ""}`);

const tokenOf = (link: Link) => link.url.split("#")[1] ?? "";

const asDriver = (token: string, path = "", init: RequestInit & { json?: unknown } = {}) =>
  driverAgent.request(`/v1/site/driver/report${path}`, {
    ...init,
    headers: { "Report-Token": token },
  });

const submit = (token: string, body: unknown) => asDriver(token, "", { method: "PUT", json: body });

const staffJoin = (tripId: string, otherId: string) =>
  staff.request(`/v1/staff/trips/${tripId}/run`, { method: "POST", json: { tripId: otherId } });

const hour = (from: Date, hours: number) =>
  new Date(from.getTime() + hours * 60 * 60 * 1000).toISOString();

const report = (overrides: Record<string, unknown> = {}, start = new Date()) => ({
  startedAt: hour(start, 0),
  vehiclePickup: "The garage in Maadi",
  startMileage: 12000,
  pickupAt: hour(start, 1),
  dropoffAt: hour(start, 4),
  vehicleDropoff: "The garage in Maadi",
  endedAt: hour(start, 5),
  endMileage: 12450,
  cashCollected: "0",
  stops: [],
  expenses: [],
  ...overrides,
});

const twoTripRunReport = (
  firstCode: string,
  secondCode: string,
  overrides: Record<string, unknown> = {},
  start = new Date(),
) => ({
  startedAt: hour(start, 0),
  vehiclePickup: "Maadi garage",
  startMileage: 1000,
  trips: [
    {
      code: firstCode,
      pickupAt: hour(start, 1),
      dropoffAt: hour(start, 2),
      dropoffMileage: 1200,
      cashCollected: "0",
      stops: [],
      expenses: [],
    },
    {
      code: secondCode,
      pickupAt: hour(start, 3),
      dropoffAt: hour(start, 4),
      dropoffMileage: 1500,
      cashCollected: "0",
      stops: [],
      expenses: [],
    },
  ],
  sharedExpenses: [],
  vehicleDropoff: "Maadi garage",
  endedAt: hour(start, 5),
  endMileage: 1600,
  ...overrides,
});

const ledger = (driverId: string) =>
  prisma.driverTransaction.findMany({
    where: { driverId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

const owed = async (driverId: string) =>
  (await prisma.driver.findUniqueOrThrow({ where: { id: driverId } })).amountOwed.toFixed(2);

const assignedTrip = async ({
  external = false,
  pickupDate,
  crew,
}: {
  external?: boolean;
  pickupDate?: string;
  crew?: { driverId: string; vehicleId: string; officeId?: string };
} = {}) => {
  const { trip } = await bookedTrip(site, world, pickupDate ? { pickupDate } : {});
  const created = crew ? null : await fleet();
  const driverId = crew?.driverId ?? created?.driver.id ?? "";
  const vehicleId = crew?.vehicleId ?? created?.vehicle.id ?? "";
  if (external && created) {
    await prisma.driver.update({ where: { id: driverId }, data: { isExternal: true } });
  }
  expect((await act(staff, trip.id, "confirm")).status).toBe(200);
  expect(
    (
      await assign(trip.id, {
        driverId,
        vehicleId,
        ...(crew?.officeId && { officeId: crew.officeId }),
      })
    ).status,
  ).toBe(200);
  const link = await json<Link>(await getLink(trip.id));
  return {
    trip,
    driverId,
    vehicleId,
    link,
    token: tokenOf(link),
  };
};

describe("security and privacy: changed, expired, revoked or someone else's link", () => {
  // Checks docs/domains.md D1 b and docs/decisions.md ("Runs: several trips in one outing"):
  // removing a trip from a run by leaving, reassignment or cancellation blocks the remaining link from acting on it
  // with `?code=` (including an in-flight target guard), dissolves a 2-trip run when one trip is removed, and splits
  // shared costs across only the trips left in the run.
  it("blocks acting with ?code= on a trip removed from a run by leaving, reassignment or cancellation, and splits shared costs across remaining trips", async () => {
    const { driver, vehicle } = await fleet();
    const crew = { driverId: driver.id, vehicleId: vehicle.id };
    const first = await assignedTrip({ crew, pickupDate: pickupIn(24).toISOString() });
    const second = await assignedTrip({ crew, pickupDate: pickupIn(28).toISOString() });
    const third = await assignedTrip({ crew, pickupDate: pickupIn(32).toISOString() });
    const fourth = await assignedTrip({ crew, pickupDate: pickupIn(36).toISOString() });
    const fifth = await assignedTrip({ crew, pickupDate: pickupIn(40).toISOString() });

    for (const extra of [second, third, fourth, fifth]) {
      expect((await staffJoin(first.trip.id, extra.trip.id)).status).toBe(200);
    }

    // 1. Taken out by leaving: remaining link cannot start or end it, while its own link still works.
    expect(
      (
        await asDriver(first.token, "/run/leave", {
          method: "POST",
          json: { code: third.trip.code },
        })
      ).status,
    ).toBe(200);
    expect(
      (await prisma.trip.findUniqueOrThrow({ where: { id: third.trip.id } })).runId,
    ).toBeNull();
    expect((await events(third.trip.id)).some((e) => e.action === "trip.run_left")).toBe(true);

    const startLeft = await asDriver(first.token, `/start?code=${third.trip.code}`, {
      method: "POST",
    });
    expect(startLeft.status).toBe(401);
    expect((await problem(startLeft)).code).toBe("REPORT_LINK_INVALID");
    expect((await asDriver(third.token, "/start", { method: "POST" })).status).toBe(200);
    const endLeft = await asDriver(first.token, `/end?code=${third.trip.code}`, { method: "POST" });
    expect(endLeft.status).toBe(401);
    expect((await problem(endLeft)).code).toBe("REPORT_LINK_INVALID");
    // The same driver starts another trip below, and can only be on one at a time.
    expect((await asDriver(third.token, "/end", { method: "POST" })).status).toBe(200);

    // 2. Taken out by reassignment: in-flight guard and subsequent ?code= start/end calls are all refused.
    const inflightFourth = await driverTarget(first.token, fourth.trip.code);
    const otherCrew = await fleet();
    expect(
      (
        await assign(fourth.trip.id, {
          driverId: otherCrew.driver.id,
          vehicleId: otherCrew.vehicle.id,
        })
      ).status,
    ).toBe(200);
    expect(
      (await prisma.trip.findUniqueOrThrow({ where: { id: fourth.trip.id } })).runId,
    ).toBeNull();
    expect((await events(fourth.trip.id)).some((e) => e.action === "trip.run_left")).toBe(true);

    await expect(
      startTrip(inflightFourth.id, { driverId: inflightFourth.driverId }, inflightFourth.guard),
    ).rejects.toMatchObject({ code: "REPORT_LINK_INVALID", status: 401 });

    const startReassigned = await asDriver(first.token, `/start?code=${fourth.trip.code}`, {
      method: "POST",
    });
    expect(startReassigned.status).toBe(401);
    expect((await problem(startReassigned)).code).toBe("REPORT_LINK_INVALID");
    expect((await act(staff, fourth.trip.id, "start")).status).toBe(200);
    const endReassigned = await asDriver(first.token, `/end?code=${fourth.trip.code}`, {
      method: "POST",
    });
    expect(endReassigned.status).toBe(401);
    expect((await problem(endReassigned)).code).toBe("REPORT_LINK_INVALID");

    // 3. Taken out by cancellation: removed from run and ?code= cannot act on it.
    expect((await act(staff, fifth.trip.id, "cancel", { reason: "CUSTOMER_REQUEST" })).status).toBe(
      200,
    );
    expect(
      (await prisma.trip.findUniqueOrThrow({ where: { id: fifth.trip.id } })).runId,
    ).toBeNull();
    expect((await events(fifth.trip.id)).some((e) => e.action === "trip.run_left")).toBe(true);
    const startCancelled = await asDriver(first.token, `/start?code=${fifth.trip.code}`, {
      method: "POST",
    });
    expect(startCancelled.status).toBe(401);
    expect((await problem(startCancelled)).code).toBe("REPORT_LINK_INVALID");

    // 4. Shared costs split across only the two trips left in the run (100 km vs 200 km -> 100.00 and 200.00).
    expect((await asDriver(first.token, "/start", { method: "POST" })).status).toBe(200);
    expect((await asDriver(first.token, "/end", { method: "POST" })).status).toBe(200);
    expect(
      (await asDriver(first.token, `/start?code=${second.trip.code}`, { method: "POST" })).status,
    ).toBe(200);

    const start = new Date();
    expect(
      (
        await asDriver(first.token, "/run", {
          method: "PUT",
          json: twoTripRunReport(
            first.trip.code,
            second.trip.code,
            {
              startMileage: 1000,
              endMileage: 1300,
              trips: [
                {
                  code: first.trip.code,
                  pickupAt: hour(start, 1),
                  dropoffAt: hour(start, 2),
                  dropoffMileage: 1100,
                  cashCollected: "0",
                  stops: [],
                  expenses: [],
                },
                {
                  code: second.trip.code,
                  pickupAt: hour(start, 3),
                  dropoffAt: hour(start, 4),
                  dropoffMileage: 1250,
                  cashCollected: "0",
                  stops: [],
                  expenses: [],
                },
              ],
              sharedExpenses: [{ type: "FUEL", amount: "300.00" }],
            },
            start,
          ),
        })
      ).status,
    ).toBe(200);

    expect((await act(staff, first.trip.id, "complete")).status).toBe(200);
    expect((await act(staff, second.trip.id, "complete")).status).toBe(200);
    expect(
      (await ledger(driver.id)).map((row) => [row.tripId, row.type, row.amount.toFixed(2)]),
    ).toEqual([
      [first.trip.id, "EXPENSE_REIMBURSEMENT", "100.00"],
      [second.trip.id, "EXPENSE_REIMBURSEMENT", "200.00"],
    ]);
    expect(await owed(driver.id)).toBe("300.00");
    expect(
      await prisma.tripReport.count({
        where: { tripId: { in: [third.trip.id, fourth.trip.id, fifth.trip.id] } },
      }),
    ).toBe(0);

    // 5. Removing one trip from a 2-trip run dissolves it so the remaining trip is reported on its own again.
    await resetRedis();
    const pairFleet = await fleet();
    const pairCrew = { driverId: pairFleet.driver.id, vehicleId: pairFleet.vehicle.id };
    const pairA = await assignedTrip({ crew: pairCrew, pickupDate: pickupIn(50).toISOString() });
    const pairB = await assignedTrip({ crew: pairCrew, pickupDate: pickupIn(54).toISOString() });
    expect((await staffJoin(pairA.trip.id, pairB.trip.id)).status).toBe(200);
    expect((await act(staff, pairB.trip.id, "cancel", { reason: "NO_VEHICLE" })).status).toBe(200);

    const [rowA, rowB] = await Promise.all([
      prisma.trip.findUniqueOrThrow({ where: { id: pairA.trip.id } }),
      prisma.trip.findUniqueOrThrow({ where: { id: pairB.trip.id } }),
    ]);
    expect(rowA.runId).toBeNull();
    expect(rowB.runId).toBeNull();
    const actOnDissolved = await asDriver(pairA.token, `/start?code=${pairB.trip.code}`, {
      method: "POST",
    });
    expect(actOnDissolved.status).toBe(401);
    expect((await problem(actOnDissolved)).code).toBe("REPORT_LINK_INVALID");
    expect((await asDriver(pairA.token, "/start", { method: "POST" })).status).toBe(200);
    expect((await submit(pairA.token, report())).status).toBe(200);
  });
});

describe("lost or double actions: concurrent submits, moves, completions and races", () => {
  // Checks docs/domains.md T, A1 a and docs/decisions.md ("Runs: several trips in one outing"):
  // submitting a run report concurrently with staff cancelling or reassigning one of its trips must never deadlock
  // (no 500), never write a report for a cancelled or reassigned trip, and roll back any partial end inside the run.
  it("handles a driver submitting a run report concurrently with staff cancelling or reassigning one of its trips", async () => {
    // 1. 2-trip run: Trip 1 awaiting report, Trip 2 in progress; race driver run submit against staff cancel on Trip 2.
    const cancelFleet = await fleet();
    const cancelCrew = { driverId: cancelFleet.driver.id, vehicleId: cancelFleet.vehicle.id };
    const c1 = await assignedTrip({ crew: cancelCrew, pickupDate: pickupIn(24).toISOString() });
    const c2 = await assignedTrip({ crew: cancelCrew, pickupDate: pickupIn(28).toISOString() });
    expect((await staffJoin(c1.trip.id, c2.trip.id)).status).toBe(200);
    expect((await act(staff, c1.trip.id, "start")).status).toBe(200);
    expect((await act(staff, c1.trip.id, "end")).status).toBe(200);
    expect((await act(staff, c2.trip.id, "start")).status).toBe(200);

    const [cSubmit, cCancel] = await Promise.all([
      asDriver(c1.token, "/run", {
        method: "PUT",
        json: twoTripRunReport(c1.trip.code, c2.trip.code),
      }),
      act(staff, c2.trip.id, "cancel", { reason: "OTHER", note: "Breakdown" }),
    ]);
    expect(cSubmit.status).not.toBe(500);
    expect(cCancel.status).not.toBe(500);
    const [c1After, c2After] = await Promise.all([
      prisma.trip.findUniqueOrThrow({ where: { id: c1.trip.id } }),
      prisma.trip.findUniqueOrThrow({ where: { id: c2.trip.id } }),
    ]);
    const cReportCount = await prisma.tripReport.count({
      where: { tripId: { in: [c1.trip.id, c2.trip.id] } },
    });
    if (cSubmit.status === 200) {
      expect(cCancel.status).toBe(409);
      expect(await problem(cCancel)).toMatchObject({
        code: "TRIP_STATUS_CONFLICT",
        tripStatus: "AWAITING_REPORT",
      });
      expect(c1After.status).toBe("AWAITING_REPORT");
      expect(c2After.status).toBe("AWAITING_REPORT");
      expect(cReportCount).toBe(2);
    } else {
      expect(cCancel.status).toBe(200);
      expect([400, 401, 409, 422]).toContain(cSubmit.status);
      expect(c1After).toMatchObject({ status: "AWAITING_REPORT", runId: null });
      expect(c2After).toMatchObject({ status: "CANCELLED", runId: null });
      expect(cReportCount).toBe(0);
    }

    // 2. 3-trip run: race driver run submit against staff cancelling the 3rd (IN_PROGRESS) trip.
    const triFleet = await fleet();
    const triCrew = { driverId: triFleet.driver.id, vehicleId: triFleet.vehicle.id };
    const t1 = await assignedTrip({ crew: triCrew, pickupDate: pickupIn(24).toISOString() });
    const t2 = await assignedTrip({ crew: triCrew, pickupDate: pickupIn(28).toISOString() });
    const t3 = await assignedTrip({ crew: triCrew, pickupDate: pickupIn(32).toISOString() });
    expect((await staffJoin(t1.trip.id, t2.trip.id)).status).toBe(200);
    expect((await staffJoin(t1.trip.id, t3.trip.id)).status).toBe(200);
    for (const done of [t1, t2]) {
      expect((await act(staff, done.trip.id, "start")).status).toBe(200);
      expect((await act(staff, done.trip.id, "end")).status).toBe(200);
    }
    expect((await act(staff, t3.trip.id, "start")).status).toBe(200);

    const start = new Date();
    const [triSubmit, triCancel] = await Promise.all([
      asDriver(t1.token, "/run", {
        method: "PUT",
        json: {
          startedAt: hour(start, 0),
          vehiclePickup: "Maadi garage",
          startMileage: 1000,
          trips: [
            {
              code: t1.trip.code,
              pickupAt: hour(start, 1),
              dropoffAt: hour(start, 2),
              dropoffMileage: 1100,
              cashCollected: "0",
              stops: [],
              expenses: [],
            },
            {
              code: t2.trip.code,
              pickupAt: hour(start, 3),
              dropoffAt: hour(start, 4),
              dropoffMileage: 1200,
              cashCollected: "0",
              stops: [],
              expenses: [],
            },
            {
              code: t3.trip.code,
              pickupAt: hour(start, 5),
              dropoffAt: hour(start, 6),
              dropoffMileage: 1300,
              cashCollected: "0",
              stops: [],
              expenses: [],
            },
          ],
          sharedExpenses: [],
          vehicleDropoff: "Maadi garage",
          endedAt: hour(start, 7),
          endMileage: 1400,
        },
      }),
      act(staff, t3.trip.id, "cancel", { reason: "OTHER", note: "Breakdown" }),
    ]);
    expect(triSubmit.status).not.toBe(500);
    expect(triCancel.status).not.toBe(500);
    const [t1After, t2After, t3After] = await Promise.all([
      prisma.trip.findUniqueOrThrow({ where: { id: t1.trip.id } }),
      prisma.trip.findUniqueOrThrow({ where: { id: t2.trip.id } }),
      prisma.trip.findUniqueOrThrow({ where: { id: t3.trip.id } }),
    ]);
    const triReports = await prisma.tripReport.count({
      where: { tripId: { in: [t1.trip.id, t2.trip.id, t3.trip.id] } },
    });
    if (triSubmit.status === 200) {
      expect(triCancel.status).toBe(409);
      expect((await problem(triCancel)).code).toBe("TRIP_STATUS_CONFLICT");
      expect(t3After.status).toBe("AWAITING_REPORT");
      expect(triReports).toBe(3);
    } else {
      expect(triCancel.status).toBe(200);
      expect([400, 401, 409, 422]).toContain(triSubmit.status);
      expect(t3After).toMatchObject({ status: "CANCELLED", runId: null });
      expect(t1After.runId).not.toBeNull();
      expect(t1After.runId).toBe(t2After.runId);
      expect(triReports).toBe(0);
    }

    // 3. Reassignment race on a non-link trip: Trip 1 IN_PROGRESS, Trip 2 CONFIRMED; staff reassign Trip 2 while
    //    driver sends the run report. Reassignment wins, submit fails, and Trip 1's partial end rolls back.
    const rFleet = await fleet();
    const rCrew = { driverId: rFleet.driver.id, vehicleId: rFleet.vehicle.id };
    const r1 = await assignedTrip({ crew: rCrew, pickupDate: pickupIn(24).toISOString() });
    const r2 = await assignedTrip({ crew: rCrew, pickupDate: pickupIn(28).toISOString() });
    expect((await staffJoin(r1.trip.id, r2.trip.id)).status).toBe(200);
    expect((await act(staff, r1.trip.id, "start")).status).toBe(200);
    const rReplacement = await fleet();

    const [rSubmit, rReassign] = await Promise.all([
      asDriver(r1.token, "/run", {
        method: "PUT",
        json: twoTripRunReport(r1.trip.code, r2.trip.code),
      }),
      assign(r2.trip.id, {
        driverId: rReplacement.driver.id,
        vehicleId: rReplacement.vehicle.id,
      }),
    ]);
    expect(rReassign.status).toBe(200);
    expect(rSubmit.status).not.toBe(500);
    expect([400, 401, 409, 422]).toContain(rSubmit.status);
    const [r1After, r2After] = await Promise.all([
      prisma.trip.findUniqueOrThrow({ where: { id: r1.trip.id } }),
      prisma.trip.findUniqueOrThrow({ where: { id: r2.trip.id } }),
    ]);
    expect(r1After).toMatchObject({ status: "IN_PROGRESS", runId: null });
    expect(r2After).toMatchObject({
      status: "CONFIRMED",
      driverId: rReplacement.driver.id,
      runId: null,
    });
    expect(
      await prisma.tripReport.count({ where: { tripId: { in: [r1.trip.id, r2.trip.id] } } }),
    ).toBe(0);

    // 4. Reassignment race on the link's own trip: Trip 1 CONFIRMED, Trip 2 IN_PROGRESS; staff reassign Trip 1 while
    //    driver submits the run report using Trip 1's token.
    const lFleet = await fleet();
    const lCrew = { driverId: lFleet.driver.id, vehicleId: lFleet.vehicle.id };
    const l1 = await assignedTrip({ crew: lCrew, pickupDate: pickupIn(24).toISOString() });
    const l2 = await assignedTrip({ crew: lCrew, pickupDate: pickupIn(28).toISOString() });
    expect((await staffJoin(l1.trip.id, l2.trip.id)).status).toBe(200);
    expect((await act(staff, l2.trip.id, "start")).status).toBe(200);
    const lReplacement = await fleet();

    const [lSubmit, lReassign] = await Promise.all([
      asDriver(l1.token, "/run", {
        method: "PUT",
        json: twoTripRunReport(l1.trip.code, l2.trip.code),
      }),
      assign(l1.trip.id, {
        driverId: lReplacement.driver.id,
        vehicleId: lReplacement.vehicle.id,
      }),
    ]);
    expect(lReassign.status).toBe(200);
    expect(lSubmit.status).not.toBe(500);
    expect([400, 401, 409, 422]).toContain(lSubmit.status);
    const [l1After, l2After] = await Promise.all([
      prisma.trip.findUniqueOrThrow({ where: { id: l1.trip.id } }),
      prisma.trip.findUniqueOrThrow({ where: { id: l2.trip.id } }),
    ]);
    expect(l1After).toMatchObject({
      status: "CONFIRMED",
      driverId: lReplacement.driver.id,
      runId: null,
    });
    expect(l2After).toMatchObject({ status: "IN_PROGRESS", runId: null });
    expect(
      await prisma.tripReport.count({ where: { tripId: { in: [l1.trip.id, l2.trip.id] } } }),
    ).toBe(0);
  });
});
