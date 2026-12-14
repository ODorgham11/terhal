-- CreateEnum
CREATE TYPE "TripSource" AS ENUM ('CUSTOMER', 'STAFF');

-- CreateEnum
CREATE TYPE "TripStatus" AS ENUM ('PENDING', 'CANCELLED', 'CONFIRMED', 'IN_PROGRESS', 'AWAITING_REPORT', 'COMPLETED');

-- CreateEnum
CREATE TYPE "TripPriceState" AS ENUM ('QUOTED', 'REQUESTED', 'PROPOSED', 'ACCEPTED');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CASH_TO_DRIVER', 'CASH_AT_OFFICE', 'TRANSFER', 'CARD');

-- CreateEnum
CREATE TYPE "ExpenseType" AS ENUM ('INTERCITY_TOLL', 'FUEL', 'CAR_MAINTENANCE', 'DRIVER_FEE', 'OFFICE_FEE', 'OTHER');

-- CreateTable
CREATE TABLE "TripClass" (
    "id" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "descriptionEn" TEXT,
    "descriptionAr" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TripClass_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Trip" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "source" "TripSource" NOT NULL,
    "status" "TripStatus" NOT NULL DEFAULT 'PENDING',
    "customerId" TEXT,
    "guestSessionId" TEXT,
    "staffId" TEXT,
    "driverId" TEXT,
    "vehicleId" TEXT,
    "officeId" TEXT,
    "runId" TEXT,
    "classId" TEXT NOT NULL,
    "classSnapshot" JSONB NOT NULL,
    "brandId" TEXT,
    "clientName" TEXT NOT NULL,
    "clientPhone" TEXT NOT NULL,
    "pickupDate" TIMESTAMP(3) NOT NULL,
    "smallLuggage" INTEGER NOT NULL,
    "mediumLuggage" INTEGER NOT NULL,
    "largeLuggage" INTEGER NOT NULL,
    "passengers" INTEGER NOT NULL,
    "car" "CarBody" NOT NULL,
    "totalPrice" DECIMAL(12,2),
    "priceState" "TripPriceState" NOT NULL DEFAULT 'QUOTED',
    "paymentMethod" "PaymentMethod",
    "paidAt" TIMESTAMP(3),
    "extraStops" INTEGER NOT NULL DEFAULT 0,
    "extraStopRate" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "waitingHourRate" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "extrasPrice" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "autoRun" BOOLEAN NOT NULL DEFAULT true,
    "durationMinutes" INTEGER,
    "idempotencyKey" TEXT,
    "reportTokenHash" TEXT,
    "reportTokenSalt" TEXT,
    "reportTokenExpiresAt" TIMESTAMP(3),
    "notes" TEXT,
    "pickupId" TEXT NOT NULL,
    "pickupSnapshot" TEXT NOT NULL,
    "pickupSnapshotAr" TEXT NOT NULL,
    "pickupLatitude" DECIMAL(9,6) NOT NULL,
    "pickupLongitude" DECIMAL(9,6) NOT NULL,
    "dropoffId" TEXT NOT NULL,
    "dropoffSnapshot" TEXT NOT NULL,
    "dropoffSnapshotAr" TEXT NOT NULL,
    "dropoffLatitude" DECIMAL(9,6) NOT NULL,
    "dropoffLongitude" DECIMAL(9,6) NOT NULL,
    "previousTripId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Trip_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Run" (
    "id" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "vehicleId" TEXT,
    "startedAt" TIMESTAMP(3),
    "vehiclePickup" TEXT,
    "startMileage" INTEGER,
    "vehicleDropoff" TEXT,
    "endedAt" TIMESTAMP(3),
    "endMileage" INTEGER,
    "submittedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RunExpense" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "type" "ExpenseType" NOT NULL,
    "notes" TEXT,

    CONSTRAINT "RunExpense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TripEvent" (
    "id" TEXT NOT NULL,
    "staffId" TEXT,
    "customerId" TEXT,
    "guestSessionId" TEXT,
    "driverId" TEXT,
    "system" TEXT,
    "tripId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "data" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TripEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TripReport" (
    "id" TEXT NOT NULL,
    "tripId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "vehiclePickup" TEXT NOT NULL,
    "startMileage" INTEGER NOT NULL,
    "pickupAt" TIMESTAMP(3) NOT NULL,
    "dropoffAt" TIMESTAMP(3) NOT NULL,
    "vehicleDropoff" TEXT NOT NULL,
    "endedAt" TIMESTAMP(3) NOT NULL,
    "endMileage" INTEGER NOT NULL,
    "dropoffMileage" INTEGER,
    "cashCollected" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "extraStops" INTEGER,
    "waitingMinutes" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TripReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TripStop" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "locationId" TEXT,
    "address" TEXT,
    "latitude" DECIMAL(9,6),
    "longitude" DECIMAL(9,6),
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3) NOT NULL,
    "notes" TEXT,

    CONSTRAINT "TripStop_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TripExpense" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "type" "ExpenseType" NOT NULL,
    "notes" TEXT,
    "runExpenseId" TEXT,

    CONSTRAINT "TripExpense_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TripClass_archivedAt_idx" ON "TripClass"("archivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Trip_code_key" ON "Trip"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Trip_idempotencyKey_key" ON "Trip"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "Trip_reportTokenHash_key" ON "Trip"("reportTokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "Trip_previousTripId_key" ON "Trip"("previousTripId");

-- CreateIndex
CREATE INDEX "Trip_pickupDate_id_idx" ON "Trip"("pickupDate" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "Trip_status_pickupDate_idx" ON "Trip"("status", "pickupDate");

-- CreateIndex
CREATE INDEX "Trip_customerId_pickupDate_id_idx" ON "Trip"("customerId", "pickupDate" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "Trip_guestSessionId_idx" ON "Trip"("guestSessionId");

-- CreateIndex
CREATE INDEX "Trip_driverId_pickupDate_id_idx" ON "Trip"("driverId", "pickupDate" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "Trip_vehicleId_pickupDate_id_idx" ON "Trip"("vehicleId", "pickupDate" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "Trip_officeId_pickupDate_id_idx" ON "Trip"("officeId", "pickupDate" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "Trip_brandId_idx" ON "Trip"("brandId");

-- CreateIndex
CREATE INDEX "Trip_runId_idx" ON "Trip"("runId");

-- CreateIndex
CREATE INDEX "Trip_staffId_idx" ON "Trip"("staffId");

-- CreateIndex
CREATE INDEX "Trip_classId_idx" ON "Trip"("classId");

-- CreateIndex
CREATE INDEX "Trip_pickupId_idx" ON "Trip"("pickupId");

-- CreateIndex
CREATE INDEX "Trip_dropoffId_idx" ON "Trip"("dropoffId");

-- CreateIndex
CREATE INDEX "Run_driverId_idx" ON "Run"("driverId");

-- CreateIndex
CREATE INDEX "Run_vehicleId_idx" ON "Run"("vehicleId");

-- CreateIndex
CREATE INDEX "RunExpense_runId_idx" ON "RunExpense"("runId");

-- CreateIndex
CREATE INDEX "TripEvent_tripId_createdAt_id_idx" ON "TripEvent"("tripId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "TripEvent_staffId_idx" ON "TripEvent"("staffId");

-- CreateIndex
CREATE INDEX "TripEvent_customerId_idx" ON "TripEvent"("customerId");

-- CreateIndex
CREATE INDEX "TripEvent_guestSessionId_idx" ON "TripEvent"("guestSessionId");

-- CreateIndex
CREATE INDEX "TripEvent_driverId_idx" ON "TripEvent"("driverId");

-- CreateIndex
CREATE UNIQUE INDEX "TripReport_tripId_key" ON "TripReport"("tripId");

-- CreateIndex
CREATE INDEX "TripStop_reportId_idx" ON "TripStop"("reportId");

-- CreateIndex
CREATE INDEX "TripExpense_reportId_idx" ON "TripExpense"("reportId");

-- CreateIndex
CREATE INDEX "TripExpense_runExpenseId_idx" ON "TripExpense"("runExpenseId");

-- AddForeignKey
ALTER TABLE "DriverTransaction" ADD CONSTRAINT "DriverTransaction_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_guestSessionId_fkey" FOREIGN KEY ("guestSessionId") REFERENCES "GuestSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_officeId_fkey" FOREIGN KEY ("officeId") REFERENCES "Office"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_runId_fkey" FOREIGN KEY ("runId") REFERENCES "Run"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_classId_fkey" FOREIGN KEY ("classId") REFERENCES "TripClass"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_pickupId_fkey" FOREIGN KEY ("pickupId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_dropoffId_fkey" FOREIGN KEY ("dropoffId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_previousTripId_fkey" FOREIGN KEY ("previousTripId") REFERENCES "Trip"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Run" ADD CONSTRAINT "Run_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Run" ADD CONSTRAINT "Run_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RunExpense" ADD CONSTRAINT "RunExpense_runId_fkey" FOREIGN KEY ("runId") REFERENCES "Run"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripEvent" ADD CONSTRAINT "TripEvent_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripEvent" ADD CONSTRAINT "TripEvent_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripEvent" ADD CONSTRAINT "TripEvent_guestSessionId_fkey" FOREIGN KEY ("guestSessionId") REFERENCES "GuestSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripEvent" ADD CONSTRAINT "TripEvent_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripEvent" ADD CONSTRAINT "TripEvent_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripReport" ADD CONSTRAINT "TripReport_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripStop" ADD CONSTRAINT "TripStop_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "TripReport"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripExpense" ADD CONSTRAINT "TripExpense_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "TripReport"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripExpense" ADD CONSTRAINT "TripExpense_runExpenseId_fkey" FOREIGN KEY ("runExpenseId") REFERENCES "RunExpense"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A trip is booked by exactly one of a customer, a guest and a staff member. Prisma can't express this, so the database holds it.
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_one_booker"
    CHECK (num_nonnulls("customerId", "guestSessionId", "staffId") = 1);

-- A trip event's actor is exactly one of a staff member, a customer, a guest, the driver (through the report link) and the
-- system (a background job, named in "system").
ALTER TABLE "TripEvent" ADD CONSTRAINT "TripEvent_one_actor"
    CHECK (num_nonnulls("staffId", "customerId", "guestSessionId", "driverId", "system") = 1);

-- A trip's price is empty exactly while it's requested, and a trip can't go past pending until its price is one the
-- booker has seen and accepted (quoted at booking, or a proposal they accepted).
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_price_state"
    CHECK (("totalPrice" IS NULL) = ("priceState" = 'REQUESTED'));
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_priced_before_confirmed"
    CHECK ("status" IN ('PENDING', 'CANCELLED') OR "priceState" IN ('QUOTED', 'ACCEPTED'));

-- Amounts are Egyptian pounds, positive and below a sanity cap.
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_price_positive"
    CHECK ("totalPrice" IS NULL OR ("totalPrice" > 0 AND "totalPrice" <= 1000000));
ALTER TABLE "TripExpense" ADD CONSTRAINT "TripExpense_amount_positive"
    CHECK ("amount" > 0 AND "amount" <= 1000000);

-- A payment date needs a method.
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_paid_with_method"
    CHECK ("paidAt" IS NULL OR "paymentMethod" IS NOT NULL);

-- The driver's report link: a token hash, its salt and its expiry, all or none.
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_report_token" CHECK (
    ("reportTokenHash" IS NULL) = ("reportTokenSalt" IS NULL)
    AND ("reportTokenHash" IS NULL) = ("reportTokenExpiresAt" IS NULL)
);

-- Passengers and luggage must fit the car body. A bag can go in any space at least its size (a medium bag in a large
-- bag's space, a small one in either), and each seat nobody sits in takes one medium or small bag. The same rule as
-- fitsCar in @terhal/contracts (packages/contracts/src/cars.ts); a server test keeps the two in step.
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_fits_car" CHECK (
    "passengers" >= 1 AND "smallLuggage" >= 0 AND "mediumLuggage" >= 0 AND "largeLuggage" >= 0
    AND CASE "car"
        WHEN 'SEDAN' THEN "passengers" <= 4 AND "largeLuggage" <= 2
            AND "largeLuggage" + "mediumLuggage" <= 3 + (4 - "passengers")
            AND "largeLuggage" + "mediumLuggage" + "smallLuggage" <= 5 + (4 - "passengers")
        WHEN 'SUV' THEN "passengers" <= 6 AND "largeLuggage" <= 3
            AND "largeLuggage" + "mediumLuggage" <= 5 + (6 - "passengers")
            AND "largeLuggage" + "mediumLuggage" + "smallLuggage" <= 8 + (6 - "passengers")
        WHEN 'MINIVAN' THEN "passengers" <= 7 AND "largeLuggage" <= 4
            AND "largeLuggage" + "mediumLuggage" <= 7 + (7 - "passengers")
            AND "largeLuggage" + "mediumLuggage" + "smallLuggage" <= 11 + (7 - "passengers")
        WHEN 'VAN' THEN "passengers" <= 14 AND "largeLuggage" <= 8
            AND "largeLuggage" + "mediumLuggage" <= 14 + (14 - "passengers")
            AND "largeLuggage" + "mediumLuggage" + "smallLuggage" <= 22 + (14 - "passengers")
    END
);

-- Bookings on the site are always Terhal's: only a trip staff booked can be sent under another brand.
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_site_brand" CHECK ("source" = 'STAFF' OR "brandId" IS NULL);

-- Automatic start and end: a duration is a positive number of minutes, at most two days (the contracts'
-- TRIP_DURATION_MAX_MINUTES).
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_duration_range" CHECK (
    "durationMinutes" IS NULL OR ("durationMinutes" > 0 AND "durationMinutes" <= 2880)
);

-- Extras (docs/decisions.md, Extras): at most 10 extra pickup points (the contracts' EXTRA_STOPS_MAX), rates and the
-- extras' price zero or more, below the price cap.
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_extras_range" CHECK (
    "extraStops" >= 0 AND "extraStops" <= 10
    AND "extraStopRate" >= 0 AND "extraStopRate" <= 1000000
    AND "waitingHourRate" >= 0 AND "waitingHourRate" <= 1000000
    AND "extrasPrice" >= 0 AND "extrasPrice" <= 1000000
);

-- A driver or a vehicle is on at most one trip in progress. Prisma can't express partial indexes.
CREATE UNIQUE INDEX "Trip_one_in_progress_per_driver" ON "Trip" ("driverId") WHERE "status" = 'IN_PROGRESS';
CREATE UNIQUE INDEX "Trip_one_in_progress_per_vehicle" ON "Trip" ("vehicleId") WHERE "status" = 'IN_PROGRESS';

-- A trip handed to an office may name a driver and a vehicle, but only ones that come through that office.
CREATE FUNCTION "trip_assignment_matches_office"() RETURNS trigger AS $$
BEGIN
    IF NEW."officeId" IS NOT NULL AND (
        (NEW."driverId" IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM "Driver" WHERE "id" = NEW."driverId" AND "officeId" = NEW."officeId"))
        OR (NEW."vehicleId" IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM "Vehicle" WHERE "id" = NEW."vehicleId" AND "officeId" = NEW."officeId"))
    ) THEN
        RAISE EXCEPTION 'Trip_assignment_matches_office: a trip handed to an office can only have that office''s driver and vehicle.'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'Trip_assignment_matches_office';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Trip_assignment_matches_office"
    BEFORE INSERT OR UPDATE OF "officeId", "driverId", "vehicleId" ON "Trip"
    FOR EACH ROW EXECUTE FUNCTION "trip_assignment_matches_office"();

-- Two active classes never share a name in either language; archived ones can.
CREATE UNIQUE INDEX "TripClass_active_nameEn" ON "TripClass" (search_normalize("nameEn")) WHERE "archivedAt" IS NULL;
CREATE UNIQUE INDEX "TripClass_active_nameAr" ON "TripClass" (search_normalize("nameAr")) WHERE "archivedAt" IS NULL;

-- Classes sort from 0 to 1000; ties are broken by name.
ALTER TABLE "TripClass" ADD CONSTRAINT "TripClass_sortOrder_range"
    CHECK ("sortOrder" BETWEEN 0 AND 1000);

-- A driver's report runs the way a trip does: the car is taken at or before the pickup, the passenger is dropped off
-- after the pickup, and the car goes back after the drop-off. A trip in a run that isn't the last ends at its drop-off:
-- the next trip's part of the outing starts there. The odometer never goes back.
ALTER TABLE "TripReport" ADD CONSTRAINT "TripReport_chronology" CHECK (
    "startedAt" <= "pickupAt" AND "pickupAt" < "dropoffAt"
    AND ("dropoffAt" < "endedAt" OR ("dropoffMileage" IS NOT NULL AND "dropoffAt" = "endedAt"))
);
ALTER TABLE "TripReport" ADD CONSTRAINT "TripReport_mileage"
    CHECK ("startMileage" >= 0 AND "endMileage" >= "startMileage");
-- Cash collected is zero or more, below the same cap as other amounts.
ALTER TABLE "TripReport" ADD CONSTRAINT "TripReport_cash_collected"
    CHECK ("cashCollected" >= 0 AND "cashCollected" <= 1000000);
-- The driver's extras: up to 10 extra pickup points and a day of waiting (EXTRA_STOPS_MAX, WAITING_MAX_MINUTES).
ALTER TABLE "TripReport" ADD CONSTRAINT "TripReport_extras_range" CHECK (
    ("extraStops" IS NULL OR ("extraStops" >= 0 AND "extraStops" <= 10))
    AND "waitingMinutes" >= 0 AND "waitingMinutes" <= 1440
);

-- A stop is an address or a pin (both coordinates), exactly one of them, and ends after it starts.
ALTER TABLE "TripStop" ADD CONSTRAINT "TripStop_address_or_pin" CHECK (
    num_nonnulls("address", "latitude") = 1 AND (("latitude" IS NULL) = ("longitude" IS NULL))
);
ALTER TABLE "TripStop" ADD CONSTRAINT "TripStop_times" CHECK ("startedAt" <= "endedAt");

-- Runs: a driver does two or more trips in one outing, back to back, staying at a drop-off and picking up the next trip
-- on the way home (docs/decisions.md, Runs). The run's report is all there or not at all, and runs in order: the car is
-- taken before it's brought back, and the odometer never goes back.
ALTER TABLE "Run" ADD CONSTRAINT "Run_report_complete" CHECK (
    num_nonnulls("startedAt", "vehiclePickup", "startMileage", "vehicleDropoff", "endedAt", "endMileage", "submittedAt")
        IN (0, 7)
);
ALTER TABLE "Run" ADD CONSTRAINT "Run_report_order" CHECK (
    "startedAt" IS NULL OR ("startedAt" < "endedAt" AND "startMileage" >= 0 AND "endMileage" >= "startMileage")
);

-- A shared cost is more than nothing, below the same cap as other amounts.
ALTER TABLE "RunExpense" ADD CONSTRAINT "RunExpense_amount" CHECK ("amount" > 0 AND "amount" <= 1000000);

-- A trip in a run is dropped off at a reading between the start and the end of its part of the outing.
ALTER TABLE "TripReport" ADD CONSTRAINT "TripReport_dropoff_mileage" CHECK (
    "dropoffMileage" IS NULL OR ("dropoffMileage" >= "startMileage" AND "dropoffMileage" <= "endMileage")
);

-- A trip in a run has the run's driver and car, and isn't handed to an office.
CREATE FUNCTION "trip_run_matches"() RETURNS trigger AS $$
DECLARE
    run_driver TEXT;
    run_vehicle TEXT;
BEGIN
    IF NEW."runId" IS NULL THEN
        RETURN NEW;
    END IF;
    SELECT "driverId", "vehicleId" INTO run_driver, run_vehicle FROM "Run" WHERE "id" = NEW."runId";
    IF NEW."officeId" IS NOT NULL
        OR NEW."driverId" IS DISTINCT FROM run_driver
        OR NEW."vehicleId" IS DISTINCT FROM run_vehicle THEN
        RAISE EXCEPTION 'Trip_run_matches: a trip in a run has the run''s driver and vehicle and no office.'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'Trip_run_matches';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Trip_run_matches"
    BEFORE INSERT OR UPDATE OF "runId", "officeId", "driverId", "vehicleId" ON "Trip"
    FOR EACH ROW EXECUTE FUNCTION "trip_run_matches"();

-- The overview's unassigned count and list (UNASSIGNED in trips/application/queries.ts): open trips no office has taken.
-- Small, since trips leave it as soon as they're assigned.
CREATE INDEX "Trip_unassigned_idx" ON "Trip" ("pickupDate")
    WHERE "status" IN ('PENDING', 'CONFIRMED') AND "officeId" IS NULL;

-- The overview's price-request count and list: pending trips waiting for staff to price them.
CREATE INDEX "Trip_price_requested_idx" ON "Trip" ("pickupDate")
    WHERE "status" = 'PENDING' AND "priceState" = 'REQUESTED';

-- Searching trips by part of their code, client name or phone (see Location_search_trgm_idx).
CREATE INDEX "Trip_code_trgm_idx" ON "Trip" USING gin ("code" gin_trgm_ops);
CREATE INDEX "Trip_clientName_trgm_idx" ON "Trip" USING gin ("clientName" gin_trgm_ops);
CREATE INDEX "Trip_clientPhone_trgm_idx" ON "Trip" USING gin ("clientPhone" gin_trgm_ops);
