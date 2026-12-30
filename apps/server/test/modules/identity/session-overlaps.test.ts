import { auditActions } from "@terhal/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as Audit from "../../../src/modules/audit/index";
import { SESSION_TAG } from "../../../src/platform/cache/tags";
import { accessTokenSession } from "../../../src/platform/crypto/jwt";
import type * as Tokens from "../../../src/platform/crypto/tokens";
import { prisma } from "../../../src/platform/db/prisma";
import { cache } from "../../../src/platform/redis/connections";
import { signedInAdmin } from "../../support/admins";
import { resetDatabase } from "../../support/database";
import { emailsTo, lastCodeTo, lastResetTokenTo } from "../../support/emails";
import { createStaff } from "../../support/factories";
import { DASHBOARD_ORIGIN, SITE_ORIGIN, createAgent } from "../../support/http";
import { resetRedis } from "../../support/redis";
import { signInStaff } from "../../support/staff-agents";

// Optional synchronization hooks used only by concurrency tests to force real interleaving; null in all other tests.
const hooks = vi.hoisted(() => ({
  onGenerateToken: null as (() => void) | null,
  onRecordAudit: null as ((action: string) => Promise<void>) | null,
}));

// Codes and reset links are captured from mocks instead of sending real emails or WhatsApp messages.
vi.mock("../../../src/platform/email/email", () => ({
  sendEmail: vi.fn(() => Promise.resolve()),
}));
vi.mock("../../../src/platform/whatsapp/whatsapp", () => ({
  sendWhatsAppCode: vi.fn(() => Promise.resolve()),
}));

vi.mock("../../../src/platform/crypto/tokens", async (importOriginal) => {
  const actual = await importOriginal<typeof Tokens>();
  return {
    ...actual,
    generateToken: () => {
      hooks.onGenerateToken?.();
      return actual.generateToken();
    },
  };
});

vi.mock("../../../src/modules/audit/index", async (importOriginal) => {
  const actual = await importOriginal<typeof Audit>();
  return {
    ...actual,
    recordAudit: async (...args: Parameters<typeof actual.recordAudit>) => {
      if (hooks.onRecordAudit) await hooks.onRecordAudit(args[0].action);
      return actual.recordAudit(...args);
    },
  };
});

beforeEach(async () => {
  hooks.onGenerateToken = null;
  hooks.onRecordAudit = null;
  vi.clearAllMocks();
  await Promise.all([resetDatabase(), resetRedis()]);
});

const EMAIL = "mona@example.com";
const PASSWORD = "Correct-horse-1";
const NEW_PASSWORD = "New-password-2";

type Agent = ReturnType<typeof createAgent>;

const deferred = () => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

// Proves that the customer's session check is actually stored and fresh in Redis before a revocation runs.
const assertSessionCached = async (agent: Agent) => {
  const token = agent.jar.get("customer_access") ?? "";
  const parsed = await accessTokenSession("customer", token);
  if (!parsed) throw new Error("Expected a valid customer access token.");
  const [raw, tag] = await cache.mget(
    `cache:session:customer:${parsed.sessionId}`,
    `cache:${SESSION_TAG.customer}`,
  );
  expect(raw, "session check entry should be cached in Redis").not.toBeNull();
  expect(tag, "customer session cache tag should exist in Redis").not.toBeNull();
  if (!raw) throw new Error("Expected cached session entry.");
  const entry = JSON.parse(raw) as {
    tags: (string | null)[];
    value: { ownerId: string; revoked: boolean; status: string };
  };
  expect(entry.tags).toEqual([tag]);
  expect(entry.value).toMatchObject({ ownerId: parsed.subject, revoked: false, status: "ACTIVE" });
  return parsed.sessionId;
};

const signUp = (agent: Agent, overrides: Record<string, string> = {}) =>
  agent.request("/v1/site/auth/sign-up", {
    method: "POST",
    json: {
      firstName: "Mona",
      lastName: "Adel",
      phone: "0100 123 4567",
      email: EMAIL,
      password: PASSWORD,
      ...overrides,
    },
  });

const verify = (agent: Agent, code: string, identifier = EMAIL) =>
  agent.request("/v1/site/auth/verify", { method: "POST", json: { identifier, code } });

// Signs up and verifies via email, leaving the agent signed in.
const verifiedCustomer = async (email = EMAIL, phone = "0100 123 4567") => {
  const agent = createAgent(SITE_ORIGIN);
  const created = await signUp(agent, { email, phone });
  expect(created.status).toBe(201);
  const verified = await verify(agent, lastCodeTo(email), email);
  expect(verified.status).toBe(200);
  return agent;
};

const requestReset = (email = EMAIL) =>
  createAgent(SITE_ORIGIN).request("/v1/site/auth/password/reset/request", {
    method: "POST",
    json: { email },
  });

const completeReset = (token: string, password = NEW_PASSWORD) =>
  createAgent(SITE_ORIGIN).request("/v1/site/auth/password/reset/complete", {
    method: "POST",
    json: { token, password },
  });

// Copies the cookies currently held by `source` into a new agent (e.g. to replay cookies after sign-out).
const cloneCookies = (source: Agent, origin = SITE_ORIGIN) => {
  const copy = createAgent(origin);
  for (const [name, value] of source.jar) copy.jar.set(name, value);
  return copy;
};

describe("sign-out, refresh after sign-out, and signing out of all sessions", () => {
  // Rule: docs/architecture.md ("Auth": "Signing out ... take effect on the next request", "no session that outlives
  // its rules") & docs/decisions.md ("Access tokens are checked against their session").
  // Safest reading: neither doc allows sign-out to return 204 while leaving the session alive when another tab just
  // rotated the refresh cookie; because the sign-out request still carries that session's genuine access cookie (sid),
  // confirming 204 must actually revoke the session so it cannot keep working.
  it("ends the session when sign-out carries the session's access token alongside a just-rotated refresh token", async () => {
    const tabA = await verifiedCustomer();
    const tabB = cloneCookies(tabA);

    // Tab A rotates the refresh token while Tab B still holds the same session's access cookie and pre-rotation refresh.
    expect((await tabA.request("/v1/site/auth/refresh", { method: "POST" })).status).toBe(204);
    expect((await tabA.request("/v1/site/auth/session")).status).toBe(200);
    await assertSessionCached(tabA);

    expect((await tabB.request("/v1/site/auth/sign-out", { method: "POST" })).status).toBe(204);
    expect(tabB.jar.size).toBe(0);

    expect((await tabA.request("/v1/site/auth/session")).status).toBe(401);
    expect((await tabA.request("/v1/site/auth/refresh", { method: "POST" })).status).toBe(401);
    expect(await prisma.customerSession.count({ where: { revokedAt: null } })).toBe(0);
  });

  it("ends a staff session the same way", async () => {
    await createStaff("karim@terhal.co", ["trips"]);
    const { agent: tabA } = await signInStaff("karim@terhal.co");
    const tabB = cloneCookies(tabA, DASHBOARD_ORIGIN);
    expect((await tabA.request("/v1/staff/auth/refresh", { method: "POST" })).status).toBe(204);
    expect((await tabB.request("/v1/staff/auth/sign-out", { method: "POST" })).status).toBe(204);
    expect((await tabA.request("/v1/staff/auth/session")).status).toBe(401);
    expect(await prisma.staffSession.count({ where: { revokedAt: null } })).toBe(0);
  });
});

describe("suspended customers and reactivation", () => {
  // Rule: docs/decisions.md ("Customers as staff and admins see them": suspending cancels reset links) &
  // docs/domains.md (U2 a) & docs/architecture.md ("Principles: Correctness first"): a reset request overlapping an
  // admin suspension must not store a reset link on the suspended customer that later works after reactivation.
  it("does not leave a working reset link after reactivation when a reset request overlaps a suspension", async () => {
    const { agent: adminAgent } = await signedInAdmin();
    await verifiedCustomer();
    const customer = await prisma.customer.findFirstOrThrow({ where: { email: EMAIL } });
    const emailsBefore = emailsTo(EMAIL).length;

    const tokenGenerated = deferred();
    let resetPromise: Promise<Response> | undefined;

    hooks.onGenerateToken = () => {
      hooks.onGenerateToken = null;
      tokenGenerated.resolve();
    };
    hooks.onRecordAudit = async (action) => {
      if (action !== auditActions.CUSTOMER_SUSPENDED) return;
      hooks.onRecordAudit = null;
      // While suspendCustomer holds FOR UPDATE (uncommitted), requestPasswordReset's plain read sees ACTIVE, reaches
      // generateToken, and queues its update behind the row lock.
      resetPromise = requestReset(EMAIL);
      // Bounded wait so a fix that also locks the customer row inside requestPasswordReset cannot deadlock.
      await Promise.race([
        tokenGenerated.promise,
        new Promise<void>((resolve) => setTimeout(resolve, 200)),
      ]);
    };

    try {
      const suspended = await adminAgent.request(`/v1/admin/customers/${customer.id}/suspend`, {
        method: "POST",
        json: { reason: "Fraud hold" },
      });
      expect(suspended.status).toBe(204);
      expect(resetPromise).toBeDefined();
      expect((await resetPromise)?.status).toBe(202);
    } finally {
      hooks.onGenerateToken = null;
      hooks.onRecordAudit = null;
    }

    const stored = await prisma.customer.findUniqueOrThrow({ where: { id: customer.id } });
    expect(stored.status).toBe("SUSPENDED");
    expect(stored.passwordResetHash).toBeNull();

    expect(
      (
        await adminAgent.request(`/v1/admin/customers/${customer.id}/reactivate`, {
          method: "POST",
          json: { reason: "Cleared" },
        })
      ).status,
    ).toBe(204);

    if (emailsTo(EMAIL).length > emailsBefore) {
      const completed = await completeReset(lastResetTokenTo(EMAIL), NEW_PASSWORD);
      expect(completed.status).toBe(400);
      expect(await completed.json()).toMatchObject({ code: "PASSWORD_RESET_INVALID" });
    }
  });
});
