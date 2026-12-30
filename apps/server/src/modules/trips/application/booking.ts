import { randomInt } from "node:crypto";
import {
  PENDING_TRIP_LIMIT,
  earliestReturn,
  extrasOf,
  fitsCar,
  tripEventActions,
  type BookTrip,
  type CarBody,
  type TripPin,
  type ResolvedLocation,
  type StaffBookTrip,
  type TripPriceState,
} from "@terhal/contracts";
import type { Prisma } from "../../../../generated/prisma/client";
import { hashToken } from "../../../platform/crypto/tokens";
import { violatedUniqueIndex } from "../../../platform/db/errors";
import { prisma } from "../../../platform/db/prisma";
import { AppError } from "../../../platform/errors/app-error";
import { validationFailed } from "../../../platform/errors/validation";
import type { Booker } from "../../../platform/http/authenticate";
import { guestKey, sameGuest, type GuestIdentity } from "../../../platform/http/guest-identity";
import { brandForBooking } from "../../brands/index";
import { withBoundary } from "../../location/index";
import { extraRates, pricesFor, resolveRoute } from "../../pricing/index";
import {
  CODE_LENGTH,
  CODE_ALPHABET,
  codeFrom,
  onlinePickupProblem,
  staffPickupProblem,
  type PickupProblem,
} from "../domain/rules";
import { recordTripEvent, type TripActor } from "./events";
import { loadDoesNotFit, tripSelect, tripWriteError, type TripRow } from "./shared";

// Booking (docs/domains.md, B and R): on the site by a customer or a verified guest, and in the dashboard by staff.

type Leg = "outbound" | "return";

interface Load {
  passengers: number;
  largeLuggage: number;
  mediumLuggage: number;
  smallLuggage: number;
}

// One trip to create: where, when, and what it costs.
interface LegPlan {
  leg: Leg;
  pickupDate: Date;
  pickupPin: TripPin;
  dropoffPin: TripPin;
  pickup: ResolvedLocation;
  dropoff: ResolvedLocation;
  totalPrice: string | null;
  priceState: TripPriceState;
  // Pickup points beyond the first, booked by staff (docs/decisions.md, Extras).
  extraStops?: number;
}

// Who booked it, as the trip's columns.
type BookerColumns = { customerId: string } | { guestSessionId: string } | { staffId: string };

interface Booking {
  source: "CUSTOMER" | "STAFF";
  booker: BookerColumns;
  actor: TripActor;
  idempotencyKey: string;
  requestHash: string;
  classId: string;
  car: CarBody;
  load: Load;
  clientName: string;
  clientPhone: string;
  clientSecondPhone: string | null;
  notes: string | undefined;
  // Every leg is sent under it; null is Terhal, as on the site.
  brandId: string | null;
  // Every leg gets the same; left out, the columns' defaults (on, no duration). Staff bookings only.
  autoRun?: { autoRun?: boolean; durationMinutes: number | null };
  legs: LegPlan[];
}

type ReturnProblem = "BEFORE_OUTBOUND" | "BEFORE_ARRIVAL";

const pickupTimeInvalid = (reason: PickupProblem | ReturnProblem, leg: Leg) => {
  const details: Record<PickupProblem | ReturnProblem, string> = {
    TOO_SOON: "A pickup must be at least 2 hours from now.",
    TOO_FAR: "A pickup can be at most 90 days from now.",
    OFF_GRID: "A pickup must be on a quarter hour (:00, :15, :30 or :45).",
    IN_PAST: "This pickup time has passed. Mark the booking as backdated to record it.",
    BEFORE_OUTBOUND: "The return must pick up after the outbound trip.",
    BEFORE_ARRIVAL: "The return can't pick up before the outbound trip could have arrived.",
  };
  return new AppError({
    code: "PICKUP_TIME_INVALID",
    status: 422,
    detail: details[reason],
    extensions: { reason, leg },
  });
};

const priceChanged = (price: string | null, leg: Leg) =>
  new AppError({
    code: "PRICE_CHANGED",
    status: 409,
    detail:
      price === null
        ? "This trip has no price any more: it can be booked on request."
        : `The price is now ${price} EGP.`,
    extensions: { price, leg },
  });

const priceRequired = (leg: Leg) =>
  new AppError({
    code: "PRICE_REQUIRED",
    status: 422,
    detail: "This route has no price. Set one, or book the trip for a customer.",
    extensions: { leg },
  });

// The class must be active: archived classes leave booking (C3).
const assertClassActive = async (classId: string) => {
  const tripClass = await prisma.tripClass.findFirst({
    where: { id: classId, archivedAt: null },
    select: { id: true, nameEn: true, nameAr: true },
  });
  if (!tripClass) {
    throw validationFailed([
      {
        in: "json",
        path: "classId",
        code: "custom",
        message: "There's no active trip class with this id.",
      },
    ]);
  }
  return tripClass;
};

// Both ends of each leg resolved to covered, different places (B3, P3), the return defaulting to the outbound reversed
// (R2 a).
const routes = async (
  input: { pickup: TripPin; dropoff: TripPin; return?: { pickup?: TripPin; dropoff?: TripPin } },
  hasReturn: boolean,
) => {
  const outbound = await resolveRoute(input.pickup, input.dropoff);
  const back = hasReturn
    ? {
        pickupPin: input.return?.pickup ?? input.dropoff,
        dropoffPin: input.return?.dropoff ?? input.pickup,
      }
    : null;
  return {
    outbound,
    back: back && { ...back, ...(await resolveRoute(back.pickupPin, back.dropoffPin, "return")) },
  };
};

// Each leg's price on the price list now, the return's from the round trip when it comes back the same way.
const currentPrices = (
  classId: string,
  car: CarBody,
  { outbound, back }: Awaited<ReturnType<typeof routes>>,
) =>
  pricesFor({
    outbound: { pickupId: outbound.pickup.id, dropoffId: outbound.dropoff.id },
    back: back && { pickupId: back.pickup.id, dropoffId: back.dropoff.id },
    classId,
    car,
  });

// --- Writing ---

const newCode = async (tx: Prisma.TransactionClient) => {
  for (;;) {
    const code = codeFrom(
      Array.from({ length: CODE_LENGTH }, () => randomInt(CODE_ALPHABET.length)),
    );
    if (!(await tx.trip.findUnique({ where: { code }, select: { id: true } }))) return code;
  }
};

const coordinate = (value: number) => value.toFixed(6);

const loadOf = ({ passengers, largeLuggage, mediumLuggage, smallLuggage }: Load): Load => ({
  passengers,
  largeLuggage,
  mediumLuggage,
  smallLuggage,
});

// Who the cap on pending trips counts (B5): a customer, or a guest across every session that confirmed the same contact
// (B11 b).
type Capped = { customerId: string } | { guest: GuestIdentity };

const pendingCount = (tx: Prisma.TransactionClient, capped: Capped) =>
  tx.trip.count({
    where: {
      status: "PENDING",
      ...("customerId" in capped
        ? { customerId: capped.customerId }
        : { guestSession: sameGuest(capped.guest) }),
    },
  });

const lockKey = (capped: Capped) =>
  "customerId" in capped ? `customer:${capped.customerId}` : guestKey(capped.guest);

// Serializes bookings by the same booker for the rest of the transaction, so two at once can't both pass the cap. A
// transaction-level advisory lock, which works through the pooler (transaction mode).
const lockBooker = async (tx: Prisma.TransactionClient, key: string) => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`booker:${key}`}, 0))`;
};

interface Booked {
  tripId: string;
  returnTripId: string | null;
}

// The booking already made with this Idempotency-Key, or null. The same key with other details isn't a retry: the
// booker changed something after a booking whose answer they never got, so they're told about that one instead of being
// shown it as if it were the new one. Compared with the request as it was sent, not with the trip, which staff may have
// edited since.
const findBooking = async (
  { idempotencyKey, requestHash }: Pick<Booking, "idempotencyKey" | "requestHash">,
  client: Prisma.TransactionClient = prisma,
): Promise<Booked | null> => {
  const trip = await client.trip.findUnique({
    where: { idempotencyKey },
    select: { id: true, requestHash: true, subsequentTrip: { select: { id: true } } },
  });
  if (!trip) return null;
  if (trip.requestHash && trip.requestHash !== requestHash) {
    throw new AppError({
      code: "ALREADY_BOOKED",
      status: 409,
      detail: "This booking was already made, with other details. Check that trip first.",
      extensions: { tripId: trip.id },
    });
  }
  return { tripId: trip.id, returnTripId: trip.subsequentTrip?.id ?? null };
};

// Creates every leg in one transaction: the return linked to the outbound (R1 a), each with its own code and a
// "created" event. The cap is checked under the booker's lock when one is given.
const create = async (
  booking: Booking,
  capped?: Capped,
): Promise<Booked & { replayed: boolean }> => {
  const tripClass = await assertClassActive(booking.classId);
  // Each leg keeps the extras' rates of the day it's booked.
  const rates = await extraRates();
  const write = () =>
    prisma.$transaction(async (tx) => {
      if (capped) {
        await lockBooker(tx, lockKey(capped));
        // The same request may have been booked while this one waited: it's that booking, not one more towards the cap.
        const existing = await findBooking(booking, tx);
        if (existing) return { ...existing, replayed: true };
        const pending = await pendingCount(tx, capped);
        if (pending + booking.legs.length > PENDING_TRIP_LIMIT) {
          throw new AppError({
            code: "PENDING_TRIP_LIMIT",
            status: 409,
            detail: `You can have at most ${String(PENDING_TRIP_LIMIT)} trips waiting for confirmation.`,
            extensions: { limit: PENDING_TRIP_LIMIT, pending },
          });
        }
      }

      const ids: string[] = [];
      for (const plan of booking.legs) {
        const trip = await tx.trip.create({
          data: {
            code: await newCode(tx),
            source: booking.source,
            ...booking.booker,
            classId: tripClass.id,
            classSnapshot: { nameEn: tripClass.nameEn, nameAr: tripClass.nameAr },
            clientName: booking.clientName,
            clientPhone: booking.clientPhone,
            clientSecondPhone: booking.clientSecondPhone,
            pickupDate: plan.pickupDate,
            car: booking.car,
            ...booking.load,
            totalPrice: plan.totalPrice,
            priceState: plan.priceState,
            extraStops: plan.extraStops ?? 0,
            extraStopRate: rates.extraStop,
            waitingHourRate: rates.waitingHour,
            extrasPrice: extrasOf({
              stops: plan.extraStops ?? 0,
              waitingMinutes: 0,
              extraStopRate: rates.extraStop,
              waitingHourRate: rates.waitingHour,
            }).total,
            notes: booking.notes ?? null,
            brandId: booking.brandId,
            ...booking.autoRun,
            idempotencyKey: plan.leg === "outbound" ? booking.idempotencyKey : null,
            requestHash: plan.leg === "outbound" ? booking.requestHash : null,
            pickupId: plan.pickup.id,
            pickupSnapshot: plan.pickup.nameEn,
            pickupSnapshotAr: plan.pickup.nameAr,
            pickupLatitude: coordinate(plan.pickupPin.latitude),
            pickupLongitude: coordinate(plan.pickupPin.longitude),
            dropoffId: plan.dropoff.id,
            dropoffSnapshot: plan.dropoff.nameEn,
            dropoffSnapshotAr: plan.dropoff.nameAr,
            dropoffLatitude: coordinate(plan.dropoffPin.latitude),
            dropoffLongitude: coordinate(plan.dropoffPin.longitude),
            previousTripId: plan.leg === "return" ? (ids[0] ?? null) : null,
          },
          select: { id: true },
        });
        ids.push(trip.id);
        await recordTripEvent(tx, {
          tripId: trip.id,
          actor: booking.actor,
          action: tripEventActions.CREATED,
          data: {
            to: "PENDING",
            source: booking.source,
            priceState: plan.priceState,
            totalPrice: plan.totalPrice,
            ...(plan.leg === "return" && { previousTripId: ids[0] ?? null }),
          },
        });
      }
      return { tripId: ids[0] ?? "", returnTripId: ids[1] ?? null, replayed: false };
    });

  try {
    return await write();
  } catch (error) {
    // A retry of the same booking that got here at the same moment: hand back the one that won.
    if (violatedUniqueIndex(error) === "Trip_idempotencyKey_key") {
      const existing = await findBooking(booking);
      if (existing) return { ...existing, replayed: true };
    }
    return tripWriteError(error);
  }
};

export const readBooking = async ({
  tripId,
  returnTripId,
}: {
  tripId: string;
  returnTripId: string | null;
}): Promise<{ trip: TripRow; returnTrip: TripRow | null }> => {
  const rows = await prisma.trip.findMany({
    where: { id: { in: returnTripId ? [tripId, returnTripId] : [tripId] } },
    select: tripSelect,
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const trip = byId.get(tripId);
  if (!trip) throw new Error(`Booked trip ${tripId} is missing.`);
  return { trip, returnTrip: returnTripId ? (byId.get(returnTripId) ?? null) : null };
};

// The key the trip stores: the client's Idempotency-Key, hashed with who sent it, so two bookers' keys never collide.
const idempotencyHash = (scope: string, key: string) => hashToken(`${scope}:${key}`);

// The passenger's other number: the one given, or the booker's own when the passenger is reached on the booker's phone.
// Someone else riding doesn't get it, and neither does a second number that's the first one again.
const secondPhoneOf = (
  { clientPhone, clientSecondPhone }: Pick<BookTrip, "clientPhone" | "clientSecondPhone">,
  booker: { phone: string; secondPhone?: string | null } | null,
) => {
  const first = clientPhone ?? booker?.phone;
  const second =
    clientSecondPhone === undefined && first === booker?.phone
      ? booker?.secondPhone
      : clientSecondPhone;
  return second && second !== first ? second : null;
};

// What was asked for. The contract parses every request into the same field order, so equal requests hash the same.
const requestHashOf = (input: BookTrip | StaffBookTrip) => hashToken(JSON.stringify(input));

// --- On the site ---

// Whole governorates named by a customer (docs/decisions.md, "Customers can book a whole governorate"): the price is the
// governorate's, so the exact address has to be there for staff to read before they confirm, in case it's in a dearer
// area.
const assertAddressGiven = (input: BookTrip) => {
  const pins = [input.pickup, input.dropoff, input.return?.pickup, input.return?.dropoff];
  if (pins.some((pin) => pin?.locationId) && !input.notes) {
    throw validationFailed([
      {
        in: "json",
        path: "notes",
        code: "custom",
        message: "Give the exact address in the notes when booking a whole governorate.",
      },
    ]);
  }
};

// Where each pin is really stored: a whole governorate at its own pin, never at coordinates the client sent with its
// name, which could say anything.
const ownPins = async (pins: readonly TripPin[]): Promise<(pin: TripPin) => TripPin> => {
  const named = pins.flatMap((pin) => pin.locationId ?? []);
  const governorates = await withBoundary([...new Set(named)]);
  return (pin) => {
    if (!pin.locationId) return pin;
    const governorate = governorates.get(pin.locationId);
    // The Location_flexible check: a flexible governorate always has its outline.
    if (!governorate) throw new Error(`Flexible governorate ${pin.locationId} has no outline.`);
    return { ...governorate, locationId: pin.locationId };
  };
};

// A customer or a verified guest booking (B1-B9, R1-R2, Q3, Q4). A repeat of the same Idempotency-Key by the same booker
// returns the first booking (`replayed`), and is refused when the details changed.
export const bookOnline = async (
  input: BookTrip,
  booker: Booker,
  key: string,
  now = new Date(),
) => {
  const who =
    "customerId" in booker
      ? await prisma.customer.findUniqueOrThrow({
          where: { id: booker.customerId },
          select: { id: true, firstName: true, lastName: true, phone: true, secondPhone: true },
        })
      : await prisma.guestSession.findUniqueOrThrow({
          where: { id: booker.guestSessionId },
          select: { id: true, firstName: true, lastName: true, phone: true },
        });
  const idempotencyKey = idempotencyHash(
    "customerId" in booker ? `customer:${who.id}` : `guest:${who.id}`,
    key,
  );
  const requestHash = requestHashOf(input);
  const replay = await findBooking({ idempotencyKey, requestHash });
  if (replay) return { ...(await readBooking(replay)), replayed: true };

  assertAddressGiven(input);
  const pickupDate = new Date(input.pickupDate);
  const outboundProblem = onlinePickupProblem(pickupDate, now);
  if (outboundProblem) throw pickupTimeInvalid(outboundProblem, "outbound");
  const returnDate = input.return ? new Date(input.return.pickupDate) : null;
  if (returnDate) {
    const problem = onlinePickupProblem(returnDate, now);
    if (problem) throw pickupTimeInvalid(problem, "return");
    if (returnDate <= pickupDate) throw pickupTimeInvalid("BEFORE_OUTBOUND", "return");
  }

  if (!fitsCar(input.car, input)) throw loadDoesNotFit();
  await assertClassActive(input.classId);
  const route = await routes(input, input.return !== undefined);
  const { outbound, back } = route;
  const ownPin = await ownPins([
    input.pickup,
    input.dropoff,
    ...(back ? [back.pickupPin, back.dropoffPin] : []),
  ]);
  if (
    returnDate &&
    returnDate < earliestReturn(pickupDate, ownPin(input.pickup), ownPin(input.dropoff))
  ) {
    throw pickupTimeInvalid("BEFORE_ARRIVAL", "return");
  }

  // Q4 a: the price is recomputed and must be the one the booker saw; an option without one is booked on request.
  const legs: LegPlan[] = [];
  const current = await currentPrices(input.classId, input.car, route);
  const outboundPrice = current.outbound;
  if (outboundPrice !== (input.expectedPrice ?? null))
    throw priceChanged(outboundPrice, "outbound");
  legs.push({
    leg: "outbound",
    pickupDate,
    pickupPin: input.pickup,
    dropoffPin: input.dropoff,
    ...outbound,
    totalPrice: outboundPrice,
    priceState: outboundPrice === null ? "REQUESTED" : "QUOTED",
  });
  if (back && returnDate) {
    const returnPrice = current.return;
    if (returnPrice !== (input.return?.expectedPrice ?? null))
      throw priceChanged(returnPrice, "return");
    legs.push({
      leg: "return",
      pickupDate: returnDate,
      ...back,
      totalPrice: returnPrice,
      priceState: returnPrice === null ? "REQUESTED" : "QUOTED",
    });
  }

  const booked = await create(
    {
      source: "CUSTOMER",
      // Only the id: a guest booker also carries who they are, which isn't a trip column.
      booker: "customerId" in booker ? booker : { guestSessionId: booker.guestSessionId },
      actor: "customerId" in booker ? booker : { guestSessionId: booker.guestSessionId },
      idempotencyKey,
      requestHash,
      classId: input.classId,
      car: input.car,
      load: loadOf(input),
      clientName: input.clientName ?? `${who.firstName} ${who.lastName}`,
      clientPhone: input.clientPhone ?? who.phone,
      clientSecondPhone: secondPhoneOf(input, who),
      notes: input.notes,
      brandId: null,
      legs: legs.map((leg) => ({
        ...leg,
        pickupPin: ownPin(leg.pickupPin),
        dropoffPin: ownPin(leg.dropoffPin),
      })),
    },
    "customerId" in booker ? booker : { guest: booker.identity },
  );
  return { ...(await readBooking(booked)), replayed: booked.replayed };
};

// --- In the dashboard ---

const customerNotAvailable = () =>
  new AppError({
    code: "CUSTOMER_NOT_AVAILABLE",
    status: 422,
    detail: "There's no active customer with this id.",
  });

// Staff booking (B6 a): for an existing customer, who is then the booker (source STAFF, the staff member the event's
// actor), or on their own. Staff choose the price or take the price list's; only a customer's trip can wait for one
// (Q3 follow-ups). Any future time, and the past when backdated.
export const bookByStaff = async (
  input: StaffBookTrip,
  staffId: string,
  key: string,
  now = new Date(),
) => {
  const idempotencyKey = idempotencyHash(`staff:${staffId}`, key);
  const requestHash = requestHashOf(input);
  const replay = await findBooking({ idempotencyKey, requestHash });
  if (replay) return { ...(await readBooking(replay)), replayed: true };

  const customer = input.customerId
    ? await prisma.customer.findFirst({
        where: { id: input.customerId, status: "ACTIVE" },
        select: { id: true, firstName: true, lastName: true, phone: true, secondPhone: true },
      })
    : null;
  if (input.customerId && !customer) throw customerNotAvailable();

  const clientName = input.clientName ?? (customer && `${customer.firstName} ${customer.lastName}`);
  const clientPhone = input.clientPhone ?? customer?.phone;
  if (!clientName || !clientPhone) {
    throw validationFailed(
      [
        !clientName && { path: "clientName", message: "Passenger name is required." },
        !clientPhone && { path: "clientPhone", message: "Passenger phone is required." },
      ]
        .filter((issue) => issue !== false)
        .map((issue) => ({ in: "json" as const, code: "custom", ...issue })),
    );
  }

  const pickupDate = new Date(input.pickupDate);
  const outboundProblem = staffPickupProblem(pickupDate, now, input.backdated);
  if (outboundProblem) throw pickupTimeInvalid(outboundProblem, "outbound");
  const returnDate = input.return ? new Date(input.return.pickupDate) : null;
  if (returnDate) {
    const problem = staffPickupProblem(returnDate, now, input.backdated);
    if (problem) throw pickupTimeInvalid(problem, "return");
    if (returnDate <= pickupDate) throw pickupTimeInvalid("BEFORE_OUTBOUND", "return");
  }

  if (!fitsCar(input.car, input)) throw loadDoesNotFit();
  await assertClassActive(input.classId);
  const brand = await brandForBooking(input.brandId);
  const route = await routes(input, input.return !== undefined);
  const { outbound, back } = route;

  // A price staff give wins; otherwise the price list's, the return's from the round trip when it applies.
  const listed = await currentPrices(input.classId, input.car, route);
  const priceOf = (given: string | undefined, leg: Leg) => {
    const price = given ?? listed[leg];
    if (price === null && !customer) throw priceRequired(leg);
    return { totalPrice: price, priceState: price === null ? "REQUESTED" : "QUOTED" } as const;
  };

  const legs: LegPlan[] = [
    {
      leg: "outbound",
      pickupDate,
      pickupPin: input.pickup,
      dropoffPin: input.dropoff,
      ...outbound,
      ...priceOf(input.totalPrice, "outbound"),
      extraStops: input.extraStops,
    },
  ];
  if (back && returnDate) {
    legs.push({
      leg: "return",
      pickupDate: returnDate,
      ...back,
      ...priceOf(input.return?.totalPrice, "return"),
      extraStops: input.return?.extraStops,
    });
  }

  const booked = await create({
    source: "STAFF",
    booker: customer ? { customerId: customer.id } : { staffId },
    actor: { staffId },
    idempotencyKey,
    requestHash,
    classId: input.classId,
    car: input.car,
    load: loadOf(input),
    clientName,
    clientPhone,
    clientSecondPhone: secondPhoneOf(input, customer),
    notes: input.notes,
    brandId: brand?.id ?? null,
    autoRun: { autoRun: input.autoRun, durationMinutes: input.durationMinutes ?? null },
    legs,
  });
  return { ...(await readBooking(booked)), replayed: booked.replayed };
};
