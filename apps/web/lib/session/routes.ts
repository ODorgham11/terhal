// Where each host's guards and sign-out send people. Paths are as the browser sees them on that host: proxy.ts rewrites
// admin.terhal.co/sign-in to app/admin/sign-in, so links never include the section (/admin, /staff, /site).
// The pages themselves come later; these are the names they'll live at.
export const adminRoutes = {
  home: "/",
  signIn: "/sign-in",
  // The emailed links: the API builds them as /invite?token=, /reset-password?token= and /two-factor/setup?token=.
  invite: "/invite",
  resetPassword: "/reset-password",
  twoFactorSetup: "/two-factor/setup",
} as const;

export const staffRoutes = {
  home: "/",
  signIn: "/sign-in",
  forgotPassword: "/forgot-password",
  // The emailed links: the API builds them as /reset-password?token= and /invite?token=.
  resetPassword: "/reset-password",
  invite: "/invite",
} as const;

export const siteRoutes = {
  home: "/",
  book: "/book",
  trips: "/trips",
  trip: (id: string) => `/trips/${id}`,
  account: "/account",
  signIn: "/sign-in",
  signUp: "/sign-up",
  forgotPassword: "/forgot-password",
  // The emailed link: the API builds it as /reset-password?token=.
  resetPassword: "/reset-password",
} as const;

// The page to come back to after signing in, carried as ?next=. Only a path on this host: never another origin
// (//evil.example or https://...), so the parameter can't be used to send someone off-site. Checked by resolving it the
// way the browser will, since URL parsing drops tabs and newlines and reads \ as /: "/\t/evil.example" is another host.
const placeholderOrigin = "https://next.invalid";

export const safeNext = (value: string | null | undefined, fallback = "/") => {
  if (!value?.startsWith("/")) return fallback;
  let url: URL;
  try {
    url = new URL(value, placeholderOrigin);
  } catch {
    return fallback;
  }
  return url.origin === placeholderOrigin ? `${url.pathname}${url.search}${url.hash}` : fallback;
};

export const withNext = (path: string, next: string) =>
  next === "/" ? path : `${path}?next=${encodeURIComponent(next)}`;
