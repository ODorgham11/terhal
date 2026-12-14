import { auditActions } from "@terhal/contracts";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../../../src/platform/db/prisma";
import { resetDatabase } from "../../support/database";
import type { createAgent } from "../../support/http";
import { createGovernorate, createPlace } from "../../support/locations";
import { resetRedis } from "../../support/redis";
import { signedInStaff } from "../../support/staff-agents";

beforeEach(async () => {
  await Promise.all([resetDatabase(), resetRedis()]);
});

type Agent = ReturnType<typeof createAgent>;

const codeOf = async (response: Response) => ((await response.json()) as { code: string }).code;

const world = async () => {
  const cairo = await createGovernorate("Cairo", "القاهرة");
  const alexandria = await createGovernorate("Alexandria", "الإسكندرية");
  const maadi = await createPlace(cairo.id, "DISTRICT", "Maadi", {}, "المعادي");
  const degla = await createPlace(maadi.id, "AREA", "Degla", {}, "دجلة");
  const economy = await prisma.tripClass.create({ data: { nameEn: "Economy", nameAr: "اقتصادي" } });
  return { cairo, alexandria, maadi, degla, economy };
};

const post = (agent: Agent, json: Record<string, unknown>) =>
  agent.request("/v1/staff/pricing", { method: "POST", json });

describe("adding prices", () => {
  it("adds one direction, as an EGP string, audited", async () => {
    const { agent, staff } = await signedInStaff(["pricing"]);
    const { cairo, alexandria, economy } = await world();

    const response = await post(agent, {
      fromId: cairo.id,
      toId: alexandria.id,
      classId: economy.id,
      car: "SEDAN",
      price: "1250",
    });
    expect(response.status).toBe(201);
    const { data } = (await response.json()) as { data: { id: string }[] };
    expect(data).toEqual([
      {
        id: expect.any(String) as unknown,
        from: {
          id: cairo.id,
          locality: "GOVERNORATE",
          nameEn: "Cairo",
          nameAr: "القاهرة",
          deleted: false,
        },
        to: expect.objectContaining({ id: alexandria.id }) as unknown,
        class: { id: economy.id, nameEn: "Economy", nameAr: "اقتصادي", archived: false },
        car: "SEDAN",
        price: "1250.00",
        roundTripPrice: null,
        link: null,
        active: true,
        updatedAt: expect.any(String) as unknown,
      },
    ]);
    expect(
      await prisma.auditLog.findFirstOrThrow({ where: { action: auditActions.PRICING_CREATED } }),
    ).toMatchObject({
      staffId: staff.id,
      entityId: data[0]?.id,
      after: { fromId: cairo.id, toId: alexandria.id, price: "1250.00" },
    });
  });

  it("adds both directions with bothWays, or neither", async () => {
    const { agent } = await signedInStaff(["pricing"]);
    const { cairo, alexandria, economy } = await world();
    const entry = { classId: economy.id, car: "SUV", price: "900.5", bothWays: true };

    const both = await post(agent, { ...entry, fromId: cairo.id, toId: alexandria.id });
    const { data } = (await both.json()) as { data: { from: { id: string }; price: string }[] };
    expect(data.map((row) => [row.from.id, row.price])).toEqual([
      [cairo.id, "900.50"],
      [alexandria.id, "900.50"],
    ]);

    // The reverse of an existing row exists too: nothing is added.
    const again = await post(agent, { ...entry, fromId: alexandria.id, toId: cairo.id });
    expect(again.status).toBe(409);
    expect(await codeOf(again)).toBe("PRICING_EXISTS");
    expect(await prisma.pricing.count()).toBe(2);

    // Within one place, bothWays is the same row.
    const within = await post(agent, { ...entry, fromId: cairo.id, toId: cairo.id });
    expect(((await within.json()) as { data: unknown[] }).data).toHaveLength(1);
  });

  it("refuses unknown or deleted places, archived classes, an area to itself and bad prices", async () => {
    const { agent } = await signedInStaff(["pricing"]);
    const { cairo, maadi, degla, economy } = await world();
    const archived = await prisma.tripClass.create({
      data: { nameEn: "Old", nameAr: "قديم", archivedAt: new Date() },
    });
    await prisma.location.update({
      where: { id: maadi.id },
      data: { deletedAt: new Date(), deletedWithId: maadi.id },
    });

    const problems = async (json: Record<string, unknown>) => {
      const response = await post(agent, { car: "SEDAN", price: "100", ...json });
      expect(response.status).toBe(400);
      return ((await response.json()) as { errors: { path: string }[] }).errors.map((e) => e.path);
    };

    expect(await problems({ fromId: "nope", toId: maadi.id, classId: archived.id })).toEqual([
      "fromId",
      "toId",
      "classId",
    ]);
    expect(await problems({ fromId: degla.id, toId: degla.id, classId: economy.id })).toEqual([
      "toId",
    ]);
    for (const price of ["0", "-5", "12.345", "1000000.01", "abc", 12]) {
      expect(
        await problems({ fromId: cairo.id, toId: cairo.id, classId: economy.id, price }),
      ).toEqual(["price"]);
    }
  });

  it("needs pricing to write, and pricing or trips to read", async () => {
    const { agent: trips } = await signedInStaff(["trips"]);
    const { agent: fleet } = await signedInStaff(["fleet"]);
    const { cairo, economy } = await world();

    const refused = await post(trips, {
      fromId: cairo.id,
      toId: cairo.id,
      classId: economy.id,
      car: "SEDAN",
      price: "100",
    });
    expect(refused.status).toBe(403);
    expect((await trips.request("/v1/staff/pricing")).status).toBe(200);
    expect((await fleet.request("/v1/staff/pricing")).status).toBe(403);
    expect((await trips.request("/v1/staff/pricing/export.csv")).status).toBe(403);
  });
});

describe("changing prices", () => {
  it("changes and removes a price, auditing before and after", async () => {
    const { agent } = await signedInStaff(["pricing"]);
    const { cairo, alexandria, economy } = await world();
    const row = await prisma.pricing.create({
      data: {
        fromId: cairo.id,
        toId: alexandria.id,
        classId: economy.id,
        car: "VAN",
        price: "2000",
      },
    });

    const changed = await agent.request(`/v1/staff/pricing/${row.id}`, {
      method: "PATCH",
      json: { price: "2100.00" },
    });
    expect(await changed.json()).toMatchObject({ price: "2100.00" });
    expect(
      await prisma.auditLog.findFirstOrThrow({ where: { action: auditActions.PRICING_UPDATED } }),
    ).toMatchObject({ before: { price: "2000.00" }, after: { price: "2100.00" } });

    const removed = await agent.request(`/v1/staff/pricing/${row.id}`, { method: "DELETE" });
    expect(removed.status).toBe(204);
    expect(await prisma.pricing.count()).toBe(0);
    expect(
      await prisma.auditLog.findFirstOrThrow({ where: { action: auditActions.PRICING_DELETED } }),
    ).toMatchObject({ before: { price: "2100.00", car: "VAN" } });

    expect((await agent.request(`/v1/staff/pricing/${row.id}`, { method: "DELETE" })).status).toBe(
      404,
    );
  });

  it("lists prices, filtered, searched and paged, marking inactive ones", async () => {
    const { agent } = await signedInStaff(["trips"]);
    const { cairo, alexandria, degla, economy } = await world();
    await prisma.tripClass.update({ where: { id: economy.id }, data: { archivedAt: new Date() } });
    const vip = await prisma.tripClass.create({ data: { nameEn: "VIP", nameAr: "كبار" } });
    for (const [fromId, toId, classId] of [
      [cairo.id, alexandria.id, vip.id],
      [degla.id, alexandria.id, vip.id],
      [alexandria.id, cairo.id, economy.id],
    ] as const) {
      await prisma.pricing.create({ data: { fromId, toId, classId, car: "SEDAN", price: "100" } });
    }

    const get = async (query: string) =>
      (await (await agent.request(`/v1/staff/pricing${query}`)).json()) as {
        data: { from: { nameEn: string }; to: { nameEn: string }; active: boolean }[];
        nextCursor: string | null;
      };

    const all = await get("");
    expect(all.data.map((row) => [row.from.nameEn, row.to.nameEn, row.active])).toEqual([
      ["Alexandria", "Cairo", false],
      ["Cairo", "Alexandria", true],
      ["Degla", "Alexandria", true],
    ]);
    expect((await get(`?q=${encodeURIComponent("دجله")}`)).data).toHaveLength(1);
    expect((await get(`?classId=${vip.id}&toId=${alexandria.id}`)).data).toHaveLength(2);

    const first = await get("?limit=2");
    expect(first.data).toHaveLength(2);
    const second = await get(`?limit=2&cursor=${first.nextCursor ?? ""}`);
    expect(second.data.map((row) => row.from.nameEn)).toEqual(["Degla"]);
    expect(second.nextCursor).toBeNull();
  });
});

describe("bulk upload", () => {
  it("adds and updates every row, auditing each change", async () => {
    const { agent } = await signedInStaff(["pricing"]);
    const { cairo, alexandria, maadi, economy } = await world();
    await prisma.pricing.create({
      data: {
        fromId: cairo.id,
        toId: alexandria.id,
        classId: economy.id,
        car: "SEDAN",
        price: "1000",
      },
    });
    await prisma.pricing.create({
      data: {
        fromId: cairo.id,
        toId: alexandria.id,
        classId: economy.id,
        car: "SUV",
        price: "1500",
      },
    });

    const response = await agent.request("/v1/staff/pricing", {
      method: "PUT",
      json: {
        rows: [
          {
            fromId: cairo.id,
            toId: alexandria.id,
            classId: economy.id,
            car: "SEDAN",
            price: "1100",
          },
          {
            fromId: cairo.id,
            toId: alexandria.id,
            classId: economy.id,
            car: "SUV",
            price: "1500.00",
          },
          {
            fromId: maadi.id,
            toId: alexandria.id,
            classId: economy.id,
            car: "SEDAN",
            price: "1200",
          },
        ],
      },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ created: 1, updated: 1, followed: 0, unchanged: 1 });

    const prices = await prisma.pricing.findMany({ orderBy: { price: "asc" } });
    expect(prices.map((row) => row.price.toFixed(2))).toEqual(["1100.00", "1200.00", "1500.00"]);
    const logs = await prisma.auditLog.findMany({
      where: { action: { in: [auditActions.PRICING_CREATED, auditActions.PRICING_UPDATED] } },
    });
    expect(logs.map((log) => [log.action, log.before, log.after])).toEqual(
      expect.arrayContaining([
        [
          auditActions.PRICING_UPDATED,
          expect.objectContaining({ price: "1000.00" }),
          expect.objectContaining({ price: "1100.00" }),
        ],
        [auditActions.PRICING_CREATED, null, expect.objectContaining({ fromId: maadi.id })],
      ]),
    );
    expect(logs).toHaveLength(2);
  });

  it("saves nothing when any row is wrong, listing every problem", async () => {
    const { agent } = await signedInStaff(["pricing"]);
    const { cairo, alexandria, degla, economy } = await world();
    const good = {
      fromId: cairo.id,
      toId: alexandria.id,
      classId: economy.id,
      car: "SEDAN",
      price: "1",
    };

    const response = await agent.request("/v1/staff/pricing", {
      method: "PUT",
      json: {
        rows: [
          good,
          { ...good, fromId: "nope" },
          { ...good, fromId: degla.id, toId: degla.id },
          { ...good, price: "2" },
        ],
      },
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { code: string; errors: { path: string }[] };
    expect(body.code).toBe("VALIDATION_FAILED");
    expect(body.errors.map((error) => error.path)).toEqual([
      "rows.1.fromId",
      "rows.2.toId",
      "rows.3",
    ]);
    expect(await prisma.pricing.count()).toBe(0);
  });

  it("takes at most 500 rows, and needs pricing", async () => {
    const { agent } = await signedInStaff(["pricing"]);
    const { cairo, economy } = await world();
    const row = { fromId: cairo.id, toId: cairo.id, classId: economy.id, car: "SEDAN", price: "1" };

    const tooMany = await agent.request("/v1/staff/pricing", {
      method: "PUT",
      json: { rows: Array.from({ length: 501 }, () => row) },
    });
    expect(tooMany.status).toBe(400);

    const { agent: trips } = await signedInStaff(["trips"]);
    const refused = await trips.request("/v1/staff/pricing", {
      method: "PUT",
      json: { rows: [row] },
    });
    expect(refused.status).toBe(403);
  });
});

describe("linked return prices", () => {
  interface Linked {
    id: string;
    from: { id: string };
    price: string;
    link: { partnerId: string; direction: "there" | "back"; multiplier: string } | null;
  }
  const patch = (agent: Agent, id: string, json: Record<string, unknown>) =>
    agent.request(`/v1/staff/pricing/${id}`, { method: "PATCH", json });
  const priceOf = async (id: string) =>
    (await prisma.pricing.findUniqueOrThrow({ where: { id } })).price.toFixed(2);

  const linkedPair = async (agent: Agent, multiplier?: string) => {
    const { cairo, alexandria, economy } = await world();
    const response = await post(agent, {
      fromId: cairo.id,
      toId: alexandria.id,
      classId: economy.id,
      car: "SEDAN",
      price: "10000",
      bothWays: true,
      ...(multiplier && { multiplier }),
    });
    expect(response.status).toBe(201);
    const { data } = (await response.json()) as { data: Linked[] };
    const [there, back] = data as [Linked, Linked];
    return { there, back, cairo, alexandria, economy };
  };

  it("adds the way back at the way there times the multiplier, linked", async () => {
    const { agent } = await signedInStaff(["pricing"]);
    const { there, back } = await linkedPair(agent, "0.7");
    expect(there).toMatchObject({
      price: "10000.00",
      link: { partnerId: back.id, direction: "there", multiplier: "0.70" },
    });
    expect(back).toMatchObject({
      price: "7000.00",
      link: { partnerId: there.id, direction: "back", multiplier: "0.70" },
    });
  });

  it("links at ×1 when no multiplier is given", async () => {
    const { agent } = await signedInStaff(["pricing"]);
    const { back } = await linkedPair(agent);
    expect(back).toMatchObject({ price: "10000.00", link: { multiplier: "1.00" } });
  });

  it("changes the other direction with either price until unlinked", async () => {
    const { agent } = await signedInStaff(["pricing"]);
    const { there, back } = await linkedPair(agent, "0.7");

    expect((await patch(agent, there.id, { price: "12000" })).status).toBe(200);
    expect(await priceOf(back.id)).toBe("8400.00");

    // From the way back, the way there is its price divided by the multiplier.
    expect((await patch(agent, back.id, { price: "7000" })).status).toBe(200);
    expect(await priceOf(there.id)).toBe("10000.00");

    // A new multiplier reworks the other direction from the price sent.
    expect((await patch(agent, there.id, { price: "10000", multiplier: "0.5" })).status).toBe(200);
    expect(await priceOf(back.id)).toBe("5000.00");

    const unlinked = await patch(agent, back.id, { price: "6000", bothWays: false });
    expect(await unlinked.json()).toMatchObject({ price: "6000.00", link: null });
    expect(await priceOf(there.id)).toBe("10000.00");
    expect((await patch(agent, there.id, { price: "11000" })).status).toBe(200);
    expect(await priceOf(back.id)).toBe("6000.00");

    const followed = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: back.id, action: auditActions.PRICING_UPDATED },
      orderBy: { createdAt: "asc" },
    });
    expect(followed).toMatchObject({
      before: { price: "7000.00" },
      after: { price: "8400.00" },
    });
  });

  it("links an existing row, adding the other direction or linking the one there is", async () => {
    const { agent } = await signedInStaff(["pricing"]);
    const { cairo, alexandria, economy } = await world();
    const there = await prisma.pricing.create({
      data: {
        fromId: cairo.id,
        toId: alexandria.id,
        classId: economy.id,
        car: "SUV",
        price: "800",
      },
    });

    const added = await patch(agent, there.id, {
      price: "800",
      bothWays: true,
      multiplier: "1.25",
    });
    expect(await added.json()).toMatchObject({ link: { direction: "there", multiplier: "1.25" } });
    const back = await prisma.pricing.findFirstOrThrow({ where: { returnOfId: there.id } });
    expect(back).toMatchObject({ fromId: alexandria.id, toId: cairo.id, car: "SUV" });
    expect(back.price.toFixed(2)).toBe("1000.00");

    // Priced both ways but unlinked: linking from the way back makes the edited row the way there.
    expect((await patch(agent, there.id, { price: "800", bothWays: false })).status).toBe(200);
    const relinked = await patch(agent, back.id, { price: "1000", bothWays: true });
    expect(await relinked.json()).toMatchObject({
      link: { partnerId: there.id, direction: "there", multiplier: "1.00" },
    });
    expect(await priceOf(there.id)).toBe("1000.00");
    expect(await prisma.pricing.count()).toBe(2);
  });

  it("refuses a worked-out price out of range and a link from a place to itself", async () => {
    const { agent } = await signedInStaff(["pricing"]);
    const { cairo, alexandria, economy } = await world();
    const tooMuch = await post(agent, {
      fromId: cairo.id,
      toId: alexandria.id,
      classId: economy.id,
      car: "VAN",
      price: "200000",
      bothWays: true,
      multiplier: "10",
    });
    expect(tooMuch.status).toBe(400);
    expect(await prisma.pricing.count()).toBe(0);

    for (const multiplier of ["0", "10.5", "abc"]) {
      const response = await post(agent, {
        fromId: cairo.id,
        toId: alexandria.id,
        classId: economy.id,
        car: "VAN",
        price: "100",
        bothWays: true,
        multiplier,
      });
      expect(response.status).toBe(400);
    }

    const local = await prisma.pricing.create({
      data: { fromId: cairo.id, toId: cairo.id, classId: economy.id, car: "VAN", price: "300" },
    });
    expect((await patch(agent, local.id, { price: "300", bothWays: true })).status).toBe(400);
  });

  it("keeps the way back, unlinked, when the way there is removed", async () => {
    const { agent } = await signedInStaff(["pricing"]);
    const { there, back } = await linkedPair(agent, "0.7");
    expect(
      (await agent.request(`/v1/staff/pricing/${there.id}`, { method: "DELETE" })).status,
    ).toBe(204);
    expect(await prisma.pricing.findUniqueOrThrow({ where: { id: back.id } })).toMatchObject({
      returnOfId: null,
      returnMultiplier: null,
    });
    expect(await priceOf(back.id)).toBe("7000.00");
  });

  it("follows in a bulk upload, and refuses both directions changed apart", async () => {
    const { agent } = await signedInStaff(["pricing"]);
    const { there, back, cairo, alexandria, economy } = await linkedPair(agent, "0.7");
    const row = (fromId: string, toId: string, price: string) => ({
      fromId,
      toId,
      classId: economy.id,
      car: "SEDAN",
      price,
    });
    const upload = (rows: unknown[]) =>
      agent.request("/v1/staff/pricing", { method: "PUT", json: { rows } });

    // Only the way there in the file: the way back follows.
    const alone = await upload([row(cairo.id, alexandria.id, "20000")]);
    expect(await alone.json()).toEqual({ created: 0, updated: 1, followed: 1, unchanged: 0 });
    expect(await priceOf(back.id)).toBe("14000.00");

    // An edited export: the way back's old price is still in the file, and it follows the change.
    const edited = await upload([
      row(cairo.id, alexandria.id, "10000"),
      row(alexandria.id, cairo.id, "14000"),
    ]);
    expect(await edited.json()).toEqual({ created: 0, updated: 1, followed: 1, unchanged: 0 });
    expect(await priceOf(back.id)).toBe("7000.00");

    // Both changed, but not by the multiplier: nothing is saved.
    const apart = await upload([
      row(cairo.id, alexandria.id, "11000"),
      row(alexandria.id, cairo.id, "9000"),
    ]);
    expect(apart.status).toBe(400);
    expect(await priceOf(there.id)).toBe("10000.00");

    // Both changed in step: saved as sent.
    const together = await upload([
      row(cairo.id, alexandria.id, "11000"),
      row(alexandria.id, cairo.id, "7700"),
    ]);
    expect(await together.json()).toEqual({ created: 0, updated: 2, followed: 0, unchanged: 0 });
  });
});

describe("round-trip prices", () => {
  const patch = (agent: Agent, id: string, json: Record<string, unknown>) =>
    agent.request(`/v1/staff/pricing/${id}`, { method: "PATCH", json });
  const stored = async (id: string) => {
    const row = await prisma.pricing.findUniqueOrThrow({ where: { id } });
    return [row.price.toFixed(2), row.roundTripPrice?.toFixed(2) ?? null];
  };
  const issuesOf = async (response: Response) =>
    ((await response.json()) as { errors: { path: string; message: string }[] }).errors;

  it("adds one, more than the price and at most twice it, audited", async () => {
    const { agent } = await signedInStaff(["pricing"]);
    const { cairo, alexandria, economy } = await world();
    const entry = { fromId: cairo.id, toId: alexandria.id, classId: economy.id, car: "SEDAN" };

    for (const roundTripPrice of ["1700", "3401"]) {
      const refused = await post(agent, { ...entry, price: "1700", roundTripPrice });
      expect(refused.status).toBe(400);
      expect((await issuesOf(refused))[0]).toMatchObject({ path: "roundTripPrice" });
    }

    const response = await post(agent, { ...entry, price: "1700", roundTripPrice: "3050" });
    expect(response.status).toBe(201);
    const { data } = (await response.json()) as { data: { roundTripPrice: string }[] };
    expect(data[0]?.roundTripPrice).toBe("3050.00");
    expect(
      await prisma.auditLog.findFirstOrThrow({ where: { action: auditActions.PRICING_CREATED } }),
    ).toMatchObject({ after: { price: "1700.00", roundTripPrice: "3050.00" } });
  });

  it("gives a linked way back the same round trip when it's in range for its price", async () => {
    const { agent } = await signedInStaff(["pricing"]);
    const { cairo, alexandria, economy } = await world();
    const entry = { classId: economy.id, car: "SEDAN", price: "1700", bothWays: true };

    const same = await post(agent, {
      ...entry,
      fromId: cairo.id,
      toId: alexandria.id,
      roundTripPrice: "3050",
    });
    const { data } = (await same.json()) as { data: { roundTripPrice: string | null }[] };
    expect(data.map((row) => row.roundTripPrice)).toEqual(["3050.00", "3050.00"]);

    // ×0.5 makes the way back 850, so 3050 would be more than two of it.
    const suv = await post(agent, {
      ...entry,
      car: "SUV",
      fromId: cairo.id,
      toId: alexandria.id,
      roundTripPrice: "3050",
      multiplier: "0.5",
    });
    const halved = (await suv.json()) as {
      data: { price: string; roundTripPrice: string | null }[];
    };
    expect(halved.data.map((row) => [row.price, row.roundTripPrice])).toEqual([
      ["1700.00", "3050.00"],
      ["850.00", null],
    ]);
  });

  it("keeps, changes or removes it with the price, dropping it when the price leaves it out of range", async () => {
    const { agent } = await signedInStaff(["pricing"]);
    const { cairo, alexandria, economy } = await world();
    const created = await post(agent, {
      fromId: cairo.id,
      toId: alexandria.id,
      classId: economy.id,
      car: "SEDAN",
      price: "1700",
      roundTripPrice: "3050",
    });
    const id = ((await created.json()) as { data: { id: string }[] }).data[0]?.id ?? "";

    // Left out, it's kept while it's still in range.
    expect((await patch(agent, id, { price: "1800" })).status).toBe(200);
    expect(await stored(id)).toEqual(["1800.00", "3050.00"]);
    expect((await patch(agent, id, { price: "1800", roundTripPrice: "3200" })).status).toBe(200);
    expect(await stored(id)).toEqual(["1800.00", "3200.00"]);

    // Sent with a price it doesn't fit: refused.
    const refused = await patch(agent, id, { price: "1000", roundTripPrice: "3200" });
    expect(refused.status).toBe(400);
    expect(await stored(id)).toEqual(["1800.00", "3200.00"]);

    // Left out, a price that makes it out of range drops it, audited.
    expect((await patch(agent, id, { price: "3500" })).status).toBe(200);
    expect(await stored(id)).toEqual(["3500.00", null]);
    expect(
      await prisma.auditLog.findFirstOrThrow({
        where: { entityId: id, action: auditActions.PRICING_UPDATED },
        orderBy: { createdAt: "desc" },
      }),
    ).toMatchObject({
      before: { price: "1800.00", roundTripPrice: "3200.00" },
      after: { price: "3500.00" },
    });

    expect((await patch(agent, id, { price: "1700", roundTripPrice: "3000" })).status).toBe(200);
    expect((await patch(agent, id, { price: "1700", roundTripPrice: null })).status).toBe(200);
    expect(await stored(id)).toEqual(["1700.00", null]);
  });

  it("drops a linked partner's round trip when the price it follows leaves it out of range", async () => {
    const { agent } = await signedInStaff(["pricing"]);
    const { cairo, alexandria, economy } = await world();
    const created = await post(agent, {
      fromId: cairo.id,
      toId: alexandria.id,
      classId: economy.id,
      car: "SEDAN",
      price: "1700",
      roundTripPrice: "3050",
      bothWays: true,
    });
    const [there, back] = ((await created.json()) as { data: { id: string }[] }).data;

    expect((await patch(agent, there?.id ?? "", { price: "1600" })).status).toBe(200);
    expect(await stored(back?.id ?? "")).toEqual(["1600.00", "3050.00"]);
    // At 1500 the way back's 3050 is more than two of it.
    expect(
      (await patch(agent, there?.id ?? "", { price: "1500", roundTripPrice: "2900" })).status,
    ).toBe(200);
    expect(await stored(back?.id ?? "")).toEqual(["1500.00", null]);
  });

  it("takes it in a bulk upload: set, kept when left out, removed with null", async () => {
    const { agent } = await signedInStaff(["pricing"]);
    const { cairo, alexandria, economy } = await world();
    const row = (fields: Record<string, unknown>) => ({
      fromId: cairo.id,
      toId: alexandria.id,
      classId: economy.id,
      car: "SEDAN",
      price: "1700",
      ...fields,
    });
    const upload = (rows: unknown[]) =>
      agent.request("/v1/staff/pricing", { method: "PUT", json: { rows } });
    const id = async () =>
      (await prisma.pricing.findFirstOrThrow({ where: { fromId: cairo.id } })).id;

    expect(await (await upload([row({ roundTripPrice: "3050" })])).json()).toMatchObject({
      created: 1,
    });
    expect(await stored(await id())).toEqual(["1700.00", "3050.00"]);

    // Only the round trip changes: that's an update.
    expect(await (await upload([row({ roundTripPrice: "3000" })])).json()).toEqual({
      created: 0,
      updated: 1,
      followed: 0,
      unchanged: 0,
    });
    expect(await (await upload([row({})])).json()).toMatchObject({ unchanged: 1 });
    expect(await stored(await id())).toEqual(["1700.00", "3000.00"]);

    const refused = await upload([row({ price: "1400", roundTripPrice: "3000" })]);
    expect(refused.status).toBe(400);
    expect((await issuesOf(refused))[0]).toMatchObject({ path: "rows.0.roundTripPrice" });

    expect(await (await upload([row({ roundTripPrice: null })])).json()).toMatchObject({
      updated: 1,
    });
    expect(await stored(await id())).toEqual(["1700.00", null]);
  });

  it("refuses a round trip that a followed price would leave out of range", async () => {
    const { agent } = await signedInStaff(["pricing"]);
    const { cairo, alexandria, economy } = await world();
    await post(agent, {
      fromId: cairo.id,
      toId: alexandria.id,
      classId: economy.id,
      car: "SEDAN",
      price: "1700",
      bothWays: true,
    });
    const row = (fromId: string, toId: string, fields: Record<string, unknown>) => ({
      fromId,
      toId,
      classId: economy.id,
      car: "SEDAN",
      ...fields,
    });

    // The way back follows the way there to 1000, so its 3050 can't stand.
    const refused = await agent.request("/v1/staff/pricing", {
      method: "PUT",
      json: {
        rows: [
          row(cairo.id, alexandria.id, { price: "1000" }),
          row(alexandria.id, cairo.id, { price: "1700", roundTripPrice: "3050" }),
        ],
      },
    });
    expect(refused.status).toBe(400);
    expect((await issuesOf(refused))[0]).toMatchObject({ path: "rows.1.roundTripPrice" });
  });
});

describe("the extras' rates", () => {
  it("are the defaults until saved, then the saved ones, audited", async () => {
    const { agent, staff } = await signedInStaff(["pricing"]);
    const read = async () =>
      (await (await agent.request("/v1/staff/pricing/extras")).json()) as {
        extraStop: string;
        waitingHour: string;
        includedWaitingMinutes: number;
        updatedAt: string | null;
      };
    expect(await read()).toEqual({
      extraStop: "100.00",
      waitingHour: "150.00",
      includedWaitingMinutes: 180,
      updatedAt: null,
    });

    const saved = await agent.request("/v1/staff/pricing/extras", {
      method: "PUT",
      json: { extraStop: "120", waitingHour: "0" },
    });
    expect(saved.status).toBe(200);
    expect(await read()).toMatchObject({ extraStop: "120.00", waitingHour: "0.00" });
    expect(
      await prisma.auditLog.findFirstOrThrow({
        where: { action: auditActions.EXTRA_RATES_UPDATED },
      }),
    ).toMatchObject({
      staffId: staff.id,
      before: { extraStop: "100.00", waitingHour: "150.00" },
      after: { extraStop: "120.00", waitingHour: "0.00" },
    });

    const bad = await agent.request("/v1/staff/pricing/extras", {
      method: "PUT",
      json: { extraStop: "-5", waitingHour: "150" },
    });
    expect(bad.status).toBe(400);
  });

  it("are read with `trips` and changed only with `pricing`", async () => {
    const { agent } = await signedInStaff(["trips"]);
    expect((await agent.request("/v1/staff/pricing/extras")).status).toBe(200);
    const put = await agent.request("/v1/staff/pricing/extras", {
      method: "PUT",
      json: { extraStop: "120", waitingHour: "150" },
    });
    expect(put.status).toBe(403);
  });
});

describe("the CSV export", () => {
  it("downloads every row with names, safe for spreadsheets", async () => {
    const { agent } = await signedInStaff(["pricing"]);
    const { cairo, economy } = await world();
    const sneaky = await createGovernorate("=HYPERLINK(1)", "خبيث");
    await prisma.pricing.create({
      data: { fromId: sneaky.id, toId: cairo.id, classId: economy.id, car: "SEDAN", price: "75.5" },
    });

    const response = await agent.request("/v1/staff/pricing/export.csv");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/csv; charset=UTF-8");
    expect(response.headers.get("Content-Disposition")).toBe('attachment; filename="pricing.csv"');
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await response.arrayBuffer());
    expect(text.startsWith("﻿")).toBe(true);
    expect(text.slice(1).split("\r\n")).toEqual([
      "fromId,fromNameEn,fromNameAr,toId,toNameEn,toNameAr,classId,classNameEn,classNameAr,car,price,roundTripPrice,active",
      `${sneaky.id},'=HYPERLINK(1),خبيث,${cairo.id},Cairo,القاهرة,${economy.id},Economy,اقتصادي,SEDAN,75.50,,true`,
      "",
    ]);
  });
});
