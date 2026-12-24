# Deploying with Coolify

The site runs on the Hostinger VPS under Coolify. There are two apps, made from the same images:

| App        | Coolify environment | Images              | Updated when                                                   |
| ---------- | ------------------- | ------------------- | -------------------------------------------------------------- |
| Demo       | `demo`              | commit SHA          | Every push to `main`, after CI passes                          |
| Production | `production`        | selected commit SHA | Someone runs **Actions → Promote to production** with a commit |

**How a deploy runs:** CI (`.github/workflows/ci.yml`) tests the code, builds four images (`web`,
`worker`, `migrate`, `tools`) and publishes them to GHCR as `ghcr.io/loruz/baltic-auto-shipping-<image>`,
tagged with the commit SHA. It sets the demo app's `IMAGE_TAG` to that SHA through the Coolify API, triggers deployment and waits for completion. Coolify
pulls the images and starts `infra/compose.prod.yml`: `migrate` runs first, and if it fails, `web`
and `worker` don't start. Nothing is built on the server.

Each app has its own Postgres and Redis. Demo data never mixes with real data.

Placeholders below: `<domain>` is the site's domain, `<vps-ip>` is the server's IP address.

---

## 1. One-time setup: the demo app

### 1.1 Publish the images once

Merge the deployment changes to `main`. CI publishes the four images (the deploy step is skipped until
step 1.7). Then make the images readable by the server. The repository is public and the images hold
no secrets (all settings come at runtime), so the simplest way is to make them public:
GitHub → your profile → **Packages** → each `baltic-auto-shipping-*` package → **Package settings**
→ **Change visibility** → Public. Do this for `web`, `worker`, `migrate` and `tools`.

To keep them private instead, log the server's Docker in to GHCR once, over SSH, with a GitHub token
that has `read:packages`:

```sh
echo "$GH_TOKEN" | docker login ghcr.io --username <github-user> --password-stdin
```

### 1.2 Create the project and the databases

In Coolify: **Projects → New** `baltic-auto-shipping`. Rename its default environment to `demo`. In it:

1. **New resource → PostgreSQL**, version 17. Open it, copy the **Postgres URL (internal)**.
   Under **Backups**, add a schedule: daily (`0 3 * * *`), keep 14.
2. **New resource → Redis**, version 7. Copy the **Redis URL (internal)**.
3. **New resource → Service → Mailpit** (demo only: it catches every email, so nothing reaches real
   people). Give its web UI a domain such as `https://mail.<domain>` and set its UI password
   (`MP_UI_AUTH=user:password`). Turn on **Connect to predefined network** for it. Its SMTP address is
   `smtp://<mailpit container name>:1025`. The container name is on the service's page.

Start all three.

### 1.3 Create the app

**New resource → Public repository**:

- Repository: `https://github.com/Loruz/baltic-auto-shipping`, branch `main`
- Build pack: **Docker Compose**
- Docker Compose location: `/infra/compose.prod.yml`

Then, on the app:

- **Advanced → Connect to predefined network**: on. Without it, the app can't reach the databases.
- **Advanced → Auto deploy**: off. CI starts each deploy after the images exist. A deploy started
  by the push itself would pull the previous images.
- **Domains**, on the `web` service: `https://<domain>:3000`. The `:3000` tells Coolify's proxy
  which container port to use. The site itself is served on 443.

### 1.4 Environment variables (demo)

Coolify lists every variable that `compose.prod.yml` names. Fill these in. Leave the rest empty.

| Variable                        | Demo value                                                                 |
| ------------------------------- | -------------------------------------------------------------------------- |
| `IMAGE_TAG`                     | full SHA of a successful main CI run                                       |
| `APP_ENV`                       | `demo`                                                                     |
| `LOT_PROVIDER`                  | `apibara`                                                                  |
| `APIBARA_API_KEY`               | the development apibara key                                                |
| `SYNC_REFRESH_REQUESTS_PER_RUN` | `6` for the 30k-requests-a-month key; `25` on apibara Pro                  |
| `KYC_PROVIDER`                  | `fake`                                                                     |
| `PAYMENT_PROVIDER`              | `fake`                                                                     |
| `VIES_PROVIDER`                 | `vies` (the free EU service; `fake` if it's down)                          |
| `BIDDING_PROVIDER`              | `fake`                                                                     |
| `EMAIL_TRANSPORT`               | `smtp`                                                                     |
| `SMTP_URL`                      | the Mailpit SMTP address from 1.2                                          |
| `EMAIL_FROM`                    | `Baltic Auto Shipping <no-reply@<domain>>`                                 |
| `DATABASE_URL`                  | the Postgres internal URL from 1.2                                         |
| `REDIS_URL`                     | the Redis internal URL from 1.2                                            |
| `BETTER_AUTH_SECRET`            | a new value from `openssl rand -base64 32`; never reuse the production one |
| `BETTER_AUTH_URL`               | `https://<domain>`                                                         |
| `SITE_BASIC_AUTH`               | `user:password` for the browser password on the whole demo                 |

With `LOT_PROVIDER=apibara` the catalogue fills gradually: the worker refreshes the soonest sales
first, within the request budget above. `LOT_PROVIDER=fixtures` works only on a developer machine:
the recorded responses are in `docs/`, which the images leave out, so the sync jobs fail with
"No docs/phase-0/trial-results".

### 1.5 DNS (Cloudflare)

Add an **A record** for `<domain>` (and `mail.<domain>`) pointing to `<vps-ip>`. Set the proxy status
to **DNS only** (grey cloud) for the first deploy, so Coolify can get its Let's Encrypt certificate.
After the site works over HTTPS you can turn the orange cloud on. If you do, set Cloudflare's
**SSL/TLS mode to Full (strict)**. Any other mode causes redirect loops or an unchecked connection.

### 1.6 Deploy once from Coolify

Press **Deploy** in Coolify. Check that `migrate` exits with `migrations applied` and `web` turns
healthy. Then open `https://<domain>`. The browser asks for the `SITE_BASIC_AUTH` password.

### 1.7 Connect CI to Coolify

Configure an HTTPS domain for the Coolify dashboard first. The workflow refuses HTTP to protect its bearer token. Enable API access and ensure any API IP allowlist permits your Actions runner.

1. Coolify → **Keys & Tokens → API tokens** → new application-scoped token with **Read, Write and Deploy** permissions. Copy it.
2. The app → **Webhooks** → copy the **Deploy webhook URL**.
3. GitHub → repository **Settings → Environments → New environment** `demo` → add the secrets
   `COOLIFY_WEBHOOK` (the URL) and `COOLIFY_TOKEN` (the token).

From now on, every push to `main` deploys the demo after CI passes.

### 1.8 Staff login and demo data

In Coolify, open the app → **Terminal** → the `tools` container:

```sh
# A staff login with a one-time password. Sign in at /admin/sign-in and set up 2FA.
pnpm --filter @bas/web auth:create-staff --email you@example.com --role admin --name "Your Name"

# Optional: demo customers, staff and deposits (all on @demo.invalid). Safe to run again: it
# removes the previous demo data first. Refuses APP_ENV=production.
pnpm db:seed:demo
```

To read emails (sign-up, deposits, won cars), open Mailpit at `https://mail.<domain>`.

---

## 2. Everyday work

- **Deploy the demo:** merge to `main`. Watch it in GitHub Actions (job `deploy-demo`) and in
  Coolify's **Deployments** tab.
- **Run a job now** (for example after changing the apibara key): redeploy, or restart `worker`.
- **Roll back the demo:** in Coolify set `IMAGE_TAG` to an earlier commit SHA and press
  **Deploy**. The next successful main deployment sets `IMAGE_TAG` to its own SHA automatically.
- **Logs:** Coolify → the app → **Logs**, per service.

---

## 3. Production (later, when the real services are connected)

1. In the same Coolify project, add an environment `production`. Create its own PostgreSQL 17 (with
   backups) and Redis 7, the same way as in 1.2. Don't add Mailpit.
2. Create the app as in 1.3, with the production domain.
3. Environment variables: `IMAGE_TAG=<full successful main commit SHA>`, `APP_ENV=production`, the real providers
   (`apibara`, `ondato`, `stripe`, `vies`, `bidmanager`, `resend`) and their keys, a new
   `BETTER_AUTH_SECRET`, and no `SITE_BASIC_AUTH`. The app refuses to start if a fake provider or
   SMTP is still selected.
4. GitHub: environment `production` with its own `COOLIFY_WEBHOOK` and `COOLIFY_TOKEN`. Add
   **required reviewers** if a release should need a second person.
5. Release: **Actions → Promote to production → Run workflow** with the full SHA of a commit on
   `main` whose CI succeeded. It verifies all four images, pins `IMAGE_TAG`, and waits for deployment. Testing on demo first is recommended; the workflow does not require the demo to exist.
   **Roll back** by promoting the previous SHA. Migrations only go forward once production is live
   (plan §9), so a rollback is safe only across releases without destructive migrations.

**Backups:** Coolify's backups are on the same server. If the server is lost, its backups are lost
too. Before real deposits, add an S3-compatible storage (for example Cloudflare R2) under Coolify
**Storages** and turn on **Save to S3** in the production database's backup schedule.

## 4. Retiring the demo

Disable or remove the `deploy-demo` job in CI, then remove the demo resources in Coolify after saving any data you want to keep. Remove the GitHub demo environment secrets. Production promotion depends on successful main CI and the published images, so it continues without a demo. Keep production resources and volumes intact.

## Deployment verification

Run `node --test infra/scripts/deploy-coolify.test.mjs` for the deployment API contract tests. Workflows also run these tests. A finished Coolify deployment is not a full business smoke test: verify the HTTPS health endpoint, staff sign-in and worker logs after the first deployment. Never run two manual or automated deploys of the same app at once. A workflow timeout does not cancel the remote deployment; inspect Coolify before retrying.
