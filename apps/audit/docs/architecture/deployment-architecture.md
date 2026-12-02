# Deployment Architecture

The Cloud Run design below remains a proposal. Same-VM Docker artifacts and a Caddy configuration were prepared separately in `apps/audit/docs/deployment/same-vm-deployment.md`; nothing has been deployed.

## Status labels

| Label                          | Meaning                                                           |
| ------------------------------ | ----------------------------------------------------------------- |
| **Verified implementation**    | Present in `apps/audit` source; cited below.                      |
| **Existing Product A pattern** | Source-verified in another app or package; context only.          |
| **Proposed**                   | Phase 3A design recommendation; not implemented and not approved. |
| **Unverified assumption**      | Needs verification before implementation.                         |
| **Decision required**          | Needs explicit approval before Phase 3B.                          |

## Verified baseline

- The audit app builds to a Nitro Node server and currently starts with `node .output/server/index.mjs` (`apps/audit/package.json:7-11`; `apps/audit/vite.config.ts:34-39`).
- Product A deployment modes are `local`, `demo`, `whitelabel`, and `cloud`; billing is enabled only in cloud mode (`packages/deployment/src/deployment.ts:16-65`, `:122-147`).
- Targeted Product A deployment files mention Vercel warm invocations and Vercel Blob, not GCP (`packages/deployment/src/deployment.ts:1-7`; `packages/config/src/env-registry.ts:366-371`).
- No GCP-specific configuration, Cloud Run, Cloud SQL, Workload Identity, or Secret Manager references were found in targeted files.
- Product A pg-boss uses its own PostgreSQL schema (`apps/worker/src/boss.ts:5-14`).

The GCP preference is an **Unverified assumption** from prior discussion, not a verified repository fact.

## Proposed initial topology

```mermaid
flowchart LR
    U[Customer] --> W[Cloud Run: audit web and API]
    S[Stripe] --> W
    W --> DB[(Cloud SQL PostgreSQL: audit database)]
    W --> SM[Secret Manager]
    W --> GCS[(Private GCS bucket)]
    DB --> K[Cloud Run: audit worker]
    K --> SM
    K --> GCS
    K --> P[AI and research providers]
    K --> E[Email provider]
    K --> L[Cloud Logging and Monitoring]
    W --> L
```

## Hosting recommendations

All recommendations in this section are **Proposed**.

| Concern            | Initial recommendation                                                                        | Rationale                                                                          |
| ------------------ | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Web and intake API | Dedicated Cloud Run service for `apps/audit`                                                  | Managed HTTPS, simple scaling, independent from Product A                          |
| Worker             | Dedicated Cloud Run service with one minimum instance initially                               | pg-boss needs a continuously running consumer; avoid Product A worker coupling     |
| Alternative worker | Scheduled Cloud Run Job with bounded batches                                                  | Possible cost saving; requires verification that job runtime model fits pg-boss    |
| PostgreSQL         | Dedicated logical database `roas_audit` on an existing or small Cloud SQL PostgreSQL instance | Cost-conscious isolation; separate instance if blast-radius requirements demand it |
| Queue              | pg-boss schema inside the audit database                                                      | Avoids a new queue service at low volume                                           |
| PDF storage        | Private GCS bucket with uniform bucket-level access                                           | Versioned, durable objects with no public ACL                                      |
| Secrets            | GCP Secret Manager with a dedicated service account                                           | Server-only injection and rotation                                                 |
| Egress             | VPC connector and Cloud NAT with a stable egress IP                                           | Supports SSRF policy enforcement and vendor allowlisting                           |
| Observability      | Cloud Logging, Cloud Monitoring, and an isolated error-reporting project/dataset              | Avoid mixing Product B customer data into Product A views                          |
| Container registry | Artifact Registry                                                                             | Standard GCP image source, but no Docker changes are authorized now                |

## Isolation rules

- Product B must have its own database role, connection string, pg-boss schema, secrets, bucket, and service accounts.
- Product A workloads must not be granted access to Product B resources.
- Product B must not read Product A tables or use Product A's stored provider credentials.
- Environment-specific Stripe accounts or test-mode keys must be separated from production.
- Error reporting must redact contact email, prompts, report tokens, raw provider responses, and webhook payloads.

## Network and security posture

- Web service exposes only public routes needed for intake, status, and Stripe webhook.
- Worker service has no public ingress.
- Cloud SQL uses private IP access where supported.
- Worker egress goes through a controlled NAT path; private, loopback, link-local, and metadata destinations are blocked by policy in addition to application validation (`security-design.md`).
- GCS objects are private; access is mediated by the web service after report-token authorization.
- Secret access is least-privilege and separated between web and worker where practical.

## Environments

Use separate projects or clearly separated resource sets for development, staging, and production:

- Separate database and pg-boss schema.
- Separate GCS bucket.
- Separate Secret Manager secrets and service accounts.
- Stripe test mode outside production.
- No production customer data in development or staging.
- Feature flags or cost-table versions must not leak between environments.
- Product B web and worker both need `AUDIT_DATABASE_URL` and `BRIGHTDATA_API_TOKEN` in their process environments; research also needs `AUDIT_OPENAI_API_KEY`. Local development places them in the gitignored `apps/audit/.env`; the standalone worker loads that file explicitly, and Vite/Nitro loads it for the web app. Production injects them from the secret manager; the repository-root `.env` is not a fallback.
- The worker also needs `AUDIT_EMAIL_API_KEY`, `AUDIT_EMAIL_FROM`, and `AUDIT_APP_BASE_URL` for report delivery. `AUDIT_EMAIL_PROVIDER` defaults to `resend`. Missing configuration fails the email job safely without affecting the PDF download; never prefix these variables with `VITE_`.
- The web process needs `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `AUDIT_STRIPE_CURRENCY`, `AUDIT_STRIPE_AMOUNT_MINOR_UNITS`, and `AUDIT_APP_BASE_URL` for checkout. Test mode is mandatory; `AUDIT_STRIPE_FREE_CHECKOUT=1` is allowed only with a zero amount. `AUDIT_STRIPE_WEBHOOK_TOLERANCE_SECONDS` and `AUDIT_STRIPE_CHECKOUT_TTL_MS` are optional server-only tuning values. All Stripe variables stay out of client bundles and `VITE_` names.
- `AUDIT_BRIGHTDATA_ENABLED` is server-only and defaults to disabled; set it to `1` only for an authorized Bright Data run. It is not a browser or loader input.
- `AUDIT_OPERATOR_AUTHORIZATION_TOKEN` is a server-only operator token for explicit deferred-execution resume; it must contain at least 32 characters and must never be prefixed with `VITE_` or sent to the browser.
- `AUDIT_BRIGHTDATA_LANGUAGE_CODE`, `AUDIT_BRIGHTDATA_POLL_INTERVAL_MS`, `AUDIT_BRIGHTDATA_SNAPSHOT_TIMEOUT_MS`, and `AUDIT_BRIGHTDATA_RESPONSE_BYTES` are optional server-only tuning values with built-in defaults.
- `BRIGHTDATA_API_TOKEN` is server-only. Do not prefix it with `VITE_`, pass it through loaders, or include it in API responses. Duplicate provider credentials such as `AUDIT_BRIGHTDATA_API_TOKEN` are not introduced.

## Backup and recovery

- Enable Cloud SQL automated backups and point-in-time recovery.
- Enable GCS object versioning or retention policy for generated PDFs, balanced against deletion requests.
- Define restore objectives for database, objects, and secrets. Exact SLA is a decision requiring approval.
- Backup retention must respect the approved financial and PII retention policy.
- Restores into staging must use redacted or synthetic data.

## Cost-conscious operation

- Keep web instances scalable to zero if cold-start latency is acceptable for webhooks; otherwise use one minimum instance.
- Run a single worker instance initially; scale only on queue depth and execution duration.
- Keep Cloud SQL on the smallest class that meets peak queue and reporting needs, then monitor.
- Use object lifecycle rules for expired reports and old report versions.
- Sample logs and metrics rather than retaining raw high-volume payloads.
- Budget alerts should cover Cloud Run, Cloud SQL, GCS egress, NAT egress, and secret operations.
- Cost controls for AI vendors are application-enforced and independent of GCP billing alerts (`cost-control.md`).

## Observability

Minimum proposed signals:

- audit lifecycle transition counts and failures.
- checkout creation, webhook verification, and reconciliation lag.
- queue depth, oldest queued age, lease expiries, and retry counts.
- budget reservation denials and remaining budget by audit.
- provider attempts, failures, token usage, and recorded cost.
- report generation duration and failure rate.
- email delivery and retry rate.
- expired or revoked report-token redemptions.
- egress policy denials.

Alerts should page only for payment/webhook failure, runaway spend risk, stuck paid audits, or repeated worker crashes. Lower-priority signals should create tickets or dashboard alerts.

## Deployment workflow concept

No configuration is created in Phase 3A. A future implementation should:

1. Build and test the audit app independently.
2. Build a separate worker image only if the worker is not colocated in the same deployment unit.
3. Deploy database schema changes through isolated Product B migrations after explicit approval.
4. Deploy web and worker with separate service identities and secrets.
5. Run smoke checks against health endpoints and a stubbed provider target.
6. Verify webhook delivery in Stripe test mode before production enablement.

## Decisions required

- GCP project and region.
- Cloud SQL instance size and whether to use a separate instance.
- Worker hosting model: always-on Cloud Run service versus scheduled Cloud Run Job.
- Minimum instances for web and worker.
- Backup retention and recovery SLA.
- Log retention and error-reporting destination.
- Whether initial launch uses stub providers or live vendor credentials.
