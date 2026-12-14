import { beforeEach, describe, expect, it } from "vitest";
import { governorates } from "../../../src/modules/location/domain/governorates";
import { flexibleGovernorates, places } from "../../../src/modules/location/domain/places";
import { seedLocations, type GovernorateFeature } from "../../../src/modules/location/index";
import { prisma } from "../../../src/platform/db/prisma";
import { resetDatabase } from "../../support/database";

beforeEach(async () => {
  await resetDatabase();
});

// A square outline around a center, enough for a governorate to be flexible.
const square = (iso: string, longitude: number, latitude: number): GovernorateFeature => ({
  iso,
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [longitude - 0.3, latitude - 0.3],
        [longitude + 0.3, latitude - 0.3],
        [longitude + 0.3, latitude + 0.3],
        [longitude - 0.3, latitude + 0.3],
        [longitude - 0.3, latitude - 0.3],
      ],
    ],
  },
});
const outlines = [
  square("EG-C", 31.25, 30.05),
  square("EG-GZ", 31.0, 29.95),
  square("EG-ALX", 29.9, 31.2),
];

describe("the client's places", () => {
  it("each sit in a known governorate, once, inside Egypt, with a sensible radius", () => {
    const names = new Set<string>(governorates.map((governorate) => governorate.nameEn));
    for (const place of places) {
      expect(names.has(place.governorate), place.nameEn).toBe(true);
      expect(place.latitude).toBeGreaterThan(22);
      expect(place.latitude).toBeLessThan(31.7);
      expect(place.longitude).toBeGreaterThan(24.7);
      expect(place.longitude).toBeLessThan(36.9);
      expect(place.radius).toBeGreaterThanOrEqual(1000);
      expect(place.radius).toBeLessThanOrEqual(15_000);
    }
    const keys = places.map((place) => `${place.governorate}/${place.nameEn}`);
    expect(new Set(keys).size).toBe(keys.length);
    const arabic = places.map((place) => `${place.governorate}/${place.nameAr}`);
    expect(new Set(arabic).size).toBe(arabic.length);
    for (const name of flexibleGovernorates) expect(names.has(name)).toBe(true);
  });
});

describe("the locations seed", () => {
  it("adds the governorates, then the places under them, and makes Cairo, Giza and Alexandria flexible", async () => {
    const { governorates: seeded, places: added } = await seedLocations(outlines);

    expect(seeded.created).toHaveLength(27);
    expect(added.created).toHaveLength(places.length);
    expect(added.flexible.sort()).toEqual(["Alexandria", "Cairo", "Giza"]);

    const marina = await prisma.location.findFirstOrThrow({
      where: { nameEn: "Marina El Alamein" },
      include: { parent: { select: { nameEn: true } } },
    });
    expect(marina).toMatchObject({ locality: "DISTRICT", nameAr: "مارينا", radius: 6000 });
    expect(marina.parent?.nameEn).toBe("Matrouh");
    expect(
      (await prisma.location.findMany({ where: { flexible: true }, select: { nameEn: true } }))
        .map((row) => row.nameEn)
        .sort(),
    ).toEqual(["Alexandria", "Cairo", "Giza"]);
  });

  it("changes nothing the second time, and keeps what staff corrected", async () => {
    await seedLocations(outlines);
    await prisma.location.updateMany({ where: { nameEn: "Hurghada" }, data: { radius: 14_000 } });
    const count = await prisma.location.count();

    const { governorates: seeded, places: added } = await seedLocations(outlines);
    expect(seeded.created).toEqual([]);
    expect(added).toEqual({
      created: [],
      existing: places.map((place) => place.nameEn),
      flexible: [],
    });
    expect(await prisma.location.count()).toBe(count);
    expect((await prisma.location.findFirstOrThrow({ where: { nameEn: "Hurghada" } })).radius).toBe(
      14_000,
    );
  });
});
