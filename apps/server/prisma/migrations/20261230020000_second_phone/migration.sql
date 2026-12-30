-- A second phone number for drivers, customers and a trip's passenger, to call when the first doesn't answer.

-- AlterTable
ALTER TABLE "Driver" ADD COLUMN "secondPhone" TEXT;
ALTER TABLE "Customer" ADD COLUMN "secondPhone" TEXT;
ALTER TABLE "Trip" ADD COLUMN "clientSecondPhone" TEXT;

-- Customers are found by it too. Nobody has one yet, so the search text of the rows already there stays right.
CREATE OR REPLACE FUNCTION "customer_search"() RETURNS trigger AS $$
BEGIN
    NEW."search" := search_normalize(
        NEW."firstName" || ' ' || NEW."lastName" || ' ' || NEW."phone" || ' ' || NEW."email"
            || ' ' || coalesce(NEW."secondPhone", '')
    );
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER "Customer_search" ON "Customer";
CREATE TRIGGER "Customer_search"
    BEFORE INSERT OR UPDATE OF "firstName", "lastName", "phone", "secondPhone", "email", "search" ON "Customer"
    FOR EACH ROW EXECUTE FUNCTION "customer_search"();

-- And trips by the passenger's (see Trip_clientPhone_trgm_idx).
CREATE INDEX "Trip_clientSecondPhone_trgm_idx" ON "Trip" USING gin ("clientSecondPhone" gin_trgm_ops);
