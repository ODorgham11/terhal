-- Automatic start and end: on by default, and a trip's expected duration, which it needs before the jobs act on it.
ALTER TABLE "Trip" ADD COLUMN "autoRun" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "durationMinutes" INTEGER;

-- A duration is a positive number of minutes, at most two days (the contracts' TRIP_DURATION_MAX_MINUTES).
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_duration_range" CHECK (
    "durationMinutes" IS NULL OR ("durationMinutes" > 0 AND "durationMinutes" <= 2880)
);
