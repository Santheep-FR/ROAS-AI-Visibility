# Product B Production Deployment Runbook (GCP VM, 2 vCPU / 3.8 GiB)

## Preconditions
- Product A runs from `/home/team/ROAS-AI-Visibility/compose.yaml` on network `roas-ai-visibility_default`, postgres container `roas-postgres`.
- Product A root `.env` contains `EXTERNAL_AUDIT_SERVICE_TOKENS` including Product B's token, and `EXTERNAL_AUDIT_PROMPT_CONCURRENCY=5`.
- Release source is committed; `TAG=prod-$(git rev-parse --short HEAD)`.
- VM Compose supports `env_file.path` (Docker Compose >= 2.24): `docker compose version`.
- Product B services are `audit-web`, `audit-worker`, `audit-migrate`; they must not reuse Product A aliases `web` or `worker`.

## Database prep (Product A server, separate database)
```bash
docker exec roas-postgres psql -U postgres -c "\du"
docker exec roas-postgres psql -U postgres -c "CREATE ROLE audit_app LOGIN PASSWORD '<generated>';"
docker exec roas-postgres psql -U postgres -c "CREATE DATABASE roas_audit OWNER audit_app;"
```
`AUDIT_DATABASE_URL` must target `roas_audit` and differ from Product A's `DATABASE_URL` (`roas_dev`); the audit migrator refuses identical URLs.

## Backup
```bash
mkdir -p /home/team/backups
cp /home/team/ROAS-AI-Visibility/compose.yaml /home/team/backups/compose.yaml.$(date +%F)
cp /home/team/ROAS-AI-Visibility/.env /home/team/backups/.env.$(date +%F)
docker exec roas-postgres pg_dump -U postgres -Fc roas_dev > /home/team/backups/roas_dev_$(date +%F).dump
```
Back up current image IDs before retagging (use the exact image names in the live `compose.yaml`):
```bash
docker image inspect --format '{{.Id}}' \
  elmohq/elmo-web:0.7.7 elmohq/elmo-worker:0.7.7 elmohq/elmo-db-migrate:0.7.7 \
  > /home/team/backups/product-a-images.txt
```

## Build images outside the VM (linux/amd64, after commit)
```bash
SHA=$(git rev-parse --short HEAD); TAG=prod-$SHA
PRODUCT_A_TAG=0.7.7

docker buildx build --platform linux/amd64 --load --build-arg VITE_APP_URL=https://visibility.roas.in -f docker/Dockerfile --target web    -t elmohq/elmo-web:$TAG .
docker buildx build --platform linux/amd64 --load --build-arg VITE_APP_URL=https://visibility.roas.in -f docker/Dockerfile --target worker -t elmohq/elmo-worker:$TAG .
docker buildx build --platform linux/amd64 --load -f docker/Dockerfile --target migrate -t elmohq/elmo-db-migrate:$TAG .

docker buildx build --platform linux/amd64 --load -f docker/Dockerfile.audit --target web     -t roas-audit-web:$TAG .
docker buildx build --platform linux/amd64 --load -f docker/Dockerfile.audit --target worker  -t roas-audit-worker:$TAG .
docker buildx build --platform linux/amd64 --load -f docker/Dockerfile.audit --target migrate -t roas-audit-migrate:$TAG .

docker save elmohq/elmo-web:$TAG elmohq/elmo-worker:$TAG elmohq/elmo-db-migrate:$TAG \
  roas-audit-web:$TAG roas-audit-worker:$TAG roas-audit-migrate:$TAG \
  | gzip -1 > roas-$TAG.tar.gz
```

## Transfer and load
```bash
scp roas-$TAG.tar.gz team@<vm>:/home/team/ROAS-AI-Visibility/
ssh team@<vm> 'cd /home/team/ROAS-AI-Visibility && gunzip -c roas-$TAG.tar.gz | docker load'
```
Verify `docker image inspect ... --format '{{.Os}}/{{.Architecture}}'` reports `linux/amd64` for all six images. Retag the loaded Product A images to the tags used by `compose.yaml`:
```bash
docker tag elmohq/elmo-web:$TAG elmohq/elmo-web:0.7.7
docker tag elmohq/elmo-worker:$TAG elmohq/elmo-worker:0.7.7
docker tag elmohq/elmo-db-migrate:$TAG elmohq/elmo-db-migrate:0.7.7
```
Product B images keep `$TAG`; Compose selects them with `AUDIT_IMAGE_TAG`.

## Migration order
1. Product A: apply 0037–0039 from the rebuilt migrate image.
```bash
cd /home/team/ROAS-AI-Visibility
docker compose run --rm migrate
```
2. Product B: apply its independent migrations.
```bash
cd /home/team/ROAS-AI-Visibility
TAG=prod-$(git rev-parse --short HEAD)
AUDIT_ENV_FILE=/etc/roas-audit/app.env AUDIT_IMAGE_TAG=$TAG docker compose -f docker/compose.audit.prod.yml run --rm audit-migrate
```

## Deploy
1. Product A web and worker (graceful recreate; database untouched):
```bash
docker compose up -d --no-deps web worker
```
2. Product B:
```bash
cd /home/team/ROAS-AI-Visibility
TAG=prod-$(git rev-parse --short HEAD)
sudo install -m 600 .env.audit.example /etc/roas-audit/app.env   # fill secrets before use
sudo chown root:root /etc/roas-audit/app.env
AUDIT_ENV_FILE=/etc/roas-audit/app.env AUDIT_IMAGE_TAG=$TAG docker compose -f docker/compose.audit.prod.yml up -d
```
This starts `audit-web` (127.0.0.1:3002), `audit-worker`, and the one-shot `audit-migrate` dependency.

## Health checks
```bash
curl -fsS http://127.0.0.1:3000/api/health
curl -fsS http://127.0.0.1:3002/api/health
AUDIT_ENV_FILE=/etc/roas-audit/app.env AUDIT_IMAGE_TAG=prod-$(git rev-parse --short HEAD) docker compose -f docker/compose.audit.prod.yml ps
AUDIT_ENV_FILE=/etc/roas-audit/app.env docker compose -f docker/compose.audit.prod.yml logs --tail=50 audit-worker
docker compose logs --tail=50 worker
```

## Caddy
```caddyfile
ai-audit.roas.in {
    reverse_proxy 127.0.0.1:3002
}
```
Keep the existing `visibility.roas.in` and `ai-visibility.roas.in` blocks unchanged. Product A's `/api/v1/external-audits*` paths must stay blocked publicly; merge the `ai-audit.roas.in, audit.roas.in` block from `docker/caddy/ai-audit.roas.in.caddy` into the existing Caddyfile instead of replacing it. Validate and reload with `caddy validate --config ...` then `systemctl reload caddy`.

## Rollback
```bash
# Product B only
AUDIT_ENV_FILE=/etc/roas-audit/app.env docker compose -f docker/compose.audit.prod.yml down

# Product A images (use IDs from product-a-images.txt)
docker tag <previous-web-id> elmohq/elmo-web:0.7.7
docker tag <previous-worker-id> elmohq/elmo-worker:0.7.7
docker tag <previous-migrate-id> elmohq/elmo-db-migrate:0.7.7
docker compose up -d --no-deps web worker
```
Migration 0037–0039 is additive; restore `roas_dev` from the dump only if migration-related corruption is confirmed. Never restore Product A's dump into `roas_audit`.

## Resource limits (VM 2 vCPU / 3.8 GiB)
- `audit-web`: 0.5 CPU / 512 MB
- `audit-worker`: 0.5 CPU / 768 MB
- `audit-migrate`: 0.5 CPU / 256 MB, one-shot
- Product A unchanged; one concurrent Product B audit.
