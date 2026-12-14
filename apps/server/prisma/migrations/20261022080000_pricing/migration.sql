-- CreateTable
CREATE TABLE "Pricing" (
    "id" TEXT NOT NULL,
    "fromId" TEXT NOT NULL,
    "toId" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "car" "CarBody" NOT NULL,
    "price" DECIMAL(12,2) NOT NULL,
    "roundTripPrice" DECIMAL(12,2),
    "returnOfId" TEXT,
    "returnMultiplier" DECIMAL(4,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Pricing_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Pricing_returnOfId_key" ON "Pricing"("returnOfId");

-- CreateIndex
CREATE INDEX "Pricing_toId_idx" ON "Pricing"("toId");

-- CreateIndex
CREATE INDEX "Pricing_classId_idx" ON "Pricing"("classId");

-- CreateIndex
CREATE UNIQUE INDEX "Pricing_fromId_toId_classId_car_key" ON "Pricing"("fromId", "toId", "classId", "car");

-- AddForeignKey
ALTER TABLE "Pricing" ADD CONSTRAINT "Pricing_fromId_fkey" FOREIGN KEY ("fromId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pricing" ADD CONSTRAINT "Pricing_toId_fkey" FOREIGN KEY ("toId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pricing" ADD CONSTRAINT "Pricing_classId_fkey" FOREIGN KEY ("classId") REFERENCES "TripClass"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pricing" ADD CONSTRAINT "Pricing_returnOfId_fkey" FOREIGN KEY ("returnOfId") REFERENCES "Pricing"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Prices are Egyptian pounds, positive and below a sanity cap.
ALTER TABLE "Pricing" ADD CONSTRAINT "Pricing_price_positive" CHECK ("price" > 0 AND "price" <= 1000000);

-- A round trip costs more than the one-way, so its return leg has a price, and never more than two one-ways
-- (docs/decisions.md, Round-trip prices).
ALTER TABLE "Pricing" ADD CONSTRAINT "Pricing_round_trip_range"
    CHECK ("roundTripPrice" IS NULL OR ("roundTripPrice" > "price" AND "roundTripPrice" <= 2 * "price"));

-- A route priced both ways can keep its two directions linked: the way back points at the way there and holds the
-- multiplier between them (docs/decisions.md, Linked return prices). The link and its multiplier come together.
ALTER TABLE "Pricing" ADD CONSTRAINT "Pricing_return_link"
    CHECK (("returnOfId" IS NULL) = ("returnMultiplier" IS NULL));
ALTER TABLE "Pricing" ADD CONSTRAINT "Pricing_return_multiplier_range"
    CHECK ("returnMultiplier" IS NULL OR ("returnMultiplier" > 0 AND "returnMultiplier" <= 10));

-- CreateTable
CREATE TABLE "ExtraRates" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "extraStop" DECIMAL(12,2) NOT NULL,
    "waitingHour" DECIMAL(12,2) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExtraRates_pkey" PRIMARY KEY ("id")
);

-- One row of rates for every route (docs/decisions.md, Extras), zero or more, below the price cap.
ALTER TABLE "ExtraRates" ADD CONSTRAINT "ExtraRates_single" CHECK ("id" = 1);
ALTER TABLE "ExtraRates" ADD CONSTRAINT "ExtraRates_range" CHECK (
    "extraStop" >= 0 AND "extraStop" <= 1000000 AND "waitingHour" >= 0 AND "waitingHour" <= 1000000
);
