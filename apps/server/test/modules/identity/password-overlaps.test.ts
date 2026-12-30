import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as Passwords from "../../../src/platform/crypto/passwords";
import { prisma } from "../../../src/platform/db/prisma";
import { resetDatabase } from "../../support/database";
import { lastCodeTo, lastResetTokenTo } from "../../support/emails";
import { STAFF_PASSWORD, createStaff } from "../../support/factories";
import { DASHBOARD_ORIGIN, SITE_ORIGIN, createAgent } from "../../support/http";
import { resetRedis } from "../../support/redis";
import { signInStaff } from "../../support/staff-agents";

// What happens when a password reset or a suspension finishes while a request that checked the old password is still
// running. The password functions are held at the right moment, so the order is the same on every run.
const hold = vi.hoisted(() => ({
  // Runs once, after the password was compared or hashed and before the caller goes on.
  afterCompare: null as (() => Promise<void>) | null,
  afterHash: null as (() => Promise<void>) | null,
}));

vi.mock("../../../src/platform/email/email", () => ({
  sendEmail: vi.fn(() => Promise.resolve()),
}));
vi.mock("../../../src/platform/crypto/passwords", async (importOriginal) => {
  const actual = await importOriginal<typeof Passwords>();
  const once = async (step: keyof typeof hold) => {
    const run = hold[step];
    hold[step] = null;
    await run?.();
  };
  return {
    ...actual,
    compare: async (password: string, digest: string) => {
      const matches = await actual.compare(password, digest);
      await once("afterCompare");
      return matches;
    },
    hash: async (password: string) => {
      const digest = await actual.hash(password);
      await once("afterHash");
      return digest;
    },
  };
});

const EMAIL = "mona@example.com";
const PASSWORD = "Correct-horse-1";
const RESET_PASSWORD = "Reset-password-2";
const INTRUDER_PASSWORD = "Intruder-password-3";

beforeEach(async () => {
  hold.afterCompare = null;
  hold.afterHash = null;
  vi.clearAllMocks();
  await Promise.all([resetDatabase(), resetRedis()]);
});

const post = (agent: ReturnType<typeof createAgent>, path: string, json: unknown) =>
  agent.request(path, { method: "POST", json });

const signIn = async (password = PASSWORD) => {
  const agent = createAgent(SITE_ORIGIN);
  const response = await post(agent, "/v1/site/auth/sign-in", { identifier: EMAIL, password });
  return { agent, response };
};

// A verified customer, signed in.
const customerSignedIn = async () => {
  const agent = createAgent(SITE_ORIGIN);
  await post(agent, "/v1/site/auth/sign-up", {
    firstName: "Mona",
    lastName: "Adel",
    phone: "01001234567",
    email: EMAIL,
    password: PASSWORD,
  });
  const verified = await post(agent, "/v1/site/auth/verify", {
    identifier: EMAIL,
    code: lastCodeTo(EMAIL),
  });
  expect(verified.status).toBe(200);
  return agent;
};

// Asks for a reset link, and returns what finishes it with the new password.
const resetReady = async (audience: "site" | "staff", email: string) => {
  const agent = createAgent(audience === "site" ? SITE_ORIGIN : DASHBOARD_ORIGIN);
  const path = `/v1/${audience}/auth/password/reset`;
  expect((await post(agent, `${path}/request`, { email })).status).toBe(202);
  const token = await vi.waitFor(() => lastResetTokenTo(email));
  return async () => {
    expect(
      (await post(agent, `${path}/complete`, { token, password: RESET_PASSWORD })).status,
    ).toBe(204);
  };
};

const activeSessions = () => prisma.customerSession.count({ where: { revokedAt: null } });

describe("a customer's password reset finishing during", () => {
  it("a sign-in with the old password: no session is left", async () => {
    await customerSignedIn();
    hold.afterCompare = await resetReady("site", EMAIL);

    const { agent, response } = await signIn();
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "INVALID_CREDENTIALS" });
    expect(await activeSessions()).toBe(0);
    expect((await agent.request("/v1/site/auth/session")).status).toBe(401);
  });

  it("a password change with the old password: the reset one stays", async () => {
    const agent = await customerSignedIn();
    hold.afterHash = await resetReady("site", EMAIL);

    const changed = await post(agent, "/v1/site/account/password", {
      currentPassword: PASSWORD,
      newPassword: INTRUDER_PASSWORD,
    });
    expect(changed.status).toBe(401);
    expect((await signIn(INTRUDER_PASSWORD)).response.status).toBe(401);
    expect((await signIn(RESET_PASSWORD)).response.status).toBe(200);
  });
});

describe("a customer's suspension finishing during a sign-in", () => {
  it("leaves no session to come back to life when they're reactivated", async () => {
    await customerSignedIn();
    // What suspending does, in one transaction like it.
    hold.afterCompare = async () => {
      await prisma.$transaction([
        prisma.customer.updateMany({ data: { status: "SUSPENDED" } }),
        prisma.customerSession.updateMany({ data: { revokedAt: new Date() } }),
      ]);
    };

    const { response } = await signIn();
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "ACCOUNT_NOT_ACTIVE" });
    expect(await activeSessions()).toBe(0);
  });
});

describe("a staff member's password reset finishing during a password change", () => {
  it("keeps the reset password", async () => {
    const email = "karim@terhal.co";
    await createStaff(email, ["trips"]);
    const { agent } = await signInStaff(email);
    hold.afterHash = await resetReady("staff", email);

    const changed = await post(agent, "/v1/staff/auth/password", {
      currentPassword: STAFF_PASSWORD,
      newPassword: INTRUDER_PASSWORD,
    });
    expect(changed.status).toBe(401);
    expect((await signInStaff(email, INTRUDER_PASSWORD)).response.status).toBe(401);
    expect((await signInStaff(email, RESET_PASSWORD)).response.status).toBe(200);
  });
});
