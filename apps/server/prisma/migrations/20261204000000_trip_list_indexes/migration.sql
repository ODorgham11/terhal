-- Trip lists sort by pickup date, newest first, then id (trips/application/queries.ts), and only Trip(status,
-- pickupDate) existed: lists with no status filter or excluding cancelled trips, the today and tomorrow counts, exports
-- and analytics sorted or scanned every row, and a driver's, vehicle's, customer's or office's list fetched and sorted
-- all of theirs for each page (docs/performance.md, Database 1 and 2). Only adds and replaces indexes: the new ones are
-- built before the single-column ones they replace are dropped, so lookups by those columns are covered throughout.

-- CreateIndex
CREATE INDEX "Trip_pickupDate_id_idx" ON "Trip"("pickupDate" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "Trip_customerId_pickupDate_id_idx" ON "Trip"("customerId", "pickupDate" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "Trip_driverId_pickupDate_id_idx" ON "Trip"("driverId", "pickupDate" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "Trip_vehicleId_pickupDate_id_idx" ON "Trip"("vehicleId", "pickupDate" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "Trip_officeId_pickupDate_id_idx" ON "Trip"("officeId", "pickupDate" DESC, "id" DESC);

-- DropIndex
DROP INDEX "Trip_customerId_idx";

-- DropIndex
DROP INDEX "Trip_driverId_idx";

-- DropIndex
DROP INDEX "Trip_officeId_idx";

-- DropIndex
DROP INDEX "Trip_vehicleId_idx";

-- The overview's unassigned count and list (UNASSIGNED in trips/application/queries.ts): open trips no office has taken.
-- Small, since trips leave it as soon as they're assigned.
CREATE INDEX "Trip_unassigned_idx" ON "Trip" ("pickupDate")
    WHERE "status" IN ('PENDING', 'CONFIRMED') AND "officeId" IS NULL;

-- The overview's price-request count and list: pending trips waiting for staff to price them.
CREATE INDEX "Trip_price_requested_idx" ON "Trip" ("pickupDate")
    WHERE "status" = 'PENDING' AND "priceState" = 'REQUESTED';
