import "server-only";
import { connection } from "next/server";

// PRELAUNCH=true while Meta hasn't verified the WhatsApp business account: every WhatsApp feature and mention is hidden
// (guest booking, codes on WhatsApp, chat links, "on WhatsApp" copy). Read on the server for each request, so changing it
// only needs a restart, never a rebuild.
export async function isPrelaunch() {
  await connection();
  return process.env.PRELAUNCH === "true";
}
