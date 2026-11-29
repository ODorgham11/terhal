import type { Locale } from "@terhal/contracts";
import { env } from "../config/env";
import { logger } from "../logger/logger";
import { templateLanguages, type UtilityTemplate } from "./templates";

// Sends WhatsApp messages through the Cloud API, always as an approved template (templates.ts): a business can only start
// a conversation with one. One System User token (WHATSAPP_ACCESS_TOKEN) sends from every number on the business;
// WHATSAPP_PHONE_NUMBER_ID is Terhal's, and a brand with a number of its own sends from that one.

// Without the API configured, development logs the message so flows can still be tested locally. Everywhere else the
// configuration is required at startup (env.ts), so this never logs there.
const configured = () => {
  const phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID;
  const token = env.WHATSAPP_ACCESS_TOKEN;
  if (phoneNumberId && token) return { phoneNumberId, token };
  if (env.APP_ENV !== "development") throw new Error("The WhatsApp Cloud API isn't configured.");
  return null;
};

const post = async (token: string, from: string, payload: Record<string, unknown>) => {
  const response = await fetch(
    `https://graph.facebook.com/${env.WHATSAPP_API_VERSION}/${from}/messages`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", ...payload }),
      signal: AbortSignal.timeout(10_000),
    },
  );

  // Meta's error says what was wrong (an expired token, an unknown template, a number outside the test allow-list)
  // without repeating the token or the message.
  const body = (await response.json().catch(() => null)) as {
    messages?: { id?: string }[];
    error?: { code?: number; message?: string };
  } | null;
  if (!response.ok) {
    throw new Error(
      `WhatsApp refused the message (${response.status}): ${body?.error?.code ?? ""} ${body?.error?.message ?? ""}`.trim(),
    );
  }
  return body?.messages?.[0]?.id ?? null;
};

// E.164 without the plus, as the API takes it.
const recipient = (phone: string) => phone.replace(/^\+/, "");

export interface TemplateMessage {
  to: string;
  template: UtilityTemplate;
  locale: Locale;
  // A value for every named parameter in the template's body, each one line.
  parameters: Record<string, string>;
  // The Meta phone number id to send from; Terhal's when left out.
  from?: string | null;
}

// WhatsApp rejects a parameter with a line break, a tab or more than four spaces in a row, and an empty one.
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim() || "-";

// Returns the message's id, for matching delivery updates back to it.
export const sendWhatsAppTemplate = async (message: TemplateMessage): Promise<string | null> => {
  const api = configured();
  if (!api) {
    logger.info(
      { template: message.template.name, to: message.to, parameters: message.parameters },
      "WhatsApp message (not sent: the API isn't configured)",
    );
    return null;
  }
  return post(api.token, message.from ?? api.phoneNumberId, {
    to: recipient(message.to),
    type: "template",
    template: {
      name: message.template.name,
      language: { code: templateLanguages[message.locale] },
      components: [
        {
          type: "body",
          parameters: Object.entries(message.parameters).map(([name, text]) => ({
            type: "text",
            parameter_name: name,
            text: oneLine(text),
          })),
        },
      ],
    },
  });
};

// A verification code, with the approved Authentication template (WHATSAPP_TEMPLATE), always from Terhal's number. Meta
// fixes that template's wording ("<code> is your verification code") in each language it was approved in, and adds a
// button that copies the code.
export const sendWhatsAppCode = async (phone: string, code: string, locale: Locale) => {
  const api = configured();
  if (!api) {
    logger.info(`WhatsApp code to ${phone}: ${code}`);
    return;
  }
  await post(api.token, api.phoneNumberId, {
    to: recipient(phone),
    type: "template",
    template: {
      name: env.WHATSAPP_TEMPLATE,
      language: { code: templateLanguages[locale] },
      components: [
        { type: "body", parameters: [{ type: "text", text: code }] },
        // The copy code button carries the code too.
        { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] },
      ],
    },
  });
};
