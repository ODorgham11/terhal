import type { Metadata, Viewport } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { headers } from "next/headers";
import { clientMessagesOf } from "@/i18n/client-messages";
import { directionOf } from "@/i18n/locales";
import { sectionOf } from "@/lib/hosts";
import { indexable, originOf, themeColor } from "@/lib/seo";
import "./globals.css";

// Relative URLs in metadata (the share image, canonical links) resolve against the host that was asked. Every page is
// noindex except on the production customer site (lib/seo.ts).
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("common");
  const host = (await headers()).get("host");
  return {
    title: t("appName"),
    metadataBase: new URL(originOf(host)),
    ...(!indexable(host) && { robots: { index: false, follow: false } }),
  };
}

export const viewport: Viewport = { themeColor };

// The locale comes from the NEXT_LOCALE cookie (i18n/request.ts). Arabic sets dir="rtl" on <html>, which flips every
// logical class (ms-, pe-, start-, text-end) and every rtl: variant at once. data-host lets globals.css give a host its
// own font and theme (the staff dashboard and the admin panel: the system font, light only; the customer site loads its
// own in app/site/layout.tsx). The browser gets only the messages its host's client components use.
export default async function RootLayout({ children }: LayoutProps<"/">) {
  const locale = await getLocale();
  const host = sectionOf((await headers()).get("host"));
  const messages = clientMessagesOf(await getMessages(), host);

  return (
    <html lang={locale} dir={directionOf(locale)} data-host={host} className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        <NextIntlClientProvider messages={messages}>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
