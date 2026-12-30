import { beforeEach, describe, expect, it, vi } from "vitest";
import type { env } from "../../src/platform/config/env";
import { sendEmail } from "../../src/platform/email/email";

const send = vi.hoisted(() => vi.fn());
vi.mock("resend", () => ({
  Resend: class {
    emails = { send };
  },
}));
vi.mock("../../src/platform/config/env", async (original) => {
  const actual = await original<{ env: typeof env }>();
  return {
    ...actual,
    env: { ...actual.env, RESEND_KEY: "test", RESEND_EMAIL: "Terhal <no-reply@terhal.co>" },
  };
});

describe("where answers to an email go", () => {
  beforeEach(() => {
    send.mockReset().mockResolvedValue({ data: { id: "1" }, error: null });
  });
  const sent = () => send.mock.calls[0]?.[0] as { from: string; replyTo?: string };

  it("is Terhal's address, since no-reply receives nothing", async () => {
    await sendEmail("mona@example.com", "Hi", "Hi");
    expect(sent()).toMatchObject({
      from: "Terhal <no-reply@terhal.co>",
      replyTo: "hello@terhal.co",
    });
  });

  it("is the brand's for a brand's email, and never Terhal's", async () => {
    const from = "Brand <trips@brand.example>";
    await sendEmail("mona@example.com", "Hi", "Hi", { from, replyTo: "care@brand.example" });
    expect(sent().replyTo).toBe("care@brand.example");
    send.mockClear();
    await sendEmail("mona@example.com", "Hi", "Hi", { from });
    expect(sent()).not.toHaveProperty("replyTo");
  });
});
