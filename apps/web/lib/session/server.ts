import "server-only";
import { headers } from "next/headers";
import { hc } from "hono/client";
import type { AppType } from "@terhal/server/client";
import type { Admin, Staff } from "@terhal/contracts";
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
