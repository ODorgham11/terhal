import type { AbstractIntlMessages } from "next-intl";
import type { Section } from "@/lib/hosts";

// The messages each host's client components use, as dotted paths. Server components read the whole file on the
// server, so only these travel to the browser: the dashboard's messages are most of the file, and the customer site and
// the drivers' report page never show them. A component that moves to another host, or a new namespace, needs its path
// here, or it shows its message keys instead of text.
const clientNamespaces: Record<Section, string[]> = {
  site: [
    "common",
    "errors",
    "site",
    "report",
    // Trip details the drivers' report page shares with the dashboard.
    "staff.common",
    "staff.trips.car",
    "staff.trips.status",
    "staff.trips.detail.report.expenseTypes",
  ],
  staff: [
    "common",
    "errors",
    "staff",
    // The drivers' report form, which staff use to fill in or correct a report.
    "report.form",
    "report.runForm",
  ],
  admin: [
    "common",
    "errors",
    "admin",
    // The Staff page and the sign-in screens are the dashboard's own components.
    "staff.auth",
    "staff.common",
    "staff.list",
    "staff.permissions",
    "staff.system",
    "staff.team",
  ],
};

export function clientMessagesOf(messages: AbstractIntlMessages, section: Section) {
  const picked: AbstractIntlMessages = {};
  for (const path of clientNamespaces[section]) {
    const keys = path.split(".");
    let from: AbstractIntlMessages | string | undefined = messages;
    let to = picked;
    keys.forEach((key, index) => {
      from = typeof from === "object" ? from[key] : undefined;
      if (from === undefined) return;
      if (index === keys.length - 1) to[key] = from;
      else to = (to[key] ??= {}) as AbstractIntlMessages;
    });
  }
  return picked;
}
