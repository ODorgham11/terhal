-- An internal driver needs a licence number and expiry; an external one can go without (docs/decisions.md, Licences).
-- Prisma can't express this, so the database holds it. NOT VALID: rows from before aren't checked until they're next
-- changed.
ALTER TABLE "Driver" ADD CONSTRAINT "Driver_internal_license"
    CHECK ("isExternal" OR ("licenseNumber" IS NOT NULL AND "licenseExpiresAt" IS NOT NULL)) NOT VALID;
