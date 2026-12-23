"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { ContactChannel } from "@terhal/contracts";
import { useBooker } from "@/components/session/RequireSession";
import { useWhatsApp } from "./Prelaunch";

const GuestCodes = createContext<ContactChannel>("EMAIL");

export function GuestCodesProvider({
  channel,
  children,
}: {
  channel: ContactChannel;
  children: ReactNode;
}) {
  return <GuestCodes.Provider value={channel}>{children}</GuestCodes.Provider>;
}

// How a guest confirms their booking (GUEST_CODES, lib/guest-codes.ts). Null when guests can't book at all: their code
// would go to WhatsApp, and WhatsApp is hidden (PRELAUNCH).
export function useGuestCodes(): ContactChannel | null {
  const channel = useContext(GuestCodes);
  const whatsapp = useWhatsApp();
  return channel === "WHATSAPP" && !whatsapp ? null : channel;
}

// Whether to tell whoever is booking that updates come on WhatsApp. Never to a guest who confirmed their email: their
// phone isn't verified, so nothing is sent to it, whatever the setting is now.
export function useUpdatesOnWhatsApp() {
  const whatsapp = useWhatsApp();
  const booker = useBooker();
  const guest =
    booker.status === "signed-in" && booker.user.kind === "guest" ? booker.user.user : null;
  return whatsapp && guest?.verifyBy !== "EMAIL";
}
