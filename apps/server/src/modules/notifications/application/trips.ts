import type { Locale } from "@terhal/contracts";
import type { Prisma } from "../../../../generated/prisma/client";
import { env } from "../../../platform/config/env";
import type { TripFacts } from "../domain/rules";
import type { AssignmentDetails, NoticeData } from "../domain/templates";

// The trip as notifications see it: what the rules decide on, what the templates are filled with, and who booked it.
// Read straight from the trips, customers and fleet tables, read-only, so nothing in trips depends back on this module.

export type Db = Prisma.TransactionClient;

// `phone` is set only once verified: WhatsApp messages go to a number its owner confirmed, never to a typo.
export type Recipient =
  | { customerId: string; email: string; phone: string | null; locale: Locale; name: string }
  | { guestSessionId: string; email: string; phone: string | null; locale: Locale; name: string };

export interface NotifiableTrip {
  id: string;
  facts: TripFacts;
  data: NoticeData;
  booker: Recipient | null;
}

const select = {
  id: true,
  code: true,
  status: true,
  priceState: true,
  source: true,
  totalPrice: true,
  extrasPrice: true,
  pickupDate: true,
  clientName: true,
  pickupSnapshot: true,
  pickupSnapshotAr: true,
  dropoffSnapshot: true,
  dropoffSnapshotAr: true,
  staffId: true,
  driverId: true,
  vehicleId: true,
  officeId: true,
  customer: {
    select: {
      id: true,
      email: true,
      phone: true,
      phoneVerifiedAt: true,
      firstName: true,
      locale: true,
    },
  },
  guestSession: {
    select: {
      id: true,
      email: true,
      phone: true,
      verifyBy: true,
      verifiedAt: true,
      firstName: true,
      locale: true,
    },
  },
  driver: { select: { firstName: true, phone: true } },
  vehicle: { select: { make: true, model: true, color: true, plateNumber: true } },
  brand: {
    select: {
      nameEn: true,
      nameAr: true,
      senderEmail: true,
      replyTo: true,
      phone: true,
      website: true,
      whatsappPhoneNumberId: true,
    },
  },
} satisfies Prisma.TripSelect;

type Row = Prisma.TripGetPayload<{ select: typeof select }>;

// A6 a: once confirmed and assigned, the driver's first name and phone and the vehicle; an office trip with neither
// recorded is "operated by a partner".
const assignment = (trip: Row): AssignmentDetails | null => {
  const confirmed = trip.status !== "PENDING" && trip.status !== "CANCELLED";
  if (!confirmed || (!trip.driver && !trip.vehicle && !trip.officeId)) return null;
  return {
    driverName: trip.driver?.firstName ?? null,
    driverPhone: trip.driver?.phone ?? null,
    vehicle: trip.vehicle && {
      make: trip.vehicle.make,
      model: trip.vehicle.model,
      color: trip.vehicle.color,
      plate: trip.vehicle.plateNumber,
    },
    partner: trip.officeId !== null,
  };
};

const bookerOf = (trip: Row): Recipient | null => {
  if (trip.customer) {
    const { id, email, phone, phoneVerifiedAt, firstName, locale } = trip.customer;
    return {
      customerId: id,
      email,
      phone: phoneVerifiedAt ? phone : null,
      locale,
      name: firstName,
    };
  }
  if (trip.guestSession) {
    const { id, email, phone, verifyBy, verifiedAt, firstName, locale } = trip.guestSession;
    // A guest who confirmed their email only typed their phone: it could be anyone's.
    const phoneVerified = verifiedAt !== null && verifyBy === "WHATSAPP";
    return {
      guestSessionId: id,
      email,
      phone: phoneVerified ? phone : null,
      locale,
      name: firstName,
    };
  }
  return null;
};

export const tripLink = (tripId: string) => `${env.SITE_URL}/trips/${tripId}`;

// The trip in the staff dashboard, for staff's WhatsApp messages.
export const dashboardTripLink = (tripId: string) => `${env.DASHBOARD_URL}/trips/${tripId}`;

export const loadTrip = async (db: Db, tripId: string): Promise<NotifiableTrip | null> => {
  const trip = await db.trip.findUnique({ where: { id: tripId }, select });
  if (!trip) return null;
  const booker = bookerOf(trip);
  return {
    id: trip.id,
    booker,
    facts: {
      status: trip.status,
      priceState: trip.priceState,
      source: trip.source,
      booker: trip.customer ? "customer" : trip.guestSession ? "guest" : "staff",
      pickupDate: trip.pickupDate,
      hasDriver: trip.driverId !== null,
      hasVehicle: trip.vehicleId !== null,
      hasOffice: trip.officeId !== null,
    },
    data: {
      tripId: trip.id,
      code: trip.code,
      name: booker?.name ?? null,
      client: trip.clientName,
      pickupAt: trip.pickupDate.toISOString(),
      pickup: { en: trip.pickupSnapshot, ar: trip.pickupSnapshotAr },
      dropoff: { en: trip.dropoffSnapshot, ar: trip.dropoffSnapshotAr },
      // What the trip charges: its price plus any extras booked (docs/decisions.md, Extras).
      price: trip.totalPrice?.plus(trip.extrasPrice).toFixed(2) ?? null,
      assignment: assignment(trip),
      link: booker ? tripLink(trip.id) : null,
      brand: trip.brand,
    },
  };
};
