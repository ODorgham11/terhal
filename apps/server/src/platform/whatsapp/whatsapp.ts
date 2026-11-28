import type { Locale } from "@terhal/contracts";
import { env } from "../config/env";
import { logger } from "../logger/logger";

// Sends a verification code to a phone on WhatsApp, through the Cloud API with the approved Authentication template
// (WHATSAPP_TEMPLATE). Meta fixes that template's wording ("<code> is your verification code"), in each language it was
// approved in, and adds a button that copies the code.

const languages: Record<Locale, string> = { en: "en", ar: "ar" };

// Without the API configured, development logs the code so flows can still be tested locally. Everywhere else the
// configuration is required at startup (env.ts), so this never logs a code there.
export const sendWhatsAppCode = async (phone: string, code: string, locale: Locale) => {
  const phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID;
  const token = env.WHATSAPP_ACCESS_TOKEN;
  if (!phoneNumberId || !token) {
    if (env.APP_ENV !== "development") throw new Error("The WhatsApp Cloud API isn't configured.");
    logger.info(`WhatsApp code to ${phone}: ${code}`);
    return;
  }

  const response = await fetch(
    `https://graph.facebook.com/${env.WHATSAPP_API_VERSION}/${phoneNumberId}/messages`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        // E.164 without the plus, as the API takes it.
        to: phone.replace(/^\+/, ""),
        type: "template",
        template: {
          name: env.WHATSAPP_TEMPLATE,
          language: { code: languages[locale] },
          components: [
            { type: "body", parameters: [{ type: "text", text: code }] },
            // The copy code button carries the code too.
            {
              type: "button",
              sub_type: "url",
              index: "0",
              parameters: [{ type: "text", text: code }],
            },
          ],
        },
      }),
      signal: AbortSignal.timeout(10_000),
    },
  );

  // Meta's error says what was wrong (an expired token, an unknown template) without repeating the token or the code.
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      error?: { code?: number; message?: string };
    } | null;
    throw new Error(
      `WhatsApp refused the message (${response.status}): ${body?.error?.code ?? ""} ${body?.error?.message ?? ""}`.trim(),
    );
  }
};
