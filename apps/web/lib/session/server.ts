import "server-only";
import { cookies, headers } from "next/headers";
import { hc } from "hono/client";
import type { AppType } from "@terhal/server/client";
import type { Admin, Customer, Guest, Staff } from "@terhal/contracts";
import { forwardedHeaders, internalEndpoint } from "@/lib/api/server";

type UserOf = { admin: Admin; staff: Staff };

// Who's signed in, asked by the page's own server with the cookies the browser sent (refreshed by proxy.ts when they'd
// run out), so the layout can render signed in. Null when there's no session, or no answer: the page's guard asks again
// from the browser then, and handles whatever it finds.
export async function serverSession<K extends keyof UserOf>(kind: K): Promise<UserOf[K] | null> {
  const api = hc<AppType>(internalEndpoint, {
    headers: Object.fromEntries(forwardedHeaders(await headers())),
  });

  try {
    const response = await (kind === "admin"
      ? api.v1.admin.auth.session.$get({}, { init: { signal: AbortSignal.timeout(5_000) } })
      : api.v1.staff.auth.session.$get({}, { init: { signal: AbortSignal.timeout(5_000) } }));
    return response.ok ? ((await response.json()) as UserOf[K]) : null;
  } catch {
    return null;
  }
}

// The site's visitor as the page's server finds them, to seed the browser's cache (SiteSessionSeed): signed in, signed out
// (no session cookie, or the API said no), or null when the API couldn't say, and the browser asks itself.
export type SeededSession<User> =
  { status: "signed-in"; user: User } | { status: "signed-out"; reason: "UNAUTHENTICATED" } | null;

const signedOut = { status: "signed-out", reason: "UNAUTHENTICATED" } as const;

async function seed<User>(
  hasCookie: boolean,
  ask: () => Promise<Response>,
): Promise<SeededSession<User>> {
  if (!hasCookie) return signedOut;
  try {
    const response = await ask();
    if (response.ok) return { status: "signed-in", user: (await response.json()) as User };
    // 403 is a guest who hasn't confirmed yet: left to the browser, which knows that state.
    return response.status === 401 ? signedOut : null;
  } catch {
    return null;
  }
}

export type SiteSessions = { customer: SeededSession<Customer>; guest: SeededSession<Guest> };

export async function siteSessions(): Promise<SiteSessions> {
  const [jar, list] = await Promise.all([cookies(), headers()]);
  const api = hc<AppType>(internalEndpoint, {
    headers: Object.fromEntries(forwardedHeaders(list)),
  });
  const init = { init: { signal: AbortSignal.timeout(5_000) } };
  const [customer, guest] = await Promise.all([
    seed<Customer>(jar.has("customer_access") || jar.has("customer_refresh"), () =>
      api.v1.site.auth.session.$get({}, init),
    ),
    seed<Guest>(jar.has("guest_session"), () => api.v1.site.guest.$get({}, init)),
  ]);
  return { customer, guest };
}
