import type { Pin } from "./locations";
import { PICKUP_GRID_MINUTES } from "./trips";

// How early the way back of a booking can start (B2): not before the car could have reached where the way there ends.
// Shared by the API and the site, so the site only offers times the API takes.

const EARTH_RADIUS = 6_371_008.8;
const radians = (degrees: number) => (degrees * Math.PI) / 180;

// Great-circle distance in meters. The coverage query computes the same in SQL.
export const haversine = (a: Pin, b: Pin) => {
  const h =
    Math.sin(radians(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(radians(a.latitude)) *
      Math.cos(radians(b.latitude)) *
      Math.sin(radians(b.longitude - a.longitude) / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
};

// Straight-line meters covered per minute of driving: about 90 km/h on roads a quarter longer than the straight line,
// which puts Alexandria to Cairo at 2.5 hours. On the quick side on purpose: it only rules out what can't be done.
const STRAIGHT_METERS_PER_MINUTE = 1_200;
export const MIN_RETURN_GAP_MINUTES = 60;

// The first quarter hour a return can pick up at, for an outbound picked up at `pickup` and driving `from` one pin `to`
// the other.
export const earliestReturn = (pickup: Date, from: Pin, to: Pin) => {
  const drive = Math.max(MIN_RETURN_GAP_MINUTES, haversine(from, to) / STRAIGHT_METERS_PER_MINUTE);
  const grid = PICKUP_GRID_MINUTES * 60_000;
  return new Date(Math.ceil((pickup.getTime() + drive * 60_000) / grid) * grid);
};
