// What a write forgets. Writing any model listed here, inside a transaction or not, forgets its tags
// (platform/db/prisma.ts), so no place that writes them can miss one. Raw SQL writes skip that: forget the tag by hand.

// Every request checks its session and the account behind it (platform/http/authenticate.ts). Those checks are cached
// for SESSION_TTL seconds under one tag per audience, so signing out, a revocation, a password, permission or status
// change still take effect at once (decisions.md, "Access tokens are checked against their session").
export const SESSION_TAG = {
  admin: "tag:sessions:admin",
  staff: "tag:sessions:staff",
  customer: "tag:sessions:customer",
  guest: "tag:sessions:guest",
} as const;

export const SESSION_TTL = 120;

// Lookups read far more often than they change.
export const LOOKUP_TAG = {
  tripClasses: "tag:trip-classes",
  brands: "tag:brands",
  staff: "tag:staff",
  locations: "tag:locations",
} as const;

export const LOOKUP_TTL = 60 * 60;

// What the dashboard polls: the overview and the bell. Short, since the overview also depends on the time.
export const POLLED_TAG = {
  trips: "tag:trips",
  notifications: "tag:notifications",
} as const;

export const POLLED_TTL = 60;

// The analytics page for a range: every table it reads forgets it.
export const ANALYTICS_TAG = "tag:analytics";

export const ANALYTICS_TTL = 10 * 60;

export const MODEL_TAGS: Partial<Record<string, string[]>> = {
  Admin: [SESSION_TAG.admin],
  AdminSession: [SESSION_TAG.admin],
  Staff: [SESSION_TAG.staff, LOOKUP_TAG.staff],
  StaffSession: [SESSION_TAG.staff],
  Customer: [SESSION_TAG.customer],
  CustomerSession: [SESSION_TAG.customer],
  GuestSession: [SESSION_TAG.guest],
  TripClass: [LOOKUP_TAG.tripClasses, ANALYTICS_TAG],
  Brand: [LOOKUP_TAG.brands],
  Location: [LOOKUP_TAG.locations, ANALYTICS_TAG],
  Trip: [POLLED_TAG.trips, ANALYTICS_TAG],
  TripReport: [ANALYTICS_TAG],
  TripExpense: [ANALYTICS_TAG],
  Driver: [ANALYTICS_TAG],
  // Driver.amountOwed follows the ledger by a trigger, so a ledger entry changes the balances analytics shows.
  DriverTransaction: [ANALYTICS_TAG],
  Vehicle: [ANALYTICS_TAG],
  Notification: [POLLED_TAG.notifications],
};
