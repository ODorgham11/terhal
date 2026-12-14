import type { CarBody, Locality } from "@terhal/contracts";

// How a quote finds a price (P1 b): try every pair of (a place the pickup is in, a place the drop-off is in) from the
// most specific to the least, and take the first pair with a row for the class and car body.

// How narrow a locality is: an area is narrower than a district, which is narrower than a governorate.
const specificity: Record<Locality, number> = { GOVERNORATE: 0, DISTRICT: 1, AREA: 2 };

export interface Place {
  id: string;
  locality: Locality;
}

// Every (from, to) pair to try, most specific first. A pair's specificity is the sum of its ends'; at equal sums the more
// specific pickup wins. Chains run from the resolved place itself up to its governorate. Each end's localities are
// distinct, so no two pairs tie.
export const walkOrder = (pickup: readonly Place[], dropoff: readonly Place[]) =>
  pickup
    .flatMap((from) => dropoff.map((to) => ({ from, to })))
    .sort(
      (a, b) =>
        specificity[b.from.locality] +
          specificity[b.to.locality] -
          (specificity[a.from.locality] + specificity[a.to.locality]) ||
        specificity[b.from.locality] - specificity[a.from.locality],
    )
    .map(({ from, to }) => ({ fromId: from.id, toId: to.id }));

export interface PriceRow {
  fromId: string;
  toId: string;
  classId: string;
  car: CarBody;
  price: string;
}

export const optionKey = (classId: string, car: CarBody) => `${classId}:${car}`;

// The row for each class and body: the one of the earliest pair in the walk. Rows for pairs outside the walk are
// ignored.
export const pickPrices = <Row extends PriceRow>(
  rows: readonly Row[],
  order: readonly { fromId: string; toId: string }[],
) => {
  const rank = new Map(order.map(({ fromId, toId }, index) => [`${fromId}>${toId}`, index]));
  const best = new Map<string, { rank: number; row: Row }>();
  for (const row of rows) {
    const index = rank.get(`${row.fromId}>${row.toId}`);
    if (index === undefined) continue;
    const key = optionKey(row.classId, row.car);
    const current = best.get(key);
    if (!current || index < current.rank) best.set(key, { rank: index, row });
  }
  return new Map([...best].map(([key, { row }]) => [key, row]));
};

export interface Priced {
  fromId: string;
  toId: string;
  price: string;
  roundTripPrice: string | null;
}

// The return leg's price (docs/decisions.md, Round-trip prices): when the way there's row has a round trip and the
// return comes back the same way, within that row's places (its pickup in the row's drop-off, its drop-off in the row's
// pickup), the round trip minus the one-way; otherwise the reverse route's own price. `back` holds the ids of the places
// the return's ends sit in.
export const returnLegPrice = (
  there: Priced | undefined,
  back: { pickup: readonly string[]; dropoff: readonly string[] },
  reverse: Priced | undefined,
) => {
  if (
    there?.roundTripPrice &&
    back.pickup.includes(there.toId) &&
    back.dropoff.includes(there.fromId)
  ) {
    // In piastres, so the subtraction is exact.
    const cents = (value: string) => Math.round(Number(value) * 100);
    const price = ((cents(there.roundTripPrice) - cents(there.price)) / 100).toFixed(2);
    return { price, roundTripPrice: there.roundTripPrice };
  }
  return { price: reverse?.price ?? null, roundTripPrice: null };
};
