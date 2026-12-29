import type { ContactChannel } from "@terhal/contracts";
import type { Prisma } from "../../../generated/prisma/client";

// Who a guest is: the contact their code was sent to, and nothing else (docs/decisions.md, "A guest is the contact they
// confirmed"). Whatever else they typed could be a stranger's, so it must never decide which trips they see, whose
// limits they use up or where a message goes. Everything that tells guests apart goes through here.

export interface GuestIdentity {
  verifyBy: ContactChannel;
  // The email, or the phone on WhatsApp.
  contact: string;
}

// The columns of a session its guest's identity comes from.
export const guestIdentitySelect = {
  verifyBy: true,
  email: true,
  phone: true,
} as const satisfies Prisma.GuestSessionSelect;

export type GuestContacts = Prisma.GuestSessionGetPayload<{ select: typeof guestIdentitySelect }>;

export const guestIdentity = ({ verifyBy, email, phone }: GuestContacts): GuestIdentity => ({
  verifyBy,
  contact: verifyBy === "EMAIL" ? email : phone,
});

// The verified sessions of the same guest. The channel is part of it: someone who confirmed an email and someone who
// confirmed a phone are different guests, even when both typed the same two contacts.
export const sameGuest = ({ verifyBy, contact }: GuestIdentity): Prisma.GuestSessionWhereInput => ({
  verifyBy,
  verifiedAt: { not: null },
  ...(verifyBy === "EMAIL" ? { email: contact } : { phone: contact }),
});

// The same, as text: for locks, limits and comparing two guests.
export const guestKey = ({ verifyBy, contact }: GuestIdentity) => `guest:${verifyBy}:${contact}`;
