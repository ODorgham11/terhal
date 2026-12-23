import { auditActions, needsTwoFactor } from "@terhal/contracts";
import type { Staff } from "../../../../generated/prisma/client";
import { decrypt, encrypt } from "../../../platform/crypto/encryption";
import type { StaffChallenge, StaffChallengeStep } from "../../../platform/crypto/jwt";
import { hashToken } from "../../../platform/crypto/tokens";
import { createTotpSecret, getTotpUri } from "../../../platform/crypto/totp";
import { prisma } from "../../../platform/db/prisma";
import { recordAudit } from "../../audit/index";
import { permissionsOf, staffInactive } from "./staff";
import { revokeAllStaffSessions } from "./staff-sessions";
import { challengeExpired, checkTotpCode, codeInvalid, type CodeFailure } from "./step-up";

// Two-factor for the staff who can do the most damage (needsTwoFactor in the contracts). Their password only earns a
// short challenge: a code from their authenticator then signs them in, or, without one, setting it up does.

// What a challenge was issued against. A new password, a new authenticator, a reset, or another sign in that starts a
// new setup changes it, and the challenges issued before stop working.
const stampOf = (staff: Pick<Staff, "passwordHash" | "totpSecret" | "pendingTotpSecret">) =>
  hashToken([staff.passwordHash, staff.totpSecret ?? "", staff.pendingTotpSecret ?? ""].join("|"));

// The challenge a staff member gets after their password (or after creating their account), or null when a password is
// enough for them.
//
// Setting up starts with a new secret every time. Before the first setup a password is all there is, so whoever else
// knows it could otherwise read the secret, say nothing, and hold the second factor of an account whose owner later
// confirms that same secret.
export const startStaffTwoFactor = async (
  staff: Staff,
): Promise<{ step: StaffChallengeStep; challenge: StaffChallenge } | null> => {
  if (!needsTwoFactor(permissionsOf(staff.permissions))) return null;

  if (staff.totpSecret) {
    return { step: "code", challenge: { staffId: staff.id, stamp: stampOf(staff) } };
  }

  // Only while there's still none, so a setup confirmed a moment ago isn't restarted. And only for the password that was
  // checked: the stamp below comes from the row as it is now, so without this an old password, replaced while it was
  // being compared, would earn a challenge that stands for the new one.
  const [pending] = await prisma.staff.updateManyAndReturn({
    where: { id: staff.id, passwordHash: staff.passwordHash, totpSecret: null },
    data: { pendingTotpSecret: encrypt(createTotpSecret()) },
  });
  if (!pending) throw challengeExpired();

  return { step: "setup", challenge: { staffId: staff.id, stamp: stampOf(pending) } };
};

// The staff member a challenge still stands for.
const challenged = async (challenge: StaffChallenge | null) => {
  if (!challenge) throw challengeExpired();

  const staff = await prisma.staff.findUnique({ where: { id: challenge.staffId } });
  if (!staff || stampOf(staff) !== challenge.stamp) throw challengeExpired();
  if (staff.status !== "ACTIVE") throw staffInactive();
  return staff;
};

// A wrong code after a correct password is worth recording: it can mean someone has the password but not the phone.
const recordFailure = (
  staffId: string,
  reason: CodeFailure,
  during: "sign_in" | "setup",
  ipAddress: string | null,
) =>
  recordAudit({
    adminId: null,
    staffId,
    action: auditActions.STAFF_TOTP_FAILED,
    entityType: "Staff",
    entityId: staffId,
    after: { reason, during },
    ipAddress,
  });

// Checks the code from their authenticator and uses it up. The caller then starts a session.
export const verifyStaffTwoFactor = async (
  challenge: StaffChallenge | null,
  code: string,
  ipAddress: string | null,
) => {
  const staff = await challenged(challenge);
  if (!staff.totpSecret) throw challengeExpired();

  const result = checkTotpCode(staff.totpSecret, code, staff.totpLastUsedStep);
  let failure = result.failure;

  if (result.failure === null) {
    // Recorded in the same statement that checks it's newer than the last one used, so two requests can't both use one
    // code. Matching the secret too means a code for an authenticator that was reset meanwhile doesn't count.
    const { count } = await prisma.staff.updateMany({
      where: {
        id: staff.id,
        totpSecret: staff.totpSecret,
        OR: [{ totpLastUsedStep: null }, { totpLastUsedStep: { lt: result.step } }],
      },
      data: { totpLastUsedStep: result.step },
    });
    if (count === 0) failure = "code_reused";
  }

  if (failure) {
    await recordFailure(staff.id, failure, "sign_in", ipAddress);
    throw codeInvalid();
  }

  return staff;
};

// The secret to add to their authenticator app. The same one comes back if they ask again with the same challenge.
export const staffTwoFactorSetup = async (challenge: StaffChallenge | null) => {
  const staff = await challenged(challenge);
  if (staff.totpSecret || !staff.pendingTotpSecret) throw challengeExpired();

  const secret = decrypt(staff.pendingTotpSecret);
  return { uri: getTotpUri(secret, staff.email, "staff"), secret };
};

// Makes the authenticator theirs once a code proves it works. The caller then starts a session.
export const confirmStaffTwoFactor = async (
  challenge: StaffChallenge | null,
  code: string,
  ipAddress: string | null,
) => {
  const staff = await challenged(challenge);
  if (staff.totpSecret || !staff.pendingTotpSecret) throw challengeExpired();

  const result = checkTotpCode(staff.pendingTotpSecret, code, null);
  if (result.failure !== null) {
    await recordFailure(staff.id, result.failure, "setup", ipAddress);
    throw codeInvalid();
  }

  return prisma.$transaction(async (tx) => {
    // Matching everything the challenge stood for, so it can't be confirmed twice, or after a new password.
    const [confirmed] = await tx.staff.updateManyAndReturn({
      where: {
        id: staff.id,
        status: "ACTIVE",
        passwordHash: staff.passwordHash,
        totpSecret: null,
        pendingTotpSecret: staff.pendingTotpSecret,
      },
      data: {
        totpSecret: staff.pendingTotpSecret,
        pendingTotpSecret: null,
        totpEnabledAt: new Date(),
        // The code used to confirm setup can't be reused to sign in.
        totpLastUsedStep: result.step,
      },
    });
    if (!confirmed) throw challengeExpired();

    // Sessions from before there was an authenticator were started with a password alone. Refreshing them is refused
    // until now, and would work again from here on.
    await revokeAllStaffSessions(staff.id, tx);

    await recordAudit(
      {
        adminId: null,
        staffId: staff.id,
        action: auditActions.STAFF_TOTP_ENABLED,
        entityType: "Staff",
        entityId: staff.id,
        ipAddress,
      },
      tx,
    );

    return confirmed;
  });
};
