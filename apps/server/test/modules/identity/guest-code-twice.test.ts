import { beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "../../../src/platform/config/env";
import { prisma } from "../../../src/platform/db/prisma";
import { resetDatabase } from "../../support/database";
import { lastCodeTo } from "../../support/emails";
import { SITE_ORIGIN, createAgent } from "../../support/http";
import { resetRedis } from "../../support/redis";
import { json, type Agent } from "../../support/trips";

vi.mock("../../../src/platform/email/email", () => ({ sendEmail: vi.fn() }));
vi.mock("../../../src/platform/whatsapp/whatsapp", () => ({
  sendWhatsAppTemplate: vi.fn(() => Promise.resolve("wamid.1")),
  sendWhatsAppCode: vi.fn(() => Promise.resolve()),
}));

const PHONE = "+201112345601";

beforeEach(async () => {
  vi.clearAllMocks();
  env.GUEST_CODES = "EMAIL";
  await Promise.all([resetDatabase(), resetRedis()]);
});

const startGuest = async (contact: { email: string; phone?: string }, agent?: Agent) => {
  const browser = agent ?? createAgent(SITE_ORIGIN);
  const response = await browser.request("/v1/site/guest", {
    method: "POST",
    json: { firstName: "Karim", lastName: "Fathy", phone: PHONE, ...contact },
  });
  return { agent: browser, response };
};

const verifyCode = (agent: Agent, code: string) =>
  agent.request("/v1/site/guest/verify", { method: "POST", json: { code } });

const wrongCodeFor = (code: string) => (code === "000000" ? "111111" : "000000");

describe("wrong, expired and reused email verification codes", () => {
  // Rule: guest-routes.ts ("Verifying twice is harmless") and docs/decisions.md ("Verification
  // codes go by email or WhatsApp": a code dies after 5 wrong tries). Submitting the right code
  // twice at once (on a fresh code or on the 5th try after 4 wrong guesses) must verify the
  // session cleanly and return 200 { verified: true } for both requests, not VERIFICATION_CODE_EXPIRED.
  it("accepts the right code when submitted twice at once", async () => {
    const freshEmail = "double-verify-fresh@example.com";
    const { agent: s1 } = await startGuest({ email: freshEmail });
    const code1 = lastCodeTo(freshEmail);

    const freshResponses = await Promise.all([verifyCode(s1, code1), verifyCode(s1, code1)]);
    for (const response of freshResponses) {
      expect(response.status).toBe(200);
      expect(await json(response)).toMatchObject({ verified: true });
    }
    expect(
      await prisma.guestSession.findFirstOrThrow({ where: { email: freshEmail } }),
    ).toMatchObject({
      verifiedAt: expect.any(Date) as Date,
      verificationHash: null,
      verificationAttempts: 0,
    });

    // Right code submitted twice at once on the 5th try (only 4 wrong guesses were made).
    const fifthEmail = "double-verify-fifth@example.com";
    const { agent: s2 } = await startGuest({ email: fifthEmail });
    const code2 = lastCodeTo(fifthEmail);
    for (let i = 0; i < 4; i++) {
      expect((await verifyCode(s2, wrongCodeFor(code2))).status).toBe(400);
    }

    const fifthResponses = await Promise.all([verifyCode(s2, code2), verifyCode(s2, code2)]);
    for (const response of fifthResponses) {
      expect(response.status).toBe(200);
      expect(await json(response)).toMatchObject({ verified: true });
    }
    expect((await s2.request("/v1/site/guest")).status).toBe(200);
  });
});
