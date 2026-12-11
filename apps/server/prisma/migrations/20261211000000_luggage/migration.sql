-- A bag can go in any space at least its size (a medium bag in a large bag's space, a small one in either), and each
-- seat nobody sits in takes one medium or small bag. Before, each size was capped on its own, so one passenger with two
-- medium bags couldn't book a sedan. The same rule as fitsCar in the contracts (packages/contracts/src/cars.ts); a server
-- test keeps the two in step.
ALTER TABLE "Trip" DROP CONSTRAINT "Trip_fits_car";

ALTER TABLE "Trip" ADD CONSTRAINT "Trip_fits_car" CHECK (
    "passengers" >= 1 AND "smallLuggage" >= 0 AND "mediumLuggage" >= 0 AND "largeLuggage" >= 0
    AND CASE "car"
        WHEN 'SEDAN' THEN "passengers" <= 4 AND "largeLuggage" <= 2
            AND "largeLuggage" + "mediumLuggage" <= 3 + (4 - "passengers")
            AND "largeLuggage" + "mediumLuggage" + "smallLuggage" <= 5 + (4 - "passengers")
        WHEN 'SUV' THEN "passengers" <= 6 AND "largeLuggage" <= 3
            AND "largeLuggage" + "mediumLuggage" <= 5 + (6 - "passengers")
            AND "largeLuggage" + "mediumLuggage" + "smallLuggage" <= 8 + (6 - "passengers")
        WHEN 'MINIVAN' THEN "passengers" <= 7 AND "largeLuggage" <= 4
            AND "largeLuggage" + "mediumLuggage" <= 7 + (7 - "passengers")
            AND "largeLuggage" + "mediumLuggage" + "smallLuggage" <= 11 + (7 - "passengers")
        WHEN 'VAN' THEN "passengers" <= 14 AND "largeLuggage" <= 8
            AND "largeLuggage" + "mediumLuggage" <= 14 + (14 - "passengers")
            AND "largeLuggage" + "mediumLuggage" + "smallLuggage" <= 22 + (14 - "passengers")
    END
);
