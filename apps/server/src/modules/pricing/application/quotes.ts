import {
  carBodies,
  fitsCar,
  type CarBody,
  type TripPin,
  type Quote,
  type QuoteRequest,
  type ResolvedLocation,
} from "@terhal/contracts";
import { prisma } from "../../../platform/db/prisma";
import { AppError } from "../../../platform/errors/app-error";
import { chainsOf, flexibleGovernorate, resolvePin } from "../../location/index";
import { optionKey, pickPrices, returnLegPrice, walkOrder, type Place } from "../domain/walk";
import { cached } from "../../../platform/cache/cache";
import { LOOKUP_TAG, LOOKUP_TTL } from "../../../platform/cache/tags";

type Leg = "outbound" | "return";

// A resolved location's chain for the walk: the place itself first, then up to its governorate.
const chainOf = (location: ResolvedLocation): Place[] => [
  { id: location.id, locality: location.locality },
  ...[...location.ancestors].reverse().map(({ id, locality }) => ({ id, locality })),
];

// The prices for a route, per class and body (P1 b): every pair of places the ends sit in, most specific first. Rows
// of archived classes and of deleted places never count.
const pricesBetween = async (
  pickup: readonly Place[],
  dropoff: readonly Place[],
  only: { classId?: string; car?: CarBody } = {},
) => {
  const rows = await prisma.pricing.findMany({
    where: {
      fromId: { in: pickup.map((place) => place.id) },
      toId: { in: dropoff.map((place) => place.id) },
      classId: only.classId,
      car: only.car,
      class: { archivedAt: null },
      from: { deletedAt: null },
      to: { deletedAt: null },
    },
    select: {
      fromId: true,
      toId: true,
      classId: true,
      car: true,
      price: true,
      roundTripPrice: true,
    },
  });
  return pickPrices(
    rows.map((row) => ({
      ...row,
      price: row.price.toFixed(2),
      roundTripPrice: row.roundTripPrice?.toFixed(2) ?? null,
    })),
    walkOrder(pickup, dropoff),
  );
};

const ids = (chain: readonly Place[]) => chain.map((place) => place.id);

const outOfCoverage = (end: "pickup" | "dropoff", leg: Leg) =>
  new AppError({
    code: "OUT_OF_COVERAGE",
    status: 422,
    detail: `The ${end === "pickup" ? "pickup" : "drop-off"}${leg === "return" ? " of the return" : ""} isn't in a place we serve.`,
    extensions: { end, leg },
  });

const notFlexible = (end: "pickup" | "dropoff", leg: Leg) =>
  new AppError({
    code: "LOCATION_NOT_FLEXIBLE",
    status: 422,
    detail: `The ${end === "pickup" ? "pickup" : "drop-off"}${leg === "return" ? " of the return" : ""} names a location that can't be booked as a whole: it isn't a live, flexible governorate.`,
    extensions: { end, leg },
  });

// One end: the flexible governorate it names, or its pin's most specific covered place.
const resolveEnd = async (pin: TripPin, end: "pickup" | "dropoff", leg: Leg) => {
  if (pin.locationId) {
    const governorate = await flexibleGovernorate(pin.locationId);
    if (!governorate) throw notFlexible(end, leg);
    return governorate;
  }
  const location = await resolvePin(pin);
  if (!location) throw outOfCoverage(end, leg);
  return location;
};

// Both pins resolved to their most specific covered places (Q1 a), or to the flexible governorates they name. Both must be covered (B3), and they can't resolve
// to the same place (P3: same resolved location id).
// The classes on offer, on every quote: cached, and forgotten whenever a class is written.
const liveClasses = () =>
  cached("trip-classes:live", { ttl: LOOKUP_TTL, tags: [LOOKUP_TAG.tripClasses] }, () =>
    prisma.tripClass.findMany({
      where: { archivedAt: null },
      orderBy: [{ sortOrder: "asc" }, { nameEn: "asc" }, { id: "asc" }],
      select: { id: true, nameEn: true, nameAr: true, descriptionEn: true, descriptionAr: true },
    }),
  );

export const resolveRoute = async (pickup: TripPin, dropoff: TripPin, leg: Leg = "outbound") => {
  const [from, to] = await Promise.all([
    resolveEnd(pickup, "pickup", leg),
    resolveEnd(dropoff, "dropoff", leg),
  ]);
  if (from.id === to.id) {
    throw new AppError({
      code: "QUOTE_SAME_PLACE",
      status: 422,
      detail: "The pickup and the drop-off are in the same place.",
      extensions: { leg, locationId: from.id },
    });
  }
  return { pickup: from, dropoff: to };
};

// Every active class with every car body (Q2 a), marked whether the load fits (B4), priced from the price list or null
// when there's no row (price on request, Q3 b). A return leg is priced from the reverse route (P2 a), its pins
// defaulting to the outbound's reversed.
export const quote = async (request: QuoteRequest): Promise<Quote> => {
  const outbound = await resolveRoute(request.pickup, request.dropoff);
  const back = request.return
    ? await resolveRoute(
        request.return.pickup ?? request.dropoff,
        request.return.dropoff ?? request.pickup,
        "return",
      )
    : null;

  const backChains = back && { pickup: chainOf(back.pickup), dropoff: chainOf(back.dropoff) };
  const [classes, prices, returnPrices] = await Promise.all([
    liveClasses(),
    pricesBetween(chainOf(outbound.pickup), chainOf(outbound.dropoff)),
    backChains ? pricesBetween(backChains.pickup, backChains.dropoff) : null,
  ]);

  return {
    ...outbound,
    return: back,
    options: classes.flatMap((tripClass) =>
      carBodies.map((car) => {
        const key = optionKey(tripClass.id, car);
        const there = prices.get(key);
        const returnLeg = backChains
          ? returnLegPrice(
              there,
              { pickup: ids(backChains.pickup), dropoff: ids(backChains.dropoff) },
              returnPrices?.get(key),
            )
          : { price: null, roundTripPrice: null };
        return {
          class: tripClass,
          car,
          fits: fitsCar(car, request),
          price: there?.price ?? null,
          returnPrice: returnLeg.price,
          roundTripPrice: returnLeg.roundTripPrice,
        };
      }),
    ),
  };
};

interface Route {
  pickupId: string;
  dropoffId: string;
}

// The current price of each leg of one option between resolved places, for booking to compare with the prices the
// customer saw (Q4: expectedPrice, PRICE_CHANGED): the return by the same rule as the quote's. Null when there's no
// price, the class is archived or a place is unknown.
export const pricesFor = async ({
  outbound,
  back,
  classId,
  car,
}: {
  outbound: Route;
  back: Route | null;
  classId: string;
  car: CarBody;
}): Promise<{ outbound: string | null; return: string | null }> => {
  const chains = await chainsOf(
    [outbound, back].flatMap((route) => (route ? [route.pickupId, route.dropoffId] : [])),
  );
  const pricesOf = async ({ pickupId, dropoffId }: Route) => {
    const pickup = chains.get(pickupId);
    const dropoff = chains.get(dropoffId);
    if (!pickup || !dropoff) return undefined;
    const prices = await pricesBetween(pickup, dropoff, { classId, car });
    return prices.get(optionKey(classId, car));
  };
  const [there, reverse] = await Promise.all([pricesOf(outbound), back && pricesOf(back)]);
  if (!back) return { outbound: there?.price ?? null, return: null };
  const returnLeg = returnLegPrice(
    there,
    {
      pickup: ids(chains.get(back.pickupId) ?? []),
      dropoff: ids(chains.get(back.dropoffId) ?? []),
    },
    reverse ?? undefined,
  );
  return { outbound: there?.price ?? null, return: returnLeg.price };
};
