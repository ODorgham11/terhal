import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { sectionOf, type Section } from "@/lib/hosts";
import { backgroundColor, themeColor } from "@/lib/seo";

const names: Record<Section, { name: string; short: string }> = {
  site: { name: "Terhal", short: "Terhal" },
  staff: { name: "Terhal staff dashboard", short: "Dashboard" },
  admin: { name: "Terhal admin panel", short: "Admin" },
};

// /manifest.webmanifest, for adding a host to a phone's home screen: the dashboard is the one staff will use that way.
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const { name, short } = names[sectionOf((await headers()).get("host"))];
  return {
    name,
    short_name: short,
    start_url: "/",
    display: "standalone",
    background_color: backgroundColor,
    theme_color: themeColor,
    icons: [
      { src: "/icon.png", sizes: "512x512", type: "image/png" },
      { src: "/apple-icon.png", sizes: "180x180", type: "image/png" },
    ],
  };
}
