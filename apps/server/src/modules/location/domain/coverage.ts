import { MAX_RADIUS, type Pin } from "@terhal/contracts";

// Great-circle distance in meters, for tests and the seed: the coverage query computes the same in SQL.
export { haversine } from "@terhal/contracts";

// A little under the true 111.2 km, so the box errs wide.
const METERS_PER_DEGREE_LATITUDE = 111_000;

// The latitude and longitude ranges any circle that could contain `pin` has its center in, so the coverage query only
// measures distances to nearby centers. Generous on purpose: it's a prefilter, the haversine distance decides.
export const boundingBox = ({ latitude, longitude }: Pin, radius = MAX_RADIUS) => {
  const latitudeSpan = radius / METERS_PER_DEGREE_LATITUDE;
  const longitudeSpan = latitudeSpan / Math.max(Math.cos((latitude * Math.PI) / 180), 0.01);
  return {
    minLatitude: latitude - latitudeSpan,
    maxLatitude: latitude + latitudeSpan,
    minLongitude: longitude - longitudeSpan,
    maxLongitude: longitude + longitudeSpan,
  };
};
