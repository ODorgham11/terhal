import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { IBM_Plex_Sans_Arabic } from "next/font/google";
import { SiteProviders } from "@/components/providers/HostProviders";

// One family for both languages: IBM Plex Sans Arabic draws Arabic and Latin to the same design, so a page that mixes
// them (an English name in an Arabic sentence, a code, an email) keeps one rhythm and one x-height. Self-hosted by
// next/font, so browsers never call Google. Loaded here rather than in the root layout, so the dashboard and the admin
// panel (set in the system font) neither download nor preload it.
const plex = IBM_Plex_Sans_Arabic({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "600", "700"],
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("site");
  return { title: { default: t("title"), template: `%s · ${t("title")}` } };
}

// terhal.co, the customer site (proxy.ts rewrites it here). Each part brings its own frame: (home) the site's, report/
// the driver's.
export default function SiteLayout({ children }: LayoutProps<"/site">) {
  return (
    <>
      {/* globals.css sets the page in var(--font-plex) on :root. React hoists this into <head>. */}
      <style href="font-plex" precedence="default">
        {`:root { --font-plex: ${plex.style.fontFamily}; }`}
      </style>
      <SiteProviders>{children}</SiteProviders>
    </>
  );
}
