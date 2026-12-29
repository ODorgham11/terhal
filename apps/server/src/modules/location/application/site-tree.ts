import { createHash } from "node:crypto";
import type { SiteLocationOutlines, SiteLocations } from "@terhal/contracts";
import { prisma } from "../../../platform/db/prisma";
import { boundariesOf, withBoundary } from "./queries";
import { cached } from "../../../platform/cache/cache";
import { LOOKUP_TAG, LOOKUP_TTL } from "../../../platform/cache/tags";

// Where the governorate outlines come from, to show with the map (docs/decisions.md, "Governorate outlines").
export const OUTLINES_ATTRIBUTION =
  "Governorate outlines: geoBoundaries (geoboundaries.org), from © OpenStreetMap contributors, ODbL 1.0.";

const hash = (value: string) => createHash("sha256").update(value).digest("base64url").slice(0, 22);

// The tree's version (the L8 assessment): a hash of the latest updatedAt and the row count. Locations are never hard
// deleted and a soft delete or a restore bumps updatedAt, so any change gives a new version; the seed bumps it too when
// it writes an outline. Cached, and forgotten whenever a location is written (the seed's raw writes forget it by hand).
//
// SHAPE is part of it: raise it when the response gains or loses a field, or browsers holding the old one would be told
// it's unchanged (304) until a location is next written.
const SHAPE = 2;
export const treeVersion = async () => {
  const rows = await cached(
    "locations:version",
    { ttl: LOOKUP_TTL, tags: [LOOKUP_TAG.locations] },
    async () => {
      const [row] = await prisma.$queryRaw<{ latest: Date | null; count: number }[]>`
        SELECT max("updatedAt") AS "latest", count(*)::int AS "count" FROM "Location"`;
      return hash(`${row?.latest?.toISOString() ?? "none"}:${String(row?.count ?? 0)}`);
    },
  );
  return hash(`${String(SHAPE)}:${rows}`);
};

interface Built {
  version: string;
  tree: string;
  outlines: string;
  outlinesVersion: string;
}

// The serialized responses for the latest version only, kept in memory: building them is a few queries, serving them
// from here is none. Each server process keeps its own.
let built: Built | null = null;

const build = async (version: string): Promise<Built> => {
  const [rows, boundaries] = await Promise.all([
    prisma.location.findMany({
      where: { deletedAt: null },
      orderBy: [{ locality: "asc" }, { nameEn: "asc" }, { id: "asc" }],
      select: {
        id: true,
        parentId: true,
        locality: true,
        nameEn: true,
        nameAr: true,
        latitude: true,
        longitude: true,
        radius: true,
        flexible: true,
      },
    }),
    boundariesOf("live"),
  ]);
  const pins = await withBoundary(rows.filter((row) => row.flexible).map((row) => row.id));

  const outlines: SiteLocationOutlines = {
    data: [...boundaries].map(([id, boundary]) => ({ id, boundary })),
    attribution: OUTLINES_ATTRIBUTION,
  };
  const outlinesBody = JSON.stringify(outlines);
  const outlinesVersion = hash(outlinesBody);

  const tree: SiteLocations = {
    data: rows.map((row) => ({
      id: row.id,
      parentId: row.parentId,
      locality: row.locality,
      nameEn: row.nameEn,
      nameAr: row.nameAr,
      center:
        row.latitude !== null && row.longitude !== null && row.radius !== null
          ? { latitude: Number(row.latitude), longitude: Number(row.longitude), radius: row.radius }
          : null,
      flexible: row.flexible,
      pin: pins.get(row.id) ?? null,
    })),
    outlinesVersion,
  };

  return { version, tree: JSON.stringify(tree), outlines: outlinesBody, outlinesVersion };
};

// The live tree and outlines at their current version, rebuilt only when the version moved.
export const siteTree = async () => {
  const version = await treeVersion();
  if (built?.version !== version) built = await build(version);
  return built;
};
