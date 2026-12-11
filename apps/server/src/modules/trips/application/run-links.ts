import type { RunTripLink } from "@terhal/contracts";
import type { Prisma } from "../../../../generated/prisma/client";

// Kept apart from runs.ts, which queries.ts can't import: runs.ts reaches queries.ts through report.ts, and the cycle
// left runLinkSelect uninitialized when queries.ts built its select at load time.

// What a run's trip shows beside another (toRunTripLink).
export const runLinkSelect = {
  id: true,
  code: true,
  status: true,
  pickupDate: true,
  pickupSnapshot: true,
  pickupSnapshotAr: true,
  dropoffSnapshot: true,
  dropoffSnapshotAr: true,
} satisfies Prisma.TripSelect;

export const toRunTripLink = (
  trip: Prisma.TripGetPayload<{ select: typeof runLinkSelect }>,
): RunTripLink => ({
  id: trip.id,
  code: trip.code,
  status: trip.status,
  pickupDate: trip.pickupDate.toISOString(),
  pickup: { nameEn: trip.pickupSnapshot, nameAr: trip.pickupSnapshotAr },
  dropoff: { nameEn: trip.dropoffSnapshot, nameAr: trip.dropoffSnapshotAr },
});
