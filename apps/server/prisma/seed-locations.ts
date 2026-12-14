// Loads everything the platform serves: Egypt's 27 governorates and their outlines, then the client's places under them
// (src/modules/location/domain/places.ts), with Cairo, Giza and Alexandria bookable as a whole. Run with
//   pnpm --filter @terhal/server db:seed:locations <path to the GeoJSON>
// The file is geoBoundaries' ADM1 release for Egypt (gbOpen, derived from OpenStreetMap, ODbL 1.0), not kept in the repo:
//   curl -L -o egypt-adm1.geojson \
//     https://github.com/wmgeolab/geoBoundaries/raw/9469f09/releaseData/gbOpen/EGY/ADM1/geoBoundaries-EGY-ADM1.geojson
// (https://www.geoboundaries.org/api/current/gbOpen/EGY/ADM1/ names the current file as gjDownloadURL.)
// Idempotent: governorates and places are matched by name and created when missing; an outline is only written when it
// changed, and a place already there (its center or radius perhaps corrected by staff) is left alone.
// Outlines are simplified to at most 300 points, rounded to 5 decimals, and only a multipolygon's largest part is kept.
import { readFile } from "node:fs/promises";
import { seedLocations, type GovernorateFeature } from "../src/modules/location/index";
import { exitScript } from "../src/platform/lifecycle/exit-script";

interface FeatureCollection {
  type?: string;
  features: {
    properties: { shapeISO?: string } | null;
    geometry: GovernorateFeature["geometry"] | null;
  }[];
}

const main = async () => {
  const path = process.argv[2] ?? process.env.GOVERNORATES_GEOJSON;
  if (!path) {
    throw new Error(
      "Pass the geoBoundaries GeoJSON's path (or set GOVERNORATES_GEOJSON). See the top of prisma/seed-locations.ts.",
    );
  }

  const collection = JSON.parse(await readFile(path, "utf8")) as FeatureCollection;
  if (collection.type !== "FeatureCollection") {
    throw new Error(`${path} isn't a GeoJSON FeatureCollection.`);
  }

  const features = collection.features.flatMap(({ properties, geometry }): GovernorateFeature[] =>
    properties?.shapeISO && (geometry?.type === "Polygon" || geometry?.type === "MultiPolygon")
      ? [{ iso: properties.shapeISO, geometry }]
      : [],
  );

  const { governorates, places } = await seedLocations(features);
  console.log(`Governorates created: ${governorates.created.join(", ") || "none"}.`);
  console.log(`Outlines written: ${governorates.outlined.join(", ") || "none"}.`);
  console.log(`Outlines unchanged: ${String(governorates.unchanged.length)}.`);
  if (governorates.missing.length > 0) {
    console.log(`No outline in the file for: ${governorates.missing.join(", ")}.`);
    process.exitCode = 1;
  }
  console.log(`Places created: ${places.created.join(", ") || "none"}.`);
  console.log(`Places already there: ${String(places.existing.length)}.`);
  console.log(`Bookable as a whole: ${places.flexible.join(", ") || "no change"}.`);
};

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(exitScript);
