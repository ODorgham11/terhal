// A "signed in on this device" mark per host, so proxy.ts can send someone who isn't straight to sign in instead of
// showing them the dashboard's skeleton while the browser asks the API. The real auth cookies are httpOnly and live on the
// API's host, so the Next server can't see them; this one is ours, host-only, and says nothing secret ("1").
//
// It's only a hint, kept in step by useSession: a session that ended elsewhere still has it until the guard finds out
// (and clears it), and a session without it costs one hop through sign-in, which sends a signed-in user straight back.
export const SIGNED_IN_HINT = "terhal_signed_in";

const THIRTY_DAYS = 60 * 60 * 24 * 30;

export const setSignedInHint = (signedIn: boolean) => {
  const secure = window.location.protocol === "https:" ? "; secure" : "";
  const age = signedIn ? THIRTY_DAYS : 0;
  document.cookie = `${SIGNED_IN_HINT}=1; path=/; max-age=${age}; samesite=lax${secure}`;
};
