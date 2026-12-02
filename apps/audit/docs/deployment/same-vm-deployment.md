# Product B same-VM deployment preparation

> Superseded by `docs/product-b-deployment-runbook.md`. This file records an earlier
> separate-database option; current production preparation uses the shared Product A
> PostgreSQL server with a dedicated `roas_audit` database and `docker/compose.audit.prod.yml`.

Prepared only. Nothing in this plan has been deployed, migrated, committed, or applied to the VM. No Product A container, image, environment file, or Compose project was changed.

## Verified VM facts

- Ubuntu 24.04.5 on GCP e2-medium: 2 vCPUs and approximately 3.8 GiB RAM.
- Approximately 7.5 GB free disk.
- Product A is already running on port 3000.
- Caddy is installed and active.
- Verified existing Caddy block:

```caddyfile
visibility.roas.in, ai-visibility.roas.in {
    reverse_proxy 127.0.0.1:3000
}
```

## Existing artifact review

| Artifact                                          | Status                                                                                                                                                                                                                       |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docker/Dockerfile.audit`                         | Product B-only `web`, `worker`, and `migrate` targets. Copies only Product B manifests, configs, and `src`; Product A images are not referenced.                                                                             |
| `docker/compose.audit.yml`                        | Independent `roas-audit` project, `roas-audit-net` network, external Product A network for `web` and `worker`, dedicated PostgreSQL, volume, one-shot migration, resource limits, log rotation, and loopback-only port 3002. |
| `apps/audit/src/routes/api/health/index.ts`       | `GET /api/health`; `200` after `select 1`, `503` when the dedicated database is unavailable.                                                                                                                                 |
| `apps/audit/deploy/app.env.example`               | Product B server-only environment names and placeholders. Not copied into images.                                                                                                                                            |
| `apps/audit/deploy/postgres.env.example`          | Dedicated PostgreSQL password placeholder. Not copied into images.                                                                                                                                                           |
| `docker/caddy/ai-audit.roas.in.caddy`             | Prepared Caddyfile preserving the verified Product A hosts, blocking public access to Product A's `/api/v1/external-audits*` paths, and adding the new `ai-audit.roas.in` block.                                             |
| `apps/audit/deploy/roas-tools-overview-card.html` | WordPress card snippet. The live page theme is outside this repository.                                                                                                                                                      |

The former Nginx artifact has been removed; it is unusable on this Caddy VM.

## Selective build dependencies

Product B requires no source from `apps/web`, `apps/worker`, `apps/cli`, `apps/www`, `e2e`, or `packages/*`. It requires these root files:

- `package.json`
- `pnpm-lock.yaml`
- `pnpm-workspace.yaml`

It requires these Product B files:

- `apps/audit/package.json`
- `apps/audit/vite.config.ts`
- `apps/audit/tsconfig.json`
- `apps/audit/drizzle.config.ts`
- `apps/audit/src/**`

It requires these deployment files:

- `docker/Dockerfile.audit`
- `docker/compose.audit.yml`
- `docker/caddy/ai-audit.roas.in.caddy`

Do not transfer `node_modules`, `.env*`, `.git`, `graphify-out`, `.output`, build caches, unrelated applications, packages, or the WordPress card into the build context.

## Minimal deployment archive

Prepared archive:

```text
C:\Users\Santheep\AppData\Local\Temp\opencode\roas-audit-minimal-deployment.tar.gz
```

SHA-256:

```text
cee25e64708e91c9731377b64c25fb9437f1551d51d69cf19d654b2d30d69726
```

Exact contents:

```text
package.json
pnpm-lock.yaml
pnpm-workspace.yaml
turbo.json
docker/Dockerfile.audit
docker/compose.audit.yml
docker/caddy/ai-audit.roas.in.caddy
apps/audit/package.json
apps/audit/vite.config.ts
apps/audit/tsconfig.json
apps/audit/drizzle.config.ts
apps/audit/deploy/**
apps/audit/src/**
```

The archive does not contain secrets, environment files, Product A source, workspace package source, Graphify output, or local build output.

Recreate the archive from the repository root with:

```bash
stage=$(mktemp -d)
mkdir -p "$stage/docker" "$stage/apps/audit"

cp package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json "$stage/"
cp docker/Dockerfile.audit docker/compose.audit.yml "$stage/docker/"
mkdir -p "$stage/docker/caddy"
cp docker/caddy/ai-audit.roas.in.caddy "$stage/docker/caddy/"

cp apps/audit/package.json apps/audit/vite.config.ts \
   apps/audit/tsconfig.json apps/audit/drizzle.config.ts "$stage/apps/audit/"
cp -R apps/audit/deploy "$stage/apps/audit/"
cp -R apps/audit/src "$stage/apps/audit/"

tar -czf roas-audit-minimal-deployment.tar.gz -C "$stage" .
sha256sum roas-audit-minimal-deployment.tar.gz
```

## Option A: build locally and transfer images

Use this when minimizing CPU, RAM, and build-cache pressure on the live VM.

On the local build machine, after extracting the archive:

```bash
cd /path/to/roas-audit-minimal-deployment

docker build --platform linux/amd64 -f docker/Dockerfile.audit --target web -t roas-audit-web:local .
docker build --platform linux/amd64 -f docker/Dockerfile.audit --target worker -t roas-audit-worker:local .
docker build --platform linux/amd64 -f docker/Dockerfile.audit --target migrate -t roas-audit-migrate:local .

docker save -o roas-audit-images.tar \
  roas-audit-web:local \
  roas-audit-worker:local \
  roas-audit-migrate:local
sha256sum roas-audit-images.tar
```

Transfer the archive, image tar, and checksums to the VM:

```bash
scp roas-audit-minimal-deployment.tar.gz <vm>:/tmp/
scp roas-audit-minimal-deployment.tar.gz.sha256 <vm>:/tmp/
scp roas-audit-images.tar <vm>:/tmp/
scp roas-audit-images.tar.sha256 <vm>:/tmp/
```

On the VM:

```bash
sha256sum -c /tmp/roas-audit-minimal-deployment.tar.gz.sha256
sha256sum -c /tmp/roas-audit-images.tar.sha256

sudo mkdir -p /opt/roas-audit-src
sudo tar -xzf /tmp/roas-audit-minimal-deployment.tar.gz -C /opt/roas-audit-src
docker load -i /tmp/roas-audit-images.tar
```

`postgres:18-alpine` is already used by Product A, so no Product B-specific PostgreSQL image transfer is required. Confirm the image exists on the VM before stack start.

## Option B: build on the VM

Use this only during a low-traffic window after measuring Product A headroom.

On the VM:

```bash
cd /opt/roas-audit-src

export AUDIT_ENV_FILE=/etc/roas-audit/app.env
export AUDIT_POSTGRES_ENV_FILE=/etc/roas-audit/postgres.env

docker build -f docker/Dockerfile.audit --target web -t roas-audit-web:local .
docker build -f docker/Dockerfile.audit --target worker -t roas-audit-worker:local .
docker build -f docker/Dockerfile.audit --target migrate -t roas-audit-migrate:local .

docker compose -f docker/compose.audit.yml config
```

This keeps the build context small but still consumes VM CPU, RAM, and disk I/O and creates shared BuildKit cache.

## Capacity options

### Current e2-medium VM

- Configured steady-state caps for Product B: 3.0 CPU and 2.5 GB RAM, excluding Caddy and Product A.
- Migration phase: up to 1.5 CPU and 1.25 GB RAM with PostgreSQL only.
- Expected idle Product B usage: roughly 0.05–0.20 vCPU and 250–600 MB.
- Active report generation or worker execution can approach the caps.
- 7.5 GB free disk can hold one build and final images, but leaves little margin for cache growth, database growth, logs, and Product A needs.
- Verdict: viable only for a low-volume pilot with measured headroom and local image builds; not a safe production target with a service-level expectation.

### Upgraded existing VM

- Recommended size: e2-standard-4, 4 vCPUs, 16 GB RAM, 50 GB persistent disk.
- Keeps both products on one host but gives at least one vCPU of headroom when Product B hits its 3 CPU cap.
- Memory leaves room for Product A, Product B, Caddy, PostgreSQL buffers, page cache, and build bursts.
- No Product A container change is required for the VM resize procedure, but the VM itself must be resized through GCP with its own maintenance plan.
- Verdict: best balance of isolation and cost if both products remain on one VM.

### Separate Product B VM

- Product A remains on the current e2-medium VM; Product B gets its own host, Docker daemon, PostgreSQL, and Caddy route target.
- Strongest failure-domain and resource isolation.
- Smallest sensible Product B size for the current stack is also e2-standard-4, 4 vCPUs, 16 GB RAM, 50 GB disk, because the configured Product B steady-state cap is 3 CPU.
- An e2-standard-2, 2 vCPUs, 8 GB RAM, 50 GB disk can run a low-volume pilot but has the same CPU oversubscription problem as the current VM.
- Verdict: safest option if Product A availability is the primary constraint; highest cost and operational surface.

## Recommendation

Upgrade the existing VM to **e2-standard-4, 4 vCPUs, 16 GB RAM, 50 GB disk** before production launch.

This is the smallest standard configuration with enough CPU headroom for Product B's configured 3 CPU steady-state cap plus Caddy and Product A bursts. Keep the current separate Compose stack, database, network, volume, and env files as prepared. Do not reduce configured limits arbitrarily.

Until that upgrade occurs, use local image builds and treat the current VM as a pilot environment only.

## External environment files

Create outside the repository, with Product B-only values:

```text
/etc/roas-audit/app.env
/etc/roas-audit/postgres.env
```

`app.env` keys:

```text
NODE_ENV
AUDIT_ENV
HOST
PORT
AUDIT_APP_BASE_URL
AUDIT_DATABASE_URL
AUDIT_ACCESS_TOKEN_PEPPER
STRIPE_SECRET_KEY
STRIPE_WEBHOOK_SECRET
AUDIT_STRIPE_CURRENCY
AUDIT_STRIPE_AMOUNT_MINOR_UNITS
AUDIT_STRIPE_FREE_CHECKOUT
AUDIT_STRIPE_WEBHOOK_TOLERANCE_SECONDS
AUDIT_STRIPE_CHECKOUT_TTL_MS
AUDIT_PRODUCT_A_API_URL
AUDIT_PRODUCT_A_SERVICE_TOKEN
AUDIT_PRODUCT_A_REQUEST_TIMEOUT_MS
AUDIT_PRODUCT_A_POLL_INTERVAL_MS
AUDIT_PRODUCT_A_POLL_TIMEOUT_MS
AUDIT_EMAIL_PROVIDER
AUDIT_EMAIL_API_KEY
AUDIT_EMAIL_FROM
AUDIT_OPERATOR_AUTHORIZATION_TOKEN
```

`postgres.env` key:

```text
POSTGRES_PASSWORD
```

`AUDIT_APP_BASE_URL` must be `https://ai-audit.roas.in`. Stripe must use test mode with webhook endpoint `https://ai-audit.roas.in/api/audits/webhook`. Never put values in the repository or in this document.

`AUDIT_PRODUCT_A_API_URL` must use Product A's internal Docker hostname or alias on the shared network; Product A's external audit API must not be published through Caddy. `AUDIT_PRODUCT_A_SERVICE_TOKEN` must match one dedicated entry in Product A's `EXTERNAL_AUDIT_SERVICE_TOKENS` and must never be an `ADMIN_API_KEYS` value. Confirm the Product A network name with `docker network ls` and `docker network inspect` before starting Product B.

## Deployment steps, not executed

Before any production change:

```bash
nproc
free -m
df -h
docker stats --no-stream
docker compose ls
docker network ls
```

### 1. Back up

Back up the live Caddy configuration before adding the route:

```bash
sudo cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.bak.$(date +%Y%m%d%H%M%S)"
```

After Product B's database exists, back it up before migration:

```bash
export AUDIT_ENV_FILE=/etc/roas-audit/app.env
export AUDIT_POSTGRES_ENV_FILE=/etc/roas-audit/postgres.env
cd /opt/roas-audit-src

docker compose -f docker/compose.audit.yml exec -T postgres \
  pg_dump -U audit -d audit -Fc \
  > "/backup/roas-audit-$(date +%Y%m%d%H%M%S).dump"
```

### 2. Apply Caddy configuration

The prepared file preserves the verified Product A block exactly and adds only:

```caddyfile
ai-audit.roas.in {
    reverse_proxy 127.0.0.1:3002
}
```

Validate before replacing the live file:

```bash
sudo install -m 0644 /opt/roas-audit-src/docker/caddy/ai-audit.roas.in.caddy \
  /etc/caddy/Caddyfile.roas-audit.prepared
caddy validate --config /etc/caddy/Caddyfile.roas-audit.prepared
```

If the verified Product A block is the entire live Caddyfile, apply and reload:

```bash
sudo cp /etc/caddy/Caddyfile.roas-audit.prepared /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

If the live Caddyfile contains global options, imports, or other site blocks, do not replace it. Insert only the `ai-audit.roas.in` block, then validate and reload.

### 3. Migrate

```bash
export AUDIT_ENV_FILE=/etc/roas-audit/app.env
export AUDIT_POSTGRES_ENV_FILE=/etc/roas-audit/postgres.env
export PRODUCT_A_DOCKER_NETWORK=<verified-product-a-network>
cd /opt/roas-audit-src

docker compose -f docker/compose.audit.yml config
docker compose -f docker/compose.audit.yml up -d postgres
docker compose -f docker/compose.audit.yml run --rm db-migrate
```

### 4. Start Product B

```bash
docker compose -f docker/compose.audit.yml up -d web worker
docker compose -f docker/compose.audit.yml ps
```

### 5. Health checks

```bash
curl -fsS http://127.0.0.1:3002/api/health
curl -fsS https://ai-audit.roas.in/api/health
docker compose -f docker/compose.audit.yml logs --tail=100 web worker
```

Expected local and public response:

```json
{ "status": "ok" }
```

A `503` means the Product B database connection is unavailable.

## Rollback steps, not executed

Stop Product B application traffic without touching Product A:

```bash
cd /opt/roas-audit-src
docker compose -f docker/compose.audit.yml stop web worker
```

Restore the previous Caddy configuration and reload:

```bash
sudo cp /etc/caddy/Caddyfile.bak.<timestamp> /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

If a database restore is approved, restore the last known good Product B dump:

```bash
docker compose -f docker/compose.audit.yml exec -T postgres \
  pg_restore --clean --if-exists -U audit -d audit \
  < /backup/roas-audit-<timestamp>.dump
```

Restart Product B only after the restore is verified:

```bash
docker compose -f docker/compose.audit.yml start web worker
curl -fsS http://127.0.0.1:3002/api/health
```

Rollback must not remove the `roas-audit` volume unless data deletion is explicitly approved. Product A containers, images, network, environment files, and Caddy site block remain unchanged.

## Remaining production blockers

- Apply the prepared Caddy block after validating the live Caddyfile; this has not been done.
- Confirm DNS for `ai-audit.roas.in` resolves to the VM and ports 80/443 are open.
- Confirm Caddy can obtain or use a certificate for `ai-audit.roas.in`.
- Measure Product A's actual CPU/RAM headroom before launching on the current VM.
- Populate `/etc/roas-audit/app.env` and `/etc/roas-audit/postgres.env` with Product B-only values; no values are present here.
- Confirm Docker Compose on the VM supports `env_file.path/required`, health conditions, and resource limits.
- Register the Stripe test webhook `https://ai-audit.roas.in/api/audits/webhook`.
- Keep Bright Data disabled until an authorized run; no provider calls were made.
- Live Stripe keys remain unsupported without an explicit code change and full retest.
- Migration and worker execution have not been run in production.
- The WordPress Tools Overview theme/page source is outside this repository; the card is only a snippet.
