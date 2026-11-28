import { NextResponse, type NextRequest } from "next/server";
import { sectionOf, type Section } from "@/lib/hosts";
import { SIGNED_IN_HINT } from "@/lib/session/hint";
import { adminRoutes, staffRoutes, withNext } from "@/lib/session/routes";

// The admin and dashboard hosts' sign-in pages, and the pages there that don't need a session. Everything else on those
// hosts is behind sign-in.
const gated: Partial<Record<Section, { signIn: string; open: string[] }>> = {
  admin: { signIn: adminRoutes.signIn, open: [adminRoutes.signIn, "/invite"] },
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

// One app, three hostnames, each its own origin so a bug on one can't act on another:
// admin.terhal.co is served from app/admin, dashboard.terhal.co from app/staff, and terhal.co (the customer site) from
// app/site. Staging (*.staging.terhal.co) and local development (*.local.terhal.co) follow the same prefixes. Rewriting
// every path means one host's pages can't be reached from another. This is routing only: the backend still enforces who
// can do what.
export function proxy(request: NextRequest) {
  const section = sectionOf(request.headers.get("host"));
  const { pathname, search } = request.nextUrl;

  // Not signed in on this device: straight to sign in, rather than the dashboard's skeleton until the browser finds out.
  // Only a hint (lib/session/hint.ts); the page's guard still checks the real session. Files (a dot in the name) pass.
  const gate = gated[section];
  if (
    gate &&
    !gate.open.includes(pathname) &&
    !pathname.includes(".") &&
    !request.cookies.has(SIGNED_IN_HINT)
  ) {
    return NextResponse.redirect(new URL(withNext(gate.signIn, `${pathname}${search}`), request.url));
  }

  const url = request.nextUrl.clone();
  url.pathname = `/${section}${pathname === "/" ? "" : pathname}`;

  return NextResponse.rewrite(url);
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};
