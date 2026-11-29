// Submits the app's WhatsApp templates (src/platform/whatsapp/templates.ts) to Meta for approval, in English and Arabic,
// and reports where each one stands. Run with
//   pnpm --filter @terhal/server whatsapp:templates            create the missing ones, then list them all
//   pnpm --filter @terhal/server whatsapp:templates --status   only list them
//   pnpm --filter @terhal/server whatsapp:templates --update   also resubmit any changed here or rejected
// It reads WHATSAPP_BUSINESS_ACCOUNT_ID and WHATSAPP_ACCESS_TOKEN (and WHATSAPP_API_VERSION) from apps/server/.env or
// the environment: the account's id is on the Meta App Dashboard's WhatsApp API Setup page, the test account's too.
// Idempotent: a template is matched by name and language, and only created when missing. Meta limits edits to an
// approved template (about once a day, ten times a month), so --update is opt-in.
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import {
  templateLanguages,
  whatsappTemplates,
  type TemplateDefinition,
} from "../src/platform/whatsapp/templates";

config({ path: fileURLToPath(new URL("../.env", import.meta.url)), quiet: true });

const accountId = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID;
const token = process.env.WHATSAPP_ACCESS_TOKEN;
const version = process.env.WHATSAPP_API_VERSION ?? "v23.0";
if (!accountId || !token) {
  console.error(
    "Set WHATSAPP_BUSINESS_ACCOUNT_ID and WHATSAPP_ACCESS_TOKEN first (apps/server/.env).",
  );
  process.exit(1);
}

const statusOnly = process.argv.includes("--status");
const update = process.argv.includes("--update");

type Language = keyof typeof templateLanguages;

interface Existing {
  id: string;
  name: string;
  language: string;
  status: string;
  category: string;
  rejected_reason?: string;
  components?: { type: string; text?: string }[];
}

const graph = async <T>(path: string, init: { method?: string; body?: unknown } = {}) => {
  const response = await fetch(`https://graph.facebook.com/${version}/${path}`, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    ...(init.body !== undefined && { body: JSON.stringify(init.body) }),
  });
  const body = (await response.json().catch(() => null)) as
    (T & { error?: { message?: string; error_user_msg?: string } }) | null;
  if (!response.ok) {
    throw new Error(
      `${String(response.status)}: ${body?.error?.error_user_msg ?? body?.error?.message ?? "no details"}`,
    );
  }
  return body as T;
};

const existingTemplates = async () => {
  const all: Existing[] = [];
  let path: string | null =
    `${accountId}/message_templates?fields=id,name,language,status,category,rejected_reason,components&limit=100`;
  while (path) {
    const page: { data: Existing[]; paging?: { next?: string } } = await graph(path);
    all.push(...page.data);
    const next = page.paging?.next;
    path = next ? next.replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+\//, "") : null;
  }
  return all;
};

// The template as Meta takes it, in one language.
const components = (template: TemplateDefinition, language: Language) => {
  if (template.category === "AUTHENTICATION") {
    return [
      { type: "BODY", add_security_recommendation: true },
      { type: "FOOTER", code_expiration_minutes: template.codeExpiresInMinutes },
      {
        type: "BUTTONS",
        buttons: [
          {
            type: "OTP",
            otp_type: "COPY_CODE",
            text: language === "ar" ? "نسخ الرمز" : "Copy code",
          },
        ],
      },
    ];
  }
  const examples = template.examples[language];
  return [
    {
      type: "BODY",
      text: template.body[language],
      example: {
        body_text_named_params: Object.entries(examples).map(([name, example]) => ({
          param_name: name,
          example,
        })),
      },
    },
  ];
};

const submission = (template: TemplateDefinition, language: Language) => ({
  name: template.name,
  language: templateLanguages[language],
  category: template.category,
  ...(template.category === "UTILITY" && { parameter_format: "NAMED" }),
  components: components(template, language),
});

const bodyOf = (existing: Existing) =>
  existing.components?.find((part) => part.type === "BODY")?.text;

const main = async () => {
  let existing = await existingTemplates();
  const find = (name: string, language: string) =>
    existing.find((row) => row.name === name && row.language === language);

  if (!statusOnly) {
    for (const template of whatsappTemplates) {
      for (const language of Object.keys(templateLanguages) as Language[]) {
        const code = templateLanguages[language];
        const row = find(template.name, code);
        try {
          if (!row) {
            await graph(`${accountId}/message_templates`, {
              method: "POST",
              body: submission(template, language),
            });
            console.log(`submitted  ${template.name} (${code})`);
          } else if (
            template.category === "UTILITY" &&
            (bodyOf(row) !== template.body[language] || row.status === "REJECTED")
          ) {
            if (update) {
              await graph(row.id, {
                method: "POST",
                // Named parameters have to be declared again, or Meta reads them as malformed.
                body: { parameter_format: "NAMED", components: components(template, language) },
              });
              console.log(`resubmitted ${template.name} (${code})`);
            } else {
              console.log(
                `differs    ${template.name} (${code}): run with --update to resubmit it`,
              );
            }
          }
        } catch (error) {
          console.error(`failed     ${template.name} (${code}): ${(error as Error).message}`);
          process.exitCode = 1;
        }
      }
    }
    existing = await existingTemplates();
  }

  console.log("");
  for (const template of whatsappTemplates) {
    for (const code of Object.values(templateLanguages)) {
      const row = find(template.name, code);
      const status = row ? row.status : "MISSING";
      const reason =
        row?.rejected_reason && row.rejected_reason !== "NONE" ? `: ${row.rejected_reason}` : "";
      console.log(`${status.padEnd(10)} ${template.name} (${code})${reason}`);
    }
  }
};

await main();
