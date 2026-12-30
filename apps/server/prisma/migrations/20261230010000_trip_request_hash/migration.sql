-- What a booking asked for, hashed, so its Idempotency-Key sent again with other details isn't taken for a retry.

-- AlterTable
ALTER TABLE "Trip" ADD COLUMN "requestHash" TEXT;
