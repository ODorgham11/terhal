import { z } from "zod";

// A company car's report for each 10,000 km of its odometer (docs/decisions.md, Mileage reports).

export const MILEAGE_STEP = 10_000;

export const MileageReport = z
  .object({
    milestone: z.int().meta({ description: "The odometer mark passed, in km (50000)." }),
    fromMileage: z.int().meta({
      description:
        "Where the stretch starts: the previous mark, or the car's first reading when it came in partway.",
    }),
    trips: z.int().meta({ description: "Trips whose report ends in the stretch." }),
    distance: z.int().meta({ description: "Kilometres driven on those trips." }),
    revenue: z.string().meta({ description: "What they charged, price plus extras (EGP)." }),
    costs: z.string().meta({ description: "Their reports' costs (EGP)." }),
    size: z.int().meta({ description: "Bytes." }),
    createdAt: z.iso.datetime(),
    generatedAt: z.iso.datetime().meta({ description: "When it was last generated." }),
  })
  .meta({ id: "MileageReport" });
export type MileageReport = z.infer<typeof MileageReport>;

export const MileageReportParams = z.object({
  id: z.string().min(1, "Id is required."),
  milestone: z.coerce
    .number({ error: "Milestone must be a number." })
    .int("Milestone must be a whole number.")
    .positive("Milestone must be positive.")
    .multipleOf(MILEAGE_STEP, "Milestone must be a multiple of 10,000."),
});

export const MileageReportLink = z
  .object({
    milestone: z.int(),
    url: z.string().meta({ description: "Downloads the workbook until it expires." }),
    expiresAt: z.iso.datetime(),
  })
  .meta({ id: "MileageReportLink" });
export type MileageReportLink = z.infer<typeof MileageReportLink>;
