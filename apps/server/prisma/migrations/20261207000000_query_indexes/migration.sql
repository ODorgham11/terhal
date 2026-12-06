-- The indexes left over from docs/performance.md (Database 3, 4 and 7). Only adds indexes (and replaces TripEvent's
-- tripId index with one that also serves its order), so it's safe to ship on its own.

-- The customer list, newest first, on its own and filtered by status (customers/application/views.ts).
CREATE INDEX "Customer_createdAt_id_idx" ON "Customer"("createdAt" DESC, "id" DESC);
CREATE INDEX "Customer_status_createdAt_id_idx" ON "Customer"("status", "createdAt" DESC, "id" DESC);

-- An admin's live sessions (identity/application/sessions.ts).
CREATE INDEX "AdminSession_adminId_revokedAt_idx" ON "AdminSession"("adminId", "revokedAt");

-- A trip's history in order (getTrip): built before the tripId index it replaces is dropped.
CREATE INDEX "TripEvent_tripId_createdAt_id_idx" ON "TripEvent"("tripId", "createdAt", "id");
DROP INDEX "TripEvent_tripId_idx";

-- Foreign keys without an index: deleting or checking a parent scans the child otherwise.
CREATE INDEX "Trip_staffId_idx" ON "Trip"("staffId");
CREATE INDEX "Trip_classId_idx" ON "Trip"("classId");
CREATE INDEX "Trip_pickupId_idx" ON "Trip"("pickupId");
CREATE INDEX "Trip_dropoffId_idx" ON "Trip"("dropoffId");
CREATE INDEX "TripEvent_staffId_idx" ON "TripEvent"("staffId");
CREATE INDEX "Run_vehicleId_idx" ON "Run"("vehicleId");
CREATE INDEX "DriverTransaction_staffId_idx" ON "DriverTransaction"("staffId");
CREATE INDEX "VehicleImageUpload_staffId_idx" ON "VehicleImageUpload"("staffId");
CREATE INDEX "AdminInvitation_invitorId_idx" ON "AdminInvitation"("invitorId");
CREATE INDEX "StaffInvitation_invitorId_idx" ON "StaffInvitation"("invitorId");
CREATE INDEX "Pricing_toId_idx" ON "Pricing"("toId");
CREATE INDEX "Pricing_classId_idx" ON "Pricing"("classId");

-- Searching inside text (contains, which is LIKE or ILIKE '%…%') can't use a B-tree. Trigram indexes serve it for 3
-- characters and more: trips by code, client name and phone (trips/application/queries.ts), customers and locations by
-- their normalized search column. Not in schema.prisma (Prisma can't declare operator classes without a preview
-- feature), like the partial indexes before them.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX "Trip_code_trgm_idx" ON "Trip" USING gin ("code" gin_trgm_ops);
CREATE INDEX "Trip_clientName_trgm_idx" ON "Trip" USING gin ("clientName" gin_trgm_ops);
CREATE INDEX "Trip_clientPhone_trgm_idx" ON "Trip" USING gin ("clientPhone" gin_trgm_ops);
CREATE INDEX "Customer_search_trgm_idx" ON "Customer" USING gin ("search" gin_trgm_ops);
CREATE INDEX "Location_search_trgm_idx" ON "Location" USING gin ("search" gin_trgm_ops);
