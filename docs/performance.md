# Performance

> Where Terhal spends its time and what to change, from a read-only review of `apps/web`, `apps/server` and the Prisma
> schema on 2026-12-02. [Progress](#progress) says what's built since. The counts come from reading the code, not from a
> live environment; anything marked _(est.)_ is an estimate. Step 1 of [the plan](#the-plan) is to measure them.

**The finding:** Terhal is slow in round trips, not in code. A signed-in request pays two database round trips before
its handler runs, and Prisma loads every relation in its own query. Staff pages only ask for their data after the page's
JavaScript has loaded and run. An open dashboard tab polls often enough to keep Neon awake all day. Most fixes are
configuration, indexes and caching, not rewrites.

The server runs in Düsseldorf and Neon in Frankfurt, so every database round trip costs a few milliseconds plus the
pooler's. Fewer round trips is the whole game.

## Round trips per action

| Action                              | Today                             | After the fixes                   |
| ----------------------------------- | --------------------------------- | --------------------------------- |
| Auth on any signed-in request       | 2 (session, then its account)     | 1; 0 with a Redis session cache   |
| Open a trip's details               | ~19 (auth + `getTrip`)            | ~4                                |
| Trip list page                      | ~12 (auth + 9 relations)          | ~2                                |
| Overview poll, every 60 s           | 9 (auth + 7 counts)               | 0, from Redis                     |
| Unread count poll, every 30 s       | 3 (auth + 1 count)                | 0, from Redis                     |
| Book a trip with a return leg       | 40–50 _(est.)_                    | ~20                               |
| Analytics page                      | 15 (13 queries, 12 at once)       | 1; 0 for a past range             |
| One visible dashboard tab, idle     | ~15 queries a minute _(est.)_     | 0                                 |

## Frontend

Already good: no heavy client libraries (the trend chart is hand-drawn SVG; no date, chart or map library), shared
lookup queries (`components/staff/queries.ts`), debounced searches, and a proxy that checks the session locally
(`proxy.ts`), with no API call per navigation; it refreshes about once every 14.5 minutes.

1. **Data is fetched in the browser after the page loads.** Every staff page is a client component that waits for
   `RequireStaff`: the document (which waits for the server session call, with no `loading.tsx`), then the JS downloads
   and runs, then N API calls. Detail pages make a second round on top: trip → report (`TripCards.tsx`), driver →
   summary, ledger and trips, customer → trips (`CustomerDetail.tsx`), though they only need the id from the URL.
   **Fix:** prefetch each page's main query on the server alongside the session (`Promise.all`) and hydrate it; start
   child queries from the URL's id.
2. **Every sidebar click waits on the server.** `app/layout.tsx` reads `headers()`, so every route is dynamic, and
   without a `loading.tsx` Next doesn't prefetch dynamic routes. Nothing changes on screen until the RSC request
   returns. **Fix:** `loading.tsx` under `app/staff/(dashboard)` and the admin panel, for partial prefetch and an
   instant skeleton.
3. **Polling on every page.** The shell polls the unread count every 30 s (`NotificationBell.tsx`) and the overview
   every 60 s (`Sidebar.tsx`), on every page: about 3 requests a minute per visible tab. The overview page adds 5 trip
   lists every 60 s (`Overview.tsx`). With `staleTime` at 30 s (`QueryProvider.tsx`), coming back to a tab refetches
   everything. Hidden tabs already pause. **Fix:** poll the overview only on the overview page, the unread count every
   60–120 s (or push it), and a longer `staleTime` for lists.
4. **The overview page makes 7 requests and throws most away.** Three needs-action lists of 10 are merged and cut to 6
   rows in the browser; today's trips are fetched with limit 100 and cancelled ones filtered out in the browser.
   **Fix:** one `/staff/overview` response with the counts and the rows shown: 7 requests become 2.
5. **Vehicle photos are full-size originals in 40 px thumbnails** (`VehicleThumb.tsx`, a plain `<img>`). Uploads up to
   5 MB aren't resized, so the vehicles list can pull 20 originals. Signed URLs change on every response
   (`fleet/application/shared.ts`), so the browser never reuses a downloaded photo. **Fix:** a thumbnail on confirm
   (or resize before upload), URLs signed on a fixed time window so they repeat, `loading="lazy"`.
6. **Every page carries every message.** `NextIntlClientProvider` without `messages` (`app/layout.tsx`) sends the whole
   file: 94 KB Arabic (60 KB of it the dashboard's) or 73 KB English, on the customer site and the drivers' phone report
   page too. **Fix:** pass each host only the namespaces it uses.
7. **Fonts downloaded for nothing.** IBM Plex Sans Arabic (4 weights, 2 subsets) is preloaded on every host, but the
   dashboard and the admin panel use the system font (`globals.css`). **Fix:** load Plex only in the customer site's
   layout.
8. **Libraries loaded before they're needed.** `motion` in full in the shell, `react-day-picker` with its locales at the
   top of the trips list, `libphonenumber-js` through drawers that start closed. **Fix:** `LazyMotion` with `m`;
   `next/dynamic` for the date picker and the drawers.
9. **Lists fetch more than they show.** Fleet trips fetch 50 to show 8 (`FleetTrips.tsx`); trip classes fetch both tabs
   for their counts; the same classes endpoint is cached under two keys; locations load up to 200 per level.
   **Fix:** filter and limit on the server; one query key per endpoint.

Requests when a staff page first loads (plus 1 server-side session call for the document):

| Page            | Browser requests | Then                       |
| --------------- | ---------------- | -------------------------- |
| Overview        | 7                |                            |
| Trips list      | 4                |                            |
| Trip detail     | 3                | +1 (the report)            |
| Vehicles        | 4                | + up to 20 photo originals |
| Vehicle detail  | 3                | +1                         |
| Drivers         | 4                |                            |
| Driver detail   | 3                | +3                         |
| Customers       | 3                |                            |
| Customer detail | 3                | +1                         |
| Analytics       | 4                |                            |

## Backend

Already good: no I/O in the middleware apart from auth and one Redis rate-limit call, one Prisma client per process,
the pooled URL at runtime and the direct URL only for migrations, CSV exports that stream, and compression at Caddy.

1. **Relations are loaded one query at a time.** Prisma's relation joins aren't on (`prisma/schema/schema.prisma` has no
   `previewFeatures`), so a nested select runs one query per relation: auth is 2 (`platform/http/authenticate.ts`), a
   trip list about 10 (`tripSelect` has 9 relations, `trips/application/shared.ts`), `getTrip` about 17; it also
   re-fetches the return trip `tripSelect` already has. **Fix:** relation joins with `relationLoadStrategy: "join"` on
   the hot paths (check first how Prisma 7.10 exposes them). This alone halves auth.
2. **Every request re-reads its session from Postgres**, and guest routes read it twice (`authenticateGuest`, then
   `visibleTo`). **Fix:** cache the session in Redis with a short TTL, deleted on revoke, sign-out and any password,
   permission or status change, so revocation stays instant (see decisions.md, "Access tokens are checked against their
   session").
3. **Nothing uses the cache Redis**, only the rate limiter. Trip classes on every quote (`pricing/application/quotes.ts`),
   the brand on every booking, the trips-staff list on every trip event (`notifications/application/write.ts`), and a
   site-tree version query per request (`location/application/site-tree.ts`) all go to Postgres. **Fix:** cache lookups
   in Redis, invalidated where they're written; the `markChanged` signals already exist.
4. **Trip writes make 40–50 round trips** _(est.)_ for a booking with a return leg: the class is checked twice
   (`booking.ts`), location chains are resolved again for pricing, outbound and return are resolved one after the other,
   a SELECT runs before inserting a code, and each event does lock → read → update → re-read (`trips/application/events.ts`;
   the same in `fleet/application/vehicles.ts` and `drivers.ts`). **Fix:** pass the resolved chains through, resolve
   the legs in parallel, rely on the unique index for codes, lock and read in one `SELECT … FOR UPDATE`, mark changes
   once per event, write reminders in one statement.
5. **Completed scheduled jobs pile up in the queue Redis.** `upsertJobScheduler` (`worker.ts`) sets no
   `removeOnComplete`, and BullMQ keeps completed jobs by default. The 5-second notification sweep alone is about 17,000
   jobs a day, kept forever in a `noeviction` Redis with AOF on, so it will fill up. **Fix:**
   `opts: { removeOnComplete: true, removeOnFail: { age } }` on every scheduler. This is a bug, not just speed: do it
   first.
6. **The connection pool uses defaults** (`platform/db/prisma.ts`): 10 connections, idle ones closed after 10 s (the
   next request pays a new TLS handshake to Neon's pooler), and no connect timeout, so a cold Neon can hang requests.
   Analytics alone asks for 12 at once. **Fix:** `max` about 20, `idleTimeoutMillis` 1–5 minutes,
   `connectionTimeoutMillis` 10–15 s; then check that Neon still suspends. `/health/ready`'s 2 s timeout can lose to a
   cold start too.
7. **Analytics is recomputed on every view** (`analytics/application/metrics.ts`): 13 queries, 12 in parallel, over raw
   trips; costs run 2 queries where one sum would do. Regenerating the monthly report builds the XLSX on the request
   (`analytics/application/reports.ts`), past its 15 s timeout. **Fix:** cache results by `(from, to, groupBy)`,
   forever for past ranges; fold queries with `FILTER` and `GROUPING SETS`; move report regeneration to the analytics
   queue and answer 202.
8. **Uploads are downloaded again to confirm them** (`fleet/application/vehicle-images.ts`): the whole file, up to 5 MB,
   and sometimes uploaded again. **Fix:** a ranged GET for the first bytes, and CopyObject if it has to move.
9. **Smaller:** `listNotifications` has no `select`; lists use the full `tripSelect` where a slimmer one would do;
   `getCustomer` queries the customer and then its totals; `Promise.all` inside an interactive transaction doesn't run
   in parallel (one connection); the job gate's 60 s `COMMIT_MARGIN` makes the sweep query every 5 s for about a minute
   after each change; the notifications worker runs with concurrency 1, so the sweep waits behind slow sends.

## Database

Already good: cursor pagination (no deep OFFSET), no full-table COUNT per page, short row locks, transaction-scoped
advisory locks that work through the pooler, and indexes that fit trip by code, sessions, customer lookups by email and
phone, the inbox and unread count, the outbox and reminder sweeps, the audit log's default order, and one in-progress
trip per driver or vehicle.

1. **No index serves the pickup-date sort.** Only `Trip(status, pickupDate)` exists, which doesn't help
   `status <> 'CANCELLED'` or no status filter: the today and tomorrow counts and the main trip list
   (`trips/application/queries.ts`), exports, and all analytics queries (whose comment says otherwise). **Fix:**

   ```sql
   CREATE INDEX "Trip_pickupDate_id_idx" ON "Trip" ("pickupDate" DESC, "id" DESC);
   CREATE INDEX "Trip_unassigned_idx" ON "Trip" ("pickupDate")
     WHERE "status" IN ('PENDING', 'CONFIRMED') AND "officeId" IS NULL;
   CREATE INDEX "Trip_price_requested_idx" ON "Trip" ("pickupDate")
     WHERE "status" = 'PENDING' AND "priceState" = 'REQUESTED';
   ```

2. **Filtered lists sort every matching row.** `driverId`, `vehicleId`, `customerId` and `officeId` have single-column
   indexes, but their lists sort by pickup date, so Postgres fetches and sorts them all for each page. **Fix:** replace
   each with `("driverId", "pickupDate" DESC, "id" DESC)` and the same shape for the other three.
3. **Search can never use an index.** `contains` (ILIKE) on trip code, client name and phone, customers
   (`customers/application/views.ts`), locations and pricing; the audit log searches a 10-way OR with joins
   (`audit/application/list-logs.ts`). There's no `pg_trgm`. **Fix:** `CREATE EXTENSION pg_trgm;` with GIN trigram
   indexes (`"Customer" USING gin ("search" gin_trgm_ops)`), a trigger-kept `search` column on Trip like Customer's,
   and a date range or actor required before free-text search in the audit log. Trigrams don't help under 3 characters.
4. **The customer list sorts an unindexed column** (`createdAt desc, id desc`). **Fix:** `("createdAt" DESC, "id" DESC)`
   and `("status", "createdAt" DESC, "id" DESC)`.
5. **Dashboard polling keeps Neon awake.** One visible tab keeps the compute on all business day: the bill on a paid
   plan, the 100 CU-hour cap on the free one. The job gate's hourly fallback (`platform/jobs/gate.ts`) wakes it 24
   times a day on top, about 2 hours of compute a day _(est.)_. **Fix:** serve polled numbers from Redis (backend 2
   and 3); run the gate's fallback every 6 hours.
6. **Tables that grow forever.** Four kinds of session, notifications and deliveries, trip events, and the audit log
   (whose triggers block deletes). Only abandoned sign-ups and stale uploads are ever deleted. The free plan stores
   0.5 GB. **Fix:** a gated nightly prune: sessions ended more than 30 days ago, expired guest sessions with no trips,
   deliveries older than 90 days. The audit log's retention is a decision to take.
7. **Foreign keys without an index.** `AdminSession.adminId` is queried (`identity/application/sessions.ts`):
   `@@index([adminId, revokedAt])`. The rest matter less, since their parents are only ever soft-deleted: `Trip.staffId`,
   `classId`, `pickupId`, `dropoffId`, `TripEvent.staffId`, `DriverTransaction.staffId`, `VehicleImageUpload.staffId`,
   both invitations' `invitorId`, `Pricing.toId` and `classId`.

## The plan

Sizes: S is under half a day, M one to two days, L several days. Index changes are new migrations that only add, so
they're safe to ship on their own (see architecture.md, Migrations).

| Step                         | What                                                                                                         | Size |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------ | ---- |
| 1. Measure                   | Prisma's query log on staging, queries counted per route, a few pages timed on a phone over 4G               | S    |
| 2. Stop the queue filling up | `removeOnComplete` and `removeOnFail` on the schedulers                                                      | S    |
| 3. Configuration             | Relation joins, pool settings, gate fallback to 6 h, `loading.tsx`, messages per host, Plex on the site only | S    |
| 4. One index migration       | Pickup date, the composite list indexes, customer `createdAt`, the partial counts, `AdminSession.adminId`, `pg_trgm` | M    |
| 5. Redis caching             | Sessions, overview and unread counts, lookups, analytics; polling slowed and kept to its page                | M    |
| 6. Server-side prefetch      | Each staff page's main query prefetched with the session and hydrated; child queries from the URL            | M    |
| 7. Lighter payloads          | One overview endpoint, slim list selects, server-side filters, thumbnails, stable photo URLs, lazy libraries | M    |
| 8. The trip write path       | A booking's 40–50 round trips down to about 20                                                               | L    |
| 9. Housekeeping              | Nightly prune, report regeneration on the queue, ranged upload confirm                                       | M    |

## Progress

**Built (2026-12-04, PR #43):** relation joins, the pool settings, `removeOnComplete` on the schedulers, and the trip
list indexes (pickup date, the composite filters, the unassigned and price-request partial indexes).

**Built (2026-12-06, `feature/queries-seo`):**

- **Indexes** (now in each domain's migration): customer `createdAt`, `AdminSession(adminId, revokedAt)`, trip
  history in order, every unindexed foreign key, and `pg_trgm` indexes for searching trips (code, client name and
  phone), customers and locations.
- **A cache** (`platform/cache/cache.ts`): read-through, in the cache Redis, failing open to Postgres. Entries depend on
  tags. The Prisma client forgets a model's tags on any write to it (`platform/cache/tags.ts`), so no write site can be
  missed; raw SQL writes forget by hand. A write in a transaction forgets before it commits, so it forgets again 35 s
  later, longer than any transaction runs.
- **Cached:** session checks (2 min), the classes on offer, booking brands, the trips staff, the location tree's
  version (1 h), the overview's counts and lists and the unread count (1 min), and analytics per range (10 min, also
  forgotten by ledger entries, which move balances by a trigger).
- **Fewer round trips:** a trip's links, report and run load with the trip itself; who a guest is comes from the session check;
  a run's views and report take a few queries, not a few per trip; customer reads select only what they show.
- **The overview** gets its lists from one endpoint (`GET /staff/overview/trips`), picked on the server, soonest first.
  Fleet pages ask for `upcoming` trips. Both fix lists that showed the furthest trips instead of the soonest.
- **The job gate's fallback** runs every 6 hours, not every hour.

**Still open:**

- Frontend 1, 2, 5, 6 (partly), 7, 8: server-side prefetch, thumbnails, lazy libraries.
- Backend 4, the trip write path: a booking still makes about 40 round trips.
- Backend 7: analytics' 13 queries could fold into about 6. It's cached now, so a view rarely runs them.
- Backend 8: confirming an upload still downloads it.
- Backend 9: `listNotifications` returns each notification's whole `data`; the customer site's trips use the staff
  view's full select; `Promise.all` on a transaction client runs one query at a time (`joinRun`, pricing); every queue
  worker runs one job at a time.
- Database 6: the nightly prune.
- Frontend 9: trip classes fetch both tabs for their counts, and the pickers cache the same list under another key.
