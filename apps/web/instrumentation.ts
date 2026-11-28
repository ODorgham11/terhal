// Runs once when the Next server starts.
export async function register() {
  // Locally the API runs on https with an mkcert certificate. Browsers trust it through the system's store (mkcert
  // -install puts its root there), but Node only trusts its own list unless told otherwise, so the server's requests to
  // the API (the /api rewrite, the proxy's refresh, the layouts' session) would fail. Development only.
  if (process.env.NODE_ENV === "development" && process.env.NEXT_RUNTIME === "nodejs") {
    const tls = await import("node:tls");
    tls.setDefaultCACertificates([
      ...tls.getCACertificates("default"),
      ...tls.getCACertificates("system"),
    ]);
  }
}
