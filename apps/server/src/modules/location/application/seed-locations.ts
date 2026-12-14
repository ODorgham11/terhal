import { auditActions } from "@terhal/contracts";
import { forget } from "../../../platform/cache/cache";
import { LOOKUP_TAG } from "../../../platform/cache/tags";
import { prisma } from "../../../platform/db/prisma";
import { recordAudit } from "../../audit/index";
import { flexibleGovernorates, places, type Place } from "../domain/places";
import {
  SEED_TRANSACTION,
  seedGovernorates,
  type GovernorateFeature,
  type SeedResult,
} from "./seed-governorates";

export interface PlacesResult {
  created: string[];
  existing: string[];
  // Governorates turned bookable as a whole.
  flexible: string[];
}

// A governorate's live row, by its English name.
const governorateId = async (nameEn: string) => {
  const [row] = await prisma.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Location"
    WHERE "locality" = 'GOVERNORATE' AND "deletedAt" IS NULL
        AND search_normalize("nameEn") = search_normalize(${nameEn})
    ORDER BY "createdAt" LIMIT 1`;
  if (!row) throw new Error(`There's no ${nameEn} governorate: seed the governorates first.`);
  return row.id;
};

// Adds the client's places (domain/places.ts) as districts under their governorates. Idempotent: a place already there
// under its governorate, by either name, is left as it is, so a center or radius staff corrected is never overwritten.
export const seedPlaces = async (
  list: readonly Place[] = places,
  flexible: readonly string[] = flexibleGovernorates,
): Promise<PlacesResult> => {
  const result: PlacesResult = { created: [], existing: [], flexible: [] };
  const parents = new Map<string, string>();
  for (const name of new Set(list.map((item) => item.governorate))) {
    parents.set(name, await governorateId(name));
  }

  for (const item of list) {
    const parentId = parents.get(item.governorate) ?? "";
    await prisma.$transaction(async (tx) => {
      const [existing] = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Location"
        WHERE "parentId" = ${parentId} AND "deletedAt" IS NULL
            AND (search_normalize("nameEn") = search_normalize(${item.nameEn})
                OR search_normalize("nameAr") = search_normalize(${item.nameAr}))
        LIMIT 1 FOR UPDATE`;
      if (existing) {
        result.existing.push(item.nameEn);
        return;
      }
      const data = {
        parentId,
        locality: "DISTRICT" as const,
        nameEn: item.nameEn,
        nameAr: item.nameAr,
        latitude: item.latitude,
        longitude: item.longitude,
        radius: item.radius,
      };
      const { id } = await tx.location.create({ data, select: { id: true } });
      await recordAudit(
        {
          action: auditActions.LOCATION_CREATED,
          entityType: "Location",
          entityId: id,
          after: { ...data, source: "seed" },
        },
        tx,
      );
      result.created.push(item.nameEn);
    }, SEED_TRANSACTION);
  }

  for (const name of flexible) {
    const id = await governorateId(name);
    // Only one with an outline can be flexible (the Location_flexible check), and one already flexible stays as it is.
    const { count } = await prisma.location.updateMany({
      where: { id, flexible: false },
      data: { flexible: true },
    });
    if (count === 0) continue;
    await recordAudit({
      action: auditActions.LOCATION_UPDATED,
      entityType: "Location",
      entityId: id,
      after: { flexible: true, source: "seed" },
    });
    result.flexible.push(name);
  }

  if (result.created.length > 0 || result.flexible.length > 0) await forget(LOOKUP_TAG.locations);
  return result;
};

// Everything the platform serves, from nothing: the governorates and their outlines, then the client's places under
// them. Safe to run again.
export const seedLocations = async (
  features: readonly GovernorateFeature[],
): Promise<{ governorates: SeedResult; places: PlacesResult }> => {
  const governorates = await seedGovernorates(features);
  return { governorates, places: await seedPlaces() };
};
