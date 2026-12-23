import { auditActions } from "@terhal/contracts";
import { sign } from "hono/jwt";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createStaffSession } from "../../../src/modules/identity/application/staff-sessions";
import { startStaffTwoFactor } from "../../../src/modules/identity/application/staff-two-factor";
import { encrypt } from "../../../src/platform/crypto/encryption";
import { createTotpSecret } from "../../../src/platform/crypto/totp";
import { prisma } from "../../../src/platform/db/prisma";
import { signedInAdmin } from "../../support/admins";
import { resetDatabase } from "../../support/database";
import { lastLinkTokenTo } from "../../support/emails";
import { STAFF_PASSWORD, createStaff, totpCode } from "../../support/factories";
import { ADMIN_ORIGIN, DASHBOARD_ORIGIN, SITE_ORIGIN, createAgent } from "../../support/http";
import { resetRedis } from "../../support/redis";
import { signInStaff, staffTotpSecret } from "../../support/staff-agents";

// Ways of getting a staff session without a code, on top of staff-auth.test.ts and team.test.ts.

vi.mock("../../../src/platform/email/email", () => ({ sendEmail: vi.fn() }));

beforeEach(async () => {
  await Promise.all([resetDatabase(), resetRedis()]);
});

const EMAIL = "staff@terhal.co";
const NEW_PASSWORD = "New-password-2";

type Agent = ReturnType<typeof createAgent>;
type Admin = Awaited<ReturnType<typeof signedInAdmin>>;

const post = (agent: Agent, path: string, json?: unknown) =>
  agent.request(path, { method: "POST", json });
const setUp = (agent: Agent) => post(agent, "/v1/staff/auth/two-factor/setup");
const confirmSetup = (agent: Agent, code: string) =>
  post(agent, "/v1/staff/auth/two-factor/setup/confirm", { code });
const verify = (agent: Agent, code: string) =>
  post(agent, "/v1/staff/auth/two-factor/verify", { code });

const enterPassword = async (email = EMAIL, password = STAFF_PASSWORD) => {
  const agent = createAgent(DASHBOARD_ORIGIN);
  const response = await post(agent, "/v1/staff/auth/sign-in", { email, password });
  return { agent, response };
};

// Another browser holding a copy of this one's challenge.
const copyChallenge = (from: Agent) => {
  const agent = createAgent(DASHBOARD_ORIGIN);
  agent.jar.set("staff_challenge", from.jar.get("staff_challenge") ?? "");
  return agent;
};

const withChallenge = (token: string) => {
  const agent = createAgent(DASHBOARD_ORIGIN);
  agent.jar.set("staff_challenge", token);
  return agent;
};

const secretFrom = async (response: Response) =>
  ((await response.json()) as { secret: string }).secret;

// A setup challenge and the secret it offers, for someone from before two-factor was asked for.
const startSetup = async () => {
  const staff = await createStaff(EMAIL, ["pricing"], { twoFactor: false });
  const { agent } = await enterPassword();
  return { staff, agent, secret: await secretFrom(await setUp(agent)) };
};

// A code challenge, for someone with an authenticator.
const startCode = async () => {
  const staff = await createStaff(EMAIL, ["pricing"]);
  const { agent } = await enterPassword();
  return { staff, agent, secret: await staffTotpSecret(EMAIL) };
};

const liveSessions = (staffId: string) =>
  prisma.staffSession.count({ where: { staffId, revokedAt: null } });

const expectRefused = async (response: Response, code: string, status: number) => {
  expect(await response.json()).toMatchObject({ code });
  expect(response.status).toBe(status);
};

const resetByAdmin = ({ agent, secret }: Admin, staffId: string) =>
  post(agent, `/v1/admin/staff/${staffId}/reset/two-factor`, { code: totpCode(secret) });

// Asks for a reset link now, and returns how to use it later.
const passwordReset = async () => {
  await post(createAgent(DASHBOARD_ORIGIN), "/v1/staff/auth/password/reset/request", {
    email: EMAIL,
  });
  const token = lastLinkTokenTo(EMAIL, "reset-password");
  return () =>
    post(createAgent(DASHBOARD_ORIGIN), "/v1/staff/auth/password/reset/complete", {
      token,
      password: NEW_PASSWORD,
    });
};

describe("starting a session from what was checked a moment ago", () => {
  const info = { ipAddress: null, userAgent: null };
  const row = (id: string) => prisma.staff.findUniqueOrThrow({ where: { id } });

  it.each([
    ["gained pricing", { permissions: ["pricing"] }, "TOTP_CHALLENGE_INVALID"],
    ["gained team", { permissions: ["trips", "team"] }, "TOTP_CHALLENGE_INVALID"],
    ["got a new password", { passwordHash: "another" }, "TOTP_CHALLENGE_INVALID"],
    ["was suspended", { status: "SUSPENDED" as const }, "ACCOUNT_NOT_ACTIVE"],
  ])("gives none after a password once they've %s", async (_, change, code) => {
    const stale = await row((await createStaff(EMAIL, ["trips"])).id);
    await prisma.staff.update({ where: { id: stale.id }, data: change });

    await expect(createStaffSession(stale, "password", info)).rejects.toMatchObject({ code });
    expect(await prisma.staffSession.count()).toBe(0);
    // The refused sign in isn't recorded as one.
    expect((await row(stale.id)).lastLoginAt).toBeNull();
  });

  it.each([
    ["the authenticator was reset", () => ({ totpSecret: null })],
    ["it was replaced", () => ({ totpSecret: encrypt(createTotpSecret()) })],
    ["the password changed", () => ({ passwordHash: "another" })],
  ])("gives none after a code once %s", async (_, change) => {
    const stale = await row((await createStaff(EMAIL, ["team"])).id);
    await prisma.staff.update({ where: { id: stale.id }, data: change() });

    await expect(createStaffSession(stale, "two_factor", info)).rejects.toMatchObject({
      code: "TOTP_CHALLENGE_INVALID",
    });
    expect(await prisma.staffSession.count()).toBe(0);
  });
});

describe("starting a setup from what was checked a moment ago", () => {
  const row = (id: string) => prisma.staff.findUniqueOrThrow({ where: { id } });

  it.each([
    ["the password changed", () => ({ passwordHash: "another" })],
    ["an authenticator was set up", () => ({ totpSecret: encrypt(createTotpSecret()) })],
  ])("gives no challenge once %s", async (_, change) => {
    const stale = await row((await createStaff(EMAIL, ["pricing"], { twoFactor: false })).id);
    await prisma.staff.update({ where: { id: stale.id }, data: change() });

    await expect(startStaffTwoFactor(stale)).rejects.toMatchObject({
      code: "TOTP_CHALLENGE_INVALID",
    });
    // Nor does it start a setup, or restart the one of whoever knows the new password.
    expect((await row(stale.id)).pendingTotpSecret).toBeNull();
  });
});

describe("what changes between the password and the code", () => {
  it.each([
    ["an admin resets their two-factor", "TOTP_CHALLENGE_INVALID", 401],
    ["their password is reset", "TOTP_CHALLENGE_INVALID", 401],
    ["they're suspended", "ACCOUNT_NOT_ACTIVE", 403],
    ["they're deleted", "ACCOUNT_NOT_ACTIVE", 403],
  ])("ends a setup when %s", async (change, code, status) => {
    const admin = await signedInAdmin();
    const { staff, agent, secret } = await startSetup();

    const changes: Record<string, () => Promise<Response>> = {
      "an admin resets their two-factor": () => resetByAdmin(admin, staff.id),
      "their password is reset": await passwordReset(),
      "they're suspended": () => post(admin.agent, `/v1/admin/staff/${staff.id}/suspend`),
      "they're deleted": () =>
        admin.agent.request(`/v1/admin/staff/${staff.id}`, { method: "DELETE" }),
    };
    expect((await changes[change]?.())?.status).toBe(204);

    await expectRefused(await setUp(agent), code, status);
    await expectRefused(await confirmSetup(agent, totpCode(secret)), code, status);
    expect(await prisma.staffSession.count()).toBe(0);
    expect(await prisma.staff.findUniqueOrThrow({ where: { id: staff.id } })).toMatchObject({
      totpSecret: null,
      totpEnabledAt: null,
    });
  });

  it("ends a code step when they change their password on another device", async () => {
    const { staff, agent, secret } = await startCode();
    const { agent: other } = await signInStaff(EMAIL);
    const changed = await post(other, "/v1/staff/auth/password", {
      currentPassword: STAFF_PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    expect(changed.status).toBe(204);

    await expectRefused(await verify(agent, totpCode(secret, 1)), "TOTP_CHALLENGE_INVALID", 401);
    expect(await liveSessions(staff.id)).toBe(1);
  });

  it("doesn't let a code step from before a reset use the new authenticator", async () => {
    const admin = await signedInAdmin();
    const { staff, agent: old } = await startCode();
    expect((await resetByAdmin(admin, staff.id)).status).toBe(204);

    const { agent } = await enterPassword();
    const secret = await secretFrom(await setUp(agent));
    expect((await confirmSetup(agent, totpCode(secret))).status).toBe(200);

    await expectRefused(await verify(old, totpCode(secret, 1)), "TOTP_CHALLENGE_INVALID", 401);
    expect(await liveSessions(staff.id)).toBe(1);
  });

  it("starts the session with the permissions they hold by then, not the ones before", async () => {
    const { staff, agent, secret } = await startCode();
    await prisma.staff.update({ where: { id: staff.id }, data: { permissions: ["trips"] } });

    const verified = await verify(agent, totpCode(secret));
    expect(await verified.json()).toMatchObject({ permissions: ["trips"] });
    expect((await agent.request("/v1/staff/team")).status).toBe(403);
  });

  it.each(["code", "setup"] as const)(
    "leaves no session when a %s step races an admin's reset",
    async (step) => {
      const admin = await signedInAdmin();
      const { staff, agent, secret } = await (step === "code" ? startCode() : startSetup());
      const enter = step === "code" ? verify : confirmSetup;

      const [, reset] = await Promise.all([
        enter(agent, totpCode(secret)),
        resetByAdmin(admin, staff.id),
      ]);

      expect(reset.status).toBe(204);
      expect(await liveSessions(staff.id)).toBe(0);
      expect(await prisma.staff.findUniqueOrThrow({ where: { id: staff.id } })).toMatchObject({
        totpSecret: null,
      });
    },
  );

  it("leaves no session when a code races a password reset", async () => {
    const { staff, agent, secret } = await startCode();
    const complete = await passwordReset();

    const [, reset] = await Promise.all([verify(agent, totpCode(secret)), complete()]);

    expect(reset.status).toBe(204);
    expect(await liveSessions(staff.id)).toBe(0);
  });

  it("leaves no session when a code races a suspension", async () => {
    const admin = await signedInAdmin();
    const { staff, agent, secret } = await startCode();

    const [, suspended] = await Promise.all([
      verify(agent, totpCode(secret)),
      post(admin.agent, `/v1/admin/staff/${staff.id}/suspend`),
    ]);

    expect(suspended.status).toBe(204);
    expect(await liveSessions(staff.id)).toBe(0);
  });

  it("leaves no password-only session when pricing is granted while they sign in", async () => {
    await createStaff("mona@terhal.co", ["team"]);
    const { agent: mona } = await signInStaff("mona@terhal.co");
    const karim = await createStaff(EMAIL, ["trips"]);

    const [, granted] = await Promise.all([
      enterPassword(),
      mona.request(`/v1/staff/team/${karim.id}/permissions`, {
        method: "PUT",
        json: { permissions: ["pricing"] },
      }),
    ]);

    expect(granted.status).toBe(204);
    expect(await liveSessions(karim.id)).toBe(0);
  });
});

describe("gaining a permission that needs two-factor", () => {
  const grant = (admin: Admin, staffId: string, permissions: string[]) =>
    admin.agent.request(`/v1/admin/staff/${staffId}/permissions`, {
      method: "PUT",
      json: { permissions },
    });

  it("ends their sessions when an admin grants it", async () => {
    const admin = await signedInAdmin();
    const karim = await createStaff(EMAIL, ["trips"]);
    const { agent } = await signInStaff(EMAIL);

    expect((await grant(admin, karim.id, ["trips", "team"])).status).toBe(204);

    expect((await agent.request("/v1/staff/auth/session")).status).toBe(401);
    expect(await liveSessions(karim.id)).toBe(0);
  });

  it("ends the sessions of someone who had one such permission and no authenticator", async () => {
    const admin = await signedInAdmin();
    // Signed in with a password alone, from before two-factor was asked for.
    const karim = await createStaff(EMAIL, ["trips"]);
    const { agent } = await signInStaff(EMAIL);
    await prisma.staff.update({ where: { id: karim.id }, data: { permissions: ["team"] } });

    expect((await grant(admin, karim.id, ["team", "pricing"])).status).toBe(204);

    expect((await agent.request("/v1/staff/auth/session")).status).toBe(401);
    expect(await liveSessions(karim.id)).toBe(0);
  });
});

describe("reusing and forging", () => {
  const claims = (sub: string, step: "code" | "setup") => {
    const now = Math.floor(Date.now() / 1000);
    return { sub, stamp: "x", aud: `staff-challenge-${step}`, iat: now, exp: now + 300 };
  };
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

  it("does nothing more with a setup challenge once it's been confirmed", async () => {
    const { staff, agent, secret } = await startSetup();
    const copy = copyChallenge(agent);
    expect((await confirmSetup(agent, totpCode(secret))).status).toBe(200);

    await expectRefused(await setUp(copy), "TOTP_CHALLENGE_INVALID", 401);
    await expectRefused(
      await confirmSetup(copy, totpCode(secret, 1)),
      "TOTP_CHALLENGE_INVALID",
      401,
    );
    await expectRefused(await verify(copy, totpCode(secret, 1)), "TOTP_CHALLENGE_INVALID", 401);
    expect(await liveSessions(staff.id)).toBe(1);
  });

  it("confirms a setup once when it's sent twice at the same moment", async () => {
    const { staff, agent, secret } = await startSetup();
    const copy = copyChallenge(agent);
    const code = totpCode(secret);

    const [first, second] = await Promise.all([
      confirmSetup(agent, code),
      confirmSetup(copy, code),
    ]);

    expect([first.status, second.status].filter((status) => status === 200)).toHaveLength(1);
    expect(await liveSessions(staff.id)).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: "staff.totp.enabled" } })).toBe(1);
  });

  it("refuses a code older than one already used, and one two steps off", async () => {
    await createStaff(EMAIL, ["team"]);
    const secret = await staffTotpSecret(EMAIL);
    // The middle of a 30-second step, so none of these moves into the next while the test runs.
    const now = Math.floor(Date.now() / 30_000) * 30_000 + 15_000;
    vi.useFakeTimers({ toFake: ["Date"], now });
    try {
      const { agent } = await enterPassword();
      for (const ahead of [-2, 2]) {
        await expectRefused(await verify(agent, totpCode(secret, ahead)), "TOTP_CODE_INVALID", 400);
      }
      expect((await verify(agent, totpCode(secret, 1))).status).toBe(200);

      const again = await enterPassword();
      for (const ahead of [0, -1]) {
        await expectRefused(
          await verify(again.agent, totpCode(secret, ahead)),
          "TOTP_CODE_INVALID",
          400,
        );
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses a challenge it didn't sign, or one edited into the other step", async () => {
    const { staff, agent, secret } = await startCode();
    const [header = "", payload = "", signature = ""] = (
      agent.jar.get("staff_challenge") ?? ""
    ).split(".");
    const real = JSON.parse(Buffer.from(payload, "base64url").toString()) as object;
    const forged = [
      await sign(claims(staff.id, "code"), "not-the-staff-secret".repeat(3), "HS256"),
      `${encode({ alg: "none", typ: "JWT" })}.${payload}.`,
      `${header}.${encode({ ...real, aud: "staff-challenge-setup" })}.${signature}`,
    ];

    for (const token of forged) {
      const forger = withChallenge(token);
      await expectRefused(await verify(forger, totpCode(secret)), "TOTP_CHALLENGE_INVALID", 401);
      await expectRefused(await setUp(forger), "TOTP_CHALLENGE_INVALID", 401);
    }
    expect(await prisma.staffSession.count()).toBe(0);
  });

  it("doesn't take a session's access token for a challenge", async () => {
    const karim = await createStaff(EMAIL, ["trips"]);
    const { agent } = await signInStaff(EMAIL);
    await prisma.staff.update({ where: { id: karim.id }, data: { permissions: ["pricing"] } });
    const forger = withChallenge(agent.jar.get("staff_access") ?? "");

    await expectRefused(await setUp(forger), "TOTP_CHALLENGE_INVALID", 401);
    await expectRefused(await verify(forger, "123456"), "TOTP_CHALLENGE_INVALID", 401);
  });

  it.each([ADMIN_ORIGIN, SITE_ORIGIN, "https://evil.terhal.co"])(
    "refuses the two-factor routes from %s, even with a real challenge",
    async (origin) => {
      const { agent } = await startCode();
      const elsewhere = createAgent(origin);
      elsewhere.jar.set("staff_challenge", agent.jar.get("staff_challenge") ?? "");

      for (const response of [
        await verify(elsewhere, "123456"),
        await setUp(elsewhere),
        await confirmSetup(elsewhere, "123456"),
      ]) {
        await expectRefused(response, "UNTRUSTED_ORIGIN", 403);
      }
    },
  );
});

describe("limiting code guesses", () => {
  // Right for no moment near this one.
  const wrong = (secret: string) => totpCode(secret, 240);

  it("limits guesses while setting up to 5 every 5 minutes, whatever the device", async () => {
    const { agent, secret } = await startSetup();
    const copy = copyChallenge(agent);

    for (const device of [agent, copy, agent, copy, agent]) {
      expect((await confirmSetup(device, wrong(secret))).status).toBe(400);
    }
    await expectRefused(await confirmSetup(copy, totpCode(secret)), "RATE_LIMITED", 429);
  });

  it("limits one address to 10 guesses, across accounts", async () => {
    const guess = async (email: string, times: number) => {
      await createStaff(email, ["team"]);
      const secret = await staffTotpSecret(email);
      const { agent } = await enterPassword(email);
      const statuses: number[] = [];
      for (let i = 0; i < times; i++) {
        statuses.push((await verify(agent, wrong(secret))).status);
      }
      return statuses;
    };

    expect(await guess("one@terhal.co", 5)).toEqual([400, 400, 400, 400, 400]);
    expect(await guess("two@terhal.co", 5)).toEqual([400, 400, 400, 400, 400]);
    expect(await guess("three@terhal.co", 1)).toEqual([429]);
  });

  it("doesn't let a forged challenge use up someone's attempts", async () => {
    const { staff, agent, secret } = await startCode();
    const now = Math.floor(Date.now() / 1000);
    const forger = withChallenge(
      await sign(
        { sub: staff.id, stamp: "x", aud: "staff-challenge-code", exp: now + 300 },
        "not-the-staff-secret".repeat(3),
        "HS256",
      ),
    );

    for (let i = 0; i < 6; i++) {
      expect((await verify(forger, "123456")).status).toBe(401);
    }
    expect((await verify(agent, totpCode(secret))).status).toBe(200);
  });
});

describe("a session that used a code", () => {
  it.each(["code", "setup"] as const)("can be refreshed after a %s step", async (step) => {
    const { agent, secret } = await (step === "code" ? startCode() : startSetup());
    const enter = step === "code" ? verify : confirmSetup;
    expect((await enter(agent, totpCode(secret))).status).toBe(200);

    for (let i = 0; i < 2; i++) {
      const before = agent.jar.get("staff_refresh");
      expect((await post(agent, "/v1/staff/auth/refresh")).status).toBe(204);
      expect(agent.jar.get("staff_refresh")).not.toBe(before);
    }
    expect((await agent.request("/v1/staff/auth/session")).status).toBe(200);
  });

  it("leaves nothing to refresh when pricing is granted while a password session refreshes", async () => {
    await createStaff("mona@terhal.co", ["team"]);
    const { agent: mona } = await signInStaff("mona@terhal.co");
    const karim = await createStaff(EMAIL, ["trips"]);
    const { agent } = await signInStaff(EMAIL);

    const [, granted] = await Promise.all([
      post(agent, "/v1/staff/auth/refresh"),
      mona.request(`/v1/staff/team/${karim.id}/permissions`, {
        method: "PUT",
        json: { permissions: ["pricing"] },
      }),
    ]);

    expect(granted.status).toBe(204);
    expect(await liveSessions(karim.id)).toBe(0);
    expect((await agent.request("/v1/staff/auth/session")).status).toBe(401);
    expect((await post(agent, "/v1/staff/auth/refresh")).status).toBe(401);
  });

  it("keeps the authenticator through a suspension: back again, they're asked for its code", async () => {
    const admin = await signedInAdmin();
    const staff = await createStaff(EMAIL, ["pricing"]);
    const secret = await staffTotpSecret(EMAIL);
    for (const change of ["suspend", "reactivate"]) {
      expect((await post(admin.agent, `/v1/admin/staff/${staff.id}/${change}`)).status).toBe(204);
    }

    const { agent, response } = await enterPassword();
    expect(await response.json()).toEqual({ twoFactor: "code" });
    expect(await staffTotpSecret(EMAIL)).toBe(secret);
    expect((await verify(agent, totpCode(secret))).status).toBe(200);
  });
});

describe("the first step", () => {
  const pendingSecretOf = async (id: string) =>
    (await prisma.staff.findUniqueOrThrow({ where: { id } })).pendingTotpSecret;

  it("doesn't restart someone's setup for a wrong password", async () => {
    const { staff, agent, secret } = await startSetup();
    const pending = await pendingSecretOf(staff.id);

    const guess = await enterPassword(EMAIL, "Wrong-password-1");
    await expectRefused(guess.response, "INVALID_CREDENTIALS", 401);
    expect([...guess.agent.jar.keys()]).toEqual([]);

    expect(await pendingSecretOf(staff.id)).toBe(pending);
    expect((await confirmSetup(agent, totpCode(secret))).status).toBe(200);
  });

  it.each(["SUSPENDED", "DELETED"] as const)(
    "starts no setup and gives no challenge to someone %s",
    async (status) => {
      const staff = await createStaff(EMAIL, ["pricing"], { twoFactor: false });
      await prisma.staff.update({ where: { id: staff.id }, data: { status } });

      const { agent, response } = await enterPassword();

      await expectRefused(response, "ACCOUNT_NOT_ACTIVE", 403);
      expect([...agent.jar.keys()]).toEqual([]);
      expect(await pendingSecretOf(staff.id)).toBeNull();
    },
  );

  it("leaves one setup usable when the password is entered twice at the same moment", async () => {
    await createStaff(EMAIL, ["pricing"], { twoFactor: false });

    const [first, second] = await Promise.all([enterPassword(), enterPassword()]);
    const answers = await Promise.all([setUp(first.agent), setUp(second.agent)]);

    expect(answers.map(({ status }) => status).sort()).toEqual([200, 401]);
  });

  it("hands the challenge over as a 5-minute cookie that scripts can't read", async () => {
    await createStaff(EMAIL, ["team"]);
    const { response } = await enterPassword();

    const cookies = response.headers.getSetCookie();
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatch(/^staff_challenge=/);
    for (const attribute of [
      /; HttpOnly/i,
      /; Secure/i,
      /; SameSite=Lax/i,
      /; Max-Age=300(;|$)/i,
    ]) {
      expect(cookies[0]).toMatch(attribute);
    }
    // No Domain, so it stays with the dashboard's own host.
    expect(cookies[0]).not.toMatch(/; Domain=/i);
  });

  it("refuses a setup once its 5 minutes are up", async () => {
    const { staff, agent, secret } = await startSetup();

    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 5 * 60 * 1000 + 1000 });
    try {
      await expectRefused(await setUp(agent), "TOTP_CHALLENGE_INVALID", 401);
      await expectRefused(
        await confirmSetup(agent, totpCode(secret)),
        "TOTP_CHALLENGE_INVALID",
        401,
      );
    } finally {
      vi.useRealTimers();
    }

    expect(await liveSessions(staff.id)).toBe(0);
    expect(await prisma.staff.findUniqueOrThrow({ where: { id: staff.id } })).toMatchObject({
      totpSecret: null,
      totpEnabledAt: null,
    });
  });
});

describe("accepting an invitation", () => {
  const INVITEE = "new@terhal.co";

  const acceptAs = async (permissions: string[]) => {
    await createStaff("lead@terhal.co", ["team"]);
    const { agent: lead } = await signInStaff("lead@terhal.co");
    const invited = await post(lead, "/v1/staff/invitations", { email: INVITEE, permissions });
    expect(invited.status).toBe(201);

    const agent = createAgent(DASHBOARD_ORIGIN);
    const response = await post(agent, "/v1/staff/invitations/accept", {
      token: lastLinkTokenTo(INVITEE, "invite"),
      firstName: "New",
      lastName: "Staff",
      password: STAFF_PASSWORD,
    });
    expect(response.status).toBe(201);
    const staff = await prisma.staff.findUniqueOrThrow({ where: { email: INVITEE } });
    return { agent, response, staff };
  };

  it.each([[["trips"]], [["fleet", "customers", "analytics"]]])(
    "signs someone invited with %j in at once",
    async (permissions) => {
      const { agent, response, staff } = await acceptAs(permissions);

      expect(await response.json()).toMatchObject({ id: staff.id, permissions });
      expect([...agent.jar.keys()].sort()).toEqual(["staff_access", "staff_refresh"]);
      expect((await agent.request("/v1/staff/auth/session")).status).toBe(200);
      expect(staff.lastLoginAt).not.toBeNull();
      expect(staff.pendingTotpSecret).toBeNull();
    },
  );

  it("gives someone invited with team alone only the setup step", async () => {
    const { agent, response, staff } = await acceptAs(["team"]);

    expect(await response.json()).toEqual({ twoFactor: "setup" });
    expect([...agent.jar.keys()]).toEqual(["staff_challenge"]);
    expect(await liveSessions(staff.id)).toBe(0);
    expect(staff.lastLoginAt).toBeNull();
  });
});

describe("an admin resetting two-factor", () => {
  it("leaves a suspended staff member suspended", async () => {
    const admin = await signedInAdmin();
    const staff = await createStaff(EMAIL, ["pricing"]);
    expect((await post(admin.agent, `/v1/admin/staff/${staff.id}/suspend`)).status).toBe(204);

    expect((await resetByAdmin(admin, staff.id)).status).toBe(204);

    expect(await prisma.staff.findUniqueOrThrow({ where: { id: staff.id } })).toMatchObject({
      status: "SUSPENDED",
      totpSecret: null,
    });
    await expectRefused((await enterPassword()).response, "ACCOUNT_NOT_ACTIVE", 403);
  });

  it("records each wrong code, and stops after 10 tries in an hour", async () => {
    const admin = await signedInAdmin();
    const staff = await createStaff(EMAIL, ["team"]);
    const path = `/v1/admin/staff/${staff.id}/reset/two-factor`;

    for (let i = 0; i < 10; i++) {
      const wrong = totpCode(admin.secret, 240);
      await expectRefused(await post(admin.agent, path, { code: wrong }), "TOTP_CODE_INVALID", 400);
    }
    await expectRefused(await resetByAdmin(admin, staff.id), "RATE_LIMITED", 429);

    expect(await staffTotpSecret(EMAIL)).toBeTruthy();
    const failures = await prisma.auditLog.findMany({ where: { adminId: admin.admin.id } });
    const stepUps = failures.filter(({ action }) => action === auditActions.STEP_UP_FAILED);
    expect(stepUps).toHaveLength(10);
    expect(stepUps[0]?.after).toEqual({ purpose: "reset_staff_two_factor", reason: "wrong_code" });
  });
});
