import { createRoute } from "@hono/zod-openapi";
import {
  AcceptStaffInvitation,
  CompleteStaffPasswordReset,
  InviteStaff,
  RequestStaffPasswordReset,
  Staff,
  StaffInvitationPreview,
  StaffInvitationSent,
  StaffInvitationToken,
  StaffSignIn,
  StaffSignInResult,
  StaffTwoFactorCode,
  TotpSetup,
} from "@terhal/contracts";
import type { Context } from "hono";
import type { StaffChallengeStep } from "../../../platform/crypto/jwt";
import { AppError } from "../../../platform/errors/app-error";
import {
  STAFF_COOKIE_AUTH,
  clearSession,
  clearStaffChallenge,
  currentStaff,
  accessTokenOf,
  refreshTokenOf,
  requirePermission,
  requireStaff,
  setSession,
  setStaffChallenge,
  staffChallenge,
} from "../../../platform/http/authenticate";
import { body, createRouter, json, problemResponse } from "../../../platform/http/router";
import {
  bodyKey,
  createRateLimitKey,
  ipKey,
  rateLimit,
} from "../../../platform/rate-limit/rate-limit";
import { currentStaffMember } from "../application/staff";
import {
  acceptStaffInvitation,
  inviteStaff,
  previewStaffInvitation,
} from "../application/staff-invitations";
import {
  completeStaffPasswordReset,
  requestStaffPasswordReset,
} from "../application/staff-password-reset";
import {
  createStaffSession,
  refreshStaffSession,
  signOutStaff,
} from "../application/staff-sessions";
import { checkStaffPassword } from "../application/staff-sign-in";
import {
  confirmStaffTwoFactor,
  staffTwoFactorSetup,
  startStaffTwoFactor,
  verifyStaffTwoFactor,
} from "../application/staff-two-factor";
import { requestInfo } from "./request-info";

const MINUTE = 60 * 1000;

const authTags = ["Staff auth"];
const invitationTags = ["Staff invitations"];
const security = [{ [STAFF_COOKIE_AUTH]: [] }];
const sessionCookies = {
  "Set-Cookie": {
    description:
      "The access and refresh cookies (httpOnly, on the frontend's host: page scripts never see them).",
    schema: { type: "string" as const },
  },
};
const rateLimited = problemResponse("RATE_LIMITED: see the Retry-After header.");
const invitationUnusable = problemResponse("INVITATION_INVALID or INVITATION_EXPIRED");

// Code guesses, limited like an admin's (admin-routes.ts): per IP, per staff member, so spreading guesses across many IPs
// doesn't help, and per day, so someone with the password can't guess quietly for weeks. Only a genuine challenge counts:
// an unchecked one could name anyone and use up their attempts.
const codeLimits = (scope: string, step: StaffChallengeStep) => {
  const challengeKey = (name: string) => async (c: Context) => {
    const challenge = await staffChallenge(c, step);
    return challenge ? createRateLimitKey(name, "user", challenge.staffId) : undefined;
  };
  return [
    rateLimit({ limit: 10, windowMs: 15 * MINUTE, key: ipKey(scope) }),
    rateLimit({ limit: 5, windowMs: 5 * MINUTE, key: challengeKey(scope) }),
    rateLimit({ limit: 30, windowMs: 24 * 60 * MINUTE, key: challengeKey(`${scope}:day`) }),
  ];
};

const signIn = createRoute({
  method: "post",
  path: "/staff/auth/sign-in",
  tags: authTags,
  summary: "Sign in with email and password",
  description:
    "Sets the session cookies. A session lasts 7 days from its last refresh and 30 days at most. Staff with the team or pricing permission get a 5-minute challenge cookie instead, and finish at /v1/staff/auth/two-factor.",
  middleware: [
    rateLimit({ limit: 10, windowMs: 15 * MINUTE, key: ipKey("staff:sign-in") }),
    rateLimit({
      limit: 5,
      windowMs: 15 * MINUTE,
      key: bodyKey("staff:sign-in", "identifier", "email"),
    }),
  ] as const,
  request: body(StaffSignIn),
  responses: {
    200: {
      description: "Signed in, or the second step that's left",
      headers: sessionCookies,
      ...json(StaffSignInResult),
    },
    400: problemResponse("VALIDATION_FAILED"),
    401: problemResponse(
      "INVALID_CREDENTIALS: the same for an unknown email and a wrong password. TOTP_CHALLENGE_INVALID: the account changed meanwhile; sign in again.",
    ),
    403: problemResponse("ACCOUNT_NOT_ACTIVE"),
    429: rateLimited,
  },
});

const twoFactorErrors = {
  401: problemResponse("TOTP_CHALLENGE_INVALID: sign in again."),
  403: problemResponse("ACCOUNT_NOT_ACTIVE"),
  429: rateLimited,
};

const verifyTwoFactor = createRoute({
  method: "post",
  path: "/staff/auth/two-factor/verify",
  tags: authTags,
  summary: "Finish signing in with an authenticator code",
  description: 'After a sign in that answered `twoFactor: "code"`. Sets the session cookies.',
  middleware: codeLimits("staff:two-factor:verify", "code"),
  request: body(StaffTwoFactorCode),
  responses: {
    200: { description: "Signed in", headers: sessionCookies, ...json(Staff) },
    400: problemResponse("TOTP_CODE_INVALID or VALIDATION_FAILED"),
    ...twoFactorErrors,
  },
});

const setupTwoFactor = createRoute({
  method: "post",
  path: "/staff/auth/two-factor/setup",
  tags: authTags,
  summary: "Get the secret for a new authenticator",
  description:
    'After a sign in that answered `twoFactor: "setup"`. Asking again returns the same secret; signing in again starts over with a new one.',
  middleware: [
    rateLimit({ limit: 20, windowMs: 60 * MINUTE, key: ipKey("staff:two-factor:setup") }),
  ] as const,
  responses: {
    200: { description: "Show the URI as a QR code", ...json(TotpSetup) },
    ...twoFactorErrors,
  },
});

const confirmTwoFactor = createRoute({
  method: "post",
  path: "/staff/auth/two-factor/setup/confirm",
  tags: authTags,
  summary: "Confirm the new authenticator and sign in",
  description:
    "Takes a code from the authenticator just set up. Ends any earlier session and sets the session cookies.",
  middleware: codeLimits("staff:two-factor:confirm", "setup"),
  request: body(StaffTwoFactorCode),
  responses: {
    200: { description: "Set up and signed in", headers: sessionCookies, ...json(Staff) },
    400: problemResponse("TOTP_CODE_INVALID or VALIDATION_FAILED"),
    ...twoFactorErrors,
  },
});

const refresh = createRoute({
  method: "post",
  path: "/staff/auth/refresh",
  tags: authTags,
  summary: "Renew the session cookies",
  description: "Uses the refresh cookie and rotates it. Send one refresh at a time.",
  middleware: [
    rateLimit({ limit: 60, windowMs: 15 * MINUTE, key: ipKey("staff:refresh") }),
  ] as const,
  security,
  responses: {
    204: { description: "New cookies set", headers: sessionCookies },
    401: problemResponse("INVALID_REFRESH_TOKEN: sign in again."),
    403: problemResponse(
      "ACCOUNT_NOT_ACTIVE. TOTP_SETUP_REQUIRED: sign in again to set up two-factor.",
    ),
    429: rateLimited,
  },
});

const signOut = createRoute({
  method: "post",
  path: "/staff/auth/sign-out",
  tags: authTags,
  summary: "Sign out",
  description:
    "Ends the session the refresh cookie belongs to and clears the cookies. Always succeeds.",
  security,
  responses: { 204: { description: "Signed out" } },
});

const session = createRoute({
  method: "get",
  path: "/staff/auth/session",
  tags: authTags,
  summary: "The signed in staff member",
  description: "Includes their permissions, so the dashboard can hide what they can't use.",
  middleware: [requireStaff] as const,
  security,
  responses: {
    200: { description: "The staff member", ...json(Staff) },
    401: problemResponse("UNAUTHENTICATED or ACCESS_TOKEN_EXPIRED: refresh, or sign in."),
    403: problemResponse("ACCOUNT_NOT_ACTIVE"),
  },
});

const requestPasswordReset = createRoute({
  method: "post",
  path: "/staff/auth/password/reset/request",
  tags: authTags,
  summary: "Email a password reset link",
  description:
    "Always accepted, so it never reveals whether the email belongs to staff. The link lasts an hour, and asking again replaces it.",
  middleware: [
    rateLimit({ limit: 10, windowMs: 15 * MINUTE, key: ipKey("staff:password-reset") }),
    rateLimit({
      limit: 3,
      windowMs: 60 * MINUTE,
      key: bodyKey("staff:password-reset", "identifier", "email"),
    }),
  ] as const,
  request: body(RequestStaffPasswordReset),
  responses: {
    202: { description: "If the email belongs to an active staff member, a link is on its way" },
    400: problemResponse("VALIDATION_FAILED"),
    429: rateLimited,
  },
});

const completePasswordReset = createRoute({
  method: "post",
  path: "/staff/auth/password/reset/complete",
  tags: authTags,
  summary: "Choose a new password",
  description: "Uses the link up and signs the staff member out everywhere.",
  middleware: [
    rateLimit({ limit: 10, windowMs: 15 * MINUTE, key: ipKey("staff:password-reset:complete") }),
  ] as const,
  request: body(CompleteStaffPasswordReset),
  responses: {
    204: { description: "Password changed; sign in with it" },
    400: problemResponse("PASSWORD_RESET_INVALID, PASSWORD_RESET_EXPIRED or VALIDATION_FAILED"),
    429: rateLimited,
  },
});

const lookupInvitation = createRoute({
  method: "get",
  path: "/staff/invitations/lookup",
  tags: invitationTags,
  summary: "Look up an invitation",
  description: "What the invitee sees before accepting. Doesn't use the invitation up.",
  middleware: [
    rateLimit({ limit: 30, windowMs: 15 * MINUTE, key: ipKey("staff:invitation:lookup") }),
  ] as const,
  request: { query: StaffInvitationToken },
  responses: {
    200: { description: "The invitation can be accepted", ...json(StaffInvitationPreview) },
    400: invitationUnusable,
    429: rateLimited,
  },
});

// Creates the account and signs the new staff member in, since they've just chosen their password. Not yet when the
// invited permissions need two-factor.
const acceptInvitation = createRoute({
  method: "post",
  path: "/staff/invitations/accept",
  tags: invitationTags,
  summary: "Create a staff account from an invitation",
  description:
    "The account gets the email and the permissions the invitation was sent with. With the team or pricing permission it isn't signed in yet: set up an authenticator at /v1/staff/auth/two-factor/setup.",
  middleware: [
    rateLimit({ limit: 10, windowMs: 60 * MINUTE, key: ipKey("staff:invitation:accept") }),
  ] as const,
  request: body(AcceptStaffInvitation),
  responses: {
    201: {
      description: "Account created, and signed in or waiting for an authenticator",
      headers: sessionCookies,
      ...json(StaffSignInResult),
    },
    400: problemResponse("INVITATION_INVALID, INVITATION_EXPIRED or VALIDATION_FAILED"),
    409: problemResponse("ACCOUNT_ALREADY_EXISTS"),
    429: rateLimited,
  },
});

const sendInvitation = createRoute({
  method: "post",
  path: "/staff/invitations",
  tags: invitationTags,
  summary: "Invite a colleague",
  description:
    "Needs the team permission. Emails a link that lasts 7 days; inviting the same email again revokes the earlier links.",
  middleware: [
    requireStaff,
    requirePermission("team"),
    rateLimit({
      limit: 30,
      windowMs: 60 * MINUTE,
      key: (c) => createRateLimitKey("staff:invite", "user", currentStaff(c).staffId),
    }),
  ] as const,
  security,
  request: body(InviteStaff),
  responses: {
    201: { description: "Invitation sent", ...json(StaffInvitationSent) },
    400: problemResponse("VALIDATION_FAILED"),
    401: problemResponse("UNAUTHENTICATED or ACCESS_TOKEN_EXPIRED: refresh, or sign in."),
    403: problemResponse("ACCOUNT_NOT_ACTIVE or FORBIDDEN"),
    409: problemResponse("ACCOUNT_ALREADY_EXISTS: the email already belongs to a staff member."),
    429: rateLimited,
    503: problemResponse("SERVICE_UNAVAILABLE: the email couldn't be sent."),
  },
});

// A staff member as the use cases pass them around.
type StaffRow = Parameters<typeof createStaffSession>[0];

// Someone who has just proved their password (or chosen it): signed in, or on to the second factor their permissions need.
const admit = async (c: Context, staff: StaffRow): Promise<StaffSignInResult> => {
  const twoFactor = await startStaffTwoFactor(staff);
  if (twoFactor) {
    await setStaffChallenge(c, twoFactor.step, twoFactor.challenge);
    return { twoFactor: twoFactor.step };
  }

  const signedIn = await createStaffSession(staff, "password", requestInfo(c));
  setSession(c, "staff", signedIn.session);
  return signedIn.staff;
};

// Someone who has just entered a code from their authenticator.
const admitWithCode = async (c: Context, staff: StaffRow) => {
  const signedIn = await createStaffSession(staff, "two_factor", requestInfo(c));
  clearStaffChallenge(c);
  setSession(c, "staff", signedIn.session);
  return signedIn.staff;
};

export const staffAuthRoutes = createRouter()
  .openapi(signIn, async (c) => {
    const { email, password } = c.req.valid("json");
    return c.json(await admit(c, await checkStaffPassword(email, password)), 200);
  })
  .openapi(verifyTwoFactor, async (c) => {
    const verified = await verifyStaffTwoFactor(
      await staffChallenge(c, "code"),
      c.req.valid("json").code,
      requestInfo(c).ipAddress,
    );
    return c.json(await admitWithCode(c, verified), 200);
  })
  .openapi(setupTwoFactor, async (c) => {
    return c.json(await staffTwoFactorSetup(await staffChallenge(c, "setup")), 200);
  })
  .openapi(confirmTwoFactor, async (c) => {
    const confirmed = await confirmStaffTwoFactor(
      await staffChallenge(c, "setup"),
      c.req.valid("json").code,
      requestInfo(c).ipAddress,
    );
    return c.json(await admitWithCode(c, confirmed), 200);
  })
  .openapi(refresh, async (c) => {
    try {
      setSession(c, "staff", await refreshStaffSession(refreshTokenOf(c, "staff"), requestInfo(c)));
    } catch (error) {
      // Clear the cookies when the account can't be used any more. Not for a refused refresh token: it may only have lost
      // a race to a refresh that already rotated it (another tab, or the web server refreshing a page request), and
      // clearing would delete the new cookies the browser just got. Sign in replaces them either way.
      if (error instanceof AppError && error.status === 403) {
        clearSession(c, "staff");
      }
      throw error;
    }
    return c.body(null, 204);
  })
  .openapi(signOut, async (c) => {
    await signOutStaff(refreshTokenOf(c, "staff"), accessTokenOf(c, "staff"));

    clearSession(c, "staff");
    return c.body(null, 204);
  })
  .openapi(session, async (c) => {
    return c.json(await currentStaffMember(c.var.staff.staffId), 200);
  })
  .openapi(requestPasswordReset, async (c) => {
    await requestStaffPasswordReset(c.req.valid("json").email);
    return c.body(null, 202);
  })
  .openapi(completePasswordReset, async (c) => {
    const { token, password } = c.req.valid("json");
    await completeStaffPasswordReset(token, password);
    return c.body(null, 204);
  })
  .openapi(lookupInvitation, async (c) => {
    return c.json(await previewStaffInvitation(c.req.valid("query").token), 200);
  })
  .openapi(acceptInvitation, async (c) => {
    return c.json(await admit(c, await acceptStaffInvitation(c.req.valid("json"))), 201);
  })
  .openapi(sendInvitation, async (c) => {
    const sent = await inviteStaff(
      c.req.valid("json"),
      currentStaff(c).staffId,
      requestInfo(c).ipAddress,
    );
    return c.json(sent, 201);
  });
