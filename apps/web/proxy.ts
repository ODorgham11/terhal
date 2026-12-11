import { NextResponse, type NextRequest } from "next/server";
import { sectionOf, type Section } from "@/lib/hosts";
import { forwardedHeaders, internalEndpoint } from "@/lib/api/server";
import { adminRoutes, siteRoutes, staffRoutes, withNext } from "@/lib/session/routes";

type Gated = "admin" | "staff";
// Each audience's cookies (`${cookie}_access`, `${cookie}_refresh`) and its refresh route, /v1/${api}/auth/refresh.
type Audience = { cookie: string; api: string };
const audiences: Record<Gated | "site", Audience> = {
  admin: { cookie: "admin", api: "admin" },
  staff: { cookie: "staff", api: "staff" },
  site: { cookie: "customer", api: "site" },
};

// The customer site is open to everyone except these pages (and what's under them), which need a customer, or for
// trips a guest who booked.
const siteGated = [siteRoutes.trips, siteRoutes.account];
const siteGuestOk = [siteRoutes.trips];
const under = (pathname: string, paths: string[]) =>
  paths.some((path) => pathname === path || pathname.startsWith(`${path}/`));

// The admin and dashboard hosts: each serves one audience, whose session cookies the API sets on that host. Their sign-in
// pages, and the pages there that don't need a session. Everything else on those hosts is behind sign-in.
const gates: Record<Gated, { signIn: string; open: string[] }> = {
  admin: {
    signIn: adminRoutes.signIn,
    open: [
      adminRoutes.signIn,
      adminRoutes.invite,
      adminRoutes.resetPassword,
      adminRoutes.twoFactorSetup,
    ],
  },
  staff: {
    signIn: staffRoutes.signIn,
    open: [
      staffRoutes.signIn,
      staffRoutes.forgotPassword,
      staffRoutes.resetPassword,
      staffRoutes.invite,
    ],
  },
};

const isGated = (section: Section): section is Gated => section in gates;

const staticFile = /\.(?:ico|png|jpe?g|gif|webp|avif|svg|txt|xml|webmanifest|woff2?)$/i;

// One app, three hostnames, each its own origin so a bug on one can't act on another:
// admin.terhal.co is served from app/admin, dashboard.terhal.co from app/staff, and terhal.co (the customer site) from
// app/site. Staging (*.staging.terhal.co) and local development (*.local.terhal.co) follow the same prefixes. Rewriting
// every path means one host's pages can't be reached from another. Each host's /api goes to the API before this runs
// (the edge Caddy, or next.config.ts in development).
//
// On the admin and dashboard hosts, and the site's own account pages, this also settles the session before the page
// renders, so a signed-in page comes back signed in and anyone else goes straight to sign in, instead of a skeleton while
// the browser asks. It only looks
// at the cookies (and refreshes an expired access token): the layouts and the API still check the session itself.
export async function proxy(request: NextRequest) {
  const section = sectionOf(request.headers.get("host"));
  const { pathname, search } = request.nextUrl;
  const url = request.nextUrl.clone();
  url.pathname = `/${section}${pathname === "/" ? "" : pathname}`;

  // Static files and the pages open to anyone pass. Files by a known extension, not any dot: a page path with a dot in it
  // (dashboard.terhal.co/trips/a.b) must still go through sign in.
  if (staticFile.test(pathname)) return NextResponse.rewrite(url);

  // On the site only the gated pages send anyone away; every other page is open, but still gets a fresh token so it
  // renders signed in. A guest's session (an opaque cookie, no refresh) is enough for their trips.
  let gated: boolean;
  if (section === "site") {
    gated =
      under(pathname, siteGated) &&
      !(under(pathname, siteGuestOk) && request.cookies.has("guest_session"));
  } else if (isGated(section)) {
    if (gates[section].open.includes(pathname)) return NextResponse.rewrite(url);
    gated = true;
  } else {
    return NextResponse.rewrite(url);
  }
  const audience = audiences[section];
  const signIn = section === "site" ? siteRoutes.signIn : gates[section].signIn;

  const toSignIn = (setCookie: string[] = []) => {
    if (!gated) {
      const response = NextResponse.rewrite(url);
      for (const cookie of setCookie) response.headers.append("set-cookie", cookie);
      return response;
    }
    const response = NextResponse.redirect(
      new URL(withNext(signIn, `${pathname}${search}`), request.url),
    );
    for (const cookie of setCookie) response.headers.append("set-cookie", cookie);
    return response;
  };

  const access = request.cookies.get(`${audience.cookie}_access`)?.value;
  if (access && !expiresSoon(access)) return NextResponse.rewrite(url);

  const refreshToken = request.cookies.get(`${audience.cookie}_refresh`)?.value;
  if (!refreshToken) return toSignIn();

  const refreshed = await refresh(audience, refreshToken, request.headers);
  // Refused: the session is over, or this request lost a race to a refresh that already rotated the token. Either way
  // sign in sorts it out, and sends anyone whose browser has the new cookies straight back.
  // The API's answer comes along: it clears the cookies of an account that can't be used any more.
  if (refreshed.status === "refused") return toSignIn(refreshed.setCookie);
  // The API didn't answer: let the page load and say so itself.
  if (refreshed.status === "unreachable") return NextResponse.rewrite(url);

  // The page renders with the new cookies, and the browser gets them with it.
  const headers = new Headers(request.headers);
  const cookies = new Map(request.cookies.getAll().map(({ name, value }) => [name, value]));
  for (const [name, value] of refreshed.cookies) cookies.set(name, value);
  headers.set("cookie", [...cookies].map(([name, value]) => `${name}=${value}`).join("; "));

  const response = NextResponse.rewrite(url, { request: { headers } });
  for (const cookie of refreshed.setCookie) response.headers.append("set-cookie", cookie);
  return response;
}

// Refreshed a little early, so the token doesn't run out between here and the page's own requests. Only read, never
// trusted: the API verifies the signature on every request.
const expiresSoon = (token: string) => {
  try {
    const part = token.split(".")[1] ?? "";
    const payload = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/"))) as {
      exp?: unknown;
    };
    return typeof payload.exp !== "number" || payload.exp * 1000 < Date.now() + 30_000;
  } catch {
    return true;
  }
};

type Refreshed =
  | { status: "refreshed"; cookies: [string, string][]; setCookie: string[] }
  | { status: "refused"; setCookie: string[] }
  | { status: "unreachable" };

// A page often sends several requests at once (the document, prefetches), all with the same expired token. They share
// one refresh, and its answer is kept a few seconds for any that arrive late: the API rotates the refresh token, so a
// second refresh with the old one would be refused. In memory: the web app runs as one process per environment.
const recent = new Map<string, Promise<Refreshed>>();
const REUSE_MS = 10_000;

const refresh = (audience: Audience, token: string, from: Headers) => {
  const known = recent.get(token);
  if (known) return known;

  const pending = send(audience, token, from);
  recent.set(token, pending);
  setTimeout(() => recent.delete(token), REUSE_MS);
  return pending;
};

const send = async (audience: Audience, token: string, from: Headers): Promise<Refreshed> => {
  let response: Response;
  try {
    response = await fetch(`${internalEndpoint}/v1/${audience.api}/auth/refresh`, {
      method: "POST",
      headers: forwardedHeaders(from, `${audience.cookie}_refresh=${token}`),
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    return { status: "unreachable" };
  }

  const setCookie = response.headers.getSetCookie();
  if (response.status === 401 || response.status === 403) return { status: "refused", setCookie };
  if (!response.ok) return { status: "unreachable" };

  const cookies = setCookie.map((cookie): [string, string] => {
    const [pair = ""] = cookie.split(";");
    const at = pair.indexOf("=");
    return [pair.slice(0, at).trim(), pair.slice(at + 1).trim()];
  });
  return { status: "refreshed", cookies, setCookie };
};

// The metadata files at the app's root (app/robots.ts, sitemap.ts, manifest.ts, the icons and the share image) answer
// every host themselves, by its host header, so they aren't rewritten into a host's folder.
export const config = {
  matcher: [
    "/((?!api|_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|manifest.webmanifest|icon.png|apple-icon.png|opengraph-image.png).*)",
  ],
};
