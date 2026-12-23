import { beforeEach, describe, expect, it, vi } from "vitest";
import { cached } from "../../../src/platform/cache/cache";
import { env } from "../../../src/platform/config/env";
import { hashToken } from "../../../src/platform/crypto/tokens";
import { prisma } from "../../../src/platform/db/prisma";
import { resetDatabase } from "../../support/database";
import { sendWhatsAppCode } from "../../../src/platform/whatsapp/whatsapp";
import { emailsTo, lastCodeTo } from "../../support/emails";
import { SITE_ORIGIN, createAgent } from "../../support/http";
import { resetRedis } from "../../support/redis";
import { lastWhatsAppCodeTo, whatsAppCodesTo } from "../../support/whatsapp";

// The tests read the codes from the captured emails and WhatsApp messages instead of sending any.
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

describe("guests confirmed on WhatsApp (GUEST_CODES=WHATSAPP)", () => {
  beforeEach(() => {
    env.GUEST_CODES = "WHATSAPP";
  });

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
    expect(await started.json()).toMatchObject({ locale: "en", verifyBy: "WHATSAPP" });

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

  it("are limited in starting and resending by their phone, however it's typed, never by the email they typed", async () => {
    const startAs = (agent: Agent, contact: { phone: string; email: string }) =>
      agent.request("/v1/site/guest", {
        method: "POST",
        json: { firstName: "Karim", lastName: "Fathy", ...contact },
      });
    for (let i = 0; i < 5; i++) expect((await start(createAgent(SITE_ORIGIN))).status).toBe(201);
    const sixth = await startAs(createAgent(SITE_ORIGIN), {
      phone: PHONE,
      email: "other@example.com",
    });
    expect(sixth.status).toBe(429);

    // Someone else's email, already used 5 times, with a phone of their own.
    const phone = "+201112345699";
    const [one, two] = [createAgent(SITE_ORIGIN), createAgent(SITE_ORIGIN)];
    expect((await startAs(one, { phone, email: EMAIL })).status).toBe(201);
    expect((await startAs(two, { phone, email: "other@example.com" })).status).toBe(201);
    const resend = (agent: Agent) =>
      agent.request("/v1/site/guest/verify/resend", { method: "POST" });
    expect((await resend(one)).status).toBe(202);
    expect((await resend(one)).status).toBe(202);
    expect((await resend(two)).status).toBe(202);
    expect((await resend(two)).status).toBe(429);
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

describe("guests confirmed by email (GUEST_CODES=EMAIL)", () => {
  beforeEach(() => {
    env.GUEST_CODES = "EMAIL";
  });

  const startAs = (agent: Agent, contact: { email?: string; phone?: string }) =>
    agent.request("/v1/site/guest", {
      method: "POST",
      json: { firstName: "Karim", lastName: "Fathy", phone: PHONE, email: EMAIL, ...contact },
    });

  const resend = (agent: Agent) =>
    agent.request("/v1/site/guest/verify/resend", { method: "POST" });

  it("get their code by email, and nothing on WhatsApp", async () => {
    const agent = createAgent(SITE_ORIGIN);
    const started = await start(agent);
    expect(started.status).toBe(201);
    expect(await started.json()).toMatchObject({ verifyBy: "EMAIL", verified: false });
    expect(emailsTo(EMAIL)).toHaveLength(1);

    expect((await resend(agent)).status).toBe(202);
    expect(emailsTo(EMAIL)).toHaveLength(2);
    expect(vi.mocked(sendWhatsAppCode)).not.toHaveBeenCalled();

    const verified = await verify(agent, lastCodeTo(EMAIL));
    expect(verified.status).toBe(200);
    expect(await verified.json()).toMatchObject({ verifyBy: "EMAIL", verified: true });
    expect((await agent.request("/v1/site/guest")).status).toBe(200);
    expect((await prisma.guestSession.findFirstOrThrow()).verifyBy).toBe("EMAIL");
  });

  it("are refused after 5 wrong tries, and with an expired code", async () => {
    const agent = createAgent(SITE_ORIGIN);
    await start(agent);
    const code = lastCodeTo(EMAIL);
    for (let i = 0; i < 5; i++) {
      expect(await (await verify(agent, wrongCodeFor(code))).json()).toMatchObject({
        code: "VERIFICATION_CODE_INVALID",
      });
    }
    expect(await (await verify(agent, code)).json()).toMatchObject({
      code: "VERIFICATION_CODE_EXPIRED",
    });

    await resend(agent);
    await prisma.guestSession.updateMany({
      data: { verificationExpiresAt: new Date(Date.now() - 1000) },
    });
    expect(await (await verify(agent, lastCodeTo(EMAIL))).json()).toMatchObject({
      code: "VERIFICATION_CODE_EXPIRED",
    });
    expect((await agent.request("/v1/site/guest")).status).toBe(403);
  });

  it("get 10 guesses per email, however many sessions, phones or spellings they use", async () => {
    const first = createAgent(SITE_ORIGIN);
    const second = createAgent(SITE_ORIGIN);
    const third = createAgent(SITE_ORIGIN);
    await startAs(first, { phone: "+201112345601" });
    await startAs(second, { phone: "+201112345602", email: "Karim@Example.com" });
    await startAs(third, { phone: "+201112345603" });
    const code = lastCodeTo(EMAIL);
    for (const agent of [first, second]) {
      for (let i = 0; i < 5; i++) await verify(agent, wrongCodeFor(code));
    }
    expect((await verify(third, code)).status).toBe(429);

    // Someone else who typed the same phone still has all of theirs.
    const other = createAgent(SITE_ORIGIN);
    await startAs(other, { phone: "+201112345601", email: "other@example.com" });
    expect((await verify(other, lastCodeTo("other@example.com"))).status).toBe(200);
  });

  it("are limited in starting and resending by their email, never by the phone they typed", async () => {
    for (let i = 0; i < 5; i++) {
      expect((await startAs(createAgent(SITE_ORIGIN), {})).status).toBe(201);
    }
    const sixth = await startAs(createAgent(SITE_ORIGIN), {
      phone: "+201112345699",
      email: "KARIM@example.com",
    });
    expect(sixth.status).toBe(429);

    const [one, two] = [createAgent(SITE_ORIGIN), createAgent(SITE_ORIGIN)];
    const email = "other@example.com";
    expect((await startAs(one, { email })).status).toBe(201);
    expect((await startAs(two, { email, phone: "+201112345698" })).status).toBe(201);
    expect((await resend(one)).status).toBe(202);
    expect((await resend(one)).status).toBe(202);
    expect((await resend(two)).status).toBe(202);
    expect((await resend(two)).status).toBe(429);
  });

  it("keep the way they started with when the setting changes", async () => {
    const byEmail = createAgent(SITE_ORIGIN);
    await start(byEmail);

    env.GUEST_CODES = "WHATSAPP";
    await resend(byEmail);
    expect(emailsTo(EMAIL)).toHaveLength(2);
    expect(whatsAppCodesTo(PHONE)).toHaveLength(0);
    expect((await verify(byEmail, lastCodeTo(EMAIL))).status).toBe(200);
    expect(await (await byEmail.request("/v1/site/guest")).json()).toMatchObject({
      verifyBy: "EMAIL",
    });

    const onWhatsApp = createAgent(SITE_ORIGIN);
    await start(onWhatsApp);
    env.GUEST_CODES = "EMAIL";
    await resend(onWhatsApp);
    expect(whatsAppCodesTo(PHONE)).toHaveLength(2);
    expect(emailsTo(EMAIL)).toHaveLength(2);
    expect((await verify(onWhatsApp, lastWhatsAppCodeTo(PHONE))).status).toBe(200);
  });

  it("are let in once they verify, and shut out once they sign out or start again, though each check is cached", async () => {
    const trips = (agent: Agent) => agent.request("/v1/site/trips");
    const holding = (token: string) => {
      const agent = createAgent(SITE_ORIGIN);
      agent.jar.set("guest_session", token);
      return agent;
    };
    const agent = createAgent(SITE_ORIGIN);
    await start(agent);
    expect((await trips(agent)).status).toBe(403);
    await verify(agent, lastCodeTo(EMAIL));
    expect((await trips(agent)).status).toBe(200);

    const signedOut = agent.jar.get("guest_session") ?? "";
    expect((await agent.request("/v1/site/guest/sign-out", { method: "POST" })).status).toBe(204);
    expect((await trips(holding(signedOut))).status).toBe(401);

    await start(agent);
    await verify(agent, lastCodeTo(EMAIL));
    expect((await trips(agent)).status).toBe(200);
    const replaced = agent.jar.get("guest_session") ?? "";
    await start(agent);
    expect((await trips(holding(replaced))).status).toBe(401);
  });

  it("don't read a session check the version before cached, which held only a phone", async () => {
    const agent = createAgent(SITE_ORIGIN);
    await start(agent);
    await verify(agent, lastCodeTo(EMAIL));
    const token = agent.jar.get("guest_session") ?? "";
    const session = await prisma.guestSession.findFirstOrThrow();
    // What that version stored for this cookie, still fresh.
    await cached(
      `session:guest:${hashToken(token)}`,
      { ttl: 120, tags: ["tag:sessions:guest"] },
      () =>
        Promise.resolve({
          id: session.id,
          phone: PHONE,
          verified: true,
          revoked: false,
          expiresAt: session.expiresAt.getTime(),
        }),
    );
    const trips = await agent.request("/v1/site/trips");
    expect(trips.status).toBe(200);
    expect(await trips.json()).toMatchObject({ data: [] });
  });
});
