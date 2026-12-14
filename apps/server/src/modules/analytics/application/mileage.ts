import {
  MILEAGE_STEP,
  type MileageReport as MileageReportView,
  type MileageReportLink,
} from "@terhal/contracts";
import ExcelJS from "exceljs";
import type { MileageReport } from "../../../../generated/prisma/client";
import { sqlState } from "../../../platform/db/errors";
import { prisma } from "../../../platform/db/prisma";
import { AppError } from "../../../platform/errors/app-error";
import { runGated } from "../../../platform/jobs/gate";
import { logger } from "../../../platform/logger/logger";
import { SIGNED_URL_LIFETIME, storage } from "../../../platform/storage/index";
import { notifyCarMilestone } from "../../notifications/index";
import { passed, stretchStart } from "../domain/mileage";
import { averageMoney, formatPiastres, toPiastres } from "../domain/money";
import { cairoWallClock } from "../domain/months";

// The mileage reports (docs/decisions.md, Mileage reports): a company car's workbook for each 10,000 km its odometer
// passes, read from its trips' reports. A trip counts toward the stretch its report ends in. A job finds the marks
// passed, writes each one's workbook once and tells fleet staff; a report arriving late or corrected inside a reported
// stretch rewrites its workbook, without telling anyone again. Outside offices' cars are left out: their costs aren't
// ours.

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const MONEY_FORMAT = "#,##0.00";

const reportKey = (vehicleId: string, milestone: number) =>
  `analytics/mileage/${vehicleId}/${String(milestone)}.xlsx`;

const toView = (row: MileageReport): MileageReportView => ({
  milestone: row.milestone,
  fromMileage: row.fromMileage,
  trips: row.trips,
  distance: row.distance,
  revenue: row.revenue.toFixed(2),
  costs: row.costs.toFixed(2),
  size: row.size,
  createdAt: row.createdAt.toISOString(),
  generatedAt: row.updatedAt.toISOString(),
});

const notFound = () =>
  new AppError({ code: "NOT_FOUND", status: 404, detail: "This car has no such report." });

// Newest mark first. A car passes one every few months, so the list isn't paged.
export const listMileageReports = async (vehicleId: string) => {
  const vehicle = await prisma.vehicle.findUnique({
    where: { id: vehicleId },
    select: { id: true },
  });
  if (!vehicle) {
    throw new AppError({ code: "NOT_FOUND", status: 404, detail: "There's no such vehicle." });
  }
  const rows = await prisma.mileageReport.findMany({
    where: { vehicleId },
    orderBy: { milestone: "desc" },
  });
  return { data: rows.map(toView), nextCursor: null };
};

export const mileageReportLink = async (
  vehicleId: string,
  milestone: number,
  now = new Date(),
): Promise<MileageReportLink> => {
  const row = await prisma.mileageReport.findUnique({
    where: { vehicleId_milestone: { vehicleId, milestone } },
  });
  if (!row) throw notFound();
  return {
    milestone,
    url: await storage.signedUrl(row.key, SIGNED_URL_LIFETIME),
    expiresAt: new Date(now.getTime() + SIGNED_URL_LIFETIME * 1000).toISOString(),
  };
};

// --- The figures ---

const COST_TYPES = [
  ["FUEL", "Fuel"],
  ["INTERCITY_TOLL", "Intercity tolls"],
  ["CAR_MAINTENANCE", "Maintenance"],
  ["DRIVER_FEE", "Driver fees"],
  ["OFFICE_FEE", "Office fees"],
  ["OTHER", "Other"],
] as const;
type CostType = (typeof COST_TYPES)[number][0];

const stretchTrips = (vehicleId: string, milestone: number) =>
  prisma.trip.findMany({
    where: {
      vehicleId,
      status: { not: "CANCELLED" },
      report: { endMileage: { gt: milestone - MILEAGE_STEP, lte: milestone } },
    },
    select: {
      code: true,
      status: true,
      pickupDate: true,
      pickupSnapshot: true,
      dropoffSnapshot: true,
      totalPrice: true,
      extrasPrice: true,
      driver: { select: { id: true, firstName: true, lastName: true } },
      report: {
        select: {
          startMileage: true,
          endMileage: true,
          endedAt: true,
          expenses: { select: { type: true, amount: true, notes: true } },
        },
      },
    },
    orderBy: [{ pickupDate: "asc" }, { code: "asc" }],
  });
type StretchTrip = Awaited<ReturnType<typeof stretchTrips>>[number];

const tripFigures = (trip: StretchTrip) => {
  const report = trip.report;
  const charged =
    toPiastres(trip.totalPrice?.toFixed(2) ?? "0") + toPiastres(trip.extrasPrice.toFixed(2));
  const costs = new Map<CostType, bigint>(COST_TYPES.map(([type]) => [type, 0n]));
  for (const expense of report?.expenses ?? []) {
    costs.set(
      expense.type,
      (costs.get(expense.type) ?? 0n) + toPiastres(expense.amount.toFixed(2)),
    );
  }
  const cost = [...costs.values()].reduce((sum, value) => sum + value, 0n);
  const km = report ? report.endMileage - report.startMileage : 0;
  return { charged, costs, cost, km };
};

const figuresOf = (trips: StretchTrip[]) => {
  const perTrip = trips.map((trip) => ({ trip, ...tripFigures(trip) }));
  const costs = new Map<CostType, bigint>(COST_TYPES.map(([type]) => [type, 0n]));
  const drivers = new Map<
    string,
    { name: string; trips: number; km: number; charged: bigint; cost: bigint }
  >();
  for (const { trip, charged, costs: own, cost, km } of perTrip) {
    for (const [type, amount] of own) costs.set(type, (costs.get(type) ?? 0n) + amount);
    const key = trip.driver?.id ?? "";
    const driver = drivers.get(key) ?? {
      name: trip.driver ? `${trip.driver.firstName} ${trip.driver.lastName}` : "No driver",
      trips: 0,
      km: 0,
      charged: 0n,
      cost: 0n,
    };
    drivers.set(key, {
      ...driver,
      trips: driver.trips + 1,
      km: driver.km + km,
      charged: driver.charged + charged,
      cost: driver.cost + cost,
    });
  }
  const sum = (pick: (row: (typeof perTrip)[number]) => bigint) =>
    perTrip.reduce((total, row) => total + pick(row), 0n);
  return {
    perTrip,
    costs,
    drivers: [...drivers.values()].sort((a, b) => b.km - a.km || a.name.localeCompare(b.name)),
    distance: perTrip.reduce((total, row) => total + row.km, 0),
    revenue: sum((row) => row.charged),
    cost: sum((row) => row.cost),
  };
};
type Figures = ReturnType<typeof figuresOf>;

// --- The workbook ---

interface Car {
  id: string;
  make: string;
  model: string;
  year: number | null;
  plateNumber: string;
  color: string;
}

const carName = (car: Car) => `${car.make} ${car.model}`;
const pounds = (piastres: bigint) => Number(formatPiastres(piastres));
const perKm = (piastres: bigint, km: number) => {
  const value = averageMoney(formatPiastres(piastres), km);
  return value === null ? null : Number(value);
};

type Cell = string | number | null;

const buildWorkbook = async (
  car: Car,
  stretch: { from: number; to: number },
  figures: Figures,
  generatedAt: Date,
) => {
  const workbook = new ExcelJS.Workbook();
  workbook.created = generatedAt;
  const sheetOf = (name: string, header: string[] | null, widths: number[]) => {
    const sheet = workbook.addWorksheet(
      name,
      header ? { views: [{ state: "frozen", ySplit: 1 }] } : undefined,
    );
    sheet.columns = widths.map((width) => ({ width }));
    if (header) sheet.addRow(header).font = { bold: true };
    return sheet;
  };
  // Cells hold values, never formulas, so text from users can't run as one.
  const add = (sheet: ExcelJS.Worksheet, values: Cell[], moneyAt: number[] = [], bold = false) => {
    const row = sheet.addRow(values);
    if (bold) row.font = { bold: true };
    for (const column of moneyAt) row.getCell(column).numFmt = MONEY_FORMAT;
  };

  const summary = sheetOf("Summary", null, [30, 22]);
  add(
    summary,
    [`${carName(car)} (${car.plateNumber}), ${km(stretch.from)}–${km(stretch.to)} km`],
    [],
    true,
  );
  add(summary, ["Generated", cairoWallClock(generatedAt)]);
  add(summary, []);
  add(summary, ["Car", carName(car)]);
  add(summary, ["Plate", car.plateNumber]);
  add(summary, ["Year", car.year]);
  add(summary, ["Colour", car.color]);
  add(summary, ["Odometer from", stretch.from]);
  add(summary, ["Odometer to", stretch.to]);
  add(summary, []);
  add(summary, ["Trips", figures.perTrip.length]);
  add(summary, ["Kilometres on trips", figures.distance]);
  add(summary, ["Revenue (price and extras)", pounds(figures.revenue)], [2]);
  for (const [type, label] of COST_TYPES) {
    const amount = figures.costs.get(type) ?? 0n;
    if (amount !== 0n || type === "FUEL" || type === "CAR_MAINTENANCE") {
      add(summary, [label, pounds(amount)], [2]);
    }
  }
  add(summary, ["Costs", pounds(figures.cost)], [2], true);
  add(summary, ["Margin", pounds(figures.revenue - figures.cost)], [2], true);
  add(summary, []);
  add(summary, ["Revenue per km", perKm(figures.revenue, figures.distance)], [2]);
  add(summary, ["Costs per km", perKm(figures.cost, figures.distance)], [2]);
  add(summary, ["Fuel per km", perKm(figures.costs.get("FUEL") ?? 0n, figures.distance)], [2]);

  const drivers = sheetOf(
    "Drivers",
    ["Driver", "Trips", "Kilometres", "Revenue", "Costs", "Margin"],
    [26, 8, 12, 14, 14, 14],
  );
  for (const driver of figures.drivers) {
    add(
      drivers,
      [
        driver.name,
        driver.trips,
        driver.km,
        pounds(driver.charged),
        pounds(driver.cost),
        pounds(driver.charged - driver.cost),
      ],
      [4, 5, 6],
    );
  }

  const trips = sheetOf(
    "Trips",
    [
      "Code",
      "Status",
      "Pickup",
      "From",
      "To",
      "Driver",
      "Start km",
      "End km",
      "Kilometres",
      "Revenue",
      ...COST_TYPES.map(([, label]) => label),
      "Costs",
    ],
    [14, 16, 17, 28, 28, 22, 10, 10, 11, 12, ...COST_TYPES.map(() => 12), 12],
  );
  const firstCost = 11;
  for (const { trip, charged, costs, cost, km: distance } of figures.perTrip) {
    add(
      trips,
      [
        trip.code,
        trip.status,
        cairoWallClock(trip.pickupDate),
        trip.pickupSnapshot,
        trip.dropoffSnapshot,
        trip.driver ? `${trip.driver.firstName} ${trip.driver.lastName}` : null,
        trip.report?.startMileage ?? null,
        trip.report?.endMileage ?? null,
        distance,
        pounds(charged),
        ...COST_TYPES.map(([type]) => pounds(costs.get(type) ?? 0n)),
        pounds(cost),
      ],
      [10, ...COST_TYPES.map((_, index) => firstCost + index), firstCost + COST_TYPES.length],
    );
  }

  const expenses = sheetOf("Expenses", ["Trip", "Type", "Amount", "Notes"], [14, 18, 12, 40]);
  for (const { trip } of figures.perTrip) {
    for (const expense of trip.report?.expenses ?? []) {
      add(
        expenses,
        [trip.code, expense.type, Number(expense.amount.toFixed(2)), expense.notes],
        [3],
      );
    }
  }

  return new Uint8Array(await workbook.xlsx.writeBuffer());
};

const km = (value: number) => value.toLocaleString("en-GB");

// --- Generating ---

// Writes the car's workbook for the stretch ending at `milestone` and records it; a second time replaces both.
// Returns the row, and whether it's new (so only the first time tells anyone).
export const generateMileageReport = async (
  vehicleId: string,
  milestone: number,
  firstReading: number,
  now = new Date(),
) => {
  const car = await prisma.vehicle.findUniqueOrThrow({
    where: { id: vehicleId },
    select: { id: true, make: true, model: true, year: true, plateNumber: true, color: true },
  });
  const stretch = { from: stretchStart(milestone, firstReading), to: milestone };
  const figures = figuresOf(await stretchTrips(vehicleId, milestone));
  const body = await buildWorkbook(car, stretch, figures, now);
  const key = reportKey(vehicleId, milestone);
  // The file first: a failure leaves the previous row pointing at the previous file (or no row), never a row without
  // a file.
  await storage.put(key, body, XLSX);
  const data = {
    fromMileage: stretch.from,
    trips: figures.perTrip.length,
    distance: figures.distance,
    revenue: formatPiastres(figures.revenue),
    costs: formatPiastres(figures.cost),
    bucket: storage.bucket,
    key,
    size: body.byteLength,
  };
  const where = { vehicleId_milestone: { vehicleId, milestone } };
  const existed = (await prisma.mileageReport.count({ where: { vehicleId, milestone } })) > 0;
  const save = () =>
    prisma.mileageReport.upsert({ where, create: { vehicleId, milestone, ...data }, update: data });
  let row: MileageReport;
  try {
    row = await save();
  } catch (error) {
    // Generated twice at once: the other one created the row, so update it.
    if (sqlState(error) !== "23505") throw error;
    row = await save();
  }
  logger.info({ vehicleId, milestone, size: body.byteLength }, "mileage report generated");
  return { row, car, created: !existed };
};

// Every company car's readings, and the marks its trips end toward with when their reports last changed.
const readings = () =>
  prisma.$queryRaw<{ vehicleId: string; first: number; highest: number }[]>`
    SELECT t."vehicleId", min(r."startMileage")::int AS "first", max(r."endMileage")::int AS "highest"
    FROM "TripReport" r
    JOIN "Trip" t ON t."id" = r."tripId"
    JOIN "Vehicle" v ON v."id" = t."vehicleId"
    WHERE v."isExternal" = false AND t."status" <> 'CANCELLED'
    GROUP BY t."vehicleId"`;

const stretches = () =>
  prisma.$queryRaw<{ vehicleId: string; mark: number; changedAt: Date }[]>`
    SELECT t."vehicleId",
      (greatest(1, ceil(r."endMileage"::numeric / ${MILEAGE_STEP}))::int * ${MILEAGE_STEP})::int AS "mark",
      max(greatest(r."updatedAt", t."updatedAt")) AS "changedAt"
    FROM "TripReport" r
    JOIN "Trip" t ON t."id" = r."tripId"
    JOIN "Vehicle" v ON v."id" = t."vehicleId"
    WHERE v."isExternal" = false AND t."status" <> 'CANCELLED'
    GROUP BY 1, 2`;

// What the job does: a report for every mark a company car has passed with trips in its stretch, and a new workbook
// for every reported stretch something changed in since. A stretch with no trips (an odometer typo far ahead, say)
// gets no report. Returns how many it wrote and how many of those were new.
export const generateDueMileageReports = async (now = new Date()) => {
  const [cars, marks, reported] = await Promise.all([
    readings(),
    stretches(),
    prisma.mileageReport.findMany({
      select: { vehicleId: true, milestone: true, updatedAt: true },
    }),
  ]);
  const byCar = new Map(cars.map((car) => [car.vehicleId, car]));
  const done = new Map(
    reported.map((row) => [`${row.vehicleId}.${String(row.milestone)}`, row.updatedAt]),
  );
  let written = 0;
  let created = 0;
  for (const { vehicleId, mark, changedAt } of marks) {
    const car = byCar.get(vehicleId);
    if (!car || !passed(mark, car.first, car.highest)) continue;
    const generatedAt = done.get(`${vehicleId}.${String(mark)}`);
    if (generatedAt && changedAt <= generatedAt) continue;
    const result = await generateMileageReport(vehicleId, mark, car.first, now);
    written += 1;
    if (!result.created) continue;
    created += 1;
    await notifyCarMilestone({
      vehicleId,
      car: carName(result.car),
      plate: result.car.plateNumber,
      milestone: mark,
      fromMileage: result.row.fromMileage,
      trips: result.row.trips,
      revenue: result.row.revenue.toFixed(2),
      costs: result.row.costs.toFixed(2),
    });
  }
  return { written, created };
};

// --- The scheduled job ---

export const MILEAGE_REPORTS_JOB = "mileage-reports";
export const MILEAGE_REPORTS_EVERY = 5 * 60_000;

// Marked by the trips module on every trip event, a report sent or corrected among them (trips/application/events.ts).
// Named here, not imported: trips already imports this module.
const TRIPS_SIGNAL = "trips";

export const runMileageReports = (now = new Date()) =>
  runGated(
    { job: MILEAGE_REPORTS_JOB, signal: TRIPS_SIGNAL },
    async () => {
      await generateDueMileageReports(now);
      // Only a change gives it work.
      return null;
    },
    now,
  );
