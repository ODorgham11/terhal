import { prisma } from "../../../platform/db/prisma";
import { logger } from "../../../platform/logger/logger";
import { notifyLicensesExpiring } from "../../notifications/index";
import { cairoDate, licenseAlertDate, licenseAlertDue } from "../domain/rules";

// What license-alerts watches (platform/jobs/gate.ts): a driver added, changed or restored.
export const LICENSES_SIGNAL = "fleet.licenses";

// Tells staff about every live driver whose licence expires within the alert period or has expired. Idempotent: each
// licence is notified once per staff member.
export const alertExpiringLicenses = async (now = new Date()) => {
  const drivers = await prisma.driver.findMany({
    where: { archivedAt: null, licenseExpiresAt: { lte: licenseAlertDate(now) } },
    select: { id: true, firstName: true, lastName: true, licenseExpiresAt: true },
  });
  const today = cairoDate(now);
  const sent = await notifyLicensesExpiring(
    drivers.flatMap(({ id, firstName, lastName, licenseExpiresAt }) => {
      if (!licenseExpiresAt) return [];
      const expiresAt = licenseExpiresAt.toISOString().slice(0, 10);
      return [
        { driverId: id, driver: `${firstName} ${lastName}`, expiresAt, expired: expiresAt < today },
      ];
    }),
  );
  if (sent > 0) logger.info({ job: "license-alerts", sent }, "notified staff of expiring licences");
  return sent;
};

// When the next licence enters the alert period; null when none will.
export const nextLicenseAlert = async (now = new Date()) => {
  const next = await prisma.driver.findFirst({
    where: { archivedAt: null, licenseExpiresAt: { gt: licenseAlertDate(now) } },
    orderBy: { licenseExpiresAt: "asc" },
    select: { licenseExpiresAt: true },
  });
  return next?.licenseExpiresAt ? licenseAlertDue(next.licenseExpiresAt) : null;
};
