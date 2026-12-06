-- A route priced both ways can keep its two directions linked: the way back points at the way there and holds the
-- multiplier between them (docs/decisions.md, Linked return prices).

-- AlterTable
ALTER TABLE "Pricing" ADD COLUMN "returnOfId" TEXT,
ADD COLUMN "returnMultiplier" DECIMAL(4,2);

-- CreateIndex
CREATE UNIQUE INDEX "Pricing_returnOfId_key" ON "Pricing"("returnOfId");

-- AddForeignKey
ALTER TABLE "Pricing" ADD CONSTRAINT "Pricing_returnOfId_fkey" FOREIGN KEY ("returnOfId") REFERENCES "Pricing"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The link and its multiplier come together. Prisma can't express these, so the database holds them.
ALTER TABLE "Pricing" ADD CONSTRAINT "Pricing_return_link"
    CHECK (("returnOfId" IS NULL) = ("returnMultiplier" IS NULL));

ALTER TABLE "Pricing" ADD CONSTRAINT "Pricing_return_multiplier_range"
    CHECK ("returnMultiplier" IS NULL OR ("returnMultiplier" > 0 AND "returnMultiplier" <= 10));
