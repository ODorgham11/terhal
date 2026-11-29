import type { Locale, NotificationKind } from "@terhal/contracts";
import * as templates from "../../../platform/whatsapp/templates";
import type { UtilityTemplate } from "../../../platform/whatsapp/templates";
import {
  brandName,
  formatPickup,
  formatPrice,
  reasonText,
  type AssignmentDetails,
  type NoticeData,
} from "../domain/templates";

// The WhatsApp side of a notification (N3): which approved template it goes out as, and what fills it. Sent as well as
// the email, to a booker with a verified phone, and to staff with a phone on file for the notices that need someone to
// act soon. The rest stay email or inbox only.

const byKind: Partial<Record<NotificationKind, UtilityTemplate>> = {
  BOOKING_RECEIVED: templates.BOOKING_RECEIVED,
  BOOKED_BY_STAFF: templates.BOOKED_BY_STAFF,
  TRIP_CONFIRMED: templates.TRIP_CONFIRMED,
  DRIVER_ASSIGNED: templates.DRIVER_ASSIGNED,
  TRIP_REMINDER: templates.TRIP_REMINDER,
  PRICE_PROPOSED: templates.PRICE_PROPOSED,
  PRICE_REMINDER: templates.PRICE_REMINDER,
  TRIP_CANCELLED: templates.TRIP_CANCELLED,
  CANCELLATION_RECEIPT: templates.CANCELLATION_RECEIPT,
  TRIP_COMPLETED: templates.TRIP_COMPLETED,

  NEW_BOOKING: templates.STAFF_NEW_BOOKING,
  PRICE_REQUESTED: templates.STAFF_PRICE_REQUESTED,
  CANCELLED_BY_BOOKER: templates.STAFF_TRIP_CANCELLED,
  CANCELLED_BY_SYSTEM: templates.STAFF_TRIP_CANCELLED,
  TRIP_UNASSIGNED: templates.STAFF_TRIP_UNASSIGNED,
};

// Whether a notification of this kind also goes out on WhatsApp.
export const hasWhatsApp = (kind: NotificationKind) => kind in byKind;

// The driver and the car on one line (A6 a), or what's still to come.
const assignmentText = (details: AssignmentDetails | null | undefined, locale: Locale) => {
  const ar = locale === "ar";
  const parts: string[] = [];
  if (details?.driverName) {
    parts.push(
      details.driverPhone ? `${details.driverName} (${details.driverPhone})` : details.driverName,
    );
  }
  if (details?.vehicle) {
    const { make, model, color, plate } = details.vehicle;
    parts.push(
      ar
        ? `${make} ${model}، ${color}، رقم اللوحة ${plate}`
        : `${make} ${model}, ${color}, plate ${plate}`,
    );
  }
  if (parts.length > 0) return parts.join(ar ? "، " : ", ");
  if (details?.partner) {
    return ar ? "تُشغَّل الرحلة عبر أحد شركائنا." : "the trip is operated by one of our partners.";
  }
  return ar ? "سنرسل بياناتهما فور تعيينهما." : "we'll send their details once they're assigned.";
};

// Why a trip was cancelled. Staff are told who cancelled it too: the booker, or the system at the pickup time.
const staffReason = (kind: NotificationKind, data: NoticeData, locale: Locale) => {
  const ar = locale === "ar";
  const reason = reasonText(data.reason, locale);
  if (kind === "CANCELLED_BY_BOOKER") {
    const by = ar ? "ألغاها العميل" : "the customer cancelled it";
    return reason ? `${by}: ${reason}` : by;
  }
  if (kind === "CANCELLED_BY_SYSTEM") {
    const by = ar ? "أُلغيت تلقائيًا" : "cancelled automatically";
    return reason ? `${by}: ${reason}` : by;
  }
  return reason ?? (ar ? "لم يُذكر" : "not given");
};

export interface WhatsAppNotice {
  template: UtilityTemplate;
  parameters: Record<string, string>;
}

// Fills the kind's template from what the notification was written with. `link` is where the recipient opens the trip:
// the site's trip page for a booker, the dashboard's for staff.
export const whatsappNotice = (
  kind: NotificationKind,
  locale: Locale,
  data: NoticeData,
  link: string,
): WhatsAppNotice | null => {
  const template = byKind[kind];
  if (!template) return null;
  const ar = locale === "ar";
  const values: Record<string, string> = {
    name: data.name ?? (ar ? "عميلنا" : "there"),
    brand: brandName(data, locale),
    code: data.code,
    pickup: data.pickup[locale],
    dropoff: data.dropoff[locale],
    time: formatPickup(data.pickupAt, locale),
    link,
    price: data.price ? formatPrice(data.price, locale) : "-",
    assignment: assignmentText(data.assignment, locale),
    reason: staffReason(kind, data, locale),
    client: data.client,
  };
  const parameters = Object.fromEntries(
    templates.templateParameters(template.body[locale]).map((key) => [key, values[key] ?? "-"]),
  );
  return { template, parameters };
};
