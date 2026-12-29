import "server-only";
import { connection } from "next/server";
import type { ContactChannel } from "@terhal/contracts";

// Where a guest's booking code goes, as the server has it (GUEST_CODES in its platform/config/env.ts; deploy/compose.yml
// gives both the same value): their email, or WhatsApp. Read on the server for each request, like PRELAUNCH, so changing
// it only needs a restart, never a rebuild.
export async function guestCodes(): Promise<ContactChannel> {
  await connection();
  return process.env.GUEST_CODES === "WHATSAPP" ? "WHATSAPP" : "EMAIL";
}
