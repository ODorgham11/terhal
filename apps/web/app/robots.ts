import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { indexable, originOf } from "@/lib/seo";

// /robots.txt on every host (proxy.ts lets it through unrewritten). Only the production customer site lets crawlers in;
// the driver's report links stay out even there.
export default async function robots(): Promise<MetadataRoute.Robots> {
  const host = (await headers()).get("host");
  if (!indexable(host)) return { rules: { userAgent: "*", disallow: "/" } };

  const origin = originOf(host);
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/report", "/api/"] },
    sitemap: `${origin}/sitemap.xml`,
    host: origin,
  };
}
