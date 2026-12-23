import { auditActions } from "@terhal/contracts";
import { prisma } from "../../../platform/db/prisma";
import { sendEmail } from "../../../platform/email/email";
import { AppError } from "../../../platform/errors/app-error";
import { logger } from "../../../platform/logger/logger";
import { recordAudit } from "../../audit/index";
import { staffTwoFactorResetEmail } from "./staff-emails";
import { revokeAllStaffSessions } from "./staff-sessions";
import { requireCurrentCode } from "./step-up";
import { staffDeleted, staffNotFound } from "./team";

// A staff member who lost their phone can't sign in. Only an admin can clear their authenticator, with a current code
// of their own: a colleague with `team` could otherwise take over any account whose password they also learned. It stops
// working at once, their sessions end, and their next sign in starts at setting up a new one.
export const resetStaffTwoFactor = async (
  staffId: string,
  code: string,
  adminId: string,
  ipAddress: string | null,
) => {
  const target = await prisma.staff.findUnique({
    where: { id: staffId },
    select: { status: true },
  });
  if (!target) throw staffNotFound();
  if (target.status === "DELETED") throw staffDeleted();

  await requireCurrentCode(adminId, code, "reset_staff_two_factor", ipAddress);

  const staff = await prisma.$transaction(async (tx) => {
    const [cleared] = await tx.staff.updateManyAndReturn({
      where: { id: staffId, status: { not: "DELETED" } },
      data: {
        totpSecret: null,
        pendingTotpSecret: null,
        totpEnabledAt: null,
        totpLastUsedStep: null,
      },
      select: { email: true, locale: true },
    });
    if (!cleared) throw staffDeleted();

    await revokeAllStaffSessions(staffId, tx);
    await recordAudit(
      {
        adminId,
        action: auditActions.STAFF_TOTP_RESET,
        entityType: "Staff",
        entityId: staffId,
        ipAddress,
      },
      tx,
    );
    return cleared;
  });

  const { subject, text } = staffTwoFactorResetEmail(staff.locale);

  // The reset itself stands: the lost authenticator must stop working either way.
  try {
    await sendEmail(staff.email, subject, text);
  } catch (error) {
    logger.error({ err: error }, "failed to send staff two-factor reset");
    throw new AppError({
      code: "SERVICE_UNAVAILABLE",
      status: 503,
      detail:
        "Two-factor authentication was reset, but we couldn't send the email. Tell them yourself, or reset it again.",
    });
  }
};
