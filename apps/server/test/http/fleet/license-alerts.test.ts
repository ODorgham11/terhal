import { beforeEach, describe, expect, it } from "vitest";
import {
  alertExpiringLicenses,
  nextLicenseAlert,
} from "../../../src/modules/fleet/application/license-alerts";
import { prisma } from "../../../src/platform/db/prisma";
import { resetDatabase } from "../../support/database";
import { bodyOf, signedInStaff } from "../../support/fleet";
import { resetRedis } from "../../support/redis";

beforeEach(async () => {
  await Promise.all([resetDatabase(), resetRedis()]);
});

// Noon in Cairo.
const now = new Date("2027-01-10T10:00:00Z");
let count = 0;
const driver = (licenseExpiresAt: string | null, archivedAt: Date | null = null) => {
  count += 1;
  return prisma.driver.create({
    data: {
      firstName: "Ahmed",
      lastName: "Ali",
      phone: `+2010${String(count).padStart(8, "0")}`,
      isExternal: true,
      licenseExpiresAt: licenseExpiresAt === null ? null : new Date(licenseExpiresAt),
      archivedAt,
    },
  });
};

describe("licence expiry alerts", () => {
  it("notify staff with fleet 10 days before, not 11, and link to the driver", async () => {
    const { agent, staff } = await signedInStaff();
    await signedInStaff(["trips"]);
    const soon = await driver("2027-01-20");
    await driver("2027-01-21");

    expect(await alertExpiringLicenses(now)).toBe(1);
    const [notification] = await prisma.notification.findMany();
    expect(notification).toMatchObject({ staffId: staff.id, kind: "LICENSE_EXPIRING" });

    const inbox = await agent.request("/v1/staff/notifications");
    const { data } = await bodyOf<{ data: { driver: unknown; trip: unknown; vehicle: unknown }[] }>(
      inbox,
    );
    expect(data[0]).toMatchObject({ driver: { id: soon.id }, trip: null, vehicle: null });
  });

  it("notify once per licence, and again for a renewed one", async () => {
    await signedInStaff();
    const { id } = await driver("2027-01-15");
    expect(await alertExpiringLicenses(now)).toBe(1);
    expect(await alertExpiringLicenses(now)).toBe(0);

    await prisma.driver.update({
      where: { id },
      data: { licenseExpiresAt: new Date("2028-01-15") },
    });
    expect(await alertExpiringLicenses(now)).toBe(0);
    expect(await alertExpiringLicenses(new Date("2028-01-06T10:00:00Z"))).toBe(1);
  });

  it("include expired licences, and leave out archived drivers and those without one", async () => {
    await signedInStaff();
    await driver("2026-12-01");
    await driver("2027-01-12", now);
    await driver(null);
    expect(await alertExpiringLicenses(now)).toBe(1);
  });

  it("use the day in Cairo, and wake for the next licence", async () => {
    await signedInStaff();
    await driver("2027-01-21");
    expect(await nextLicenseAlert(now)).toEqual(new Date("2027-01-11T00:00:00Z"));
    // Half past midnight on the 11th in Cairo, still the 10th in UTC.
    expect(await alertExpiringLicenses(new Date("2027-01-10T22:30:00Z"))).toBe(1);
    expect(await nextLicenseAlert(new Date("2027-01-11T00:00:00Z"))).toBeNull();
  });
});
