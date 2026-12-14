import type { MileageReport, MileageReportLink, StaffNotification } from "@terhal/contracts";
import ExcelJS from "exceljs";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  generateDueMileageReports,
  runMileageReports,
} from "../../../src/modules/analytics/application/mileage";
import { prisma } from "../../../src/platform/db/prisma";
import { markChanged } from "../../../src/platform/jobs/gate";
import { queues } from "../../../src/platform/jobs/queues";
import { analyticsTrip } from "../../support/analytics";
import { resetDatabase } from "../../support/database";
import { createAgent } from "../../support/http";
import { resetRedis } from "../../support/redis";
import { signedInStaff } from "../../support/staff-agents";
import { fleet } from "../../support/trips";

beforeEach(async () => {
  await Promise.all([resetDatabase(), resetRedis()]);
});

afterAll(async () => {
  await Promise.all(Object.values(queues).map((queue) => queue.close()));
});

const json = async <Body>(response: Response) => (await response.json()) as Body;

// A company car that came in at 47,300 km: two trips toward 50,000 (one cancelled, left out), and one crossing it.
const car = async () => {
  const { driver, vehicle } = await fleet();
  const trip = (pickupDate: string, mileage: [number, number], extra: object = {}) =>
    analyticsTrip({
      status: "COMPLETED",
      pickupDate,
      driverId: driver.id,
      vehicleId: vehicle.id,
      mileage,
      ...extra,
    });
  const first = await trip("2026-11-01T08:00:00Z", [47_300, 47_800], {
    totalPrice: "1000.00",
    extrasPrice: "150.00",
    expenses: [
      { type: "FUEL", amount: "200.00" },
      { type: "INTERCITY_TOLL", amount: "30.50" },
    ],
  });
  const second = await trip("2026-11-20T08:00:00Z", [47_800, 50_000], {
    totalPrice: "2500.00",
    expenses: [{ type: "CAR_MAINTENANCE", amount: "400.00" }],
  });
  await trip("2026-11-21T08:00:00Z", [50_000, 50_100], { status: "CANCELLED" });
  const crossing = await trip("2026-11-25T08:00:00Z", [50_000, 50_600]);
  return { driver, vehicle, first, second, crossing };
};

const values = (sheet: ExcelJS.Worksheet | undefined) => {
  const rows: unknown[][] = [];
  sheet?.eachRow((row) => rows.push((row.values as unknown[]).slice(1)));
  return rows;
};

describe("mileage reports", () => {
  it("writes a car's report once it passes a mark, and tells fleet staff", async () => {
    const { agent, staff } = await signedInStaff(["fleet"]);
    await prisma.staff.update({ where: { id: staff.id }, data: { locale: "en" } });
    const { staff: analyst } = await signedInStaff(["analytics"]);
    const { vehicle, first, second, crossing } = await car();

    expect(await generateDueMileageReports()).toEqual({ written: 1, created: 1 });

    const list = await json<{ data: MileageReport[] }>(
      await agent.request(`/v1/staff/vehicles/${vehicle.id}/mileage-reports`),
    );
    expect(list.data).toHaveLength(1);
    expect(list.data[0]).toMatchObject({
      milestone: 50_000,
      fromMileage: 47_300,
      trips: 2,
      distance: 2_700,
      revenue: "3650.00",
      costs: "630.50",
    });

    const link = await json<MileageReportLink>(
      await agent.request(`/v1/staff/vehicles/${vehicle.id}/mileage-reports/50000`),
    );
    const url = new URL(link.url);
    const file = await createAgent().request(url.pathname + url.search);
    expect(file.status).toBe(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await file.arrayBuffer());
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([
      "Summary",
      "Drivers",
      "Trips",
      "Expenses",
    ]);
    const summary = values(workbook.getWorksheet("Summary"));
    expect(summary[0]).toEqual(["Toyota Corolla (PLT 001), 47,300–50,000 km"]);
    expect(summary).toContainEqual(["Kilometres on trips", 2700]);
    expect(summary).toContainEqual(["Revenue (price and extras)", 3650]);
    expect(summary).toContainEqual(["Costs", 630.5]);
    expect(summary).toContainEqual(["Margin", 3019.5]);
    expect(summary).toContainEqual(["Fuel per km", 0.07]);
    const trips = values(workbook.getWorksheet("Trips")).map((row) => row[0]);
    expect(trips).toEqual(["Code", first.code, second.code]);
    expect(trips).not.toContain(crossing.code);

    // Only fleet staff hear about it, linked to the car.
    const inbox = await json<{ data: StaffNotification[] }>(
      await agent.request("/v1/staff/notifications"),
    );
    expect(inbox.data).toHaveLength(1);
    expect(inbox.data[0]).toMatchObject({
      kind: "CAR_MILESTONE",
      title: "Toyota Corolla (PLT 001) passed 50,000 km",
      trip: null,
      vehicle: { id: vehicle.id, plate: "PLT 001" },
    });
    expect(await prisma.notification.count({ where: { staffId: analyst.id } })).toBe(0);
    expect(await prisma.notification.count({ where: { staffId: staff.id } })).toBe(1);
    expect(await prisma.notificationDelivery.count()).toBe(0);
  });

  it("rewrites a report when a trip inside it changes, without telling anyone again", async () => {
    const { vehicle, first } = await car();
    await generateDueMileageReports();
    expect(await generateDueMileageReports()).toEqual({ written: 0, created: 0 });

    await prisma.trip.update({ where: { id: first.id }, data: { totalPrice: "1100.00" } });
    expect(await generateDueMileageReports()).toEqual({ written: 1, created: 0 });
    const row = await prisma.mileageReport.findUniqueOrThrow({
      where: { vehicleId_milestone: { vehicleId: vehicle.id, milestone: 50_000 } },
    });
    expect(row.revenue.toFixed(2)).toBe("3750.00");
    expect(await prisma.notification.count()).toBe(0);
  });

  it("leaves out marks the car didn't pass with us, stretches with no trips, and offices' cars", async () => {
    await signedInStaff(["fleet"]);
    const { driver, vehicle } = await fleet();
    // First read at exactly 50,000, then an odometer typo far ahead.
    await analyticsTrip({
      status: "COMPLETED",
      pickupDate: "2026-11-01T08:00:00Z",
      driverId: driver.id,
      vehicleId: vehicle.id,
      mileage: [50_000, 59_000],
    });
    await analyticsTrip({
      status: "COMPLETED",
      pickupDate: "2026-11-02T08:00:00Z",
      driverId: driver.id,
      vehicleId: vehicle.id,
      mileage: [59_000, 990_500],
    });
    const office = await prisma.office.create({
      data: { name: "Delta Cars", contact: "Hany", phone: "+201000000001", address: "Tanta" },
    });
    const outside = await fleet({ officeId: office.id });
    await analyticsTrip({
      status: "COMPLETED",
      pickupDate: "2026-11-03T08:00:00Z",
      officeId: office.id,
      driverId: outside.driver.id,
      vehicleId: outside.vehicle.id,
      mileage: [9_000, 12_000],
    });

    expect(await generateDueMileageReports()).toEqual({ written: 1, created: 1 });
    expect(
      (await prisma.mileageReport.findMany()).map((row) => [row.vehicleId, row.milestone]),
    ).toEqual([[vehicle.id, 60_000]]);
  });

  it("runs only after a trip changes", async () => {
    await car();
    expect(await runMileageReports()).toBe(true);
    expect(await prisma.mileageReport.count()).toBe(1);
    expect(await runMileageReports()).toBe(false);
    await markChanged("trips", new Date(Date.now() + 120_000));
    expect(await runMileageReports(new Date(Date.now() + 240_000))).toBe(true);
  });

  it("needs fleet or analytics, and an existing car and mark", async () => {
    const { vehicle } = await car();
    const { agent: trips } = await signedInStaff(["trips"]);
    expect((await trips.request(`/v1/staff/vehicles/${vehicle.id}/mileage-reports`)).status).toBe(
      403,
    );
    const { agent } = await signedInStaff(["analytics"]);
    expect((await agent.request(`/v1/staff/vehicles/${vehicle.id}/mileage-reports`)).status).toBe(
      200,
    );
    expect((await agent.request("/v1/staff/vehicles/nope/mileage-reports")).status).toBe(404);
    expect(
      (await agent.request(`/v1/staff/vehicles/${vehicle.id}/mileage-reports/50000`)).status,
    ).toBe(404);
    expect(
      (await agent.request(`/v1/staff/vehicles/${vehicle.id}/mileage-reports/12345`)).status,
    ).toBe(400);
  });
});
