import { staffPermissions, type StaffPermission } from "@terhal/contracts";
import { decrypt } from "../../src/platform/crypto/encryption";
import { prisma } from "../../src/platform/db/prisma";
import { STAFF_PASSWORD, createStaff, totpCode } from "./factories";
import { DASHBOARD_ORIGIN, createAgent } from "./http";

// The secret in a staff member's authenticator, as their phone holds it.
export const staffTotpSecret = async (email: string) => {
  const { totpSecret } = await prisma.staff.findUniqueOrThrow({ where: { email } });
  if (!totpSecret) throw new Error(`${email} has no authenticator.`);
  return decrypt(totpSecret);
};

// Signs a staff member in on a new agent (a device of theirs), with a code from their authenticator when the API asks
// for one. The code used last is forgotten first, as if that was a while ago, so a test can sign the same person in
// twice. `response` is the last answer: the session's, or the refusal.
export const signInStaff = async (email: string, password = STAFF_PASSWORD) => {
  const agent = createAgent(DASHBOARD_ORIGIN);
  const response = await agent.request("/v1/staff/auth/sign-in", {
    method: "POST",
    json: { email, password },
  });
  const { twoFactor } = (await response.clone().json()) as { twoFactor?: "code" | "setup" };
  if (twoFactor !== "code") return { agent, response };

  await prisma.staff.updateMany({
    where: { email: email.toLowerCase() },
    data: { totpLastUsedStep: null },
  });
  const verified = await agent.request("/v1/staff/auth/two-factor/verify", {
    method: "POST",
    json: { code: totpCode(await staffTotpSecret(email.toLowerCase())) },
  });
  return { agent, response: verified };
};

// A staff member holding these permissions, signed in to the dashboard.
export const signedInStaff = async (
  permissions: StaffPermission[] = [...staffPermissions],
  email = `staff.${permissions.join("-") || "none"}@terhal.co`,
) => {
  const staff = await createStaff(email, permissions);
  const { agent, response } = await signInStaff(email);
  if (response.status !== 200 || !agent.jar.has("staff_access")) {
    throw new Error(`Couldn't sign in as ${email}.`);
  }
  return { staff, agent };
};
