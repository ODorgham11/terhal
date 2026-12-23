import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { Fraunces, IBM_Plex_Sans_Arabic } from "next/font/google";
import { SiteProviders } from "@/components/providers/HostProviders";
import { guestCodes } from "@/lib/guest-codes";
import { isPrelaunch } from "@/lib/prelaunch";
import { siteSessions } from "@/lib/session/server";

// One family for both languages: IBM Plex Sans Arabic draws Arabic and Latin to the same design, so a page that mixes
// them (an English name in an Arabic sentence, a code, an email) keeps one rhythm and one x-height. Self-hosted by
// next/font, so browsers never call Google. Loaded here rather than in the root layout, so the dashboard and the admin
// panel (set in the system font) neither download nor preload it.
const plex = IBM_Plex_Sans_Arabic({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "600", "700"],
});

// The headlines' serif (font-display), as in the Figma. Latin only: Arabic headlines fall back to Plex (globals.css).
// Variable, with the SOFT and WONK axes globals.css sets.
const fraunces = Fraunces({
  subsets: ["latin"],
  axes: ["SOFT", "WONK", "opsz"],
  display: "swap",
});

// What a search result or a shared link shows. The share image is app/opengraph-image.png, named here because this
// openGraph replaces the root's, image included.
const shareImage = { url: "/opengraph-image.png", width: 1200, height: 630, alt: "Terhal" };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("site");
  const locale = await getLocale();
  return {
    title: { default: t("title"), template: `%s · ${t("title")}` },
    description: t("description"),
    applicationName: t("title"),
    openGraph: {
      type: "website",
      siteName: t("title"),
      title: t("title"),
      description: t("description"),
      locale: locale === "ar" ? "ar_EG" : "en_US",
      url: "/",
      images: [shareImage],
    },
    twitter: {
      card: "summary_large_image",
      title: t("title"),
      description: t("description"),
      images: [shareImage],
    },
  };
}

// terhal.co, the customer site (proxy.ts rewrites it here). Each part brings its own frame: (home) the site's, report/
// the driver's.
export default async function SiteLayout({ children }: LayoutProps<"/site">) {
  const [prelaunch, codes, sessions] = await Promise.all([
    isPrelaunch(),
    guestCodes(),
    siteSessions(),
  ]);
  return (
    <>
      {/* globals.css sets the page in var(--font-plex) and headlines in var(--font-fraunces). React hoists this into <head>. */}
      <style href="font-plex" precedence="default">
        {`:root { --font-plex: ${plex.style.fontFamily}; --font-fraunces: ${fraunces.style.fontFamily}; }`}
      </style>
      <SiteProviders prelaunch={prelaunch} guestCodes={codes} sessions={sessions}>
        {children}
      </SiteProviders>
    </>
  );
}
