import { Scalar } from "@scalar/hono-api-reference";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { analyticsRoutes } from "../modules/analytics/index";
import { auditRoutes } from "../modules/audit/index";
import { brandRoutes } from "../modules/brands/index";
import { driverRoutes, officeRoutes, vehicleRoutes } from "../modules/fleet/index";
import { adminCustomerRoutes, staffCustomerRoutes } from "../modules/customers/index";
import {
  adminAccountRoutes,
  adminAuthRoutes,
  adminCustomerStatusRoutes,
  adminInvitationRoutes,
  adminManagementRoutes,
  adminStaffRoutes,
  customerAccountRoutes,
  customerAuthRoutes,
  guestRoutes,
  staffAccountRoutes,
  staffAuthRoutes,
  teamRoutes,
} from "../modules/identity/index";
import {
  adminLocationRoutes,
  siteLocationRoutes,
  staffLocationRoutes,
} from "../modules/location/index";
import { staffNotificationRoutes } from "../modules/notifications/index";
import { pricingRoutes, quoteRoutes, tripClassRoutes } from "../modules/pricing/index";
import {
  driverReportRoutes,
  siteTripRoutes,
  staffReportRoutes,
  staffTripRoutes,
} from "../modules/trips/index";
import { env, origins, type Audience } from "../platform/config/env";
import {
  ADMIN_COOKIE_AUTH,
  CUSTOMER_COOKIE_AUTH,
  GUEST_COOKIE_AUTH,
  STAFF_COOKIE_AUTH,
  guestCookie,
  sessionCookieNames,
} from "../platform/http/authenticate";
import { requireOrigin } from "../platform/http/origin";
import { createRouter } from "../platform/http/router";
import { LOCAL_FILES_PATH, receiveLocalUpload, serveLocalFile } from "../platform/storage/index";
import { notFound, onError } from "./errors";
import { health } from "./health";
import { accessLog, bodyLimit, requestContext, requestId, timeout } from "./middleware";

// Composition root: global middleware and every module's routes are mounted here. Order matters: the request id and its
// context first, so everything after (including errors) can log with it.
export const router = createRouter();

router.use(requestId);
router.use(requestContext);
router.use(accessLog);
router.use(timeout);
router.use(bodyLimit);
// The local storage driver's file links are loaded by the frontends (other origins of the same site) in <img> tags, so
// they're readable across the site. Registered before secureHeaders so it has the last word on the way out.
if (env.STORAGE_DRIVER === "local") {
  router.use(LOCAL_FILES_PATH, async (c, next) => {
    await next();
    c.res.headers.set("Cross-Origin-Resource-Policy", "same-site");
  });
}
router.use(secureHeaders());

// The customer site, the staff dashboard and the admin panel are separate origins, and each may only call its own
// routes. Their cookies are host-only on each frontend, so one host never carries another's session; this also refuses
// a request sent to another audience's routes from the wrong page (dashboard.terhal.co/api/v1/admin/... from the
// dashboard, say). They call their own host's /api, so CORS only matters to callers on another origin.
const audience = (name: Audience) =>
  [cors({ origin: origins[name], credentials: true }), requireOrigin([origins[name]])] as const;

router.use("/v1/admin/*", ...audience("admin"));
router.use("/v1/staff/*", ...audience("staff"));
router.use("/v1/site/*", ...audience("site"));

// The local storage driver's signed links (a bucket serves its own). Outside the versioned routes: it's not part of the
// API's contract, and the link itself is the credential.
// Uploads come from the dashboard's own origin, like a bucket's CORS rules allow them (deploy/r2-cors.json).
if (env.STORAGE_DRIVER === "local") {
  router.use(
    LOCAL_FILES_PATH,
    cors({ origin: origins.staff, allowMethods: ["GET", "PUT"], allowHeaders: ["Content-Type"] }),
  );
  router.get(LOCAL_FILES_PATH, serveLocalFile);
  router.put(LOCAL_FILES_PATH, receiveLocalUpload);
}

// Every module's routes, versioned. Chained, so the type below carries every route for the web app's RPC client.
const v1 = createRouter()
  .route("/", adminAuthRoutes)
  .route("/", adminAccountRoutes)
  .route("/", adminInvitationRoutes)
  .route("/", adminManagementRoutes)
  .route("/", adminStaffRoutes)
  .route("/", adminCustomerRoutes)
  .route("/", adminCustomerStatusRoutes)
  .route("/", auditRoutes)
  .route("/", staffAuthRoutes)
  .route("/", teamRoutes)
  .route("/", staffAccountRoutes)
  .route("/", staffCustomerRoutes)
  .route("/", customerAuthRoutes)
  .route("/", customerAccountRoutes)
  .route("/", guestRoutes)
  .route("/", driverRoutes)
  .route("/", vehicleRoutes)
  .route("/", officeRoutes)
  .route("/", adminLocationRoutes)
  .route("/", staffLocationRoutes)
  .route("/", siteLocationRoutes)
  .route("/", tripClassRoutes)
  .route("/", brandRoutes)
  .route("/", pricingRoutes)
  .route("/", quoteRoutes)
  .route("/", siteTripRoutes)
  .route("/", staffTripRoutes)
  .route("/", driverReportRoutes)
  .route("/", staffReportRoutes)
  .route("/", analyticsRoutes)
  .route("/", staffNotificationRoutes);

export const routes = router.route("/health", health).route("/v1", v1);

// The web app's typed client (hono/client) is built from this.
export type AppType = typeof routes;

// The API's contract, and a browsable page for it. Not served in production: they list every route.
const cookieSchemes = [
  [
    ADMIN_COOKIE_AUTH,
    sessionCookieNames.admin.accessCookie,
    "Set by signing in to the admin panel (httpOnly).",
  ],
  [
    STAFF_COOKIE_AUTH,
    sessionCookieNames.staff.accessCookie,
    "Set by signing in to the dashboard (httpOnly).",
  ],
  [
    CUSTOMER_COOKIE_AUTH,
    sessionCookieNames.customer.accessCookie,
    "Set by a customer signing in (httpOnly).",
  ],
  [GUEST_COOKIE_AUTH, guestCookie.name, "Set by verifying a guest's contact details (httpOnly)."],
] as const;

for (const [scheme, name, description] of cookieSchemes) {
  router.openAPIRegistry.registerComponent("securitySchemes", scheme, {
    type: "apiKey",
    in: "cookie",
    name,
    description,
  });
}

if (env.APP_ENV !== "production") {
  router.doc31("/v1/openapi.json", {
    openapi: "3.1.0",
    info: { title: "Terhal API", version: "1" },
  });
  router.get(
    "/v1/docs",
    Scalar({
      // Relative, so it works behind a frontend host's /api (staging.terhal.co/api/v1/docs) as well as on the API itself.
      url: "openapi.json",
      pageTitle: "Terhal API",
      // Pinned: the default loads whatever version jsDelivr serves as latest, unreviewed. Setting `cdn` makes the page
      // load a classic <script src>, so this must be the standalone build.
      cdn: "https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.74.0/dist/browser/standalone.js",
    }),
  );
}

router.notFound(notFound);
router.onError(onError);
