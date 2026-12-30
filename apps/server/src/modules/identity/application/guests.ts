import type { GuestStart, Guest as GuestResponse } from "@terhal/contracts";
import type { GuestSession } from "../../../../generated/prisma/client";
import { env } from "../../../platform/config/env";
import { generateToken, hashToken } from "../../../platform/crypto/tokens";
import { prisma } from "../../../platform/db/prisma";
import { AppError } from "../../../platform/errors/app-error";
import {
  guestIdentity,
  guestIdentitySelect,
  type GuestIdentity,
} from "../../../platform/http/guest-identity";
import { GUEST_SESSION_LIFETIME_MS } from "../domain/policy";
import { MAX_VERIFICATION_ATTEMPTS } from "../domain/verification-codes";
import { checkCode, deliverVerificationCode, newVerificationCode } from "./verification-codes";

// Guests book without an account. Their session is an opaque token in a cookie, only its hash stored, and it only
// counts once they've confirmed the code sent to them (requireGuest checks that on every request). The code goes to their
// email, or to their phone on WhatsApp, as GUEST_CODES says when they start; the session keeps that channel for good.

const toGuestResponse = (session: GuestSession): GuestResponse => ({
  firstName: session.firstName,
  lastName: session.lastName,
  phone: session.phone,
  email: session.email,
  locale: session.locale,
  verifyBy: session.verifyBy,
  verified: session.verifiedAt !== null,
  expiresAt: session.expiresAt.toISOString(),
});

const noSession = () =>
  new AppError({
    code: "UNAUTHENTICATED",
    status: 401,
    detail: "Your guest session has ended. Please enter your details again.",
  });

// The live session behind a guest cookie, verified or not.
const findSession = async (token: string | undefined) => {
  if (!token) throw noSession();
  const session = await prisma.guestSession.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!session || session.revokedAt || session.expiresAt <= new Date()) throw noSession();
  return session;
};

// The contact the code of a live, unverified guest cookie went to, for counting guesses and resends per contact: an
// attacker could otherwise open many sessions for the same one and guess the code across all of them.
export const pendingGuestIdentity = async (
  token: string | undefined,
): Promise<GuestIdentity | undefined> => {
  if (!token) return undefined;
  const session = await prisma.guestSession.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { ...guestIdentitySelect, verifiedAt: true, revokedAt: true, expiresAt: true },
  });
  if (!session || session.verifiedAt || session.revokedAt || session.expiresAt <= new Date()) {
    return undefined;
  }
  return guestIdentity(session);
};

const sendCode = (session: GuestSession, code: string) => {
  const { verifyBy, contact } = guestIdentity(session);
  return deliverVerificationCode({ via: verifyBy, to: contact }, code, session.locale);
};

// Starts a guest session and sends its code. A session already in the browser is ended, so one browser holds one guest.
export const startGuest = async (input: GuestStart, previousToken: string | undefined) => {
  if (previousToken) await signOutGuest(previousToken);

  const token = generateToken();
  const now = new Date();
  const { code, columns } = newVerificationCode(now);

  const session = await prisma.guestSession.create({
    data: {
      ...input,
      verifyBy: env.GUEST_CODES,
      tokenHash: hashToken(token),
      ...columns,
      expiresAt: new Date(now.getTime() + GUEST_SESSION_LIFETIME_MS),
    },
  });

  await sendCode(session, code);
  return { token, guest: toGuestResponse(session), expiresAt: session.expiresAt };
};

// Confirms the guest's contact. The session's row is locked meanwhile, so the same code sent twice at once is a success
// both times, and a new code can't replace the one being checked. A wrong try is an answer and not a throw until the
// transaction is over: throwing would undo counting it.
export const verifyGuest = async (token: string | undefined, code: string) => {
  const { id } = await findSession(token);

  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "GuestSession" WHERE "id" = ${id} FOR UPDATE`;
    const session = await tx.guestSession.findUniqueOrThrow({ where: { id } });
    if (session.verifiedAt) return session;

    try {
      await checkCode(session, code, async (hash, now) => {
        const { count } = await tx.guestSession.updateMany({
          where: {
            id,
            verificationHash: hash,
            verificationAttempts: { lt: MAX_VERIFICATION_ATTEMPTS },
            verificationExpiresAt: { gt: now },
          },
          data: { verificationAttempts: { increment: 1 } },
        });
        return count > 0;
      });
    } catch (error) {
      if (error instanceof AppError) return error;
      throw error;
    }

    return tx.guestSession.update({
      where: { id },
      data: {
        verifiedAt: new Date(),
        verificationHash: null,
        verificationExpiresAt: null,
        verificationAttempts: 0,
      },
    });
  });

  if (result instanceof AppError) throw result;
  return toGuestResponse(result);
};

// Sends a new code the same way as the first, replacing it. Nothing to do once the guest is verified.
export const resendGuestCode = async (token: string | undefined) => {
  const session = await findSession(token);
  if (session.verifiedAt) return;

  const { code, columns } = newVerificationCode();
  const { count } = await prisma.guestSession.updateMany({
    where: { id: session.id, verifiedAt: null },
    data: columns,
  });
  if (count > 0) await sendCode(session, code);
};

// The verified guest. requireGuest has already checked the session.
export const currentGuest = async (guestSessionId: string) =>
  toGuestResponse(await prisma.guestSession.findUniqueOrThrow({ where: { id: guestSessionId } }));

// Ends the session behind this cookie. Always succeeds, even when it's already gone.
export const signOutGuest = async (token: string | undefined) => {
  if (!token) return;
  await prisma.guestSession.updateMany({
    where: { tokenHash: hashToken(token), revokedAt: null },
    data: { revokedAt: new Date() },
  });
};
