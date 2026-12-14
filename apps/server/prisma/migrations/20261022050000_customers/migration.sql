-- CreateEnum
CREATE TYPE "CustomerStatus" AS ENUM ('UNVERIFIED', 'ACTIVE', 'SUSPENDED', 'DELETED');

-- CreateEnum
CREATE TYPE "VerificationMethod" AS ENUM ('WHATSAPP', 'EMAIL');

-- CreateTable
CREATE TABLE "Customer" (
    "id" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "status" "CustomerStatus" NOT NULL DEFAULT 'UNVERIFIED',
    "locale" "Locale" NOT NULL DEFAULT 'ar',
    "search" TEXT NOT NULL DEFAULT '',
    "passwordHash" TEXT NOT NULL,
    "verificationHash" TEXT,
    "verificationExpiresAt" TIMESTAMP(3),
    "verificationAttempts" INTEGER NOT NULL DEFAULT 0,
    "verificationMethod" "VerificationMethod",
    "pendingEmail" TEXT,
    "pendingPhone" TEXT,
    "verifiedVia" "VerificationMethod",
    "verifiedAt" TIMESTAMP(3),
    "emailVerifiedAt" TIMESTAMP(3),
    "phoneVerifiedAt" TIMESTAMP(3),
    "passwordResetHash" TEXT,
    "passwordResetExpiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerSession" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "refreshToken" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "ipAddress" TEXT,
    "userAgent" TEXT,

    CONSTRAINT "CustomerSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GuestSession" (
    "id" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "locale" "Locale" NOT NULL DEFAULT 'ar',
    "tokenHash" TEXT NOT NULL,
    "verificationHash" TEXT,
    "verificationExpiresAt" TIMESTAMP(3),
    "verificationAttempts" INTEGER NOT NULL DEFAULT 0,
    "verifiedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GuestSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Customer_email_idx" ON "Customer"("email");

-- CreateIndex
CREATE INDEX "Customer_phone_idx" ON "Customer"("phone");

-- CreateIndex
CREATE INDEX "Customer_createdAt_id_idx" ON "Customer"("createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "Customer_status_createdAt_id_idx" ON "Customer"("status", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "Customer_passwordResetHash_key" ON "Customer"("passwordResetHash");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerSession_refreshToken_key" ON "CustomerSession"("refreshToken");

-- CreateIndex
CREATE INDEX "CustomerSession_customerId_idx" ON "CustomerSession"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "GuestSession_tokenHash_key" ON "GuestSession"("tokenHash");

-- CreateIndex
CREATE INDEX "GuestSession_phone_idx" ON "GuestSession"("phone");

-- AddForeignKey
ALTER TABLE "CustomerSession" ADD CONSTRAINT "CustomerSession_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Search text for staff and admins looking a customer up by name, phone or email (search_normalize).
CREATE FUNCTION "customer_search"() RETURNS trigger AS $$
BEGIN
    NEW."search" := search_normalize(
        NEW."firstName" || ' ' || NEW."lastName" || ' ' || NEW."phone" || ' ' || NEW."email"
    );
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Customer_search"
    BEFORE INSERT OR UPDATE OF "firstName", "lastName", "phone", "email", "search" ON "Customer"
    FOR EACH ROW EXECUTE FUNCTION "customer_search"();

-- A customer changes their email or their phone at a time: one code is stored, so it can only confirm one of them.
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_one_pending_change"
    CHECK (num_nonnulls("pendingEmail", "pendingPhone") <= 1);

-- A verified email or phone belongs to one customer. Unverified ones aren't unique, so a typo or someone else's number
-- never blocks its owner from signing up; only verified ones can be signed in with.
CREATE UNIQUE INDEX "Customer_verified_email" ON "Customer" ("email") WHERE "emailVerifiedAt" IS NOT NULL;
CREATE UNIQUE INDEX "Customer_verified_phone" ON "Customer" ("phone") WHERE "phoneVerifiedAt" IS NOT NULL;

-- One sign up waits on a given email or phone at a time (the contact its code went to), so the code finds one account.
-- A new sign up for it replaces the old one (customer-sign-up.ts).
CREATE UNIQUE INDEX "Customer_pending_email" ON "Customer" ("email")
    WHERE "status" = 'UNVERIFIED' AND "verificationMethod" = 'EMAIL';
CREATE UNIQUE INDEX "Customer_pending_phone" ON "Customer" ("phone")
    WHERE "status" = 'UNVERIFIED' AND "verificationMethod" = 'WHATSAPP';

-- An active account was confirmed through at least one of its contacts.
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_active_verified"
    CHECK ("status" <> 'ACTIVE' OR num_nonnulls("emailVerifiedAt", "phoneVerifiedAt") >= 1);

-- Wrong codes are counted up from zero.
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_verificationAttempts_nonnegative"
    CHECK ("verificationAttempts" >= 0);
ALTER TABLE "GuestSession" ADD CONSTRAINT "GuestSession_verificationAttempts_nonnegative"
    CHECK ("verificationAttempts" >= 0);

-- Searching a customer by part of their name, phone or email (see Location_search_trgm_idx).
CREATE INDEX "Customer_search_trgm_idx" ON "Customer" USING gin ("search" gin_trgm_ops);
