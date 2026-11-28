import "server-only";

// The API as the web app's own server reaches it: straight to the server container on the VPS (compose.yml sets this),
// and the local API in development. Never the public /api, which is the browser's way in through the edge Caddy.
export const internalEndpoint = (
  process.env.API_INTERNAL_URL ?? "https://api.local.terhal.co:8080"
).replace(/\/+$/, "");

// Carries one person's request on to the API: their cookies for this host, and the address the edge Caddy saw them
// connect from, so the API's rate limits count them and not the web server. No Origin: the API only refuses browser
// requests from the wrong page, and this one is the web server asking on the page's behalf.
export const forwardedHeaders = (from: Headers, cookie = from.get("cookie")) => {
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  const ip = from.get("x-real-ip");
  if (ip) headers.set("x-real-ip", ip);
  return headers;
};
