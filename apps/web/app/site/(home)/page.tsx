import type { Metadata } from "next";
import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { JsonLd } from "@/components/site/JsonLd";
import { originOf } from "@/lib/seo";

export const metadata: Metadata = { alternates: { canonical: "/" } };

export default async function SiteHome() {
  const t = await getTranslations("site");
  const origin = originOf((await headers()).get("host"));
  return (
    <main className="p-8">
      {/* Who runs the site, for search results. */}
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "Organization",
          name: t("title"),
          url: origin,
          logo: `${origin}/icon.png`,
          description: t("description"),
          areaServed: "EG",
        }}
      />
      {t("title")}
    </main>
  );
}
