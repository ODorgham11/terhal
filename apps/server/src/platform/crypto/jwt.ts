import { sign, verify } from "hono/jwt";
import { JwtTokenExpired } from "hono/utils/jwt/types";
import { env } from "../config/env";
import { AppError } from "../errors/app-error";

// Who a token was issued to. Each audience has its own secret, so a token from one can never be used as another.
// Guests have no access tokens: their session is an opaque token checked against the database on every request.
export type Audience = "admin" | "staff" | "customer";

const secrets = {
  admin: () => env.ADMIN_SECRET,
  staff: () => env.STAFF_SECRET,
  customer: () => env.CUSTOMER_SECRET,
} satisfies Record<Audience, () => string>;

// 15 minutes: access tokens are checked without a session lookup, so they're kept short.
export const ACCESS_TOKEN_LIFETIME = 15 * 60;

// The step between an admin's correct password and their two-factor code, for 5 minutes. It has its own audience, so it
// can never pass as an access token.
export const CHALLENGE_LIFETIME = 5 * 60;
const challengeAudience = "admin-challenge";

const now = () => Math.floor(Date.now() / 1000);

// `sid` is the session the token was issued for. Every signed in request checks that session is still live, so signing
// out, revoking a session or resetting a password cuts the token off at once instead of when it expires.
export const signAccessToken = (audience: Audience, subject: string, sessionId: string) =>
  sign(
    { sub: subject, sid: sessionId, aud: audience, iat: now(), exp: now() + ACCESS_TOKEN_LIFETIME },
    secrets[audience](),
    "HS256",
  );

// The subject and its session, or a 401: ACCESS_TOKEN_EXPIRED tells the client to refresh, UNAUTHENTICATED to sign in
// again.
export const verifyAccessToken = async (audience: Audience, token: string) => {
  try {
    const payload = await verify(token, secrets[audience](), { alg: "HS256", aud: audience });
    if (typeof payload.sub !== "string" || typeof payload.sid !== "string") {
      throw new Error("Missing subject or session.");
    }
    return { subject: payload.sub, sessionId: payload.sid };
  } catch (error) {
    if (error instanceof JwtTokenExpired) {
      throw new AppError({
        code: "ACCESS_TOKEN_EXPIRED",
        status: 401,
        detail: "Your session has expired. Please refresh your access token.",
      });
    }
    throw new AppError({
      code: "UNAUTHENTICATED",
      status: 401,
      detail: "You must be signed in to access this resource.",
    });
  }
};

// The session a genuine access token was issued for, even once the token has expired, or null when it isn't genuine. Only
// to ask whether that session is over: it signs nobody in.
export const accessTokenSession = async (audience: Audience, token: string) => {
  try {
    const { sub, sid } = await verify(token, secrets[audience](), {
      alg: "HS256",
      aud: audience,
      exp: false,
    });
    return typeof sub === "string" && typeof sid === "string"
      ? { subject: sub, sessionId: sid }
      : null;
  } catch {
    return null;
  }
};

export const signChallenge = (adminId: string) =>
  sign(
    { sub: adminId, aud: challengeAudience, iat: now(), exp: now() + CHALLENGE_LIFETIME },
    secrets.admin(),
    "HS256",
  );

// The same step for staff whose permissions need two-factor, under the staff secret, so an admin's challenge is never a
// staff member's or the reverse. Entering a code and setting up an authenticator have an audience each, so a challenge
// for one can't be used for the other. `stamp` ties it to the credentials it was issued against
// (identity/application/staff-two-factor.ts).
export type StaffChallengeStep = "code" | "setup";
export interface StaffChallenge {
  staffId: string;
  stamp: string;
}

export const signStaffChallenge = (step: StaffChallengeStep, { staffId, stamp }: StaffChallenge) =>
  sign(
    {
      sub: staffId,
      stamp,
      aud: `staff-challenge-${step}`,
      iat: now(),
      exp: now() + CHALLENGE_LIFETIME,
    },
    secrets.staff(),
    "HS256",
  );

// What a challenge for this step was issued for, or null when it's expired, for the other step or not genuine.
export const verifyStaffChallenge = async (
  step: StaffChallengeStep,
  token: string,
): Promise<StaffChallenge | null> => {
  try {
    const { sub, stamp } = await verify(token, secrets.staff(), {
      alg: "HS256",
      aud: `staff-challenge-${step}`,
    });
    return typeof sub === "string" && typeof stamp === "string" ? { staffId: sub, stamp } : null;
  } catch {
    return null;
  }
};

// The admin id behind a challenge, or null when it's expired or not genuine.
export const verifyChallenge = async (token: string) => {
  try {
    const payload = await verify(token, secrets.admin(), { alg: "HS256", aud: challengeAudience });
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
};
