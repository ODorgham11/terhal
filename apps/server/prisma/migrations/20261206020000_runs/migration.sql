-- Runs: a driver does two or more trips in one outing, back to back, staying at a drop-off and picking up the next trip
-- on the way home (docs/decisions.md, Runs). The run holds the outing (the car taken and brought back, the mileage and
-- the shared costs); each trip's report is generated from it, with its share of the shared costs.

-- AlterTable
ALTER TABLE "Trip" ADD COLUMN     "runId" TEXT;

-- AlterTable
ALTER TABLE "TripExpense" ADD COLUMN     "runExpenseId" TEXT;

-- AlterTable
ALTER TABLE "TripReport" ADD COLUMN     "dropoffMileage" INTEGER;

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

-- CreateIndex
CREATE INDEX "Run_driverId_idx" ON "Run"("driverId");

-- CreateIndex
CREATE INDEX "RunExpense_runId_idx" ON "RunExpense"("runId");

-- CreateIndex
CREATE INDEX "Trip_runId_idx" ON "Trip"("runId");

-- CreateIndex
CREATE INDEX "TripExpense_runExpenseId_idx" ON "TripExpense"("runExpenseId");

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_runId_fkey" FOREIGN KEY ("runId") REFERENCES "Run"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Run" ADD CONSTRAINT "Run_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Run" ADD CONSTRAINT "Run_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RunExpense" ADD CONSTRAINT "RunExpense_runId_fkey" FOREIGN KEY ("runId") REFERENCES "Run"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripExpense" ADD CONSTRAINT "TripExpense_runExpenseId_fkey" FOREIGN KEY ("runExpenseId") REFERENCES "RunExpense"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The run's report is all there or not at all, and runs in order: the car is taken before it's brought back, and the
-- odometer never goes back.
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

-- A trip in a run that isn't the last ends at its drop-off: the next trip's part of the outing starts there.
ALTER TABLE "TripReport" DROP CONSTRAINT "TripReport_chronology";
ALTER TABLE "TripReport" ADD CONSTRAINT "TripReport_chronology" CHECK (
    "startedAt" <= "pickupAt" AND "pickupAt" < "dropoffAt"
    AND ("dropoffAt" < "endedAt" OR ("dropoffMileage" IS NOT NULL AND "dropoffAt" = "endedAt"))
);
