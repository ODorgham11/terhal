-- An email to a trip's booker when staff move its pickup to another time.

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'PICKUP_CHANGED' BEFORE 'TRIP_REMINDER';
