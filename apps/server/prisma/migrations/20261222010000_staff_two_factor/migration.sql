-- Two-factor sign in for staff whose permissions need it. Every column is nullable and nothing reads the table
-- differently without them, so the version still running while this is applied keeps working.

-- AlterTable
ALTER TABLE "Staff" ADD COLUMN     "pendingTotpSecret" TEXT,
ADD COLUMN     "totpEnabledAt" TIMESTAMP(3),
ADD COLUMN     "totpLastUsedStep" INTEGER,
ADD COLUMN     "totpSecret" TEXT;

-- A TOTP step is a count of 30-second periods since 1970: never negative (as on Admin).
ALTER TABLE "Staff" ADD CONSTRAINT "Staff_totpLastUsedStep_nonnegative"
    CHECK ("totpLastUsedStep" IS NULL OR "totpLastUsedStep" >= 0);
