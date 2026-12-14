import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

// False on the server and while React hydrates its HTML, true after (and from the start on a page opened in the app).
// For data the browser may already hold at hydration, such as a query another part of the page started first: showing
// it during hydration would differ from the server's HTML.
export const useHydrated = () =>
  useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
