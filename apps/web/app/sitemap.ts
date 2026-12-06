import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { indexable, originOf, sitePages } from "@/lib/seo";

// /sitemap.xml: the customer site's public pages, on the production site only (proxy.ts lets it through unrewritten).
// Each page in both languages would need its own URL; until the site has them, a page is listed once.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const host = (await headers()).get("host");
  if (!indexable(host)) return [];

  const origin = originOf(host);
  return sitePages.map(({ path, priority }) => ({
    url: `${origin}${path === "/" ? "" : path}`,
    changeFrequency: "weekly",
    priority,
  }));
}
