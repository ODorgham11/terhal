-- CreateTable
CREATE TABLE "AnalyticsDocument" (
    "id" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "month" INTEGER NOT NULL,
    "year" INTEGER NOT NULL,
    "size" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AnalyticsDocument_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AnalyticsDocument_key_key" ON "AnalyticsDocument"("key");

-- CreateIndex
CREATE UNIQUE INDEX "AnalyticsDocument_year_month_key" ON "AnalyticsDocument"("year", "month");

-- A real calendar month, and a workbook with something in it.
ALTER TABLE "AnalyticsDocument" ADD CONSTRAINT "AnalyticsDocument_month"
    CHECK ("month" BETWEEN 1 AND 12 AND "year" BETWEEN 2000 AND 9999 AND "size" > 0);

-- CreateTable
CREATE TABLE "MileageReport" (
    "id" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "milestone" INTEGER NOT NULL,
    "fromMileage" INTEGER NOT NULL,
    "trips" INTEGER NOT NULL,
    "distance" INTEGER NOT NULL,
    "revenue" DECIMAL(12,2) NOT NULL,
    "costs" DECIMAL(12,2) NOT NULL,
    "bucket" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MileageReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MileageReport_key_key" ON "MileageReport"("key");

-- CreateIndex
CREATE UNIQUE INDEX "MileageReport_vehicleId_milestone_key" ON "MileageReport"("vehicleId", "milestone");

-- AddForeignKey
ALTER TABLE "MileageReport" ADD CONSTRAINT "MileageReport_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A 10,000 km mark, a stretch of at most 10,000 km ending at it, figures that can't be negative, and a workbook with
-- something in it.
ALTER TABLE "MileageReport" ADD CONSTRAINT "MileageReport_range"
    CHECK ("milestone" > 0 AND "milestone" % 10000 = 0
        AND "fromMileage" >= "milestone" - 10000 AND "fromMileage" < "milestone"
        AND "trips" >= 0 AND "distance" >= 0 AND "revenue" >= 0 AND "costs" >= 0 AND "size" > 0);
