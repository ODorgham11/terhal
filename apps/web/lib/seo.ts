import { sectionOf } from "./hosts";

// Search engines may index only the customer site in production (terhal.co). The dashboard, the admin panel, staging
// (*.staging.terhal.co) and local development (*.local.terhal.co) are never indexed: robots.txt turns crawlers away and
// every page says noindex. Decided from the request's host, so each environment needs no setting of its own.
export const indexable = (host: string | null | undefined) =>
  !!host &&
  sectionOf(host) === "site" &&
  !/(^|\.)(staging|local)\./.test(host) &&
  !host.startsWith("localhost");

// The host's own origin: every host is served over https, locally too (see the README).
export const originOf = (host: string | null | undefined) => `https://${host ?? "terhal.co"}`;

// The customer site's public pages, for the sitemap. Add a page here when it's added to app/site. The driver's report
// page is private (a link sent to one driver) and never listed.
// Signing in, the account and a customer's trips are left out (and marked noindex on their pages).
export const sitePages: { path: string; priority: number }[] = [
  { path: "/", priority: 1 },
  { path: "/book", priority: 0.8 },
];

// The brand's colours, for the browser's chrome and the home screen.
export const themeColor = "#7a1a2c";
export const backgroundColor = "#fbf8f5";
