"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Admin, Customer, Guest, Staff } from "@terhal/contracts";
import {
  adminApi,
  call,
  isApiError,
  onSignedOut,
  siteApi,
  staffApi,
  type ApiError,
  type Audience,
  type ClientErrorCode,
} from "@/lib/api";

// Who's signed in, per audience, checked through each audience's session route and cached by TanStack Query. The auth
// cookies are httpOnly, so only the browser's requests and the page's own server carry them: on the admin and dashboard
// hosts the layout asks first and seeds the cache (useSeededSession), and the browser asks only when it didn't get one.

export type SessionKind = Audience | "guest";

export type SessionState<User> =
  | { status: "loading" }
  | { status: "signed-in"; user: User }
  // No session, or one that ended (expired, revoked, the account deactivated). `reason` is the API's code.
  | { status: "signed-out"; reason: ClientErrorCode }
  // A guest who hasn't confirmed the emailed code yet.
  | { status: "unverified" }
  // The API couldn't be reached or failed: not the same as signed out, so offer a retry instead of sending them away.
  | { status: "error"; error: ApiError; retry: () => void };

type Settled<User> = Exclude<SessionState<User>, { status: "loading" } | { status: "error" }>;

export const sessionKey = (kind: SessionKind) => ["session", kind] as const;

const fetchers = {
  admin: () => call(adminApi.auth.session.$get()),
  staff: () => call(staffApi.auth.session.$get()),
  customer: () => call(siteApi.auth.session.$get()),
  guest: () => call(siteApi.guest.$get()),
} satisfies Record<SessionKind, () => Promise<unknown>>;

type UserOf = { admin: Admin; staff: Staff; customer: Customer; guest: Guest };

// A 401 or 403 is an answer ("not signed in", "not active", "not verified"), not a failure.
const settle = async <User>(fetch: () => Promise<User>): Promise<Settled<User>> => {
  try {
    return { status: "signed-in", user: await fetch() };
  } catch (error) {
    if (!isApiError(error) || (error.status !== 401 && error.status !== 403)) throw error;
    if (error.code === "VERIFICATION_REQUIRED") return { status: "unverified" };
    return { status: "signed-out", reason: error.code };
  }
};

function useSession<K extends SessionKind>(kind: K): SessionState<UserOf[K]> {
  const query = useQuery({
    queryKey: sessionKey(kind),
    queryFn: () => settle(fetchers[kind] as () => Promise<UserOf[K]>),
    // A session rarely changes under a page; refetching on focus catches one ended elsewhere.
    staleTime: 5 * 60 * 1000,
  });

  if (query.data) return query.data;
  if (query.isError) {
    return {
      status: "error",
      error: query.error as ApiError,
      retry: () => {
        void query.refetch();
      },
    };
  }
  return { status: "loading" };
}

// Starts the cache off with the user the page's server already found (lib/session/server.ts), so the first render is
// signed in instead of loading. Once, before anything reads it: later renders keep whatever the cache has learned since.
export function useSeededSession<K extends SessionKind>(kind: K, user: UserOf[K] | null) {
  const client = useQueryClient();
  useState(() => {
    if (user && client.getQueryData(sessionKey(kind)) === undefined) {
      client.setQueryData(sessionKey(kind), { status: "signed-in", user } satisfies Settled<
        UserOf[K]
      >);
    }
    return null;
  });
}

// The same for an answer that may be signed out too (the site, where most visitors aren't signed in), so the header
// knows which links to show on its first render. Null leaves the cache to the browser's own request.
export function useSeededAnswer<K extends SessionKind>(kind: K, answer: Settled<UserOf[K]> | null) {
  const client = useQueryClient();
  useState(() => {
    if (answer && client.getQueryData(sessionKey(kind)) === undefined) {
      client.setQueryData(sessionKey(kind), answer);
    }
    return null;
  });
}

export const useAdminSession = () => useSession("admin");
export const useStaffSession = () => useSession("staff");
export const useCustomerSession = () => useSession("customer");
export const useGuest = () => useSession("guest");

// Marks the audience signed out as soon as lib/api's refresh is refused, so every guard on the page reacts at once
// instead of waiting for its next request. Rendered by each host's providers.
export function useSignedOutWatcher(audience: Audience) {
  const client = useQueryClient();

  useEffect(
    () =>
      onSignedOut(audience, () => {
        client.setQueryData(sessionKey(audience), {
          status: "signed-out",
          reason: "INVALID_REFRESH_TOKEN",
        } satisfies Settled<unknown>);
      }),
    [audience, client],
  );
}
