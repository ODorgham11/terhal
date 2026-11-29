import { cookies, headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { sectionOf } from "@/lib/hosts";
import { LOCALE_COOKIE, defaultLocaleOf, fixedLocaleOf, isLocale } from "./locales";

// Runs on the server for every request: the locale comes from the cookie the locale switcher writes, not from the URL,
// and without one from the host's default. The admin panel is always English.
export default getRequestConfig(async () => {
  const section = sectionOf((await headers()).get("host"));
  const cookie = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = fixedLocaleOf(section) ?? (isLocale(cookie) ? cookie : defaultLocaleOf(section));
  const messages = (await import(`../messages/${locale}.json`)) as { default: Messages };

  return { locale, messages: messages.default, timeZone: "Africa/Cairo" };
});
