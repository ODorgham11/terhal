import { createRoute } from "@hono/zod-openapi";
import {
  DriverTrip,
  DriverTripQuery,
  JoinRun,
  ReportLink,
  ReportLinkQuery,
  ReportTokenHeader,
  RunCandidates,
  RunReport,
  RunTripCode,
  SubmitReport,
  SubmitRunReport,
  TripReport,
  TripRun,
} from "@terhal/contracts";
import { body, createRouter, json, problemResponse } from "../../../platform/http/router";
import { ipKey, rateLimit } from "../../../platform/rate-limit/rate-limit";
import {
  driverEnd,
  driverStart,
  driverSubmit,
  driverTrip,
  getReport,
  putReport,
  regenerateReportLink,
} from "../application/report";
import { readReportLink, sendReportLink } from "../application/report-link";
import {
  driverJoin,
  driverLeave,
  driverSubmitRun,
  getRunReport,
  putRunReport,
  staffJoinRun,
  staffLeaveRun,
  staffRunCandidates,
} from "../application/runs";
import {
  IdParam,
  MINUTE,
  invalid,
  notFound,
  staffId,
  staffProblems,
  staffRead,
  staffSecurity,
  staffWrite,
} from "./shared";

// The driver report (docs/domains.md, D): the driver's routes, authenticated by the token in the trip's report link,
// and the dashboard's routes for the link and the report.

const tags = ["Driver report"];

// --- The driver, through the link ---

// No account behind these, so they're limited per IP (X7). The token is 256 bits, so this is about load, not guessing.
const driverRead = [rateLimit({ limit: 60, windowMs: MINUTE, key: ipKey("site:report:read") })];
const driverWrite = [rateLimit({ limit: 20, windowMs: MINUTE, key: ipKey("site:report:write") })];

const driverProblems = {
  401: problemResponse(
    "REPORT_LINK_INVALID (no such link, or it was replaced), or REPORT_LINK_EXPIRED (7 days after pickup).",
  ),
  429: problemResponse("RATE_LIMITED"),
};

const driverGet = createRoute({
  method: "get",
  path: "/site/driver/report",
  tags,
  summary: "Open a trip's report link",
  description:
    "For the driver, with the token from the link's fragment in `Report-Token`. The trip as the driver needs it, when it was started and ended (to prefill the report), and the report once submitted.",
  middleware: driverRead,
  request: { headers: ReportTokenHeader },
  responses: {
    200: { description: "The trip", ...json(DriverTrip) },
    400: invalid,
    ...driverProblems,
  },
});

const driverAction = (path: "start" | "end", summary: string, description: string) =>
  createRoute({
    method: "post",
    path: `/site/driver/report/${path}`,
    tags,
    summary,
    description,
    middleware: driverWrite,
    request: { headers: ReportTokenHeader, query: DriverTripQuery },
    responses: {
      200: { description: "The trip", ...json(DriverTrip) },
      400: invalid,
      ...driverProblems,
      409: problemResponse(
        path === "start"
          ? "TRIP_STATUS_CONFLICT (`tripStatus`), ASSIGNMENT_REQUIRED, or ASSIGNEE_BUSY (`field`)."
          : "TRIP_STATUS_CONFLICT (`tripStatus`).",
      ),
    },
  });

const driverStartRoute = driverAction(
  "start",
  "Start the trip",
  "Confirmed to in progress, by the driver. The event names the driver. With `code`, another trip of the link's run.",
);
const driverEndRoute = driverAction(
  "end",
  "End the trip",
  "In progress to awaiting the report, by the driver. With `code`, another trip of the link's run.",
);

const driverSubmitRoute = createRoute({
  method: "put",
  path: "/site/driver/report",
  tags,
  summary: "Submit the report",
  description: [
    "The whole report, every field required; drafts stay in the browser. Once submitted it's locked for the driver (`REPORT_ALREADY_SUBMITTED`); staff can still correct it until the trip is completed.",
    "A trip still in progress is ended by it. Office fees can't be entered by the driver. Cash collected on an unpaid trip records it as paid in cash to the driver.",
  ].join("\n\n"),
  middleware: driverWrite,
  request: { headers: ReportTokenHeader, ...body(SubmitReport) },
  responses: {
    200: { description: "The trip, with its report", ...json(DriverTrip) },
    400: invalid,
    ...driverProblems,
    409: problemResponse(
      "REPORT_ALREADY_SUBMITTED, TRIP_STATUS_CONFLICT (`tripStatus`), or RUN_REPORT_REQUIRED: the trip is in a run, whose report is sent as one.",
    ),
  },
});

const runProblems = {
  422: problemResponse(
    "RUN_NOT_JOINABLE: the trips can't be done in one outing (another driver or car, an office, more than a day apart, reported already, a full run), or the run's report was sent.",
  ),
};

const driverJoinRoute = createRoute({
  method: "post",
  path: "/site/driver/report/run",
  tags,
  summary: "Add a trip to the run",
  description:
    "Puts another of the driver's trips (by code) in one run with the link's trip, starting the run if there's none: the driver stays near a drop-off and does the next trip before bringing the car back. Same driver and car, picking up within a day, until the run's report is sent.",
  middleware: driverWrite,
  request: { headers: ReportTokenHeader, ...body(RunTripCode) },
  responses: {
    200: { description: "The trip, with its run", ...json(DriverTrip) },
    400: invalid,
    ...driverProblems,
    ...runProblems,
  },
});

const driverLeaveRoute = createRoute({
  method: "post",
  path: "/site/driver/report/run/leave",
  tags,
  summary: "Take a trip out of the run",
  description:
    "A run left with one trip ends. Until the run's report is sent. The trip's own link keeps working for its own report.",
  middleware: driverWrite,
  request: { headers: ReportTokenHeader, ...body(RunTripCode) },
  responses: {
    200: { description: "The trip", ...json(DriverTrip) },
    400: invalid,
    ...driverProblems,
    ...runProblems,
  },
});

const driverSubmitRunRoute = createRoute({
  method: "put",
  path: "/site/driver/report/run",
  tags,
  summary: "Submit the run's report",
  description: [
    "One report for the whole outing: the car taken and brought back, each trip's pickup, drop-off (with the mileage there), cash, stops and own expenses, and the costs shared by the trips (fuel, maintenance, tolls), which are split by each trip's kilometres.",
    "Each trip gets its report generated from it. Trips still in progress are ended by it. Locked for the driver once sent.",
  ].join("\n\n"),
  middleware: driverWrite,
  request: { headers: ReportTokenHeader, ...body(SubmitRunReport) },
  responses: {
    200: { description: "The trip, with its run's report", ...json(DriverTrip) },
    400: invalid,
    ...driverProblems,
    409: problemResponse("REPORT_ALREADY_SUBMITTED, or TRIP_STATUS_CONFLICT (`tripStatus`)."),
    ...runProblems,
  },
});

export const driverReportRoutes = createRouter()
  .openapi(driverGet, async (c) =>
    c.json(await driverTrip(c.req.valid("header")["report-token"]), 200),
  )
  .openapi(driverStartRoute, async (c) =>
    c.json(
      await driverStart(c.req.valid("header")["report-token"], c.req.valid("query").code),
      200,
    ),
  )
  .openapi(driverEndRoute, async (c) =>
    c.json(await driverEnd(c.req.valid("header")["report-token"], c.req.valid("query").code), 200),
  )
  .openapi(driverSubmitRoute, async (c) =>
    c.json(await driverSubmit(c.req.valid("header")["report-token"], c.req.valid("json")), 200),
  )
  .openapi(driverJoinRoute, async (c) => {
    const token = c.req.valid("header")["report-token"];
    await driverJoin(token, c.req.valid("json").code);
    return c.json(await driverTrip(token), 200);
  })
  .openapi(driverLeaveRoute, async (c) => {
    const token = c.req.valid("header")["report-token"];
    await driverLeave(token, c.req.valid("json").code);
    return c.json(await driverTrip(token), 200);
  })
  .openapi(driverSubmitRunRoute, async (c) => {
    const token = c.req.valid("header")["report-token"];
    await driverSubmitRun(token, c.req.valid("json"));
    return c.json(await driverTrip(token), 200);
  });

// --- The dashboard ---

const linkGet = createRoute({
  method: "get",
  path: "/staff/trips/{id}/report-link",
  tags,
  summary: "Get the report link",
  description:
    "The driver's report link, to copy, and a WhatsApp chat with the driver with a message in `locale` prefilled. It's made when the driver is assigned, so this shows the same link every time. Needs `trips`.",
  middleware: staffRead,
  security: staffSecurity,
  request: { params: IdParam, query: ReportLinkQuery },
  responses: {
    200: { description: "The link", ...json(ReportLink) },
    400: invalid,
    ...staffProblems,
    404: notFound,
    409: problemResponse("REPORT_LINK_UNAVAILABLE: the trip has no driver."),
  },
});

const linkRegenerate = createRoute({
  method: "post",
  path: "/staff/trips/{id}/report-link",
  tags,
  summary: "Make a new report link",
  description:
    "Replaces the link: the one sent before stops working. Until the trip is completed or cancelled. Needs `trips`.",
  middleware: staffWrite,
  security: staffSecurity,
  request: { params: IdParam, query: ReportLinkQuery },
  responses: {
    200: { description: "The new link", ...json(ReportLink) },
    400: invalid,
    ...staffProblems,
    404: notFound,
    409: problemResponse(
      "REPORT_LINK_UNAVAILABLE (no driver), or TRIP_STATUS_CONFLICT (`tripStatus`).",
    ),
  },
});

const linkSend = createRoute({
  method: "post",
  path: "/staff/trips/{id}/report-link/whatsapp",
  tags,
  summary: "Send the report link on WhatsApp",
  description:
    "Sends the current link to the driver's phone as the approved WhatsApp template, in `locale`, from the trip's brand's number (Terhal's when the brand has none). Sending again sends the same link again. Needs `trips`.",
  middleware: staffWrite,
  security: staffSecurity,
  request: { params: IdParam, query: ReportLinkQuery },
  responses: {
    204: { description: "Sent" },
    400: invalid,
    ...staffProblems,
    404: notFound,
    409: problemResponse("REPORT_LINK_UNAVAILABLE: the trip has no driver."),
    503: problemResponse("SERVICE_UNAVAILABLE: WhatsApp didn't take the message."),
  },
});

const reportGet = createRoute({
  method: "get",
  path: "/staff/trips/{id}/report",
  tags,
  summary: "Get the report",
  description: "With its stops and expenses. Needs `trips`.",
  middleware: staffRead,
  security: staffSecurity,
  request: { params: IdParam },
  responses: {
    200: { description: "The report", ...json(TripReport) },
    ...staffProblems,
    404: problemResponse("NOT_FOUND: no such trip, or it has no report yet."),
  },
});

const reportPut = createRoute({
  method: "put",
  path: "/staff/trips/{id}/report",
  tags,
  summary: "Fill in or correct the report",
  description:
    "Replaces the whole report, while the trip awaits it (also after reopening). Staff can enter office fees. Needs `trips`.",
  middleware: staffWrite,
  security: staffSecurity,
  request: { params: IdParam, ...body(SubmitReport) },
  responses: {
    200: { description: "The report", ...json(TripReport) },
    400: invalid,
    ...staffProblems,
    404: notFound,
    409: problemResponse(
      "TRIP_STATUS_CONFLICT (`tripStatus`): the trip isn't awaiting its report.",
    ),
  },
});

const candidatesGet = createRoute({
  method: "get",
  path: "/staff/trips/{id}/run-candidates",
  tags,
  summary: "Trips that can join this trip's run",
  description:
    "The same driver's trips with the same car, picking up within a day of this one, not reported yet and in no other run. None once the run's report is sent. Needs `trips`.",
  middleware: staffRead,
  security: staffSecurity,
  request: { params: IdParam },
  responses: {
    200: { description: "The trips", ...json(RunCandidates) },
    ...staffProblems,
    404: notFound,
  },
});

const runJoin = createRoute({
  method: "post",
  path: "/staff/trips/{id}/run",
  tags,
  summary: "Add a trip to this trip's run",
  description:
    "Starts the run when this trip isn't in one. Also once the run is under way, until its report is sent. Needs `trips`.",
  middleware: staffWrite,
  security: staffSecurity,
  request: { params: IdParam, ...body(JoinRun) },
  responses: {
    200: { description: "The run", ...json(TripRun) },
    400: invalid,
    ...staffProblems,
    404: notFound,
    ...runProblems,
  },
});

const runLeave = createRoute({
  method: "delete",
  path: "/staff/trips/{id}/run",
  tags,
  summary: "Take this trip out of its run",
  description:
    "A run left with one trip ends. Until the run's report is sent. Changing a trip's driver, car or office, or cancelling it, takes it out too. Needs `trips`.",
  middleware: staffWrite,
  security: staffSecurity,
  request: { params: IdParam },
  responses: {
    204: { description: "Taken out" },
    ...staffProblems,
    404: notFound,
    ...runProblems,
  },
});

const runReportGet = createRoute({
  method: "get",
  path: "/staff/trips/{id}/run-report",
  tags,
  summary: "Get the run's report",
  description:
    "The report of the run this trip is in, with each trip's generated report. Needs `trips`.",
  middleware: staffRead,
  security: staffSecurity,
  request: { params: IdParam },
  responses: {
    200: { description: "The run's report", ...json(RunReport) },
    ...staffProblems,
    404: problemResponse(
      "NOT_FOUND: no such trip, it isn't in a run, or the run has no report yet.",
    ),
  },
});

const runReportPut = createRoute({
  method: "put",
  path: "/staff/trips/{id}/run-report",
  tags,
  summary: "Fill in or correct the run's report",
  description:
    "Replaces the whole run's report and every trip's generated one, while all the run's trips await it (also after reopening). Needs `trips`.",
  middleware: staffWrite,
  security: staffSecurity,
  request: { params: IdParam, ...body(SubmitRunReport) },
  responses: {
    200: { description: "The run's report", ...json(RunReport) },
    400: invalid,
    ...staffProblems,
    404: problemResponse("NOT_FOUND: no such trip, or it isn't in a run."),
    409: problemResponse(
      "TRIP_STATUS_CONFLICT (`tripStatus`): a trip of the run isn't awaiting its report.",
    ),
  },
});

export const staffReportRoutes = createRouter()
  .openapi(linkGet, async (c) =>
    c.json(await readReportLink(c.req.valid("param").id, c.req.valid("query").locale), 200),
  )
  .openapi(linkSend, async (c) => {
    await sendReportLink(c.req.valid("param").id, c.req.valid("query").locale);
    return c.body(null, 204);
  })
  .openapi(linkRegenerate, async (c) =>
    c.json(
      await regenerateReportLink(c.req.valid("param").id, staffId(c), c.req.valid("query").locale),
      200,
    ),
  )
  .openapi(reportGet, async (c) => c.json(await getReport(c.req.valid("param").id), 200))
  .openapi(reportPut, async (c) =>
    c.json(await putReport(c.req.valid("param").id, staffId(c), c.req.valid("json")), 200),
  )
  .openapi(candidatesGet, async (c) =>
    c.json(await staffRunCandidates(c.req.valid("param").id), 200),
  )
  .openapi(runJoin, async (c) =>
    c.json(
      await staffJoinRun(c.req.valid("param").id, c.req.valid("json").tripId, staffId(c)),
      200,
    ),
  )
  .openapi(runLeave, async (c) => {
    await staffLeaveRun(c.req.valid("param").id, staffId(c));
    return c.body(null, 204);
  })
  .openapi(runReportGet, async (c) => c.json(await getRunReport(c.req.valid("param").id), 200))
  .openapi(runReportPut, async (c) =>
    c.json(await putRunReport(c.req.valid("param").id, staffId(c), c.req.valid("json")), 200),
  );
