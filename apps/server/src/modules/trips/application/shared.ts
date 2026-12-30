import type { z } from "zod";
import {
  extrasOf,
  type CustomerTrip,
  type FleetTrip,
  type SiteTrip,
  type Trip,
  type TripConflict,
  type TripExtras,
  type TripStatus,
} from "@terhal/contracts";
import { Prisma } from "../../../../generated/prisma/client";
import type { prisma } from "../../../platform/db/prisma";
import { violatedCheck, violatedUniqueIndex } from "../../../platform/db/errors";
import { AppError } from "../../../platform/errors/app-error";

export type Client = typeof prisma | Prisma.TransactionClient;

// --- Errors ---

export const tripNotFound = () =>
  new AppError({ code: "NOT_FOUND", status: 404, detail: "There's no trip with this id." });

export const statusConflict = (status: TripStatus, detail = "The trip can't do that now.") =>
  new AppError({
    code: "TRIP_STATUS_CONFLICT",
    status: 409,
    detail: `${detail} It's ${status.toLowerCase().replace("_", " ")}.`,
    extensions: { tripStatus: status },
  });

export const loadDoesNotFit = (cause?: unknown) =>
  new AppError({
    code: "LOAD_DOES_NOT_FIT",
    status: 422,
    detail: "The passengers or the luggage don't fit this car body.",
    cause,
  });

// Turns the database's verdict on a trip write into the error clients get, or rethrows it. The rules live in the trips
// migration; the application checks most of them first, so these are the races and the last line of defence.
export const tripWriteError = (error: unknown): never => {
  const index = violatedUniqueIndex(error);
  if (index === "Trip_one_in_progress_per_driver" || index === "Trip_one_in_progress_per_vehicle") {
    const field = index.endsWith("driver") ? "driver" : "vehicle";
    throw new AppError({
      code: "ASSIGNEE_BUSY",
      status: 409,
      detail: `The ${field} is already on a trip in progress.`,
      extensions: { field },
      cause: error,
    });
  }
  const check = violatedCheck(error);
  if (check === "Trip_fits_car") throw loadDoesNotFit(error);
  if (check === "Trip_priced_before_confirmed") {
    throw new AppError({
      code: "PRICE_NOT_ACCEPTED",
      status: 409,
      detail: "The booker hasn't accepted a price for this trip yet.",
      cause: error,
    });
  }
  if (check === "Trip_assignment_matches_office") {
    throw new AppError({
      code: "ASSIGNMENT_OFFICE_MISMATCH",
      status: 422,
      detail: "A trip handed to an office can only have that office's driver and vehicle.",
      cause: error,
    });
  }
  throw error;
};

// --- Paging ---

export const pageArgs = (limit: number, cursor: string | undefined) => ({
  take: limit + 1,
  ...(cursor && { cursor: { id: cursor }, skip: 1 }),
});

export const toPage = <Row extends { id: string }, Item>(
  rows: Row[],
  limit: number,
  toItem: (row: Row) => Item,
) => ({
  data: rows.slice(0, limit).map(toItem),
  nextCursor: rows.length > limit ? (rows[limit - 1]?.id ?? null) : null,
});

// --- Responses: Prisma models never leave the server ---

const money = (value: Prisma.Decimal | null) => value?.toFixed(2) ?? null;

// --- Extras (docs/decisions.md, Extras) ---

// What a trip's extras are worked out from: its booked pickup points and rates, and the driver's report.
export const extrasSelect = {
  extraStops: true,
  extraStopRate: true,
  waitingHourRate: true,
  report: { select: { extraStops: true, waitingMinutes: true } },
} as const satisfies Prisma.TripSelect;

type ExtrasRow = Prisma.TripGetPayload<{ select: typeof extrasSelect }>;

// The extras as charged: the driver's count of pickup points once reported (unless left out), otherwise the booked one,
// and the reported waiting, at the rates copied at booking.
export const toExtras = (row: ExtrasRow): TripExtras => {
  const stops = row.report?.extraStops ?? row.extraStops;
  const waitingMinutes = row.report?.waitingMinutes ?? 0;
  const rates = {
    extraStopRate: row.extraStopRate.toFixed(2),
    waitingHourRate: row.waitingHourRate.toFixed(2),
  };
  return { stops, waitingMinutes, ...rates, ...extrasOf({ stops, waitingMinutes, ...rates }) };
};

// Keeps the trip's extrasPrice, which totals and analytics add to its price, in step with its extras. Call it after
// writing anything they're worked out from, in the same transaction.
export const refreshExtras = async (tx: Prisma.TransactionClient, tripId: string) => {
  const row = await tx.trip.findUniqueOrThrow({
    where: { id: tripId },
    select: { ...extrasSelect, extrasPrice: true },
  });
  const { total } = toExtras(row);
  if (row.extrasPrice.toFixed(2) !== total) {
    await tx.trip.update({ where: { id: tripId }, data: { extrasPrice: total } });
  }
};

const person = { select: { id: true, firstName: true, lastName: true, phone: true, email: true } };

export const tripSelect = {
  id: true,
  code: true,
  status: true,
  source: true,
  priceState: true,
  totalPrice: true,
  clientName: true,
  clientPhone: true,
  clientSecondPhone: true,
  classId: true,
  classSnapshot: true,
  car: true,
  passengers: true,
  largeLuggage: true,
  mediumLuggage: true,
  smallLuggage: true,
  pickupDate: true,
  pickupId: true,
  pickupSnapshot: true,
  pickupSnapshotAr: true,
  pickupLatitude: true,
  pickupLongitude: true,
  dropoffId: true,
  dropoffSnapshot: true,
  dropoffSnapshotAr: true,
  dropoffLatitude: true,
  dropoffLongitude: true,
  notes: true,
  previousTripId: true,
  subsequentTrip: { select: { id: true } },
  paymentMethod: true,
  paidAt: true,
  autoRun: true,
  durationMinutes: true,
  ...extrasSelect,
  customerId: true,
  guestSessionId: true,
  staffId: true,
  driverId: true,
  vehicleId: true,
  officeId: true,
  customer: person,
  guestSession: { select: { ...person.select, verifyBy: true } },
  staff: person,
  driver: {
    select: { id: true, firstName: true, lastName: true, phone: true, secondPhone: true },
  },
  vehicle: {
    select: { id: true, make: true, model: true, color: true, plateNumber: true, body: true },
  },
  office: { select: { id: true, name: true, phone: true } },
  brand: { select: { id: true, nameEn: true, nameAr: true } },
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.TripSelect;

export type TripRow = Prisma.TripGetPayload<{ select: typeof tripSelect }>;

const classOf = (row: TripRow) => {
  const snapshot = row.classSnapshot as { nameEn?: string; nameAr?: string } | null;
  return { id: row.classId, nameEn: snapshot?.nameEn ?? "", nameAr: snapshot?.nameAr ?? "" };
};

const commonFields = (row: TripRow) => ({
  id: row.id,
  code: row.code,
  status: row.status,
  priceState: row.priceState,
  totalPrice: money(row.totalPrice),
  extraStops: row.extraStops,
  extras: toExtras(row),
  clientName: row.clientName,
  clientPhone: row.clientPhone,
  clientSecondPhone: row.clientSecondPhone,
  class: classOf(row),
  car: row.car,
  passengers: row.passengers,
  largeLuggage: row.largeLuggage,
  mediumLuggage: row.mediumLuggage,
  smallLuggage: row.smallLuggage,
  pickupDate: row.pickupDate.toISOString(),
  pickup: {
    id: row.pickupId,
    nameEn: row.pickupSnapshot,
    nameAr: row.pickupSnapshotAr,
    latitude: row.pickupLatitude.toNumber(),
    longitude: row.pickupLongitude.toNumber(),
  },
  dropoff: {
    id: row.dropoffId,
    nameEn: row.dropoffSnapshot,
    nameAr: row.dropoffSnapshotAr,
    latitude: row.dropoffLatitude.toNumber(),
    longitude: row.dropoffLongitude.toNumber(),
  },
  notes: row.notes,
  previousTripId: row.previousTripId,
  returnTripId: row.subsequentTrip?.id ?? null,
  createdAt: row.createdAt.toISOString(),
});

const bookerOf = (row: TripRow): Trip["booker"] => {
  const [type, who] = row.customer
    ? (["CUSTOMER", row.customer] as const)
    : row.guestSession
      ? (["GUEST", row.guestSession] as const)
      : (["STAFF", row.staff] as const);
  return {
    type,
    id: who?.id ?? "",
    name: who ? `${who.firstName} ${who.lastName}` : "",
    phone: who?.phone ?? null,
    email: who?.email ?? "",
  };
};

export const toTrip = (row: TripRow): Trip => ({
  ...commonFields(row),
  source: row.source,
  booker: bookerOf(row),
  driver: row.driver,
  vehicle: row.vehicle,
  office: row.office,
  brand: row.brand,
  paymentMethod: row.paymentMethod,
  paidAt: row.paidAt?.toISOString() ?? null,
  autoRun: row.autoRun,
  durationMinutes: row.durationMinutes,
  updatedAt: row.updatedAt.toISOString(),
});

// What the booker sees of the driver and vehicle (A6 a): once the trip is confirmed and assigned. An office trip shows
// its driver and vehicle if they're recorded, and says it's run by a partner.
const SHOWS_ASSIGNMENT: readonly TripStatus[] = [
  "CONFIRMED",
  "IN_PROGRESS",
  "AWAITING_REPORT",
  "COMPLETED",
];

const siteAssignment = (row: TripRow): SiteTrip["assignment"] => {
  if (!SHOWS_ASSIGNMENT.includes(row.status)) return null;
  if (!row.office && !(row.driver && row.vehicle)) return null;
  return {
    driver: row.driver && { firstName: row.driver.firstName, phone: row.driver.phone },
    vehicle: row.vehicle && {
      make: row.vehicle.make,
      model: row.vehicle.model,
      color: row.vehicle.color,
      plateNumber: row.vehicle.plateNumber,
    },
    partner: row.office !== null,
  };
};

export const toSiteTrip = (row: TripRow): SiteTrip => ({
  ...commonFields(row),
  assignment: siteAssignment(row),
});

export const conflictSelect = {
  id: true,
  code: true,
  status: true,
  pickupDate: true,
  driverId: true,
  vehicleId: true,
} as const satisfies Prisma.TripSelect;

export const toConflict = (
  row: Prisma.TripGetPayload<{ select: typeof conflictSelect }>,
): TripConflict => ({ ...row, pickupDate: row.pickupDate.toISOString() });

// --- Trips as the fleet and customer pages list them ---

const officeSummary = { select: { id: true, name: true, archivedAt: true } } as const;

export const fleetTripSelect = {
  id: true,
  code: true,
  status: true,
  pickupDate: true,
  pickupSnapshot: true,
  dropoffSnapshot: true,
  car: true,
  driver: { select: { id: true, firstName: true, lastName: true } },
  vehicle: { select: { id: true, plateNumber: true } },
  office: officeSummary,
} as const satisfies Prisma.TripSelect;

export const toFleetTrip = ({
  pickupSnapshot,
  dropoffSnapshot,
  office,
  ...row
}: Prisma.TripGetPayload<{ select: typeof fleetTripSelect }>): FleetTrip => ({
  ...row,
  pickupDate: row.pickupDate.toISOString(),
  pickup: pickupSnapshot,
  dropoff: dropoffSnapshot,
  office: office && { id: office.id, name: office.name, archived: office.archivedAt !== null },
});

export const customerTripSelect = {
  id: true,
  code: true,
  status: true,
  source: true,
  pickupDate: true,
  pickupSnapshot: true,
  dropoffSnapshot: true,
  car: true,
  passengers: true,
  totalPrice: true,
  extrasPrice: true,
  priceState: true,
  createdAt: true,
} as const satisfies Prisma.TripSelect;

export const toCustomerTrip = (
  row: Prisma.TripGetPayload<{ select: typeof customerTripSelect }>,
): z.infer<typeof CustomerTrip> => ({
  id: row.id,
  code: row.code,
  status: row.status,
  source: row.source,
  pickupDate: row.pickupDate.toISOString(),
  pickup: row.pickupSnapshot,
  dropoff: row.dropoffSnapshot,
  car: row.car,
  passengers: row.passengers,
  totalPrice: money(row.totalPrice),
  extrasPrice: row.extrasPrice.toFixed(2),
  priceState: row.priceState,
  createdAt: row.createdAt.toISOString(),
});

// Locks the trip's row for the rest of the transaction, so two changes to it run one after the other. False when there's
// no such trip.
export const lockTrip = async (tx: Prisma.TransactionClient, id: string) => {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Trip" WHERE "id" = ${id} FOR UPDATE`;
  return rows.length > 0;
};

// Locks these trips and every other trip of their runs, in id order, and returns the ids locked. A change to one trip can
// reach the rest of its booking or its run, so everything that may is locked first and in one order: two changes then
// wait for each other instead of deadlocking.
export const lockTrips = async (tx: Prisma.TransactionClient, ids: readonly string[]) => {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Trip"
    WHERE "id" IN (${Prisma.join([...ids])})
      OR "runId" IN (SELECT "runId" FROM "Trip" WHERE "id" IN (${Prisma.join([...ids])}))
    ORDER BY "id" FOR UPDATE`;
  return new Set(rows.map(({ id }) => id));
};

// A JSON-safe copy of a trip field for an event's data: the price as a string with two places, coordinates as numbers,
// dates as ISO strings.
export const jsonValue = (value: unknown, field?: string): Prisma.InputJsonValue | null => {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  const decimal = Prisma.Decimal.isDecimal(value) || field === "totalPrice";
  if (decimal) {
    const number = new Prisma.Decimal(value as string);
    return field === "totalPrice" ? number.toFixed(2) : number.toNumber();
  }
  // Trip fields are otherwise strings, numbers, booleans, enums or JSON.
  return value;
};
