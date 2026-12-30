import { StaffPermission } from "@terhal/contracts";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import {
  CHALLENGE_LIFETIME,
  accessTokenSession,
  signChallenge,
  signStaffChallenge,
  verifyAccessToken,
  verifyChallenge,
  verifyStaffChallenge,
  type Audience,
  type StaffChallenge,
  type StaffChallengeStep,
} from "../crypto/jwt";
import { cached } from "../cache/cache";
import { SESSION_TAG, SESSION_TTL } from "../cache/tags";
import { hashToken } from "../crypto/tokens";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { guestIdentity, guestIdentitySelect, type GuestIdentity } from "./guest-identity";

// Each frontend reaches the API under its own host's /api (the edge Caddy sends terhal.co/api, dashboard.terhal.co/api and
// admin.terhal.co/api to this server), so every cookie set here is host-only on the frontend that asked: the customer
// site, the dashboard and the admin panel never see each other's. Path=/ so the frontend's own server reads them on page
// requests too, and can render a signed-in page (or refresh an expired token) before the browser asks. Always Secure:
// local development runs on https too (*.local.terhal.co), so it behaves exactly like production.
const baseCookieOptions = { httpOnly: true, secure: true, sameSite: "Lax", path: "/" } as const;

const cookieNames = (audience: Audience) =>
  ({ accessCookie: `${audience}_access`, refreshCookie: `${audience}_refresh` }) as const;

export const sessionCookieNames = {
  admin: cookieNames("admin"),
  staff: cookieNames("staff"),
  customer: cookieNames("customer"),
} as const satisfies Record<Audience, unknown>;

export const adminCookies = {
  ...sessionCookieNames.admin,
  challengeCookie: "admin_challenge",
} as const;

export const staffChallengeCookie = "staff_challenge";

export const guestCookie = { name: "guest_session" } as const;

export interface SessionCookies {
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
}

// The access cookie outlives the token on purpose. If it expired with the token, the browser would drop it and the next
// request would arrive with no token at all, which reads as signed out (UNAUTHENTICATED) instead of expired
// (ACCESS_TOKEN_EXPIRED), so the client would never refresh. The token's own exp claim still limits it.
export const setSession = (c: Context, audience: Audience, session: SessionCookies) => {
  const names = sessionCookieNames[audience];
  setCookie(c, names.accessCookie, session.accessToken, {
    ...baseCookieOptions,
    expires: session.expiresAt,
  });
  setCookie(c, names.refreshCookie, session.refreshToken, {
    ...baseCookieOptions,
    expires: session.expiresAt,
  });
};

// Deleting a cookie only works with the same path and options it was set with.
export const clearSession = (c: Context, audience: Audience) => {
  const names = sessionCookieNames[audience];
  deleteCookie(c, names.accessCookie, baseCookieOptions);
  deleteCookie(c, names.refreshCookie, baseCookieOptions);
};

export const accessTokenOf = (c: Context, audience: Audience) =>
  getCookie(c, sessionCookieNames[audience].accessCookie);

export const refreshTokenOf = (c: Context, audience: Audience) =>
  getCookie(c, sessionCookieNames[audience].refreshCookie);

// The admin names, kept for the admin module.
export const setAdminSession = (c: Context, session: SessionCookies) => {
  setSession(c, "admin", session);
};
export const clearAdminSession = (c: Context) => {
  clearSession(c, "admin");
};
export const adminRefreshToken = (c: Context) => refreshTokenOf(c, "admin");

export const setAdminChallenge = async (c: Context, adminId: string) => {
  setCookie(c, adminCookies.challengeCookie, await signChallenge(adminId), {
    ...baseCookieOptions,
    maxAge: CHALLENGE_LIFETIME,
  });
};

// The admin id behind the sign in challenge, or null when it's missing, expired, or not genuine.
export const adminChallenge = async (c: Context) => {
  const token = getCookie(c, adminCookies.challengeCookie);
  return token ? verifyChallenge(token) : null;
};

export const clearAdminChallenge = (c: Context) => {
  deleteCookie(c, adminCookies.challengeCookie, baseCookieOptions);
};

// The same for staff, with what's left to do: enter a code, or set up an authenticator.
export const setStaffChallenge = async (
  c: Context,
  step: StaffChallengeStep,
  challenge: StaffChallenge,
) => {
  setCookie(c, staffChallengeCookie, await signStaffChallenge(step, challenge), {
    ...baseCookieOptions,
    maxAge: CHALLENGE_LIFETIME,
  });
};

export const staffChallenge = async (c: Context, step: StaffChallengeStep) => {
  const token = getCookie(c, staffChallengeCookie);
  return token ? verifyStaffChallenge(step, token) : null;
};

export const clearStaffChallenge = (c: Context) => {
  deleteCookie(c, staffChallengeCookie, baseCookieOptions);
};

// A guest's session is an opaque token, checked against GuestSession on every request. The cookie lives as long as the
// session row does.
export const setGuestSession = (c: Context, token: string, expiresAt: Date) => {
  setCookie(c, guestCookie.name, token, {
    ...baseCookieOptions,
    expires: expiresAt,
  });
};

export const clearGuestSession = (c: Context) => {
  deleteCookie(c, guestCookie.name, baseCookieOptions);
};

export const guestToken = (c: Context) => getCookie(c, guestCookie.name);

// The OpenAPI security schemes routes reference with e.g. `security: [{ [STAFF_COOKIE_AUTH]: [] }]`.
export const ADMIN_COOKIE_AUTH = "adminCookie";
export const STAFF_COOKIE_AUTH = "staffCookie";
export const CUSTOMER_COOKIE_AUTH = "customerCookie";
export const GUEST_COOKIE_AUTH = "guestCookie";

const unauthenticated = () =>
  new AppError({
    code: "UNAUTHENTICATED",
    status: 401,
    detail: "You must be signed in to access this resource.",
  });

const notActive = (who: string) =>
  new AppError({
    code: "ACCOUNT_NOT_ACTIVE",
    status: 403,
    detail: `This ${who} account is not active.`,
  });

// The account and session ids in a valid access cookie for this audience, or a 401.
const accessToken = async (c: Context, audience: Audience) => {
  const token = getCookie(c, sessionCookieNames[audience].accessCookie);
  if (!token) throw unauthenticated();
  return verifyAccessToken(audience, token);
};

// Every require* middleware checks the token's session and its account on every request. A token can't reflect what
// happened after it was issued, so this is what makes signing out, revoking a session, resetting a password, a
// deactivation or a permission change take effect at once. The check is cached (platform/cache/tags.ts), and any
// write to a session or an account forgets the cache, so they still do.
interface CachedSession {
  ownerId: string;
  revoked: boolean;
  // Milliseconds: the cache holds JSON.
  expiresAt: number;
  status: string;
}

const isLive = <T extends CachedSession>(session: T | null, subject: string): session is T =>
  session !== null &&
  session.ownerId === subject &&
  !session.revoked &&
  session.expiresAt > Date.now();

// One session's check, from the cache or Postgres.
const sessionCheck = <T extends CachedSession>(
  audience: keyof typeof SESSION_TAG,
  id: string,
  load: () => Promise<T | null>,
) => cached(`session:${audience}:${id}`, { ttl: SESSION_TTL, tags: [SESSION_TAG[audience]] }, load);

export interface AdminActor {
  adminId: string;
  sessionId: string;
}

// The signed in admin's id, on a route behind requireAdmin.
export const currentAdminId = (c: Context) => (c.get("admin") as AdminActor).adminId;
export const currentAdminSessionId = (c: Context) => (c.get("admin") as AdminActor).sessionId;

export const requireAdmin = createMiddleware<{ Variables: { admin: AdminActor } }>(
  async (c, next) => {
    const { subject, sessionId } = await accessToken(c, "admin");
    const session = await sessionCheck("admin", sessionId, async () => {
      const row = await prisma.adminSession.findUnique({
        where: { id: sessionId },
        select: {
          adminId: true,
          revokedAt: true,
          expiresAt: true,
          admin: { select: { status: true } },
        },
      });
      return (
        row && {
          ownerId: row.adminId,
          revoked: row.revokedAt !== null,
          expiresAt: row.expiresAt.getTime(),
          status: row.admin.status,
        }
      );
    });

    if (!isLive(session, subject)) throw unauthenticated();
    if (session.status !== "ACTIVE") throw notActive("admin");

    c.set("admin", { adminId: subject, sessionId });
    await next();
  },
);

export interface StaffActor {
  staffId: string;
  sessionId: string;
  permissions: StaffPermission[];
}

export const currentStaff = (c: Context) => c.get("staff") as StaffActor;

export const requireStaff = createMiddleware<{ Variables: { staff: StaffActor } }>(
  async (c, next) => {
    const { subject, sessionId } = await accessToken(c, "staff");
    const session = await sessionCheck("staff", sessionId, async () => {
      const row = await prisma.staffSession.findUnique({
        where: { id: sessionId },
        select: {
          staffId: true,
          revokedAt: true,
          expiresAt: true,
          staff: { select: { status: true, permissions: true } },
        },
      });
      return (
        row && {
          ownerId: row.staffId,
          revoked: row.revokedAt !== null,
          expiresAt: row.expiresAt.getTime(),
          status: row.staff.status,
          permissions: row.staff.permissions,
        }
      );
    });

    if (!isLive(session, subject)) throw unauthenticated();
    if (session.status !== "ACTIVE") throw notActive("staff");

    // Permissions this version doesn't know (one since removed, say) are dropped rather than failing every request.
    const stored = Array.isArray(session.permissions) ? session.permissions : [];
    const permissions = stored.filter(
      (value): value is StaffPermission => StaffPermission.safeParse(value).success,
    );

    c.set("staff", { staffId: subject, sessionId, permissions });
    await next();
  },
);

const forbidden = () =>
  new AppError({
    code: "FORBIDDEN",
    status: 403,
    detail: "You don't have permission to do this.",
  });

// Goes after requireStaff: a 403 unless the staff member holds every one of these permissions.
export const requirePermission = (...needed: StaffPermission[]) =>
  createMiddleware<{ Variables: { staff: StaffActor } }>(async (c, next) => {
    const { permissions } = c.get("staff");
    if (!needed.every((permission) => permissions.includes(permission))) throw forbidden();
    await next();
  });

// Goes after requireStaff: a 403 unless the staff member holds at least one of these permissions. For reads shared
// across areas, e.g. the driver list, which `fleet` manages and `trips` needs for assigning drivers.
export const requireAnyPermission = (...accepted: [StaffPermission, ...StaffPermission[]]) =>
  createMiddleware<{ Variables: { staff: StaffActor } }>(async (c, next) => {
    const { permissions } = c.get("staff");
    if (!accepted.some((permission) => permissions.includes(permission))) throw forbidden();
    await next();
  });

export interface CustomerActor {
  customerId: string;
  sessionId: string;
}

export const currentCustomerId = (c: Context) => (c.get("customer") as CustomerActor).customerId;

const customerSessionCheck = (sessionId: string) =>
  sessionCheck("customer", sessionId, async () => {
    const row = await prisma.customerSession.findUnique({
      where: { id: sessionId },
      select: {
        customerId: true,
        revokedAt: true,
        expiresAt: true,
        customer: { select: { status: true } },
      },
    });
    return (
      row && {
        ownerId: row.customerId,
        revoked: row.revokedAt !== null,
        expiresAt: row.expiresAt.getTime(),
        status: row.customer.status,
      }
    );
  });

// The signed in customer behind the access cookie, or a 401 (403 when the account isn't active).
const authenticateCustomer = async (c: Context): Promise<CustomerActor> => {
  const { subject, sessionId } = await accessToken(c, "customer");
  const session = await customerSessionCheck(sessionId);

  if (!isLive(session, subject)) throw unauthenticated();
  if (session.status !== "ACTIVE") throw notActive("customer");
  return { customerId: subject, sessionId };
};

// Whether a customer cookie still belongs to a live session. An expired token does until its session ends: the client
// refreshes it. One signed out elsewhere, or by a password reset, leaves its cookies in this browser until they expire.
const hasLiveCustomer = async (c: Context) => {
  const token = getCookie(c, sessionCookieNames.customer.accessCookie);
  const issued = token ? await accessTokenSession("customer", token) : null;
  return issued !== null && isLive(await customerSessionCheck(issued.sessionId), issued.subject);
};

export const requireCustomer = createMiddleware<{ Variables: { customer: CustomerActor } }>(
  async (c, next) => {
    c.set("customer", await authenticateCustomer(c));
    await next();
  },
);

export interface GuestActor {
  guestSessionId: string;
  // The contact they confirmed: a guest sees every trip booked with it (trips/application/queries.ts, visibleTo).
  identity: GuestIdentity;
}

export const currentGuestSessionId = (c: Context) => (c.get("guest") as GuestActor).guestSessionId;

// A guest whose session is verified, unexpired and not revoked.
const authenticateGuest = async (c: Context): Promise<GuestActor> => {
  const token = guestToken(c);
  if (!token) throw unauthenticated();

  const tokenHash = hashToken(token);
  // "identity:" keeps these apart from what the version before guest identities cached, which held only a phone.
  const session = await sessionCheck("guest", `identity:${tokenHash}`, async () => {
    const row = await prisma.guestSession.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        ...guestIdentitySelect,
        verifiedAt: true,
        expiresAt: true,
        revokedAt: true,
      },
    });
    // A guest's token is its own subject.
    return (
      row && {
        id: row.id,
        ownerId: tokenHash,
        identity: guestIdentity(row),
        verified: row.verifiedAt !== null,
        revoked: row.revokedAt !== null,
        expiresAt: row.expiresAt.getTime(),
        status: "ACTIVE",
      }
    );
  });

  if (!isLive(session, tokenHash)) throw unauthenticated();
  if (!session.verified) {
    throw new AppError({
      code: "VERIFICATION_REQUIRED",
      status: 403,
      detail: "Please verify your contact details first.",
    });
  }
  return { guestSessionId: session.id, identity: session.identity };
};

export const requireGuest = createMiddleware<{ Variables: { guest: GuestActor } }>(
  async (c, next) => {
    c.set("guest", await authenticateGuest(c));
    await next();
  },
);

// Who is booking on the customer site: a signed in customer or a verified guest.
export type Booker = { customerId: string } | GuestActor;

// For routes open to a customer or a verified guest. A signed in customer wins when both are there (someone who booked as
// a guest and then signed in). Cookies left by a customer session that has ended don't: whoever confirmed their contact as
// a guest since then books as that guest. Without a guest session, the customer's own error says what to do.
export const requireBooker = createMiddleware<{
  Variables: { customer?: CustomerActor; guest?: GuestActor };
}>(async (c, next) => {
  const customerCookie = getCookie(c, sessionCookieNames.customer.accessCookie) !== undefined;
  if (customerCookie && (!guestToken(c) || (await hasLiveCustomer(c)))) {
    c.set("customer", await authenticateCustomer(c));
  } else {
    c.set("guest", await authenticateGuest(c));
  }
  await next();
});

export const currentBooker = (c: Context): Booker => {
  const customer = c.get("customer") as CustomerActor | undefined;
  return customer ? { customerId: customer.customerId } : (c.get("guest") as GuestActor);
};
