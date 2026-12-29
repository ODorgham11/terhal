# Infrastructure

> Where Terhal runs and how code reaches it. `docs/architecture.md` covers how
> the code is organised; the README covers the commands.
>
> **Last updated: 2026-11-16**, after the production launch on the
> VPS. This repo is public: no secret, password or key belongs in this
> file.

---

## 0. Current state at a glance

| Piece | Status | Where |
|---|---|---|
| Staging: customer site | **LIVE** (placeholder page) | `https://staging.terhal.co` |
| Staging: staff dashboard | **LIVE** | `https://dashboard.staging.terhal.co` |
| Staging: admin panel | **LIVE** (Staff, Customers, Pricing, Locations, Settings, Audit logs) | `https://admin.staging.terhal.co` |
| Staging: API | **LIVE**, `/health/ready` reports database and cache ok | `https://api.staging.terhal.co`; from the next deploy each staging host's `/api` instead, and `api.staging` is retired |
| Production: customer site | **LIVE** since 2026-11-16 | `https://terhal.co` (`www` redirects to it) |
| Production: staff dashboard | **LIVE** | `https://dashboard.terhal.co` |
| Production: admin panel | **LIVE** | `https://admin.terhal.co` |
| Production: API | **LIVE**, `/health/ready` reports database and cache ok | `https://api.terhal.co`; from the next deploy each host's `/api` instead, and `api` is retired |
| Server | **LIVE** | Hostinger VPS KVM 2 (2 vCPU, 8 GB, 100 GB), Ubuntu 24.04, Germany – Düsseldorf, IPv4 `179.67.200.86`, hostname `srv2164412.hstgr.cloud` |
| Database | **LIVE** | Neon project `terhal` (`floral-art-29776297`), AWS Frankfurt, branches `production` and `staging` |
| Email | **LIVE** | Resend, domain `terhal.co` verified, sender `no-reply@terhal.co` |
| DNS | **LIVE** for staging and production | Namecheap, `terhal.co` |
| CI and deploys | **LIVE** | GitHub Actions in `ODorgham11/terhal` |
| First admin (staging) | **DONE** 2026-11-16, with 2FA | — |
| First admin (production) | **DONE** 2026-11-16, with 2FA | — |

**The server is temporary.** It was bought for one month (expires
2026-12-15, auto-renew on, at a higher price) to finish the client's project.
The plan is to move to a server set up for the client afterwards (Section 7).

**Retired:** the Vercel projects `terhal-frontend` and `terhal-backend`, the
old Neon project used with them, and the old repo layout (`frontend/`,
`backend/`).

---

## 1. Topology

```
                     Browser (customers, staff, admins)
                                  │ HTTPS
                                  ▼
        ┌──────────────────────────────────────────────────┐
        │ Hostinger VPS 179.67.200.86 (Ubuntu 24.04)        │
        │                                                    │
        │  /opt/terhal/edge     Caddy :80/:443, TLS for      │
        │                       every host (Let's Encrypt)   │
        │        │ networks "edge-staging", "edge-main"      │
        │        ▼                                           │
        │  /opt/terhal/staging  server, worker, web,         │
        │                       cache Redis, queue Redis     │
        │  /opt/terhal/main     the same, for production     │
        └───────────────────────┬──────────────────────────┘
                                │ TLS
                                ▼
                 Neon Postgres (Frankfurt)
                 branch staging     ← staging
                 branch production  ← main

   GitHub (ODorgham11/terhal)
     dev ──PR──▶ staging ──PR──▶ main
     push to staging or main → CI → Deploy:
       build images → push to ghcr.io/odorgham11 → SSH to the VPS as
       "deploy" → deploy/deploy.sh (pull, migrate, start, reload Caddy)
       → check /health/ready from outside
```

Only Caddy publishes ports. Nothing reaches the server or web containers
except through it; that is what makes the client IP header trustworthy for
rate limits.

### Why one VPS (decided 2026-11-02)

Terhal started on Render (API, worker, Redis) and Vercel (web), on free
plans. Free web services sleep after 15 minutes, the free Key Value instance
keeps nothing across restarts, and the worker has no free plan, so the parts
Terhal needs most were the ones being put off. Terhal is single-tenant: one
company's traffic.

So everything except the database runs in Docker on one VPS: per environment
(staging, main) a Compose stack with the server, the worker, the web app and
two Redis containers, behind one shared Caddy that terminates TLS for every
host. The database stays on Neon, for backups, point-in-time restore and
branches. GitHub Actions builds the images, pushes them to GHCR and deploys
over SSH once CI passes (`deploy/`, `.github/workflows/deploy.yml`).

What we gave up:

- Operations are ours: OS updates, the firewall, monitoring, restarts.
- One box is a single point of failure for the site, the API and the worker.
- Deploys recreate containers, so there are a few seconds of downtime per
  deploy.

When an hour of downtime starts to cost real money, add a second box behind a
load balancer. The server is stateless (sessions in Postgres, limits and
queues in Redis), so that needs no rewrite.

---

## 2. The pieces

### 2.1 Repo

- `github.com/ODorgham11/terhal` (transferred from `ammarsarhan/terhal` on
  2026-11-15; this is the restructured codebase from 2026-11-02).
- pnpm workspace + Turborepo, Node 24, pnpm 10.6.3.
- `apps/server` (Hono API + BullMQ worker, Prisma), `apps/web` (Next.js:
  site, staff dashboard, admin panel, one host each), `packages/contracts`,
  `deploy/` (Compose, Caddy, scripts), `infra/` (local Postgres and Redis).

### 2.2 VPS

Set up once by `deploy/bootstrap.sh`: Docker, `ufw` (SSH, 80, 443 only),
fail2ban, automatic security updates, 2 GB swap, password login off, and a
`deploy` user that CI logs in as.

- **Access:** `ssh root@179.67.200.86` with a personal key registered in
  Hostinger (Omar's). If that machine is lost, use Hostinger's web console
  or add a new key in hPanel.
- **Deploy key:** exists only as the GitHub secret `VPS_SSH_KEY`; the local
  copy was deleted. To replace it, make a new key, write its public half to
  `/home/deploy/.ssh/authorized_keys`, and update the secret.
- **No Hostinger panel firewall** is configured; `ufw` on the box is the
  firewall. Hostinger's Docker Manager and malware scanner were left off.
- **Backups:** Hostinger's free weekly snapshot only. The database is not on
  the box, so the only state here is the two `app.env` files, the Caddy
  certificates and the queue Redis volume.

Useful commands on the box, from `/opt/terhal/<env>`:
`docker compose ps`, `docker compose logs -f server`, `docker compose restart`.

### 2.3 Neon

- Project `terhal`, region AWS Europe Central 1 (Frankfurt), free plan.
- Branch `staging` → staging. Branch `production` → the `main` environment.
  (The repo's README calls it `main`; Neon named the default branch
  `production`. Only the connection strings matter.)
- Each environment uses two strings: pooled (`DATABASE_URL`, runtime) and
  direct (`DATABASE_URL_UNPOOLED`, migrations).
- Migrations run inside each deploy, before the new containers start.

### 2.4 DNS (Namecheap)

| Type | Host | Value | For |
|---|---|---|---|
| A | `staging`, `dashboard.staging`, `admin.staging`, `api.staging` | `179.67.200.86` | Staging |
| A | `@`, `www`, `dashboard`, `admin`, `api` | `179.67.200.86` | Production |
| TXT | `resend._domainkey` | DKIM key | Resend |
| CNAME | `rsend`, `send` | Resend hosts | Resend |
| TXT | `_dmarc` | `v=DMARC1; p=none;` | Resend |

`www.terhal.co` only redirects to `terhal.co` (`deploy/caddy/main.caddy`).

### 2.5 Resend

Free plan (3,000 emails a month, 100 a day).
API keys `terhal-staging` and `terhal-production` (sending access, domain
`terhal.co`), one per environment, so either can be revoked without
breaking the other. Sends admin invitations and other account emails.

### 2.6 GitHub Actions

- `ci.yml`: lint, typecheck, test, build on `dev`, `staging`, `main`; also
  enforces that PRs into `staging` come from `dev` and into `main` from
  `staging`.
- `deploy.yml`: runs after CI passes on a push to `staging` or `main`.
  **GitHub always runs this workflow file from `main`**, so a change to it
  only takes effect once it reaches `main`. `deploy/deploy.sh`, by contrast,
  is taken from the commit being deployed.
- `sync-dev.yml`: fast-forwards `dev` after each merge into `staging` or
  `main`.
- Environments `staging` and `main` each hold the secrets `VPS_HOST`,
  `VPS_SSH_KEY`, `VPS_KNOWN_HOSTS`.

---

## 3. Secrets: what lives where

| Secret | Where |
|---|---|
| Staging `app.env` (`DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `RESEND_KEY`, `ADMIN_SECRET`, `STAFF_SECRET`, `CUSTOMER_SECRET`, `TOTP_ENCRYPTION_KEY`, `REPORT_LINK_SECRET`, `VERIFICATION_CODE_SECRET`, `WHATSAPP_ACCESS_TOKEN`, the storage keys, the three URLs) | `/opt/terhal/staging/app.env` on the VPS (mode 600, owner `deploy`). One backup, in Omar's password manager |
| Production `app.env` (the same variables, with its own values) | `/opt/terhal/main/app.env` on the VPS (mode 600, owner `deploy`). One backup, in Omar's password manager |
| Deploy SSH key, host, known-hosts | GitHub environment secrets, `staging` and `main` |
| VPS root password | Password manager (password login over SSH is off) |
| Staging admin login + 2FA | Password manager + authenticator app |
| Production admin login + 2FA | Password manager + authenticator app (a separate entry from staging's) |

Rules:
- Production gets its **own** value of every secret, never staging's.
- Never change `TOTP_ENCRYPTION_KEY` once admins exist; it breaks every
  authenticator setup, admins' and staff's. `REPORT_LINK_SECRET` can be changed at any time: it
  only breaks the drivers' live report links, and staff make new ones.
  `VERIFICATION_CODE_SECRET` can too: it only voids codes sent in the last
  10 minutes.
- No secret goes in git, in a `NEXT_PUBLIC_` variable, or in a screenshot.

---

## 4. Everyday flow

```
git checkout dev && git pull
# work, commit
git push
# PR dev → staging, wait for green checks, merge (merge commit)  → staging deploys
# PR staging → main, merge                                        → production deploys
```

Never delete `dev` or `staging` after a merge. To redeploy a commit, re-run
its Deploy run in the Actions tab.

**WhatsApp is on in staging and off in production** (2026-12-22). The web app
hides every WhatsApp feature and mention while `PRELAUNCH` is `true`.
`deploy/deploy.sh` sets it for each environment and writes it to that
environment's `.env`, which it rewrites on every deploy, so a value changed on
the server is lost at the next one. Without a value, `deploy/compose.yml`
falls back to `true`. **Going live with WhatsApp** (once Meta verifies the
business account) means changing `main`'s value to `false` in
`deploy/deploy.sh` and releasing it to `main`.

**Guests' booking codes go by email in both environments** (2026-12-23).
`GUEST_CODES` is `EMAIL` or `WHATSAPP`. `deploy/deploy.sh` sets it once for
both and writes it to `.env` next to `PRELAUNCH`; `deploy/compose.yml` gives
it to the server, the worker and the web app, and falls back to `EMAIL`. The
server refuses to start with any other value. To move guests to WhatsApp once
Meta allows it, turn WhatsApp on first (above): with `PRELAUNCH` still `true`
and `WHATSAPP` here, the site doesn't offer booking without an account.
Guests who already confirmed keep the way they used.

---

## 5. Gotchas learned during setup (2026-11-15/16)

1. **Image names must be lowercase.** The repo owner is `ODorgham11`, and
   Docker rejects capitals. `deploy.yml` now lowercases the registry
   (`${REGISTRY,,}`). Fixed and on `main`.
2. **`deploy.sh` is piped over SSH, so nothing in it may read stdin.**
   `docker compose run --rm migrate` swallowed the rest of the script: the
   deploy went green after 16 seconds with no containers started. Fixed with
   `-T ... < /dev/null`. On `main` since PR #18 (2026-11-16). Re-running an
   older Deploy run uses that commit's `deploy.sh`, so never re-run one from
   before this fix; merge a new `staging → main` PR instead.
3. **A green "Deploy" step is not proof.** Trust the final "Check the API"
   step, or `docker ps` on the box.
4. **Windows clones need LF line endings.** With `core.autocrlf` on,
   `bootstrap.sh` fails with `invalid option namepefail`. Fix on a fresh
   clone: `git config core.autocrlf false && git rm -rq --cached . &&
   git reset --hard`. `.gitattributes` now forces LF, so new clones are fine.
5. **The README's bootstrap command loses the deploy key.**
   `ssh root@<vps> 'bash -s' -- "$(cat key.pub)"` passes only the first word.
   Use `ssh root@<vps> "bash -s -- '$(cat key.pub)'" < deploy/bootstrap.sh`.
   The README now has the working form.
6. **Neon's new-branch dialog defaults to auto-delete after 1 day.** Set it
   to never for long-lived branches.
7. **Let's Encrypt rejects `example.com` addresses** for `ACME_EMAIL`.
8. **The first-admin seed runs from a laptop**, not the server (the image
   has no seed script). It needs dummy `CACHE_URL`/`QUEUE_URL` values and
   prints harmless Redis errors. Re-running it before the invitation is
   accepted revokes the earlier link.
9. **Use Git Bash on Windows**, not PowerShell, for every command in the
   repo's README.
10. **Check a new DNS record against Namecheap's own nameserver.** A typo in
    a host (`dashoard`) made a public resolver cache "non-existent domain"
    for the correct name. `nslookup <host> dns1.registrar-servers.com` skips
    that cache. A saved record takes a minute or two to appear there.
11. **A pasted connection string can carry a trailing space or quote.** Only
    the `postgresql://...` URL goes in `app.env`, with nothing around it.
12. **`gh` needs `gh auth login` once per machine.** Without it, open and
    merge PRs in the browser (merge commit, never delete `staging`).

---

## 6. Production launch (done 2026-11-16)

What was done, in order. Repeat it for a new environment or a new server.

1. Namecheap: A records for `@`, `www`, `dashboard`, `admin`, `api` →
   the server's IP. Each one checked with `nslookup` (gotcha 10).
2. Neon: copied the `production` branch's pooled and direct strings, and
   confirmed their endpoint (`ep-...`) differs from staging's.
3. Wrote `/opt/terhal/main/app.env` from `deploy/app.env.example`:
   `APP_ENV=production`, URLs without `.staging`,
   `RESEND_EMAIL=Terhal <no-reply@terhal.co>`, and a new `ADMIN_SECRET` and
   `TOTP_ENCRYPTION_KEY` generated on the server with
   `openssl rand -base64 32`; `chmod 600`, owner `deploy`.
4. Merged `staging → main` (PR #18). That brought the `deploy.sh` fix
   (gotcha 2) to `main` and ran the first production deploy (Deploy #14).
   Re-running the previous Deploy for `main` would have used the broken
   script. Checked all five hosts and `https://api.terhal.co/health/ready`
   from outside.
5. Seeded the first production admin from a laptop (gotcha 8) and deleted
   the temporary `apps/server/.env` afterwards. Ran the spoofed `X-Real-IP`
   rate-limit test against `api.terhal.co`: 429 from the 11th attempt.

---

## 7. Moving to the client's server

Repeat the VPS setup on the new box (bootstrap, edge Caddy, both `app.env`
files, a new deploy key and updated GitHub secrets), deploy and test it,
then change the DNS A records to the new IP. Delete the old server a day
later. The database does not move. The move is also when the production
readiness plan (Section 9) is meant to land.

---

## 8. Open items

- **Move to one edge network per environment, once, before the next deploy.** Staging and main used to share the `edge`
  network, so a staging container could reach production's server without Caddy. Deploys don't update the edge, so on
  the VPS, as `deploy`:
  1. `docker network create edge-staging && docker network create edge-main`
  2. Join the running Caddy to both, so nothing goes down:
     `docker network connect edge-staging terhal-edge-caddy-1 && docker network connect edge-main terhal-edge-caddy-1`
  3. Deploy staging, then main (the new `compose.yml` puts each on its own network).
  4. Copy `deploy/edge/compose.yml` to `/opt/terhal/edge/compose.yml`, then `cd /opt/terhal/edge && docker compose up -d`
     (Caddy restarts on the two new networks only, for a few seconds).
  5. `docker network rm edge`

- **Add `STAFF_SECRET`, `CUSTOMER_SECRET`, `REPORT_LINK_SECRET` and `VERIFICATION_CODE_SECRET` to both
  `app.env` files** (`/opt/terhal/{staging,main}/app.env`,
  `openssl rand -base64 32` each)
  before the next deploy: the server refuses to start without them.
- **Set up WhatsApp and add its variables to both `app.env` files before the
  next deploy**: the server refuses to start outside development without
  `WHATSAPP_PHONE_NUMBER_ID` and `WHATSAPP_ACCESS_TOKEN`. In the Meta app:
  complete the business profile, add the business phone number (and one per
  brand that should show its own name, set as the brand's WhatsApp sender in
  the dashboard), submit and get approved every template with
  `pnpm --filter @terhal/server whatsapp:templates` (needs
  `WHATSAPP_BUSINESS_ACCOUNT_ID`), create a System User with a permanent token
  (`whatsapp_business_messaging`), add a payment method, and finish business
  verification to send beyond the test limits.
- **Create the Cloudflare R2 buckets and keys, then set them in both
  `app.env` files before the next deploy**: outside local development the
  server refuses to start unless `STORAGE_DRIVER=s3` and every `S3_`
  variable is set (`deploy/app.env.example`). One private bucket per
  environment (e.g. `terhal-staging`, `terhal-production`), each with an R2
  API token limited to Object Read & Write on it; `S3_ENDPOINT` is
  `https://<account id>.r2.cloudflarestorage.com`.
- **Give each R2 bucket its CORS rules** (bucket → Settings → CORS policy,
  paste `deploy/r2-cors.json`, keeping only that environment's dashboard
  origin). Vehicle photos upload from the browser straight to the bucket on a
  presigned link, so without them every upload fails in the browser.
- **Never wipe production.** It holds the client's price list. The wipe
  planned on 2026-12-14 was for the release that brought the folded
  migrations; since 2026-12-22 every schema change is a new migration (see
  `docs/architecture.md`, Migrations), so no later release needs one.
- **Tell the client before two-factor for staff is released.** Everyone with
  `team` or `pricing`, the owner included, has to set up an authenticator app
  at their next sign-in (`docs/decisions.md`).
- **If two-factor for staff is rolled back, end every staff session when it's
  released again.** The version from before it signs anyone in with a password
  alone. For someone who already has an authenticator, such a session would
  keep refreshing afterwards, for up to 30 days, without ever asking for a
  code. Once the new version is running and the old one has stopped, run this
  on that environment's database. It takes up to 2 minutes, because the server
  caches session checks:
  ```sql
  UPDATE "StaffSession" SET "revokedAt" = now() WHERE "revokedAt" IS NULL;
  ```
- **If guest codes by email are rolled back, end the sessions that used
  them first.** The version from before it takes every confirmed guest's
  phone as proven, so someone who confirmed only their email would see the
  trips of whoever's phone they typed. Before the old version starts, run
  this on that environment's database. The server caches session checks for
  up to 2 minutes:
  ```sql
  UPDATE "GuestSession" SET "revokedAt" = now()
  WHERE "verifyBy" = 'EMAIL' AND "revokedAt" IS NULL;
  ```
  Don't let the old version take guest bookings for long either: the trips
  those sessions booked stay in the database, and it would show them to a
  guest who confirms the same phone on WhatsApp.
- Hostinger renewal on 2026-12-15: being renewed (2026-12-14).
- The repo stays public (decided 2026-12-02): no secret, password or key
  goes in it.
- No uptime monitoring or alerting on the VPS yet (planned in Section 9).
- The old Vercel projects and the old Neon project can be deleted.
- Integrations planned and not built:
  Turnstile and Sentry (both planned in Section 9), Google Places, Cashier (WhatsApp delivery and read
  receipts, through webhooks, aren't handled yet). Delayed
  jobs now run on the BullMQ worker with the queue Redis (the earlier
  Upstash QStash plan is dropped). Rate limits are in Redis, not Postgres.

---

## 9. Making it production ready (planned 2026-12-02)

The plan for a **gated staging** and a **public production** before the client
goes live. Nothing here is built yet. The decisions were taken on 2026-12-02
(9.9); the one still open is marked **Open**. Do it as part of the move to the
client's server (Section 7): the Hostinger box expires on 2026-12-15.

**Production first.** Nothing is deployed to staging for now; staging goes up
at the end of the week of 2026-12-02, once its server is paid for, and its host
names are decided then (9.2).

### 9.1 Today and the target

| Piece | Today | Target |
|---|---|---|
| TLS and the edge | Caddy on ports 80 and 443, Let's Encrypt; DNS at Namecheap | Cloudflare DNS and proxy, a Cloudflare Tunnel, no inbound port; Caddy stays inside the box for the `/api` split |
| Staging access | Public, `noindex`; API docs open | Cloudflare Access, the team's emails only |
| Abuse protection | Redis rate limits in the server | Plus a Cloudflare rate-limit rule, Bot Fight Mode and Turnstile on the forms that send codes |
| Client address | `X-Real-IP`, set by Caddy | `CF-Connecting-IP`, trusted only because nothing reaches the box around Cloudflare |
| Errors | Logs on the box only | Sentry (EU), projects `terhal-api` and `terhal-web`, scrubbed, tagged `staging` or `production` |
| Analytics | None | PostHog (EU), cookieless, customer site only; Cloudflare Web Analytics |
| Uptime and alerts | None | UptimeRobot from outside; a watchdog on the box posting to Discord |
| Deploys | CI pushes over SSH with a deploy key | The box pulls; production releases are signed off GitHub; images scanned with Trivy |
| Containers | Default privileges, images by tag | Read-only, no capabilities, memory and CPU limits, base images by digest |
| SSH and firewall | Root over public SSH, `ufw` only | SSH over Tailscale only, root login off, provider firewall plus `ufw` |
| Database | One free Neon project; the owner's direct URL in the server's `app.env` | Staging in its own project; production on a paid plan; a least-privilege runtime role |
| Logs | Docker's JSON files on the box | Shipped off the box |

### 9.2 Host names

Cloudflare's free certificate covers `terhal.co` and one level below it
(`*.terhal.co`). `dashboard.staging.terhal.co` and `admin.staging.terhal.co`
are two levels deep, so proxied through Cloudflare they'd have no certificate.

**Open, decided when staging goes up:** rename the staging hosts (free,
recommended) or keep them with Cloudflare's Advanced Certificate Manager (about
$10 a month). The table shows the rename.

| Environment | Customer site | Staff dashboard | Admin panel |
|---|---|---|---|
| Production | `terhal.co` (`www` redirects) | `dashboard.terhal.co` | `admin.terhal.co` |
| Staging | `staging.terhal.co` | `staging-dashboard.terhal.co` | `staging-admin.terhal.co` |

The rename touches `apps/web/lib/hosts.ts` (it picks the section by the
`admin.` and `dashboard.` prefixes), staging's `DASHBOARD_URL` and
`ADMIN_URL`, staging's R2 CORS origin, `deploy/caddy/staging.caddy`, the
local development hosts if they follow suit, and this file.

### 9.3 Staging: behind Cloudflare Access

- One Access application (Zero Trust, free up to 50 people) over the three
  staging hosts. Policy: allow listed emails, sign in with a one-time PIN
  sent to that email. **Decided:** the team only; the client's staff aren't
  on the list.
- The browser's `/api` calls go to the same host, so Access's cookie covers
  them. The web app's own calls to the server stay on the private network.
- The deploy's outside check of `/api/health/ready` is blocked by Access: give
  CI an Access service token, or move the check onto the box (it moves there
  anyway with pull deploys, 9.6).
- A driver report link on staging only opens for someone on the list.
- Meta's WhatsApp webhooks, once built, need an Access bypass on their exact
  path.
- Keep `X-Robots-Tag: noindex`. The staging API docs become team-only.
- No PostHog and no uptime checks on staging. Sentry reports with the
  `staging` environment.

### 9.4 Production: behind Cloudflare's edge

- Point Namecheap's nameservers at Cloudflare and let Cloudflare hold the DNS.
  Copy the Resend records (DKIM, `send`/`rsend`, DMARC) across first,
  unproxied. The `api` and `api.staging` records are dropped (Section 8).
- The three production hosts are proxied. `www` keeps redirecting.
- A rate-limit rule on the unauthenticated write routes: sign in, sign up,
  code requests and resends, guest booking, password reset. The server's own
  Redis limits stay as the second layer.
- Turnstile on the customer forms that send a WhatsApp or email code: every
  WhatsApp code costs money.
- Bot Fight Mode on, then check that driver links still open from WhatsApp's
  in-app browser and that webhooks (once built) still arrive.

**The client's address.** Through the tunnel Caddy sees `cloudflared`, not the
visitor, so `header_up X-Real-IP {remote_host}` would rate-limit everyone as
one address. Switch to `CLIENT_IP_HEADER=cf-connecting-ip`, make sure the web
app passes that header on when it calls the server, and stop Caddy setting
`X-Real-IP`. Cloudflare refuses a request that sends its own
`CF-Connecting-IP`; check that once on staging with a spoofed value before
production. This is only safe once no port is open on the box.

### 9.5 Errors, analytics and alerts

| What | Watches | Staging | Production |
|---|---|---|---|
| Sentry | Server 500s, crashes, jobs failing their last attempt; page render errors; browser errors | On, `staging` | On, `production` |
| PostHog | Page views and a few named events on the customer site | Off | On |
| Cloudflare Web Analytics | Every visit, at the edge, including ones blockers hide | Off | On for `terhal.co` |
| UptimeRobot | `terhal.co` and the dashboard's sign-in page, by keyword, every 5 minutes | Off (behind Access) | On, alerting to the phone app |
| Watchdog | Disk over 85%, low memory, a container down or restarting, every SSH login, a failed deploy | On | On |

**Sentry.**

- A package, `packages/monitoring`, with Sentry's core client only: no
  automatic instrumentation, tracing or breadcrumbs, and every collection of
  user, headers, cookies, query strings, bodies and local variables switched
  off. A scrubber runs before every send and replaces Egyptian phone numbers,
  emails and long digit runs with `[phone]`, `[email]`, `[number]`.
- **It drops the URL's fragment as well as its query string:** the driver
  report link carries its token after `#` (`terhal.co/report#<token>`).
- Server: report where `http/errors.ts` logs a 500, in the crash handler
  (`platform/lifecycle/shutdown.ts`, flushing before exit) and on worker jobs
  that fail their last attempt. `SENTRY_DSN` is optional in `env.ts`; unset,
  nothing is sent, so development and tests stay quiet.
- Web: `onRequestError` in `apps/web/instrumentation.ts`, tagged with the route
  pattern, never the path; `@sentry/browser` for uncaught errors on all three
  hosts.
- Both images get `GIT_COMMIT` at build, sent as the release.
- In Sentry: an EU organization, **Prevent Storing of IP Addresses** on.

**PostHog.**

- An EU project, **Discard client IP data** on.
- No cookies or storage (`persistence: "memory"`), no person profiles,
  autocapture, recordings, surveys or scripts fetched at runtime, so there is
  nothing to consent to. Events go straight to `eu.i.posthog.com`.
- **Decided:** the customer site only; the staff dashboard and the admin
  panel send nothing.
- Named events: quote shown, booking sent, sign-up finished, contact
  verified.
- The privacy page names Sentry and PostHog and what each receives.

**Alerts.** `deploy/watchdog.sh` on a systemd timer, every minute, posting to a
Discord `#alerts` webhook: a problem when it starts, a reminder every 6 hours,
and when it clears. It never touches Postgres. UptimeRobot calls the public
pages only, never `/health/ready`, which queries Postgres and would keep Neon
awake.

**Where the keys go.**

| Value | Where | Secret? |
|---|---|---|
| `terhal-api` DSN | `SENTRY_DSN` in each environment's server env file | No, but kept on the box |
| `terhal-web` DSN | `SENTRY_DSN` in the web env file (server errors) and the repository variable `SENTRY_WEB_DSN` (browser errors, baked in at build) | No: it ships in the page |
| PostHog project key | The repository variable `POSTHOG_KEY`, baked into production's web image only | No: it ships in the page |
| Discord webhook | `ALERT_WEBHOOK_URL` in the box's deploy config | **Yes**: anyone with it can post to the channel |

**Decided:** Sentry and PostHog live under our accounts, not the client's.
At handoff they're transferred or recreated under the client.

### 9.6 Deploys: the box pulls

With no open port, CI can't SSH in. **Decided:** pull deploys, with signed
production releases. Pushing from CI over Tailscale (Tailscale's GitHub Action
with an ephemeral key) was the alternative: less to build, but GitHub would
still hold a way onto the box.

The shape:

- **CI** builds on `staging` and `main`, scans both images with Trivy (a
  fixable critical vulnerability stops it) and pushes them tagged by commit.
  It holds no secret beyond its own token.
- **Staging** follows a `:staging` tag that CI moves after a green build, so a
  merge into `staging` still deploys by itself.
- **Production** follows `:production`, moved only by a release script run on
  a maintainer's machine. It signs the digests CI scanned with a key that never
  touches GitHub (cosign, a key pair, password-protected, a copy in the
  password manager). Running it is the approval.
- **The box**, every minute: has the tag moved? Verify the signature, pull by
  digest, run migrations in the one-off container, switch, check
  `/health/ready` once and that it's still up 30 seconds later. If not, roll
  back to the previous digests and alert.
- Afterwards the deploy key and `VPS_*` secrets are deleted from GitHub.

The repo is public, so keyless signing in CI would publish nothing new, but
anyone with write access to GitHub could then release to production.

Unchanged: `dev → staging → main` with PRs, CI, `sync-dev`, migrations before
the switch (expand-and-contract), per-environment web images, a few seconds of
downtime per deploy.

### 9.7 The box

**Decided:** one box per environment. Production gets its own, so a staging
bug or compromise can't reach it; staging's comes with the staging deploy.

- Rebuilt from `deploy/`, never repaired by hand: cloud-init for first boot
  and a configure script that writes the env files and generates the secrets
  on the box.
- No inbound port: `cloudflared` (one tunnel per environment) connects out.
  SSH over Tailscale only; `PermitRootLogin no`, keys only, one admin user.
- Two firewalls denying all inbound: the provider's panel and `ufw`.
- Unattended security upgrades with a night-time reboot window, Cairo time.
- Every service read-only with `tmpfs` where needed, `cap_drop: [ALL]`,
  `no-new-privileges`, memory and CPU limits; base images pinned by digest;
  Dependabot on.
- Redis with a password, and an ACL user that can't run `CONFIG`,
  `FLUSHALL`, `FLUSHDB`, `DEBUG` or `KEYS`.
- Env files owned by root, mode 600, fresh values per environment.
- Logs shipped off the box as they're written.

**Database.**

- Staging in its own Neon project: the free allowance is per project.
- Production on a paid plan: the worker's schedules keep it awake once real
  trips flow.
- The server and worker connect with a least-privilege role; only the migrate
  container sees the owner's direct URL (today `DATABASE_URL_UNPOOLED` sits in
  the `app.env` the server reads).
- `sslmode=verify-full` on every URL.

**Keeping it that way.**

| When | What |
|---|---|
| Every deploy | Trivy passes; the box's signature check passes |
| Weekly | Read the alerts and SSH logins; merge Dependabot updates |
| Monthly | Unattended upgrades ran and the box rebooted onto the latest kernel; scan the box from outside (expect no open port) |
| Every 3 months | Rotate the release key, registry token, Redis and database passwords; rebuild a box from `deploy/`; restore a Neon branch to a point in time |
| Someone leaves | Remove their Tailscale device and SSH key that day; rotate every secret they could have seen |

**If the box may be compromised:** stop its tunnel in Cloudflare and remove it
from Tailscale; snapshot the disk, then destroy it; rotate every secret, the
release key and the registry token (rotating the session secrets signs
everyone out, which is intended); rebuild from `deploy/`; restore the
database to before the intrusion if data changed; write down what happened.

### 9.8 The order

Before the client goes live:

1. Choose production's server before 2026-12-15 (staging's follows at the end
   of that week).
2. Move DNS to Cloudflare; rename the staging hosts (9.2).
3. Build the box from `deploy/` with the tunnel, Tailscale and both firewalls;
   switch to `cf-connecting-ip` and run the spoof check.
4. Cloudflare Access on staging.
5. The open items in Section 8: secrets, WhatsApp, R2 and CORS, wiping both
   databases (confirmed right before), seeding the first admin and the
   governorates.
6. Sentry, UptimeRobot and the watchdog.

Soon after:

7. Turnstile and the Cloudflare rate-limit rule.
8. Pull deploys with signed releases and Trivy.
9. Hardened containers and Redis.
10. Neon: staging's own project, a paid plan for production, the runtime role.
11. PostHog and Cloudflare Web Analytics on the customer site.
12. Logs shipped off the box.
13. An incident runbook and one restore drill.
14. Rewrite Sections 0 to 7 of this file for the new setup.

### 9.9 Decisions (2026-12-02)

| Question | Decided |
|---|---|
| Servers | One per environment; production first |
| Staging host names | **Open**: decided when staging goes up at the end of the week |
| Who gets into staging | The team only |
| Deploys | The box pulls; production releases signed off GitHub |
| PostHog | The customer site only |
| Sentry and PostHog accounts | Ours, transferred or recreated at handoff |
| The repo | Stays public |
