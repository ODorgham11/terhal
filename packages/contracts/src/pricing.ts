import { z } from "zod";
import { CarBody } from "./cars";
import { Locality } from "./locations";

// The price list: a fixed price for one direction of a route, per trip class and car body (docs/domains.md, section
// P). A quote walks up the location tree to find the most specific row, so "Cairo → Alexandria" covers every place in
// both unless a more specific row overrides it.

// The most a price can be, in EGP. The database holds the same cap (Pricing_price_positive).
export const MAX_PRICE = 1_000_000;

const priceUpTo = (max: number) =>
  z
    .string({ error: 'Price must be a decimal string, e.g. "1250.00".' })
    .trim()
    .pipe(
      z
        .string()
        .regex(
          /^\d{1,7}(\.\d{1,2})?$/,
          "Price must be a number of pounds with at most 2 decimals.",
        ),
    )
    .transform((value) => Number(value).toFixed(2))
    .refine((value) => Number(value) > 0, "Price must be more than 0.")
    .refine(
      (value) => Number(value) <= max,
      `Price must be ${max.toLocaleString("en-US")} at most.`,
    );

// Egyptian pounds as a decimal string, always with two places: "1250.00" (X3). Accepts "1250" or "1250.5" too.
export const Price = priceUpTo(MAX_PRICE).meta({
  id: "Price",
  example: "1250.00",
  description: "EGP, two decimals.",
});

// What both legs of a booking come to: up to two prices.
export const BookingTotal = priceUpTo(2 * MAX_PRICE).meta({
  id: "BookingTotal",
  example: "2650.00",
  description: "EGP, two decimals.",
});

// The most a linked way back's multiplier can be. The database holds the same range (Pricing_return_multiplier_range).
export const MAX_RETURN_MULTIPLIER = 10;

// What the way back costs relative to the way there: "0.70" makes a 10,000 trip 7,000 back. Two decimals.
export const ReturnMultiplier = z
  .string({ error: 'Multiplier must be a decimal string, e.g. "0.7".' })
  .trim()
  .pipe(
    z
      .string()
      .regex(/^\d{1,2}(\.\d{1,2})?$/, "Multiplier must be a number with at most 2 decimals."),
  )
  .transform((value) => Number(value).toFixed(2))
  .refine((value) => Number(value) > 0, "Multiplier must be more than 0.")
  .refine(
    (value) => Number(value) <= MAX_RETURN_MULTIPLIER,
    `Multiplier must be ${String(MAX_RETURN_MULTIPLIER)} at most.`,
  )
  .meta({ id: "ReturnMultiplier", example: "0.70", description: "Way back = way there × this." });

// The round trip's range, relative to the one-way price: more, so the return leg has a price, and at most twice. The
// database holds the same range (Pricing_round_trip_range).
export const roundTripProblem = (price: string, roundTrip: string) =>
  Number(roundTrip) <= Number(price)
    ? "A round trip must cost more than the one-way price."
    : Number(roundTrip) > 2 * Number(price)
      ? "A round trip can cost at most twice the one-way price."
      : undefined;

const RoundTripPrice = Price.nullable().meta({
  description:
    "What the route there and back costs as one booking: the outbound leg costs `price`, the return the rest. More than `price`, at most twice it. Null for none.",
});

const Id = (label: string) =>
  z
    .string({ error: `${label} is required.` })
    .trim()
    .min(1, `${label} is required.`)
    .max(100, `${label} must contain 100 characters at most.`);

// The ends of a route and a class, named, with whether they still count for quotes.
const PricingPlace = z.object({
  id: z.string(),
  locality: Locality,
  nameEn: z.string(),
  nameAr: z.string(),
  deleted: z.boolean(),
});

export const PricingRow = z
  .object({
    id: z.string(),
    from: PricingPlace,
    to: PricingPlace,
    class: z.object({
      id: z.string(),
      nameEn: z.string(),
      nameAr: z.string(),
      archived: z.boolean(),
    }),
    car: CarBody,
    price: z.string().meta({ example: "1250.00" }),
    roundTripPrice: z.string().nullable().meta({
      example: "2250.00",
      description:
        "What the route there and back costs as one booking, or null. The return leg costs this minus `price`.",
    }),
    link: z
      .object({
        partnerId: z.string().meta({ description: "The same route reversed." }),
        direction: z.enum(["there", "back"]).meta({
          description:
            "Whether this row is the way there, which the way back is worked out from, or the way back.",
        }),
        multiplier: z
          .string()
          .meta({ example: "0.70", description: "Way back = way there × this." }),
      })
      .nullable()
      .meta({
        description:
          "Set while this row and the same route reversed are linked: changing either price changes the other.",
      }),
    active: z.boolean().meta({
      description: "False while its class is archived or either place is deleted: quotes skip it.",
    }),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "PricingRow" });
export type PricingRow = z.infer<typeof PricingRow>;

export const ListPricing = z.object({
  fromId: Id("From").optional(),
  toId: Id("To").optional(),
  classId: Id("Class").optional(),
  car: CarBody.optional(),
  q: z
    .string()
    .trim()
    .max(100, "Search must contain 100 characters at most.")
    .optional()
    .meta({ description: "Matches either end's names." }),
  limit: z.coerce
    .number({ error: "Limit must be a number." })
    .int("Limit must be a whole number.")
    .min(1, "Limit must be at least 1.")
    .max(200, "Limit must be 200 at most.")
    .default(50),
  // The id of the last row on the current page. The next page starts right after it.
  cursor: Id("Cursor").optional(),
});
export type ListPricing = z.output<typeof ListPricing>;

// One price for a route. An area can't be priced to itself (P3: a trip within one area isn't bookable), but a district
// or a governorate can ("Cairo → Cairo" covers trips across Cairo).
const pricingEntry = z.object({
  fromId: Id("From"),
  toId: Id("To"),
  classId: Id("Class"),
  car: CarBody,
  price: Price,
  roundTripPrice: RoundTripPrice.optional(),
});
const roundTripInRange = (
  { price, roundTripPrice }: { price: string; roundTripPrice?: string | null },
  context: z.core.$RefinementCtx,
) => {
  const problem = roundTripPrice && roundTripProblem(price, roundTripPrice);
  if (problem) context.addIssue({ code: "custom", path: ["roundTripPrice"], message: problem });
};
export const PricingEntry = pricingEntry.superRefine(roundTripInRange);
export type PricingEntry = z.output<typeof PricingEntry>;

const BothWays = z.boolean({ error: "Both ways must be true or false." });

export const CreatePricing = pricingEntry
  .extend({
    bothWays: BothWays.default(false).meta({
      description:
        "Also add the reverse direction, linked: its price is this one times `multiplier`, and changing either changes the other.",
    }),
    multiplier: ReturnMultiplier.optional().meta({
      description: "With bothWays; 1 when left out.",
    }),
  })
  .superRefine(roundTripInRange)
  .meta({ id: "CreatePricing" });
export type CreatePricing = z.output<typeof CreatePricing>;

export const PricingCreated = z
  .object({ data: z.array(PricingRow).meta({ description: "One row, or two with bothWays." }) })
  .meta({ id: "PricingCreated" });

export const UpdatePricing = z
  .object({
    price: Price,
    roundTripPrice: RoundTripPrice.optional().meta({
      description:
        "What the route there and back costs as one booking; null removes it, left out keeps it (removed if the new price leaves it out of range).",
    }),
    bothWays: BothWays.optional().meta({
      description:
        "True links this row with the same route reversed (adding that row if it's missing), false unlinks them; left out keeps the link as it is. A linked partner's price follows this one.",
    }),
    multiplier: ReturnMultiplier.nullable().optional().meta({
      description:
        "The link's multiplier, way back = way there × this; null resets it to 1. Left out keeps it, or 1 for a new link.",
    }),
  })
  .superRefine(roundTripInRange)
  .meta({ id: "UpdatePricing" });
export type UpdatePricing = z.output<typeof UpdatePricing>;

// A bulk upload, e.g. from an edited export: every row is added, or updated if its route, class and body already have a
// price. All or nothing.
export const BULK_PRICING_LIMIT = 500;
export const BulkPricing = z
  .object({
    rows: z
      .array(PricingEntry)
      .min(1, "Send at least one row.")
      .max(BULK_PRICING_LIMIT, `Send ${String(BULK_PRICING_LIMIT)} rows at most.`),
  })
  .meta({ id: "BulkPricing" });
export type BulkPricing = z.output<typeof BulkPricing>;

export const BulkPricingResult = z
  .object({
    created: z.int(),
    updated: z.int(),
    followed: z.int().meta({
      description:
        "Linked prices changed to follow a row the upload changed, whether in the upload or not.",
    }),
    unchanged: z.int(),
  })
  .meta({ id: "BulkPricingResult" });
export type BulkPricingResult = z.infer<typeof BulkPricingResult>;
