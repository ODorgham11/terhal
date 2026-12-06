// Every request checks its session and the account behind it (platform/http/authenticate.ts). Those checks are cached
// for SESSION_TTL seconds, under one tag per audience. Writing any of these models forgets the audience's tag
// (platform/db/prisma.ts), so signing out, a revocation, a password, permission or status change still take effect at
// once (decisions.md, "Access tokens are checked against their session").
export const SESSION_TAG = {
  admin: "tag:sessions:admin",
  staff: "tag:sessions:staff",
  customer: "tag:sessions:customer",
  guest: "tag:sessions:guest",
} as const;

// The models whose writes forget each tag.
export const SESSION_TAGS: Partial<Record<string, string>> = {
  Admin: SESSION_TAG.admin,
  AdminSession: SESSION_TAG.admin,
  Staff: SESSION_TAG.staff,
  StaffSession: SESSION_TAG.staff,
  Customer: SESSION_TAG.customer,
  CustomerSession: SESSION_TAG.customer,
  GuestSession: SESSION_TAG.guest,
};

export const SESSION_TTL = 120;
