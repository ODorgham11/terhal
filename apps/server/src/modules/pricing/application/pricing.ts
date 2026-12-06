import {
  auditActions,
  MAX_PRICE,
  normalizeSearch,
  type BulkPricing,
  type BulkPricingResult,
  type CarBody,
  type CreatePricing,
  type ListPricing,
  type PricingEntry,
  type PricingRow,
  type UpdatePricing,
  type ValidationIssue,
} from "@terhal/contracts";
import { Prisma } from "../../../../generated/prisma/client";
import { violatedUniqueIndex } from "../../../platform/db/errors";
import { prisma } from "../../../platform/db/prisma";
import { AppError } from "../../../platform/errors/app-error";
import { validationFailed } from "../../../platform/errors/validation";
import { recordAudit, recordAudits, type AuditActor, type AuditEntry } from "../../audit/index";
import { toCsv } from "../domain/csv";
import { entryKey, entryProblems, type EntryRefs, type Known } from "../domain/entries";

type Client = typeof prisma | Prisma.TransactionClient;

// A price row as raw queries read it.
interface PricedRow {
  id: string;
  fromId: string;
  toId: string;
  classId: string;
  car: CarBody;
  price: string;
}

const place = { select: { id: true, locality: true, nameEn: true, nameAr: true, deletedAt: true } };

const select = {
  id: true,
  car: true,
  price: true,
  updatedAt: true,
  from: place,
  to: place,
  class: { select: { id: true, nameEn: true, nameAr: true, archivedAt: true } },
  returnOfId: true,
  returnMultiplier: true,
  return: { select: { id: true, returnMultiplier: true } },
} satisfies Prisma.PricingSelect;

type Row = Prisma.PricingGetPayload<{ select: typeof select }>;

// A route priced both ways and kept linked (docs/decisions.md, Linked return prices): the way back holds the link and
// the multiplier, way back = way there × multiplier, and changing either price changes the other.
interface Link {
  partnerId: string;
  direction: "there" | "back";
  multiplier: string;
}

interface LinkColumns {
  returnOfId: string | null;
  returnMultiplier: Prisma.Decimal | null;
  return: { id: string; returnMultiplier: Prisma.Decimal | null } | null;
}

const linkOf = (row: LinkColumns): Link | null => {
  if (row.returnOfId && row.returnMultiplier) {
    return {
      partnerId: row.returnOfId,
      direction: "back",
      multiplier: row.returnMultiplier.toFixed(2),
    };
  }
  if (row.return?.returnMultiplier) {
    return {
      partnerId: row.return.id,
      direction: "there",
      multiplier: row.return.returnMultiplier.toFixed(2),
    };
  }
  return null;
};

const linkSelect = {
  returnOfId: true,
  returnMultiplier: true,
  return: { select: { id: true, returnMultiplier: true } },
} satisfies Prisma.PricingSelect;

const ONE = "1.00";

const roundPrice = (value: Prisma.Decimal) =>
  value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2);

// The partner's price from this row's: the way back is the way there times the multiplier, the way there the way back
// divided by it. Rounded half up to the piastre.
const partnerPrice = (price: string, link: Pick<Link, "direction" | "multiplier">) =>
  roundPrice(
    link.direction === "there"
      ? new Prisma.Decimal(price).times(link.multiplier)
      : new Prisma.Decimal(price).dividedBy(link.multiplier),
  );

// The worked-out price has to be a price too: at least a piastre and at most the cap.
const partnerPriceProblem = (price: string) =>
  Number(price) <= 0
    ? `The other direction would cost ${price}, which isn't a price. Raise the multiplier.`
    : Number(price) > MAX_PRICE
      ? `The other direction would cost ${price}, more than ${MAX_PRICE.toLocaleString("en")}. Lower the multiplier.`
      : undefined;

const toPlace = ({ deletedAt, ...rest }: Row["from"]) => ({ ...rest, deleted: deletedAt !== null });

// Prisma models never leave the server: every response is an explicit DTO.
const toRow = (row: Row): PricingRow => ({
  id: row.id,
  from: toPlace(row.from),
  to: toPlace(row.to),
  class: {
    id: row.class.id,
    nameEn: row.class.nameEn,
    nameAr: row.class.nameAr,
    archived: row.class.archivedAt !== null,
  },
  car: row.car,
  price: row.price.toFixed(2),
  link: linkOf(row),
  active: row.class.archivedAt === null && !row.from.deletedAt && !row.to.deletedAt,
  updatedAt: row.updatedAt.toISOString(),
});

// What the audit log keeps of a price row (P5: who changed it, when, and from what to what). A way back's link to the
// way there and its multiplier are kept while it's linked.
const snapshot = (
  entry: EntryRefs & {
    price: string;
    returnOfId?: string | null;
    returnMultiplier?: string | null;
  },
) => ({
  fromId: entry.fromId,
  toId: entry.toId,
  classId: entry.classId,
  car: entry.car,
  price: entry.price,
  ...(entry.returnOfId && {
    returnOfId: entry.returnOfId,
    returnMultiplier: entry.returnMultiplier,
  }),
});

const refsSelect = { fromId: true, toId: true, classId: true, car: true, price: true } as const;

// The same route the other way, with the same class and car body: the only row a price can be linked with.
const reverseKey = ({ fromId, toId, classId, car }: EntryRefs) => ({
  fromId_toId_classId_car: { fromId: toId, toId: fromId, classId, car },
});

// Locks price rows in id order, so two changes to a linked pair (one from each end) wait for each other instead of
// deadlocking.
const lockRows = async (tx: Prisma.TransactionClient, ids: string[]) => {
  if (ids.length === 0) return;
  await tx.$queryRaw`SELECT "id" FROM "Pricing" WHERE "id" = ANY(${ids}::text[]) ORDER BY "id" FOR UPDATE`;
};

// After a linked row's price changes, the other direction follows (audited when it changes). `path` names the field a
// price out of range is reported on.
const followPartner = async (
  tx: Prisma.TransactionClient,
  link: Link | null,
  price: string,
  actor: AuditActor,
  path = "price",
) => {
  if (!link) return;
  const next = partnerPrice(price, link);
  const problem = partnerPriceProblem(next);
  if (problem) throw validationFailed([issue(path, problem)]);

  const partner = await tx.pricing.findUniqueOrThrow({
    where: { id: link.partnerId },
    select: refsSelect,
  });
  const old = partner.price.toFixed(2);
  if (old === next) return;
  await tx.pricing.update({ where: { id: link.partnerId }, data: { price: next } });
  await recordAudit(
    {
      ...actor,
      action: auditActions.PRICING_UPDATED,
      entityType: "Pricing",
      entityId: link.partnerId,
      before: snapshot({ ...partner, price: old }),
      after: snapshot({ ...partner, price: next }),
    },
    tx,
  );
};

export const pricingNotFound = () =>
  new AppError({ code: "NOT_FOUND", status: 404, detail: "There's no price with this id." });

const pricingExists = () =>
  new AppError({
    code: "PRICING_EXISTS",
    status: 409,
    detail: "This route already has a price for this class and car body. Change that one instead.",
  });

const uniqueRow = async <T>(write: () => Promise<T>) => {
  try {
    return await write();
  } catch (error) {
    if (violatedUniqueIndex(error) === "Pricing_fromId_toId_classId_car_key") throw pricingExists();
    throw error;
  }
};

// The places and classes these entries point at, to check them before writing.
const knownFor = async (entries: readonly EntryRefs[], client: Client): Promise<Known> => {
  const placeIds = [...new Set(entries.flatMap((entry) => [entry.fromId, entry.toId]))];
  const classIds = [...new Set(entries.map((entry) => entry.classId))];
  const [places, classes] = await Promise.all([
    client.location.findMany({
      where: { id: { in: placeIds } },
      select: { id: true, locality: true, deletedAt: true },
    }),
    client.tripClass.findMany({
      where: { id: { in: classIds } },
      select: { id: true, archivedAt: true },
    }),
  ]);
  return {
    places: new Map(
      places.map((row) => [row.id, { locality: row.locality, deleted: row.deletedAt !== null }]),
    ),
    classes: new Map(classes.map((row) => [row.id, { archived: row.archivedAt !== null }])),
  };
};

const issue = (path: string, message: string): ValidationIssue => ({
  in: "json",
  path,
  code: "custom",
  message,
});

export const listPricing = async ({
  fromId,
  toId,
  classId,
  car,
  q,
  limit,
  cursor,
}: ListPricing) => {
  // Every word has to match either end's names, normalized like the location search.
  const words = q ? normalizeSearch(q).split(" ").filter(Boolean) : [];
  const rows = await prisma.pricing.findMany({
    where: {
      fromId,
      toId,
      classId,
      car,
      AND: words.map((word) => ({
        OR: [{ from: { search: { contains: word } } }, { to: { search: { contains: word } } }],
      })),
    },
    orderBy: [
      { from: { nameEn: "asc" } },
      { to: { nameEn: "asc" } },
      { class: { sortOrder: "asc" } },
      { car: "asc" },
      { id: "asc" },
    ],
    take: limit + 1,
    ...(cursor && { cursor: { id: cursor }, skip: 1 }),
    select,
  });
  const data = rows.slice(0, limit).map(toRow);
  return { data, nextCursor: rows.length > limit ? (data.at(-1)?.id ?? null) : null };
};

// Adds a price, and with bothWays the reverse direction too (P2 a), together or not at all. The two stay linked: the
// way back costs the way there times the multiplier (1 when left out), and changing either changes the other.
export const createPricing = async (input: CreatePricing, actor: AuditActor) =>
  uniqueRow(() =>
    prisma.$transaction(async (tx) => {
      const problems = entryProblems(input, await knownFor([input], tx));
      if (problems.length > 0) {
        throw validationFailed(problems.map(({ field, message }) => issue(field, message)));
      }

      const there = await tx.pricing.create({
        data: {
          fromId: input.fromId,
          toId: input.toId,
          classId: input.classId,
          car: input.car,
          price: input.price,
        },
        select,
      });
      await recordAudit(
        {
          ...actor,
          action: auditActions.PRICING_CREATED,
          entityType: "Pricing",
          entityId: there.id,
          after: snapshot(input),
        },
        tx,
      );
      if (!input.bothWays || input.fromId === input.toId) return { data: [toRow(there)] };

      const multiplier = input.multiplier ?? ONE;
      const back: PricingEntry & { returnOfId: string; returnMultiplier: string } = {
        ...input,
        fromId: input.toId,
        toId: input.fromId,
        price: partnerPrice(input.price, { direction: "there", multiplier }),
        returnOfId: there.id,
        returnMultiplier: multiplier,
      };
      const problem = partnerPriceProblem(back.price);
      if (problem) throw validationFailed([issue("multiplier", problem)]);

      const created = await tx.pricing.create({
        data: {
          fromId: back.fromId,
          toId: back.toId,
          classId: back.classId,
          car: back.car,
          price: back.price,
          returnOfId: back.returnOfId,
          returnMultiplier: back.returnMultiplier,
        },
        select,
      });
      await recordAudit(
        {
          ...actor,
          action: auditActions.PRICING_CREATED,
          entityType: "Pricing",
          entityId: created.id,
          after: snapshot(back),
        },
        tx,
      );
      // Read the way there again, so its response carries the link.
      const linked = await tx.pricing.findUniqueOrThrow({ where: { id: there.id }, select });
      return { data: [toRow(linked), toRow(created)] };
    }),
  );

// Changes a row's price, and its link with the same route the other way: bothWays true links them (adding the other
// row if it's missing, with this row as the way there), false unlinks them, left out keeps the link as it is. While
// linked, the other row's price follows this one. A different route, class or body is a different row.
export const updatePricing = async (
  id: string,
  { price, bothWays, multiplier }: UpdatePricing,
  actor: AuditActor,
) =>
  uniqueRow(() =>
    prisma.$transaction(async (tx) => {
      const refs = await tx.pricing.findUnique({ where: { id }, select: refsSelect });
      if (!refs) throw pricingNotFound();
      const sameEnds = refs.fromId === refs.toId;
      if (bothWays && sameEnds) {
        throw validationFailed([
          issue("bothWays", "A route from a place to itself has no other direction."),
        ]);
      }
      const reverse = sameEnds
        ? null
        : await tx.pricing.findUnique({ where: reverseKey(refs), select: { id: true } });
      await lockRows(tx, reverse ? [id, reverse.id] : [id]);

      const current = await tx.pricing.findUniqueOrThrow({
        where: { id },
        select: { ...refsSelect, ...linkSelect },
      });
      const linked = linkOf(current);
      const keepLinked = bothWays ?? linked !== null;

      // The link itself lives on the way back.
      if (linked && !keepLinked)
        await setLink(tx, linked.direction === "back" ? id : linked.partnerId, null, actor);

      await writePrice(tx, id, current, price, actor);
      if (!keepLinked) return toRow(await tx.pricing.findUniqueOrThrow({ where: { id }, select }));

      const next: Link = linked
        ? {
            ...linked,
            multiplier: multiplier === undefined ? linked.multiplier : (multiplier ?? ONE),
          }
        : { partnerId: reverse?.id ?? "", direction: "there", multiplier: multiplier ?? ONE };
      const problem = partnerPriceProblem(partnerPrice(price, next));
      if (problem) throw validationFailed([issue(multiplier ? "multiplier" : "price", problem)]);

      if (!reverse) {
        // Linking a route whose other direction isn't priced yet adds it, if its ends and class still take prices.
        const entry = { ...refs, fromId: refs.toId, toId: refs.fromId };
        const problems = entryProblems(entry, await knownFor([entry], tx));
        if (problems.length > 0) {
          throw validationFailed(problems.map(({ message }) => issue("bothWays", message)));
        }
        const back = {
          ...entry,
          price: partnerPrice(price, next),
          returnOfId: id,
          returnMultiplier: next.multiplier,
        };
        const created = await tx.pricing.create({
          data: {
            fromId: back.fromId,
            toId: back.toId,
            classId: back.classId,
            car: back.car,
            price: back.price,
            returnOfId: back.returnOfId,
            returnMultiplier: back.returnMultiplier,
          },
          select: { id: true },
        });
        await recordAudit(
          {
            ...actor,
            action: auditActions.PRICING_CREATED,
            entityType: "Pricing",
            entityId: created.id,
            after: snapshot(back),
          },
          tx,
        );
      } else {
        const backId = next.direction === "back" ? id : reverse.id;
        const thereId = next.direction === "back" ? reverse.id : id;
        await setLink(
          tx,
          backId,
          { returnOfId: thereId, returnMultiplier: next.multiplier },
          actor,
        );
        await followPartner(tx, { ...next, partnerId: reverse.id }, price, actor);
      }
      return toRow(await tx.pricing.findUniqueOrThrow({ where: { id }, select }));
    }),
  );

// Sets one row's price, audited when it changes.
const writePrice = async (
  tx: Prisma.TransactionClient,
  id: string,
  before: EntryRefs & { price: Prisma.Decimal },
  price: string,
  actor: AuditActor,
) => {
  const old = before.price.toFixed(2);
  if (old === price) return;
  await tx.pricing.update({ where: { id }, data: { price } });
  await recordAudit(
    {
      ...actor,
      action: auditActions.PRICING_UPDATED,
      entityType: "Pricing",
      entityId: id,
      before: snapshot({ ...before, price: old }),
      after: snapshot({ ...before, price }),
    },
    tx,
  );
};

// Links a way back to its way there with a multiplier, or unlinks it (null), audited when that changes.
const setLink = async (
  tx: Prisma.TransactionClient,
  backId: string,
  link: { returnOfId: string; returnMultiplier: string } | null,
  actor: AuditActor,
) => {
  const row = await tx.pricing.findUniqueOrThrow({
    where: { id: backId },
    select: { ...refsSelect, returnOfId: true, returnMultiplier: true },
  });
  const before = {
    ...row,
    price: row.price.toFixed(2),
    returnMultiplier: row.returnMultiplier?.toFixed(2) ?? null,
  };
  const after = {
    ...before,
    returnOfId: link?.returnOfId ?? null,
    returnMultiplier: link?.returnMultiplier ?? null,
  };
  if (
    before.returnOfId === after.returnOfId &&
    before.returnMultiplier === after.returnMultiplier
  ) {
    return;
  }
  await tx.pricing.update({
    where: { id: backId },
    data: { returnOfId: after.returnOfId, returnMultiplier: after.returnMultiplier },
  });
  await recordAudit(
    {
      ...actor,
      action: auditActions.PRICING_UPDATED,
      entityType: "Pricing",
      entityId: backId,
      before: snapshot(before),
      after: snapshot(after),
    },
    tx,
  );
};

// Sets the price of one route, class and body, adding the row or changing it, inside the caller's transaction. For a
// price staff propose on a trip and save to the price list (Q3 follow-ups: `saveToPricing`). Audited like any change.
export const savePrice = async (
  entry: EntryRefs & { price: string },
  actor: AuditActor,
  tx: Prisma.TransactionClient,
) => {
  const where = {
    fromId_toId_classId_car: {
      fromId: entry.fromId,
      toId: entry.toId,
      classId: entry.classId,
      car: entry.car,
    },
  };
  const before = await tx.pricing.findUnique({
    where,
    select: { id: true, price: true, ...linkSelect },
  });
  if (before?.price.toFixed(2) === entry.price) return;

  const row = await tx.pricing.upsert({
    where,
    create: { ...snapshot(entry) },
    update: { price: entry.price },
    select: { id: true },
  });
  // A linked price's other direction follows.
  if (before) await followPartner(tx, linkOf(before), entry.price, actor);
  await recordAudit(
    {
      ...actor,
      action: before ? auditActions.PRICING_UPDATED : auditActions.PRICING_CREATED,
      entityType: "Pricing",
      entityId: row.id,
      ...(before && { before: snapshot({ ...entry, price: before.price.toFixed(2) }) }),
      after: snapshot(entry),
    },
    tx,
  );
};

export const deletePricing = async (id: string, actor: AuditActor) =>
  prisma.$transaction(async (tx) => {
    const row = await tx.pricing.findUnique({
      where: { id },
      select: { ...refsSelect, ...linkSelect },
    });
    if (!row) throw pricingNotFound();
    // A way there's link is held by its way back: unlink that first, and it keeps its price.
    const link = linkOf(row);
    if (link?.direction === "there") await setLink(tx, link.partnerId, null, actor);
    await tx.pricing.delete({ where: { id } });
    await recordAudit(
      {
        ...actor,
        action: auditActions.PRICING_DELETED,
        entityType: "Pricing",
        entityId: id,
        before: snapshot({
          ...row,
          price: row.price.toFixed(2),
          returnMultiplier: row.returnMultiplier?.toFixed(2) ?? null,
        }),
      },
      tx,
    );
  });

// Adds or updates up to 500 prices in one transaction: if any row is invalid, nothing is saved and every problem is
// listed (rows.<index>.<field>). Each added or changed price is audited with before and after.
export const bulkPricing = async (
  { rows }: BulkPricing,
  actor: AuditActor,
): Promise<BulkPricingResult> => {
  const known = await knownFor(rows, prisma);
  const errors: ValidationIssue[] = [];
  const seen = new Map<string, number>();
  rows.forEach((row, index) => {
    for (const { field, message } of entryProblems(row, known)) {
      errors.push(issue(`rows.${String(index)}.${field}`, message));
    }
    const key = entryKey(row);
    const first = seen.get(key);
    if (first === undefined) seen.set(key, index);
    else {
      errors.push(
        issue(
          `rows.${String(index)}`,
          `Repeats row ${String(first)}: the same route, class and car body.`,
        ),
      );
    }
  });
  if (errors.length > 0) throw validationFailed(errors);

  return uniqueRow(() =>
    prisma.$transaction(
      async (tx) => {
        // The rows already priced, with their links, locked so two uploads can't interleave their changes.
        const existing = await tx.$queryRaw<
          (PricedRow & {
            returnOfId: string | null;
            returnMultiplier: string | null;
            returnId: string | null;
            returnIdMultiplier: string | null;
          })[]
        >`
          SELECT p."id", p."fromId", p."toId", p."classId", p."car"::text AS "car", p."price"::text AS "price",
              p."returnOfId", p."returnMultiplier"::text AS "returnMultiplier",
              r."id" AS "returnId", r."returnMultiplier"::text AS "returnIdMultiplier"
          FROM "Pricing" p
          JOIN unnest(
              ${rows.map((row) => row.fromId)}::text[], ${rows.map((row) => row.toId)}::text[],
              ${rows.map((row) => row.classId)}::text[], ${rows.map((row) => row.car)}::text[]
          ) AS wanted("fromId", "toId", "classId", "car")
              ON p."fromId" = wanted."fromId" AND p."toId" = wanted."toId"
              AND p."classId" = wanted."classId" AND p."car"::text = wanted."car"
          LEFT JOIN "Pricing" r ON r."returnOfId" = p."id"
          FOR UPDATE OF p`;
        const byKey = new Map(existing.map((row) => [entryKey(row), row]));

        const toCreate = rows.filter((row) => !byKey.has(entryKey(row)));
        const toUpdate = rows.flatMap((row) => {
          const current = byKey.get(entryKey(row));
          if (!current || Number(current.price).toFixed(2) === row.price) return [];
          const link: Link | null =
            current.returnOfId && current.returnMultiplier
              ? {
                  partnerId: current.returnOfId,
                  direction: "back",
                  multiplier: Number(current.returnMultiplier).toFixed(2),
                }
              : current.returnId && current.returnIdMultiplier
                ? {
                    partnerId: current.returnId,
                    direction: "there",
                    multiplier: Number(current.returnIdMultiplier).toFixed(2),
                  }
                : null;
          return [{ ...current, price: Number(current.price).toFixed(2), next: row.price, link }];
        });

        // A linked row's other direction follows it. When the upload changes both, they have to agree with the link.
        const at = new Map(rows.map((row, index) => [entryKey(row), index]));
        const changed = new Map(toUpdate.map((row) => [row.id, row]));
        const followers = new Map<string, string>();
        const linkErrors: ValidationIssue[] = [];
        for (const row of toUpdate) {
          if (!row.link) continue;
          const next = partnerPrice(row.next, row.link);
          const path = `rows.${String(at.get(entryKey(row)))}.price`;
          const partner = changed.get(row.link.partnerId);
          if (partner) {
            const agree =
              partner.next === next ||
              (partner.link && partnerPrice(partner.next, partner.link) === row.next);
            if (!agree && row.link.direction === "there") {
              linkErrors.push(
                issue(
                  path,
                  `Linked with row ${String(at.get(entryKey(partner)))}, the same route the other way, which has to cost this price × ${row.link.multiplier} (${next}). Change only one of them, or unlink them first.`,
                ),
              );
            }
            continue;
          }
          const problem = partnerPriceProblem(next);
          if (problem) linkErrors.push(issue(path, problem));
          else followers.set(row.link.partnerId, next);
        }
        if (linkErrors.length > 0) throw validationFailed(linkErrors);

        const following =
          followers.size === 0
            ? []
            : (
                await tx.$queryRaw<PricedRow[]>`
                  SELECT "id", "fromId", "toId", "classId", "car"::text AS "car", "price"::text AS "price"
                  FROM "Pricing" WHERE "id" = ANY(${[...followers.keys()]}::text[])
                  ORDER BY "id" FOR UPDATE`
              ).flatMap((row) => {
                const next = followers.get(row.id) ?? "";
                const price = Number(row.price).toFixed(2);
                return price === next ? [] : [{ ...row, price, next }];
              });
        const writes = [...toUpdate, ...following];

        const created = await tx.pricing.createManyAndReturn({
          data: toCreate.map(({ fromId, toId, classId, car, price }) => ({
            fromId,
            toId,
            classId,
            car,
            price,
          })),
          select: { id: true, fromId: true, toId: true, classId: true, car: true },
        });

        if (writes.length > 0) {
          await tx.$executeRaw`
            UPDATE "Pricing" p SET "price" = changed."price", "updatedAt" = now()
            FROM unnest(
                ${writes.map((row) => row.id)}::text[], ${writes.map((row) => row.next)}::numeric[]
            ) AS changed("id", "price")
            WHERE p."id" = changed."id"`;
        }

        const prices = new Map(rows.map((row) => [entryKey(row), row.price]));
        const entries: AuditEntry[] = [
          ...created.map((row) => ({
            ...actor,
            action: auditActions.PRICING_CREATED,
            entityType: "Pricing",
            entityId: row.id,
            after: snapshot({ ...row, price: prices.get(entryKey(row)) ?? "" }),
          })),
          ...writes.map((row) => ({
            ...actor,
            action: auditActions.PRICING_UPDATED,
            entityType: "Pricing",
            entityId: row.id,
            before: snapshot(row),
            after: snapshot({ ...row, price: row.next }),
          })),
        ];
        await recordAudits(entries, tx);

        const followedInUpload = following.filter((row) => byKey.has(entryKey(row))).length;
        return {
          created: created.length,
          updated: toUpdate.length,
          followed: following.length,
          unchanged: rows.length - created.length - toUpdate.length - followedInUpload,
        };
      },
      { timeout: 30_000 },
    ),
  );
};

const CSV_HEADER = [
  "fromId",
  "fromNameEn",
  "fromNameAr",
  "toId",
  "toNameEn",
  "toNameAr",
  "classId",
  "classNameEn",
  "classNameAr",
  "car",
  "price",
  "active",
] as const;

// The whole price list as CSV, in the list's order. The id, car and price columns are what a bulk upload takes, so an
// edited export can be sent back.
export const exportPricing = async () => {
  const rows = await prisma.pricing.findMany({
    orderBy: [
      { from: { nameEn: "asc" } },
      { to: { nameEn: "asc" } },
      { class: { sortOrder: "asc" } },
      { car: "asc" },
      { id: "asc" },
    ],
    select,
  });
  return toCsv(
    CSV_HEADER,
    rows
      .map(toRow)
      .map((row) => [
        row.from.id,
        row.from.nameEn,
        row.from.nameAr,
        row.to.id,
        row.to.nameEn,
        row.to.nameAr,
        row.class.id,
        row.class.nameEn,
        row.class.nameAr,
        row.car,
        row.price,
        row.active ? "true" : "false",
      ]),
  );
};
