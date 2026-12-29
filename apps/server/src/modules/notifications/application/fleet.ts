import { prisma } from "../../../platform/db/prisma";
import {
  renderCarMilestone,
  renderLicenseExpiring,
  type CarMilestoneData,
  type LicenseExpiringData,
} from "../domain/templates";

// A company car passed a 10,000 km mark (docs/decisions.md, Mileage reports): an inbox entry for every active staff
// member who runs the fleet (`fleet`), in their language, linking to the car. Named by the car and the mark, so a
// retried job, or the report regenerated later, never notifies anyone twice.
export const notifyCarMilestone = async (data: CarMilestoneData) => {
  const staff = await prisma.staff.findMany({
    where: { status: "ACTIVE", permissions: { array_contains: ["fleet"] } },
    select: { id: true, locale: true },
  });
  if (staff.length === 0) return 0;
  const { count } = await prisma.notification.createMany({
    data: staff.map((member) => ({
      staffId: member.id,
      kind: "CAR_MILESTONE" as const,
      locale: member.locale,
      dedupeKey: `car.${data.vehicleId}.${String(data.milestone)}.staff.${member.id}`,
      ...renderCarMilestone(member.locale, data),
      data: { ...data },
    })),
    skipDuplicates: true,
  });
  return count;
};

// Drivers' licences about to expire, or expired (docs/decisions.md, Licence expiry alerts): one inbox entry per licence
// for every active staff member who runs the fleet, linking to the driver. Named by the driver and the date, so running
// it again notifies nobody twice, and a renewed licence is a new one.
export const notifyLicensesExpiring = async (licenses: LicenseExpiringData[]) => {
  if (licenses.length === 0) return 0;
  const staff = await prisma.staff.findMany({
    where: { status: "ACTIVE", permissions: { array_contains: ["fleet"] } },
    select: { id: true, locale: true },
  });
  if (staff.length === 0) return 0;
  const { count } = await prisma.notification.createMany({
    data: licenses.flatMap((license) =>
      staff.map((member) => ({
        staffId: member.id,
        kind: "LICENSE_EXPIRING" as const,
        locale: member.locale,
        dedupeKey: `license.${license.driverId}.${license.expiresAt}.staff.${member.id}`,
        ...renderLicenseExpiring(member.locale, license),
        data: { ...license },
      })),
    ),
    skipDuplicates: true,
  });
  return count;
};
