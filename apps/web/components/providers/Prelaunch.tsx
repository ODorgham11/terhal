"use client";

import { createContext, useContext, type ReactNode } from "react";
import { whatsappLink } from "@/lib/whatsapp";

const WhatsApp = createContext(true);

// Whether WhatsApp is offered: false while PRELAUNCH is set (lib/prelaunch.ts). Every WhatsApp feature and mention
// checks this, so turning WhatsApp on is one environment variable.
export const useWhatsApp = () => useContext(WhatsApp);

export function PrelaunchProvider({
  prelaunch,
  children,
}: {
  prelaunch: boolean;
  children: ReactNode;
}) {
  return <WhatsApp.Provider value={!prelaunch}>{children}</WhatsApp.Provider>;
}

// The link for a phone number: a WhatsApp chat in a new tab, or before launch a plain call.
//   const phoneLink = usePhoneLink();  <a {...phoneLink(phone)}>{phone}</a>
export function usePhoneLink() {
  const whatsapp = useWhatsApp();
  return (phone: string) =>
    whatsapp
      ? { href: whatsappLink(phone), target: "_blank", rel: "noreferrer" }
      : { href: `tel:${phone}` };
}
