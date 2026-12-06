import type { Prisma } from "../../../../generated/prisma/client";
import type { Planned } from "../domain/rules";
import { renderNotification, type NoticeData } from "../domain/templates";
import { hasWhatsApp } from "./whatsapp";
import type { Db, NotifiableTrip, Recipient } from "./trips";
import { cached } from "../../../platform/cache/cache";
import { LOOKUP_TAG, LOOKUP_TTL } from "../../../platform/cache/tags";

// Writes planned notifications: the booker's as a Notification with a pending EMAIL delivery (the outbox the worker
// sends from), staff's as inbox entries, each in its recipient's locale (N5 a). Kinds with a WhatsApp template also get
// a pending WHATSAPP delivery: the booker's when their phone is verified, and each staff member's with a phone on file.

const recipientKey = (recipient: Recipient | { staffId: string }) =>
  "customerId" in recipient
    ? `customer.${recipient.customerId}`
    : "guestSessionId" in recipient
      ? `guest.${recipient.guestSessionId}`
      : `staff.${recipient.staffId}`;

// Every active staff member who runs trips (`trips`), except the one who acted: they know. Cached, and forgotten whenever
// a staff member is written.
const tripsStaff = async (db: Db, exceptStaffId: string | null) => {
  const staff = await cached("staff:trips", { ttl: LOOKUP_TTL, tags: [LOOKUP_TAG.staff] }, () =>
    db.staff.findMany({
      where: { status: "ACTIVE", permissions: { array_contains: ["trips"] } },
      select: { id: true, locale: true, phone: true },
      orderBy: { id: "asc" },
    }),
  );
  return staff.filter((member) => member.id !== exceptStaffId);
};

export interface Write {
  trip: NotifiableTrip;
  planned: Planned;
  data: NoticeData;
  // Names the cause, e.g. `event.<id>`; the recipient is appended. The same cause never notifies anyone twice.
  cause: (kind: string) => string;
  exceptStaffId?: string | null;
}

// Returns the new deliveries' ids, for a caller outside a transaction to queue straight away.
export const writeNotifications = async (db: Db, write: Write): Promise<string[]> => {
  const { trip, planned, data } = write;
  const deliveries: string[] = [];

  if (planned.booker && trip.booker) {
    const booker = trip.booker;
    const kind = planned.booker;
    const { title, body } = renderNotification(kind, booker.locale, data);
    const [created] = await db.notification.createManyAndReturn({
      data: [
        {
          ...("customerId" in booker
            ? { customerId: booker.customerId }
            : { guestSessionId: booker.guestSessionId }),
          kind,
          locale: booker.locale,
          tripId: trip.id,
          dedupeKey: `${write.cause(kind)}.${recipientKey(booker)}`,
          title,
          body,
          data: data as unknown as Prisma.InputJsonValue,
        },
      ],
      skipDuplicates: true,
      select: { id: true },
    });
    if (created) {
      const rows = await db.notificationDelivery.createManyAndReturn({
        data: [
          { notificationId: created.id, channel: "EMAIL" as const, recipient: booker.email },
          ...(booker.phone && hasWhatsApp(kind)
            ? [
                {
                  notificationId: created.id,
                  channel: "WHATSAPP" as const,
                  recipient: booker.phone,
                },
              ]
            : []),
        ],
        select: { id: true },
      });
      deliveries.push(...rows.map((row) => row.id));
    }
  }

  if (planned.staff) {
    const kind = planned.staff;
    const staff = await tripsStaff(db, write.exceptStaffId ?? null);
    if (staff.length > 0) {
      const created = await db.notification.createManyAndReturn({
        data: staff.map((member) => {
          const { title, body } = renderNotification(kind, member.locale, data);
          return {
            staffId: member.id,
            kind,
            locale: member.locale,
            tripId: trip.id,
            dedupeKey: `${write.cause(kind)}.${recipientKey({ staffId: member.id })}`,
            title,
            body,
            // All of it, so a WhatsApp message sent later can be filled in; the inbox reads the trip and its code.
            data: data as unknown as Prisma.InputJsonValue,
          };
        }),
        skipDuplicates: true,
        select: { id: true, staffId: true },
      });
      if (hasWhatsApp(kind)) {
        const phones = new Map(staff.map((member) => [member.id, member.phone]));
        const rows = await db.notificationDelivery.createManyAndReturn({
          data: created.flatMap(({ id, staffId }) => {
            const phone = staffId ? phones.get(staffId) : null;
            return phone
              ? [{ notificationId: id, channel: "WHATSAPP" as const, recipient: phone }]
              : [];
          }),
          select: { id: true },
        });
        deliveries.push(...rows.map((row) => row.id));
      }
    }
  }

  return deliveries;
};
