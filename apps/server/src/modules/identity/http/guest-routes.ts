import { createRoute } from "@hono/zod-openapi";
import { Email, Guest, GuestStart, GuestVerify, Phone } from "@terhal/contracts";
import type { Context } from "hono";
import { env } from "../../../platform/config/env";
import {
  GUEST_COOKIE_AUTH,
  clearGuestSession,
  clearSession,
  currentGuestSessionId,
  guestToken,
  requireGuest,
  setGuestSession,
} from "../../../platform/http/authenticate";
import { guestKey } from "../../../platform/http/guest-identity";
import { body, createRouter, json, problemResponse } from "../../../platform/http/router";
import { createRateLimitKey, ipKey, rateLimit } from "../../../platform/rate-limit/rate-limit";
import {
  currentGuest,
  pendingGuestIdentity,
  resendGuestCode,
  signOutGuest,
  startGuest,
  verifyGuest,
} from "../application/guests";
import { normalizedBodyKey } from "./request";

const MINUTE = 60 * 1000;

const tags = ["Guest"];
const security = [{ [GUEST_COOKIE_AUTH]: [] }];
const rateLimited = problemResponse("RATE_LIMITED: see the Retry-After header.");
const noSession = problemResponse("UNAUTHENTICATED: no live guest session; start again.");

// Limits code guesses and resends per guest session, not just per IP.
const sessionKey = (scope: string) => (c: Context) => {
  const token = guestToken(c);
  return token ? createRateLimitKey(scope, "user", token) : undefined;
};

// Limits them per contact the code went to as well, across every guest session started with it, so opening more sessions
// buys no more guesses.
const contactKey = (scope: string) => async (c: Context) => {
  const identity = await pendingGuestIdentity(guestToken(c));
  return identity ? createRateLimitKey(scope, "identifier", guestKey(identity)) : undefined;
};

// Limits starting per contact the code is about to go to. Only that one: typing someone's other contact mustn't use up
// their limit.
const startKeys = {
  EMAIL: normalizedBodyKey("guest:start", "email", Email),
  WHATSAPP: normalizedBodyKey("guest:start", "phone", Phone),
};

const start = createRoute({
  method: "post",
  path: "/site/guest",
  tags,
  summary: "Continue as a guest",
  description:
    "Starts a 30-day guest session (the cookie) and sends a 6-digit code, to confirm with /v1/site/guest/verify. The code goes to the email, or to the phone on WhatsApp, as the environment is set up: `verifyBy` says which. Ends any guest session the browser already had.",
  middleware: [
    rateLimit({ limit: 10, windowMs: 60 * MINUTE, key: ipKey("guest:start") }),
    rateLimit({
      limit: 5,
      windowMs: 60 * MINUTE,
      key: (c) => startKeys[env.GUEST_CODES](c),
    }),
  ] as const,
  request: body(GuestStart),
  responses: {
    201: {
      description: "Session started; a code is on its way",
      headers: {
        "Set-Cookie": {
          description: "The guest session cookie (httpOnly).",
          schema: { type: "string" as const },
        },
      },
      ...json(Guest),
    },
    400: problemResponse("VALIDATION_FAILED"),
    429: rateLimited,
  },
});

const verify = createRoute({
  method: "post",
  path: "/site/guest/verify",
  tags,
  summary: "Confirm the guest with the code we sent",
  description:
    "Confirms the contact the code went to (`verifyBy`), and only that one. A code lasts 10 minutes and takes 5 tries at most. Verifying twice is harmless. Clears any customer cookies the browser still had, so it acts as this guest from here on.",
  middleware: [
    rateLimit({ limit: 20, windowMs: 15 * MINUTE, key: ipKey("guest:verify") }),
    rateLimit({ limit: 10, windowMs: 15 * MINUTE, key: sessionKey("guest:verify") }),
    rateLimit({ limit: 10, windowMs: 15 * MINUTE, key: contactKey("guest:verify") }),
  ] as const,
  request: body(GuestVerify),
  security,
  responses: {
    200: { description: "Verified", ...json(Guest) },
    400: problemResponse(
      "VERIFICATION_CODE_INVALID, VERIFICATION_CODE_EXPIRED (expired or tried too often: ask for a new one) or VALIDATION_FAILED",
    ),
    401: noSession,
    429: rateLimited,
  },
});

const resend = createRoute({
  method: "post",
  path: "/site/guest/verify/resend",
  tags,
  summary: "Send the guest a new code",
  description:
    "Replaces the previous code, sent the same way as the first. Does nothing once the guest is verified.",
  middleware: [
    rateLimit({ limit: 10, windowMs: 60 * MINUTE, key: ipKey("guest:verify:resend") }),
    rateLimit({ limit: 3, windowMs: 15 * MINUTE, key: sessionKey("guest:verify:resend") }),
    rateLimit({ limit: 3, windowMs: 15 * MINUTE, key: contactKey("guest:verify:resend") }),
  ] as const,
  security,
  responses: {
    202: { description: "A new code is on its way if the guest needs one" },
    401: noSession,
    429: rateLimited,
  },
});

const current = createRoute({
  method: "get",
  path: "/site/guest",
  tags,
  summary: "The verified guest",
  middleware: [requireGuest] as const,
  security,
  responses: {
    200: { description: "The guest", ...json(Guest) },
    401: noSession,
    403: problemResponse("VERIFICATION_REQUIRED: verify the code first."),
  },
});

const signOutRoute = createRoute({
  method: "post",
  path: "/site/guest/sign-out",
  tags,
  summary: "End the guest session",
  description: "Ends the session and clears the cookie. Always succeeds.",
  security,
  responses: { 204: { description: "Signed out" } },
});

export const guestRoutes = createRouter()
  .openapi(start, async (c) => {
    const { token, guest, expiresAt } = await startGuest(c.req.valid("json"), guestToken(c));

    setGuestSession(c, token, expiresAt);
    return c.json(guest, 201);
  })
  .openapi(verify, async (c) => {
    const guest = await verifyGuest(guestToken(c), c.req.valid("json").code);

    // The site only offers this to someone signed out, so customer cookies here are ones it couldn't refresh. Left in
    // place they'd win over the guest while their session lives (requireBooker).
    clearSession(c, "customer");
    return c.json(guest, 200);
  })
  .openapi(resend, async (c) => {
    await resendGuestCode(guestToken(c));
    return c.body(null, 202);
  })
  .openapi(current, async (c) => {
    return c.json(await currentGuest(currentGuestSessionId(c)), 200);
  })
  .openapi(signOutRoute, async (c) => {
    await signOutGuest(guestToken(c));

    clearGuestSession(c);
    return c.body(null, 204);
  });
