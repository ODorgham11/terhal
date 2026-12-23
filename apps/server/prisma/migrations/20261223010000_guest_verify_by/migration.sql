-- Where a guest's code went, and so which of their contacts they've proved is theirs: the one that says who they are.
-- Every session so far confirmed its phone on WhatsApp. The default is for them, and for the version still running while
-- this is applied, which only sends codes on WhatsApp; the new one always says which.

-- AlterTable
ALTER TABLE "GuestSession" ADD COLUMN     "verifyBy" "VerificationMethod" NOT NULL DEFAULT 'WHATSAPP';

-- CreateIndex
CREATE INDEX "GuestSession_email_idx" ON "GuestSession"("email");
