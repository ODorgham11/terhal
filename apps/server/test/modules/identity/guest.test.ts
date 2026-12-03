import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../../../src/platform/db/prisma";
import { resetDatabase } from "../../support/database";
import { sendWhatsAppCode } from "../../../src/platform/whatsapp/whatsapp";
import { emailsTo } from "../../support/emails";
import { SITE_ORIGIN, createAgent } from "../../support/http";
import { resetRedis } from "../../support/redis";
import { lastWhatsAppCodeTo, whatsAppCodesTo } from "../../support/whatsapp";

// Codes go on WhatsApp, so the tests read them from the captured messages instead of sending any.
vi.mock("../../../src/platform/email/email", () => ({ sendEmail: vi.fn() }));
vi.mock("../../../src/platform/whatsapp/whatsapp", () => ({
  sendWhatsAppCode: vi.fn(() => Promise.resolve()),
}));

beforeEach(async () => {
  vi.clearAllMocks();
  await Promise.all([resetDatabase(), resetRedis()]);
});

const EMAIL = "karim@example.com";
const PHONE = "+201112345678";

type Agent = ReturnType<typeof createAgent>;

const start = (agent: Agent) =>
  agent.request("/v1/site/guest", {
    method: "POST",
    json: { firstName: "Karim", lastName: "Fathy", phone: "01112345678", email: EMAIL },
  });

const verify = (agent: Agent, code: string) =>
  agent.request("/v1/site/guest/verify", { method: "POST", json: { code } });

const wrongCodeFor = (code: string) => (code === "000000" ? "111111" : "000000");

describe("guests", () => {
  it("get their code on WhatsApp, in the language they started in", async () => {
    const agent = createAgent(SITE_ORIGIN);
    const started = await agent.request("/v1/site/guest", {
      method: "POST",
      json: {
        firstName: "Karim",
        lastName: "Fathy",
        phone: "01112345678",
        email: EMAIL,
        locale: "en",
      },
    });
    expect(await started.json()).toMatchObject({ locale: "en" });

    expect(vi.mocked(sendWhatsAppCode)).toHaveBeenCalledWith(PHONE, expect.any(String), "en");
    expect(emailsTo(EMAIL)).toHaveLength(0);
    expect((await prisma.guestSession.findFirstOrThrow()).locale).toBe("en");
  });

  it("start a session, verify it with the WhatsApp code and see their details", async () => {
    const agent = createAgent(SITE_ORIGIN);

    const started = await start(agent);
    expect(started.status).toBe(201);
    expect(await started.json()).toMatchObject({
      phone: "+201112345678",
      email: EMAIL,
      verified: false,
    });
    expect(agent.jar.has("guest_session")).toBe(true);

    // Only the token's hash is stored.
    const session = await prisma.guestSession.findFirstOrThrow();
    expect(session.tokenHash).not.toBe(agent.jar.get("guest_session"));
    const days = (session.expiresAt.getTime() - session.createdAt.getTime()) / 86_400_000;
    expect(Math.round(days)).toBe(30);

    // Not verified yet.
    const unverified = await agent.request("/v1/site/guest");
    expect(unverified.status).toBe(403);
    expect(await unverified.json()).toMatchObject({ code: "VERIFICATION_REQUIRED" });

    const verified = await verify(agent, lastWhatsAppCodeTo(PHONE));
    expect(verified.status).toBe(200);
    expect(await verified.json()).toMatchObject({ verified: true });

    const current = await agent.request("/v1/site/guest");
    expect(current.status).toBe(200);
    expect(await current.json()).toMatchObject({
      firstName: "Karim",
      email: EMAIL,
      verified: true,
    });
  });

  it("are refused a wrong or expired code, and a code dies after 5 wrong tries", async () => {
    const agent = createAgent(SITE_ORIGIN);
    await start(agent);
    const code = lastWhatsAppCodeTo(PHONE);

    expect(await (await verify(agent, wrongCodeFor(code))).json()).toMatchObject({
      code: "VERIFICATION_CODE_INVALID",
    });
    for (let i = 0; i < 4; i++) await verify(agent, wrongCodeFor(code));
    expect(await (await verify(agent, code)).json()).toMatchObject({
      code: "VERIFICATION_CODE_EXPIRED",
    });

    // A new code starts afresh, but not once it has expired.
    expect((await agent.request("/v1/site/guest/verify/resend", { method: "POST" })).status).toBe(
      202,
    );
    expect(whatsAppCodesTo(PHONE)).toHaveLength(2);
    await prisma.guestSession.updateMany({
      data: { verificationExpiresAt: new Date(Date.now() - 1000) },
    });
    expect(await (await verify(agent, lastWhatsAppCodeTo(PHONE))).json()).toMatchObject({
      code: "VERIFICATION_CODE_EXPIRED",
    });

    await agent.request("/v1/site/guest/verify/resend", { method: "POST" });
    expect((await verify(agent, lastWhatsAppCodeTo(PHONE))).status).toBe(200);
  });

  it("get 10 code guesses per phone in 15 minutes, however many sessions they start", async () => {
    const first = createAgent(SITE_ORIGIN);
    const second = createAgent(SITE_ORIGIN);
    const third = createAgent(SITE_ORIGIN);
    for (const agent of [first, second, third]) await start(agent);
    const code = lastWhatsAppCodeTo(PHONE);

    for (const agent of [first, second]) {
      for (let i = 0; i < 5; i++) await verify(agent, wrongCodeFor(code));
    }

    const limited = await verify(third, code);
    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({ code: "RATE_LIMITED" });
  });

  it("need a guest session to verify", async () => {
    const response = await verify(createAgent(SITE_ORIGIN), "123456");
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "UNAUTHENTICATED" });
  });

  it("sign out, ending the session", async () => {
    const agent = createAgent(SITE_ORIGIN);
    await start(agent);
    await verify(agent, lastWhatsAppCodeTo(PHONE));
    const token = agent.jar.get("guest_session") ?? "";

    expect((await agent.request("/v1/site/guest/sign-out", { method: "POST" })).status).toBe(204);
    expect(agent.jar.has("guest_session")).toBe(false);

    // The old cookie no longer works either.
    const replay = createAgent(SITE_ORIGIN);
    replay.jar.set("guest_session", token);
    expect((await replay.request("/v1/site/guest")).status).toBe(401);
  });

  it("starting again ends the browser's previous guest session", async () => {
    const agent = createAgent(SITE_ORIGIN);
    await start(agent);
    await start(agent);

    expect(await prisma.guestSession.count({ where: { revokedAt: null } })).toBe(1);
  });
});
