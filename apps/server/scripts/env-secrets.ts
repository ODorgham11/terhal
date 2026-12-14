// Fills every empty secret in apps/server/.env with a fresh random one (32 bytes, base64), for local development. Run
// with `pnpm --filter @terhal/server env:secrets` after copying .env.example. Secrets already set are left alone, since
// changing one signs everyone out or breaks what it protects (see the comments in .env.example).
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SECRETS = [
  "ADMIN_SECRET",
  "STAFF_SECRET",
  "CUSTOMER_SECRET",
  "TOTP_ENCRYPTION_KEY",
  "REPORT_LINK_SECRET",
  "VERIFICATION_CODE_SECRET",
  "STORAGE_SIGNING_SECRET",
];

const file = fileURLToPath(new URL("../.env", import.meta.url));
const filled: string[] = [];
const text = readFileSync(file, "utf8").replace(/^([A-Z_]+)=[ \t]*$/gm, (line, key: string) => {
  if (!SECRETS.includes(key)) return line;
  filled.push(key);
  return `${key}=${randomBytes(32).toString("base64")}`;
});
writeFileSync(file, text);
console.log(filled.length > 0 ? `Filled ${filled.join(", ")}.` : "Every secret is already set.");
