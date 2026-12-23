import { auditActions, staffPermissions } from "@terhal/contracts";
import { pino } from "pino";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../../../src/platform/db/prisma";
import { logger } from "../../../src/platform/logger/logger";
import { createRateLimitKey } from "../../../src/platform/rate-limit/rate-limit";
import { cache } from "../../../src/platform/redis/connections";
import { resetDatabase } from "../../support/database";
import {
  ADMIN_PASSWORD,
  STAFF_PASSWORD,
  createAdmin,
  createStaff,
  totpCode,
} from "../../support/factories";
import { DASHBOARD_ORIGIN, createAgent } from "../../support/http";
import { resetRedis } from "../../support/redis";
import { signInStaff, staffTotpSecret } from "../../support/staff-agents";

// Emails are caught here instead of sent, so tests can follow the links in them.
const { sendEmail } = vi.hoisted(() => ({
  sendEmail: vi.fn<(to: string, subject: string, text: string) => Promise<void>>(),
}));
vi.mock("../../../src/platform/email/email", () => ({ sendEmail }));

beforeEach(async () => {
  sendEmail.mockReset();
  sendEmail.mockResolvedValue(undefined);
  await Promise.all([resetDatabase(), resetRedis()]);
});

const NEW_PASSWORD = "New-password-2";

// The token in the link of the latest email sent to this address.
const linkToken = (to: string, path: "invite" | "reset-password") => {
  const call = sendEmail.mock.calls.filter(([recipient]) => recipient === to).at(-1);
  const match = call?.[2].match(new RegExp(`${DASHBOARD_ORIGIN}/${path}\\?token=([\\w-]+)`));
  if (!match?.[1]) throw new Error(`No ${path} link was emailed to ${to}.`);
  return match[1];
};

const signedInAdmin = async () => {
  const { secret } = await createAdmin();
  const agent = createAgent();
  await agent.request("/v1/admin/auth/sign-in", {
    method: "POST",
    json: { email: "admin@terhal.co", password: ADMIN_PASSWORD },
  });
  await agent.request("/v1/admin/auth/verify", {
    method: "POST",
    json: { code: totpCode(secret) },
  });
  return agent;
};

const signIn = (email = "staff@terhal.co", password = STAFF_PASSWORD) =>
  signInStaff(email, password);

const accept = (agent: ReturnType<typeof createAgent>, token: string) =>
  agent.request("/v1/staff/invitations/accept", {
    method: "POST",
    json: {
      token,
      firstName: "Mona",
      lastName: "Adel",
      phone: "01001234567",
      password: STAFF_PASSWORD,
    },
  });

type Agent = ReturnType<typeof createAgent>;

const post = (agent: Agent, path: string, json?: unknown) =>
  agent.request(path, { method: "POST", json });
const setUp = (agent: Agent) => post(agent, "/v1/staff/auth/two-factor/setup");
const confirmSetup = (agent: Agent, code: string) =>
  post(agent, "/v1/staff/auth/two-factor/setup/confirm", { code });
const verify = (agent: Agent, code: string) =>
  post(agent, "/v1/staff/auth/two-factor/verify", { code });

// The password alone, on a new agent.
const enterPassword = async (email = "staff@terhal.co", password = STAFF_PASSWORD) => {
  const agent = createAgent(DASHBOARD_ORIGIN);
  const response = await post(agent, "/v1/staff/auth/sign-in", { email, password });
  return { agent, response };
};

const secretFrom = async (response: Response) =>
  ((await response.json()) as { secret: string }).secret;

// Nothing in this browser is a session, and none was started.
const expectNoSession = async (agent: Agent) => {
  expect(agent.jar.has("staff_access")).toBe(false);
  expect(agent.jar.has("staff_refresh")).toBe(false);
  expect((await agent.request("/v1/staff/auth/session")).status).toBe(401);
  expect(await prisma.staffSession.count()).toBe(0);
};

const expectRefused = async (response: Response, code: string, status: number) => {
  expect(await response.json()).toMatchObject({ code });
  expect(response.status).toBe(status);
};

describe("inviting staff from the admin panel", () => {
  it("emails a link that creates the staff member, who sets up two-factor and is signed in", async () => {
    const admin = await signedInAdmin();

    const invited = await admin.request("/v1/admin/staff/invitations", {
      method: "POST",
      json: { email: "Mona@Terhal.co" },
    });
    expect(invited.status).toBe(201);
    expect(await invited.json()).toMatchObject({ email: "mona@terhal.co" });

    // One message, Arabic first, then English.
    const [, subject, text] = sendEmail.mock.calls[0] ?? [];
    expect(subject).toMatch(/^دعوة/);
    expect(text?.indexOf("تمت دعوتك")).toBeLessThan(text?.indexOf("You've been invited") ?? 0);

    const token = linkToken("mona@terhal.co", "invite");
    const staff = createAgent(DASHBOARD_ORIGIN);

    const preview = await staff.request(`/v1/staff/invitations/lookup?token=${token}`);
    expect(await preview.json()).toMatchObject({
      email: "mona@terhal.co",
      permissions: [...staffPermissions],
    });

    const accepted = await accept(staff, token);
    expect(accepted.status).toBe(201);
    // Full access needs an authenticator, so the account is there but they aren't signed in yet.
    expect(await accepted.json()).toEqual({ twoFactor: "setup" });
    await expectNoSession(staff);

    const confirmed = await confirmSetup(staff, totpCode(await secretFrom(await setUp(staff))));
    expect(confirmed.status).toBe(200);
    expect(await confirmed.json()).toMatchObject({
      email: "mona@terhal.co",
      phone: "+201001234567",
      status: "ACTIVE",
      permissions: [...staffPermissions],
    });

    const session = await staff.request("/v1/staff/auth/session");
    expect(await session.json()).toMatchObject({
      firstName: "Mona",
      permissions: [...staffPermissions],
    });

    // The link only works once.
    const reused = await accept(createAgent(DASHBOARD_ORIGIN), token);
    expect(await reused.json()).toMatchObject({ code: "INVITATION_INVALID" });

    const invitation = await prisma.staffInvitation.findFirstOrThrow();
    expect(invitation.invitorId).toBeNull();
    expect(invitation.acceptedAt).not.toBeNull();

    const logs = await prisma.auditLog.findMany({ where: { action: auditActions.STAFF_INVITED } });
    expect(logs).toMatchObject([{ entityType: "StaffInvitation", entityId: invitation.id }]);
  });

  it("refuses an email that already belongs to staff", async () => {
    await createStaff("staff@terhal.co");
    const admin = await signedInAdmin();

    const response = await admin.request("/v1/admin/staff/invitations", {
      method: "POST",
      json: { email: "staff@terhal.co", permissions: ["trips"] },
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "ACCOUNT_ALREADY_EXISTS" });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("inviting staff from the dashboard", () => {
  it("needs the team permission", async () => {
    await createStaff("staff@terhal.co", ["trips"]);
    const { agent } = await signIn();

    const response = await agent.request("/v1/staff/invitations", {
      method: "POST",
      json: { email: "new@terhal.co", permissions: ["trips"] },
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "FORBIDDEN" });
    expect(await prisma.staffInvitation.count()).toBe(0);
  });

  it("gives the invitee the chosen permissions, and inviting again revokes the earlier link", async () => {
    const inviter = await createStaff("lead@terhal.co", ["team"]);
    const { agent } = await signIn("lead@terhal.co");

    const invite = (permissions: string[]) =>
      agent.request("/v1/staff/invitations", {
        method: "POST",
        json: { email: "new@terhal.co", permissions },
      });

    expect((await invite(["trips"])).status).toBe(201);
    const first = linkToken("new@terhal.co", "invite");
    expect((await invite(["trips", "fleet"])).status).toBe(201);
    const second = linkToken("new@terhal.co", "invite");

    const invitee = createAgent(DASHBOARD_ORIGIN);
    expect(await (await accept(invitee, first)).json()).toMatchObject({
      code: "INVITATION_INVALID",
    });
    expect(await (await accept(invitee, second)).json()).toMatchObject({
      permissions: ["trips", "fleet"],
    });

    const invitations = await prisma.staffInvitation.findMany();
    expect(invitations.every((invitation) => invitation.invitorId === inviter.id)).toBe(true);
  });

  it("refuses an email that already belongs to staff", async () => {
    await createStaff("lead@terhal.co", ["team"]);
    const { agent } = await signIn("lead@terhal.co");

    const response = await agent.request("/v1/staff/invitations", {
      method: "POST",
      json: { email: "lead@terhal.co", permissions: [] },
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "ACCOUNT_ALREADY_EXISTS" });
  });
});

describe("signing in", () => {
  it("signs in, refreshes and signs out", async () => {
    const created = await createStaff("staff@terhal.co", ["trips"]);
    const { agent, response } = await signIn("Staff@Terhal.co");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      id: created.id,
      firstName: "Test",
      lastName: "Staff",
      email: "staff@terhal.co",
      phone: null,
      status: "ACTIVE",
      permissions: ["trips"],
      locale: "ar",
    });
    expect(
      (await prisma.staff.findUniqueOrThrow({ where: { id: created.id } })).lastLoginAt,
    ).not.toBeNull();
    expect((await agent.request("/v1/staff/auth/session")).status).toBe(200);

    // Their permissions don't need two-factor: nothing was asked for.
    expect(agent.jar.has("staff_challenge")).toBe(false);

    // Refreshing rotates the refresh token: the old one stops working.
    const oldRefresh = agent.jar.get("staff_refresh");
    expect((await agent.request("/v1/staff/auth/refresh", { method: "POST" })).status).toBe(204);
    expect(agent.jar.get("staff_refresh")).not.toBe(oldRefresh);

    expect((await agent.request("/v1/staff/auth/sign-out", { method: "POST" })).status).toBe(204);
    expect((await agent.request("/v1/staff/auth/session")).status).toBe(401);
    expect(await prisma.staffSession.count({ where: { revokedAt: null } })).toBe(0);
  });

  // Two refreshes racing (two tabs, or the web server refreshing a page request while the page refreshes too): the one
  // that loses must not delete the cookies the winner just set in the same browser.
  it("leaves the cookies alone when a refresh token was already rotated", async () => {
    await createStaff("staff@terhal.co");
    const { agent } = await signIn("staff@terhal.co");
    const oldRefresh = agent.jar.get("staff_refresh") ?? "";

    expect((await agent.request("/v1/staff/auth/refresh", { method: "POST" })).status).toBe(204);

    // The losing request still carries the old refresh token.
    agent.jar.set("staff_refresh", oldRefresh);
    const stale = await agent.request("/v1/staff/auth/refresh", { method: "POST" });
    expect(stale.status).toBe(401);
    expect(await stale.json()).toMatchObject({ code: "INVALID_REFRESH_TOKEN" });
    expect(stale.headers.getSetCookie()).toEqual([]);
    expect((await agent.request("/v1/staff/auth/session")).status).toBe(200);
  });

  it("gives the same answer for an unknown email and a wrong password", async () => {
    await createStaff("staff@terhal.co");

    for (const email of ["staff@terhal.co", "nobody@terhal.co"]) {
      const { response } = await signIn(email, "Wrong-password-1");
      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({ code: "INVALID_CREDENTIALS" });
    }
  });

  it("blocks a suspended staff member, and cuts off one already signed in", async () => {
    const staff = await createStaff("staff@terhal.co");
    const { agent } = await signIn();

    await prisma.staff.update({ where: { id: staff.id }, data: { status: "SUSPENDED" } });

    expect(await (await agent.request("/v1/staff/auth/session")).json()).toMatchObject({
      code: "ACCOUNT_NOT_ACTIVE",
    });
    const refreshed = await agent.request("/v1/staff/auth/refresh", { method: "POST" });
    expect(await refreshed.json()).toMatchObject({ code: "ACCOUNT_NOT_ACTIVE" });
    expect(await prisma.staffSession.count({ where: { revokedAt: null } })).toBe(0);

    const { response } = await signIn();
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "ACCOUNT_NOT_ACTIVE" });
  });
});

describe("resetting a password", () => {
  const requestReset = (email: string) =>
    createAgent(DASHBOARD_ORIGIN).request("/v1/staff/auth/password/reset/request", {
      method: "POST",
      json: { email },
    });

  const completeReset = (token: string, password = NEW_PASSWORD) =>
    createAgent(DASHBOARD_ORIGIN).request("/v1/staff/auth/password/reset/complete", {
      method: "POST",
      json: { token, password },
    });

  it("never says whether the email belongs to staff", async () => {
    const response = await requestReset("nobody@terhal.co");
    expect(response.status).toBe(202);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("sets the new password, signs out everywhere and only works once", async () => {
    await createStaff("staff@terhal.co");
    const { agent: laptop } = await signIn();
    const { agent: phone } = await signIn();

    expect((await requestReset("staff@terhal.co")).status).toBe(202);
    const replaced = linkToken("staff@terhal.co", "reset-password");
    // Asking again replaces the earlier link.
    expect((await requestReset("staff@terhal.co")).status).toBe(202);
    const token = linkToken("staff@terhal.co", "reset-password");

    // In the staff member's language only (Arabic by default).
    const [, subject, text] = sendEmail.mock.calls[0] ?? [];
    expect(subject).toBe("إعادة تعيين كلمة المرور في ترحال");
    expect(text).not.toMatch(/Choose a new password/);

    expect(await (await completeReset(replaced)).json()).toMatchObject({
      code: "PASSWORD_RESET_INVALID",
    });
    expect((await completeReset(token)).status).toBe(204);

    for (const agent of [laptop, phone]) {
      const refreshed = await agent.request("/v1/staff/auth/refresh", { method: "POST" });
      expect(await refreshed.json()).toMatchObject({ code: "INVALID_REFRESH_TOKEN" });
    }
    expect(await prisma.staffSession.count({ where: { revokedAt: null } })).toBe(0);

    expect((await signIn("staff@terhal.co", STAFF_PASSWORD)).response.status).toBe(401);
    expect((await signIn("staff@terhal.co", NEW_PASSWORD)).response.status).toBe(200);

    expect(await (await completeReset(token, "Another-password-3")).json()).toMatchObject({
      code: "PASSWORD_RESET_INVALID",
    });
  });

  it("refuses an expired link", async () => {
    const staff = await createStaff("staff@terhal.co");
    await requestReset("staff@terhal.co");
    const token = linkToken("staff@terhal.co", "reset-password");

    await prisma.staff.update({
      where: { id: staff.id },
      data: { passwordResetExpiresAt: new Date(Date.now() - 1000) },
    });

    expect(await (await completeReset(token)).json()).toMatchObject({
      code: "PASSWORD_RESET_EXPIRED",
    });
  });
});

describe("two-factor", () => {
  const EMAIL = "staff@terhal.co";

  // Someone from before two-factor was asked for: the permission, and no authenticator.
  const createWithoutTwoFactor = () => createStaff(EMAIL, ["pricing"], { twoFactor: false });

  // At a time of our choosing. Only the date is faked, so the database and Redis keep working.
  const at = async (time: number, run: () => Promise<void>) => {
    vi.useFakeTimers({ toFake: ["Date"], now: time });
    try {
      await run();
    } finally {
      vi.useRealTimers();
    }
  };

  const actions = () =>
    prisma.auditLog.findMany({
      orderBy: { createdAt: "asc" },
      select: { action: true, after: true },
    });

  it.each([[["team"]], [["pricing"]], [["trips", "pricing"]], [[...staffPermissions]]] as const)(
    "gives no session after the password alone to staff with %j",
    async (permissions) => {
      await createStaff(EMAIL, [...permissions]);
      const { agent, response } = await enterPassword();

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ twoFactor: "code" });
      expect([...agent.jar.keys()]).toEqual(["staff_challenge"]);
      await expectNoSession(agent);
      expect(
        (await prisma.staff.findUniqueOrThrow({ where: { email: EMAIL } })).lastLoginAt,
      ).toBeNull();

      const verified = await verify(agent, totpCode(await staffTotpSecret(EMAIL)));
      expect(verified.status).toBe(200);
      expect(await verified.json()).toMatchObject({ email: EMAIL, permissions });
      expect((await agent.request("/v1/staff/auth/session")).status).toBe(200);
      expect(agent.jar.has("staff_challenge")).toBe(false);
    },
  );

  it.each([[["trips"]], [["fleet", "customers", "analytics"]], [[]]] as const)(
    "signs staff with %j in with their password, even with an authenticator from before",
    async (permissions) => {
      await createStaff(EMAIL, [...permissions], { twoFactor: true });
      const { agent, response } = await enterPassword();
      expect(await response.json()).toMatchObject({ email: EMAIL });
      expect((await agent.request("/v1/staff/auth/session")).status).toBe(200);
    },
  );

  it("refuses a wrong code, and records it", async () => {
    const staff = await createStaff(EMAIL, ["team"]);
    const { agent } = await enterPassword();
    // Two hours from now: right for this secret, wrong for this moment.
    const wrong = totpCode(await staffTotpSecret(EMAIL), 240);

    await expectRefused(await verify(agent, wrong), "TOTP_CODE_INVALID", 400);
    await expectNoSession(agent);
    await expectRefused(await verify(agent, "12345"), "VALIDATION_FAILED", 400);

    expect(
      await prisma.auditLog.findMany({ where: { action: auditActions.STAFF_TOTP_FAILED } }),
    ).toMatchObject([
      {
        adminId: null,
        staffId: staff.id,
        entityId: staff.id,
        after: { reason: "wrong_code", during: "sign_in" },
      },
    ]);
  });

  it("accepts a code once, also when it's sent twice at the same moment", async () => {
    await createStaff(EMAIL, ["team"]);
    const code = totpCode(await staffTotpSecret(EMAIL));
    const [{ agent: laptop }, { agent: phone }] = [await enterPassword(), await enterPassword()];

    const statuses = (await Promise.all([verify(laptop, code), verify(phone, code)])).map(
      ({ status }) => status,
    );
    expect(statuses.sort()).toEqual([200, 400]);

    const { agent } = await enterPassword();
    await expectRefused(await verify(agent, code), "TOTP_CODE_INVALID", 400);
    expect(await prisma.staffSession.count()).toBe(1);
  });

  it("refuses an expired challenge", async () => {
    await createStaff(EMAIL, ["team"]);
    const { agent } = await enterPassword();
    const secret = await staffTotpSecret(EMAIL);

    await at(Date.now() + 6 * 60 * 1000, async () => {
      await expectRefused(await verify(agent, totpCode(secret)), "TOTP_CHALLENGE_INVALID", 401);
    });
    await expectNoSession(agent);

    // And no challenge at all.
    await expectRefused(
      await verify(createAgent(DASHBOARD_ORIGIN), totpCode(secret)),
      "TOTP_CHALLENGE_INVALID",
      401,
    );
  });

  it("keeps an admin's challenge and a staff member's apart, even for the same id", async () => {
    const { admin, secret: adminSecret } = await createAdmin();
    const staff = await createStaff(EMAIL, ["team"]);
    await prisma.staff.update({ where: { id: staff.id }, data: { id: admin.id } });

    const adminAgent = createAgent();
    await post(adminAgent, "/v1/admin/auth/sign-in", {
      email: "admin@terhal.co",
      password: ADMIN_PASSWORD,
    });
    const { agent: staffAgent } = await enterPassword();
    const adminChallenge = adminAgent.jar.get("admin_challenge") ?? "";
    const staffChallenge = staffAgent.jar.get("staff_challenge") ?? "";
    expect(adminChallenge).not.toBe("");
    expect(staffChallenge).not.toBe("");

    const crossed = createAgent(DASHBOARD_ORIGIN);
    crossed.jar.set("staff_challenge", adminChallenge);
    await expectRefused(
      await verify(crossed, totpCode(await staffTotpSecret(EMAIL))),
      "TOTP_CHALLENGE_INVALID",
      401,
    );
    await expectRefused(await setUp(crossed), "TOTP_CHALLENGE_INVALID", 401);

    const reversed = createAgent();
    reversed.jar.set("admin_challenge", staffChallenge);
    await expectRefused(
      await post(reversed, "/v1/admin/auth/verify", { code: totpCode(adminSecret) }),
      "TOTP_CHALLENGE_INVALID",
      401,
    );
  });

  it("isn't a session: neither challenge works as an access or a refresh token", async () => {
    await createStaff(EMAIL, ["team"]);
    const { agent } = await enterPassword();
    const challenge = agent.jar.get("staff_challenge") ?? "";

    const forged = createAgent(DASHBOARD_ORIGIN);
    forged.jar.set("staff_access", challenge);
    forged.jar.set("staff_refresh", challenge);
    expect((await forged.request("/v1/staff/auth/session")).status).toBe(401);
    expect((await post(forged, "/v1/staff/auth/refresh")).status).toBe(401);
  });

  it("sets up an authenticator, which every later sign in asks for", async () => {
    const staff = await createWithoutTwoFactor();
    const { agent, response } = await enterPassword();
    expect(await response.json()).toEqual({ twoFactor: "setup" });
    await expectNoSession(agent);

    const setup = await setUp(agent);
    expect(setup.status).toBe(200);
    const { uri, secret } = (await setup.json()) as { uri: string; secret: string };
    expect(uri).toContain("otpauth://totp/Terhal:");
    expect(uri).toContain(secret);
    // Asking again gives the same one, so an app that already scanned it keeps working.
    expect(await secretFrom(await setUp(agent))).toBe(secret);

    // Not theirs until a code proves it works, and a setup challenge can't be used to enter a code.
    await expectRefused(await verify(agent, totpCode(secret)), "TOTP_CHALLENGE_INVALID", 401);
    await expectRefused(await confirmSetup(agent, totpCode(secret, 240)), "TOTP_CODE_INVALID", 400);
    await expectNoSession(agent);
    expect(await prisma.staff.findUniqueOrThrow({ where: { id: staff.id } })).toMatchObject({
      totpSecret: null,
      totpEnabledAt: null,
    });

    const code = totpCode(secret);
    const confirmed = await confirmSetup(agent, code);
    expect(confirmed.status).toBe(200);
    expect(await confirmed.json()).toMatchObject({ id: staff.id });
    expect((await agent.request("/v1/staff/auth/session")).status).toBe(200);
    expect(await prisma.staff.findUniqueOrThrow({ where: { id: staff.id } })).toMatchObject({
      pendingTotpSecret: null,
      totpEnabledAt: expect.any(Date) as Date,
    });

    await post(agent, "/v1/staff/auth/sign-out");
    const again = await enterPassword();
    expect(await again.response.json()).toEqual({ twoFactor: "code" });
    // The code that confirmed the setup is used up, and a code challenge can't start another setup.
    await expectRefused(await verify(again.agent, code), "TOTP_CODE_INVALID", 400);
    await expectRefused(await setUp(again.agent), "TOTP_CHALLENGE_INVALID", 401);
    await expectRefused(
      await confirmSetup(again.agent, totpCode(secret, 1)),
      "TOTP_CHALLENGE_INVALID",
      401,
    );
    expect((await verify(again.agent, totpCode(secret, 1))).status).toBe(200);

    expect(await actions()).toEqual([
      {
        action: auditActions.STAFF_TOTP_FAILED,
        after: { reason: "wrong_code", during: "setup" },
      },
      { action: auditActions.STAFF_TOTP_ENABLED, after: null },
      {
        action: auditActions.STAFF_TOTP_FAILED,
        after: { reason: "code_reused", during: "sign_in" },
      },
    ]);
  });

  // Until the first setup a password is all there is. Whoever else knows it must not end up holding the secret the
  // account's owner later confirms.
  it("starts over with a new secret at the next sign in, and ends the setup before", async () => {
    await createWithoutTwoFactor();
    const { agent: first } = await enterPassword();
    const seen = await secretFrom(await setUp(first));

    const { agent: second } = await enterPassword();
    const secret = await secretFrom(await setUp(second));
    expect(secret).not.toBe(seen);

    await expectRefused(await setUp(first), "TOTP_CHALLENGE_INVALID", 401);
    await expectRefused(await confirmSetup(first, totpCode(seen)), "TOTP_CHALLENGE_INVALID", 401);
    await expectRefused(await confirmSetup(second, totpCode(seen)), "TOTP_CODE_INVALID", 400);
    expect((await confirmSetup(second, totpCode(secret))).status).toBe(200);
    // Confirmed once: the same challenge does nothing more.
    expect(await prisma.staffSession.count()).toBe(1);
  });

  it("asks someone invited with pricing to set it up before their first session", async () => {
    await createStaff("lead@terhal.co", ["team"]);
    const { agent: lead } = await signIn("lead@terhal.co");
    await post(lead, "/v1/staff/invitations", { email: "new@terhal.co", permissions: ["pricing"] });
    await prisma.staffSession.deleteMany();

    const invitee = createAgent(DASHBOARD_ORIGIN);
    const accepted = await accept(invitee, linkToken("new@terhal.co", "invite"));
    expect(accepted.status).toBe(201);
    expect(await accepted.json()).toEqual({ twoFactor: "setup" });
    await expectNoSession(invitee);

    // They leave and come back later: their password leads to the same step.
    const { agent, response } = await enterPassword("new@terhal.co");
    expect(await response.json()).toEqual({ twoFactor: "setup" });
    expect((await confirmSetup(agent, totpCode(await secretFrom(await setUp(agent))))).status).toBe(
      200,
    );
    expect((await agent.request("/v1/staff/auth/session")).status).toBe(200);
  });

  it("refuses to refresh a session from before it was asked for", async () => {
    // Signed in with a password alone, as everyone was: the permission arrives without going through the API.
    const staff = await createStaff(EMAIL, ["trips"]);
    const { agent } = await signIn();
    await prisma.staff.update({ where: { id: staff.id }, data: { permissions: ["pricing"] } });

    const refreshed = await post(agent, "/v1/staff/auth/refresh");
    await expectRefused(refreshed, "TOTP_SETUP_REQUIRED", 403);
    // The cookies go too, so the dashboard sends them to sign in.
    expect(agent.jar.size).toBe(0);
    expect(await prisma.staffSession.count({ where: { revokedAt: null } })).toBe(0);
  });

  it("ends the sessions from before once it's set up", async () => {
    const staff = await createStaff(EMAIL, ["trips"]);
    const { agent: old } = await signIn();
    await prisma.staff.update({ where: { id: staff.id }, data: { permissions: ["pricing"] } });

    const { agent } = await enterPassword();
    await confirmSetup(agent, totpCode(await secretFrom(await setUp(agent))));

    expect((await old.request("/v1/staff/auth/session")).status).toBe(401);
    expect((await post(old, "/v1/staff/auth/refresh")).status).toBe(401);
    expect((await agent.request("/v1/staff/auth/session")).status).toBe(200);
  });

  it("still asks for a code after a password reset, which ends challenges for the old password", async () => {
    await createStaff(EMAIL, ["team"]);
    const secret = await staffTotpSecret(EMAIL);
    const { agent: before } = await enterPassword();

    await post(createAgent(DASHBOARD_ORIGIN), "/v1/staff/auth/password/reset/request", {
      email: EMAIL,
    });
    const reset = createAgent(DASHBOARD_ORIGIN);
    const done = await post(reset, "/v1/staff/auth/password/reset/complete", {
      token: linkToken(EMAIL, "reset-password"),
      password: NEW_PASSWORD,
    });
    expect(done.status).toBe(204);
    await expectNoSession(reset);

    await expectRefused(await verify(before, totpCode(secret)), "TOTP_CHALLENGE_INVALID", 401);

    const { agent, response } = await enterPassword(EMAIL, NEW_PASSWORD);
    expect(await response.json()).toEqual({ twoFactor: "code" });
    expect(await staffTotpSecret(EMAIL)).toBe(secret);
    expect((await verify(agent, totpCode(secret))).status).toBe(200);
  });

  it("refuses the code of someone suspended since their password", async () => {
    const staff = await createStaff(EMAIL, ["team"]);
    const { agent } = await enterPassword();
    await prisma.staff.update({ where: { id: staff.id }, data: { status: "SUSPENDED" } });

    await expectRefused(
      await verify(agent, totpCode(await staffTotpSecret(EMAIL))),
      "ACCOUNT_NOT_ACTIVE",
      403,
    );
    await expectNoSession(agent);
  });

  it("limits guesses to 5 every 5 minutes for an account, whichever device they come from", async () => {
    await createStaff(EMAIL, ["team"]);
    const secret = await staffTotpSecret(EMAIL);
    const [{ agent: laptop }, { agent: phone }] = [await enterPassword(), await enterPassword()];

    for (const agent of [laptop, phone, laptop, phone, laptop]) {
      expect((await verify(agent, totpCode(secret, 240))).status).toBe(400);
    }
    // Even the right code now.
    await expectRefused(await verify(phone, totpCode(secret)), "RATE_LIMITED", 429);
  });

  it.each([
    ["verify", true],
    ["confirm", false],
  ] as const)("caps an account's guesses at 30 a day (%s)", async (step, twoFactor) => {
    const staff = await createStaff(EMAIL, ["team"], { twoFactor });
    const { agent } = await enterPassword();
    // As if 30 guesses had been spread over the day.
    const key = createRateLimitKey(`staff:two-factor:${step}:day`, "user", staff.id);
    await cache.set(`ratelimit:${key}`, 30, "PX", 60 * 60 * 1000);

    const send = step === "verify" ? verify : confirmSetup;
    await expectRefused(await send(agent, "123456"), "RATE_LIMITED", 429);
  });

  it("never returns or logs a secret once it's set up, and stores it encrypted", async () => {
    // Everything the logger writes, at its most talkative.
    const lines: string[] = [];
    const inner = logger as unknown as Record<symbol, unknown>;
    const stream = inner[pino.symbols.streamSym];
    const level = logger.level;
    inner[pino.symbols.streamSym] = { write: (line: string) => lines.push(line) };
    logger.level = "trace";

    try {
      const staff = await createWithoutTwoFactor();
      await createStaff("lead@terhal.co", ["team"]);
      const { agent } = await enterPassword();
      const secret = await secretFrom(await setUp(agent));
      const pending = await prisma.staff.findUniqueOrThrow({ where: { id: staff.id } });
      expect(pending.pendingTotpSecret).not.toContain(secret);

      const bodies: string[] = [];
      const keep = async (response: Response) => {
        bodies.push(await response.text());
      };
      await keep(await confirmSetup(agent, totpCode(secret, 240)));
      await keep(await confirmSetup(agent, totpCode(secret)));
      const stored = await prisma.staff.findUniqueOrThrow({ where: { id: staff.id } });
      expect(stored.totpSecret).toBeTruthy();
      expect(stored.totpSecret).not.toContain(secret);

      const { agent: lead } = await signIn("lead@terhal.co");
      const admin = await signedInAdmin();
      for (const [who, path] of [
        [agent, "/v1/staff/auth/session"],
        [agent, "/v1/staff/auth/sessions"],
        [lead, "/v1/staff/team"],
        [lead, `/v1/staff/team/${staff.id}`],
        [admin, "/v1/admin/staff"],
        [admin, `/v1/admin/staff/${staff.id}`],
        [admin, "/v1/admin/logs"],
      ] as const) {
        const response = await who.request(path);
        expect(response.status, path).toBe(200);
        await keep(response);
      }
      await keep(await setUp(agent));

      // A database error with the row in it, and the row itself, as code that logs too much would.
      logger.error({ err: new Error("failed"), staff: stored, pending }, "failed");
      expect(lines.join("")).toContain('"msg":"failed"');

      for (const text of [...bodies, ...lines, JSON.stringify(await prisma.auditLog.findMany())]) {
        expect(text).not.toContain(secret);
        expect(text).not.toContain(stored.totpSecret);
        expect(text).not.toContain("otpauth://");
      }
    } finally {
      inner[pino.symbols.streamSym] = stream;
      logger.level = level;
    }
  });
});
