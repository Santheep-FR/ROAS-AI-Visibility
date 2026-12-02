# Database Schema

Phase 3A design with Phase 3B implementation notes. Items not marked implemented remain proposed.

## Status labels

| Label                          | Meaning                                                           |
| ------------------------------ | ----------------------------------------------------------------- |
| **Verified implementation**    | Present in `apps/audit` source; cited below.                      |
| **Existing Product A pattern** | Source-verified in another app or package; context only.          |
| **Proposed**                   | Phase 3A design recommendation; not implemented and not approved. |
| **Unverified assumption**      | Needs verification before implementation.                         |
| **Decision required**          | Needs explicit approval before Phase 3B.                          |

## Verified baseline

- Product B currently has no database client, schema, migration, or server data access (`apps/audit/package.json:13-21`).
- Intake data lives in React state (`apps/audit/src/lib/audit-state.tsx:33-99`) and resets on reload.
- Client validation allows at most five competitors and twenty prompts (`apps/audit/src/lib/audit-validation.ts:3-4`).
- Product A uses Drizzle with `node-postgres`; `createDb(url)` reads `DATABASE_URL` (`packages/lib/src/db/db.ts:1-15`).
- Product A commonly uses `uuid("id").defaultRandom().primaryKey().notNull()`, `timestamp(..., { withTimezone: true })`, named indexes, and explicit cascades on dependent rows (`packages/lib/src/db/schema.ts:87`, `:139`, `:69-73`, `:76-80`, `:174-187`).
- Product A has one application `pgEnum`, `report_status`; many other statuses are `text` with application-side values (`packages/lib/src/db/schema.ts:36`, `:233`, `:343`).
- pg-boss uses its own PostgreSQL schema (`apps/worker/src/boss.ts:5-14`). Its DDL is not in this repository.
- No Product B or `audit` tables exist in the current Drizzle sources (`packages/lib/drizzle.config.ts:3-4`).

## Phase 3B implementation

Implemented storage boundary:

- `apps/audit/src/server/db/schema.ts` owns 30 Product B tables. `apps/audit/src/server/db/client.ts` reads `AUDIT_DATABASE_URL` only, and `apps/audit/src/server/db/migrate.ts` refuses a URL equal to Product A `DATABASE_URL`.
- Versioned migrations live in `apps/audit/src/server/db/migrations/`: `0000` creates tables, enums, indexes, and constraints; `0001` seeds lifecycle transition rules. Down files are provided for manual rollback.
- Implemented tables cover audits, brand details, competitors, prompts, frozen configs and snapshots, budgets, job placeholders, atomic reservations, provider usage, versioned cost tables and records, events, access-token hashes, submission idempotency, database rate limits, test-mode checkout attempts, and webhook event idempotency.
- Submission idempotency stores the canonical request hash, resulting reference, and audit ID; replay issues a fresh access token without creating a second audit.
- Access tokens are stored as peppered SHA-256 text hashes in `audit_access_tokens`, with expiry, revocation, and last-used time. The public audit reference is not an access credential.
- Report-ready email delivery reuses `audit_execution_jobs` for one unique `audit.email` row and `audit_access_tokens` for expiring download links. It adds no table or migration; only token hashes, bounded attempts, and safe failure codes are persisted (`src/server/email/email-delivery.ts:21`).

Phase 3B deviations from the proposed schema:

- Provider results, reports, report tokens, dedicated email-delivery tables, execution attempts, and product-specific price columns are deferred or represented by other tables.
- `audit_access_tokens` is the access store for both submission-session and emailed report links instead of `audit_report_tokens`; no second token table was added.
- `token_hash` and rate-limit keys are hashed text rather than `bytea`; `dedupe_bucket` is a UTC date string; `config_hash` is indexed but not globally unique.
- Frozen-config immutability is enforced by application flow, not a database trigger. `audit_status_transitions` is seeded and checked by the lifecycle service, not by a database trigger.
- Reservations and usage are keyed by `(audit_id, logical_operation_key, http_attempt_number)` rather than by a separate attempt table.

## Phase 4 implementation

Migration `0002` adds worker lease and cancellation columns on `audit_execution_jobs`, stores frozen `max_competitors` and `max_prompts` on `audit_execution_configs`, and creates tables for checkpoints, plan reservations, raw provider results and citations, research results, brand analyses, scoring results, reservation recovery events, and execution progress. Migration `0003` permits the developer actor on the seeded `pending_payment → paid` transition for explicitly gated development execution. Migration `0004` adds `audit_payments` and `audit_webhook_events` for test-mode Stripe Checkout and verified webhook processing. All four migrations have reversible `.down.sql` files.

Phase 4 tables preserve the separation between provider raw responses (`audit_provider_results.response_text_raw`, `provider_metadata_json`, `audit_provider_citations`) and derived analysis (`audit_brand_analyses`, `audit_scoring_results`). Every derived row carries evidence references. `audit_execution_progress` is a projection for status polling; authoritative counters remain in `audit_execution_budgets` and usage rows.

## Proposed storage boundary

Use a dedicated logical PostgreSQL database such as `roas_audit` with its own role and connection string. Initially it may live on the same Cloud SQL instance as Product A to control cost, but it must not share tables, schemas, sequences, roles, or pg-boss queues with Product A. A separate instance is a decision requiring approval.

Do not add Product B tables to `packages/lib/src/db/schema.ts`. A later implementation should own an isolated schema module inside the audit application or a new Product B-only package, subject to approval.

## Entity relationships

```mermaid
erDiagram
    AUDITS ||--|| AUDIT_BRAND_DETAILS : has
    AUDITS ||--o{ AUDIT_COMPETITORS : has
    AUDITS ||--o{ AUDIT_PROMPTS : has
    AUDITS ||--o| AUDIT_EXECUTION_CONFIGS : freezes_into
    AUDIT_EXECUTION_CONFIGS ||--|| AUDIT_EXECUTION_BUDGETS : governs
    AUDIT_EXECUTION_CONFIGS ||--o{ AUDIT_EXECUTION_CONFIG_PLATFORMS : includes
    AUDIT_EXECUTION_CONFIGS ||--o{ AUDIT_EXECUTION_CONFIG_COMPETITORS : snapshots
    AUDIT_EXECUTION_CONFIGS ||--o{ AUDIT_EXECUTION_CONFIG_PROMPTS : snapshots
    AUDITS ||--o{ AUDIT_PAYMENTS : has
    AUDITS ||--o| AUDIT_EXECUTION_JOBS : orchestrates
    AUDIT_EXECUTION_JOBS ||--o{ AUDIT_EXECUTION_ATTEMPTS : records
    AUDIT_EXECUTION_ATTEMPTS ||--o{ AUDIT_PROVIDER_USAGE : spends
    AUDIT_PROVIDER_USAGE ||--o| AUDIT_PROVIDER_RESULTS : produces
    AUDIT_PROVIDER_USAGE ||--o{ AUDIT_COST_RECORDS : priced_as
    AUDITS ||--o| AUDIT_REPORTS : produces
    AUDIT_REPORTS ||--o{ AUDIT_REPORT_TOKENS : accessed_by
    AUDIT_REPORTS ||--o{ AUDIT_EMAIL_DELIVERIES : delivered_by
    AUDITS ||--o{ AUDIT_EVENTS : emits
    AUDIT_WEBHOOK_EVENTS ||--o| AUDIT_PAYMENTS : drives
```

## Type conventions

All tables below are **Proposed** and use:

- `uuid` primary keys with database-generated defaults unless stated otherwise.
- `created_at timestamptz not null default now()` and `updated_at timestamptz not null default now()` where mutable.
- `text` for email and URL fields, with normalized companion columns where needed; no `citext` extension is assumed.
- `integer` cents for money; never floating point.
- `jsonb` for snapshots, checkpoints, and provider payloads.
- Named indexes and constraints, following the Product A convention cited above.
- `onDelete: "cascade"` only for rows that cannot exist without their parent. Financial, usage, and event rows should be retained or anonymized deliberately.

## Intake and audit tables

### `audits`

- **Purpose:** top-level audit record and lifecycle owner.
- **Primary key:** `id uuid`.
- **Foreign keys:** none.
- **Important columns:** `public_id text unique`, `status audit_status not null default 'draft'`, `contact_email text not null`, `contact_email_normalized text not null`, `dedupe_bucket date not null`, `submission_fingerprint text not null`, `config_hash text`, `price_cents integer`, `currency char(3) not null default 'USD'`, `version integer not null default 1`, `submitted_at`, `paid_at`, `queued_at`, `started_at`, `completed_at`, `cancelled_at`, `refunded_at`, `failed_at timestamptz`.
- **Constraints:** `submission_fingerprint` is a SHA-256 digest of canonical intake input; `dedupe_bucket` is derived from UTC submission date; `version` is incremented on every state mutation for optimistic locking; status uses `audit_status` enum.
- **Indexes:** `unique (contact_email_normalized, submission_fingerprint, dedupe_bucket)` for duplicate submission prevention; `index (status, created_at)`; `index (contact_email_normalized, created_at desc)`; `unique (public_id)`.
- **Relationships:** one brand detail, many competitors, many prompts, at most one frozen config, many payments, one report, many events.
- **Notes:** a legitimate re-order requires a new canonical input or a new dedupe bucket. Changing this policy is a decision requiring approval.

### `audit_brand_details`

- **Purpose:** customer-supplied website, country, and contact email plus website-derived brand values.
- **Primary key:** `audit_id uuid`.
- **Foreign keys:** `audit_id → audits.id on delete cascade`.
- **Important columns:** `website_url text not null`, `website_host text not null`, `website_url_normalized text not null`, `brand_name text not null`, `category text not null`, `country_code char(2)`, `country_text text not null`, `description text`, `created_at`, `updated_at`.
- **Constraints:** non-empty trimmed `brand_name`, `category`, and `country_text`; these values come from discovery or the correction panel; URL must be reparsed and revalidated server-side; `website_host` is lowercased and stored without userinfo; length caps applied before insert; `country_code` is nullable until the country allowlist decision is approved.
- **Indexes:** `index (website_host)`; `index (country_code)` where not null.
- **Relationships:** one-to-one with `audits`. Detected products and services are stored in `audit_execution_configs.research_settings_json` and `audit_research_results.extracted_facts_json`, not in new columns.

### `audit_competitors`

- **Purpose:** customer-supplied competitor list.
- **Primary key:** `id uuid`.
- **Foreign keys:** `audit_id → audits.id on delete cascade`.
- **Important columns:** `audit_id uuid not null`, `position smallint not null`, `name text`, `website_url text`, `website_host text`, `created_at`.
- **Constraints:** at least one non-empty field; `position > 0`; competitor count capped by validated business rule; normalized name and host uniqueness within an audit; `website_url`, when present, must pass the same server-side URL validation as brand URLs.
- **Indexes:** `unique (audit_id, position)`; `unique (audit_id, lower(name)) where name is not null`; `unique (audit_id, website_host) where website_host is not null`; `index (audit_id)`.
- **Relationships:** many-to-one with `audits`; snapshotted into `audit_execution_config_competitors` at freeze time.

### `audit_prompts`

- **Purpose:** customer-selected prompts.
- **Primary key:** `id uuid`.
- **Foreign keys:** `audit_id → audits.id on delete cascade`.
- **Important columns:** `audit_id uuid not null`, `position smallint not null`, `prompt_text text not null`, `is_example boolean not null default false`, `created_at`.
- **Constraints:** trimmed text non-empty and length-bounded; prompt count capped by validated business rule; stable ordering by `position`.
- **Indexes:** `unique (audit_id, position)`; `unique (audit_id, lower(prompt_text))`; `index (audit_id)`.
- **Relationships:** many-to-one with `audits`; snapshotted into `audit_execution_config_prompts` at freeze time.

## Execution configuration and budget tables

### `audit_execution_configs`

- **Purpose:** immutable frozen description of what a paid audit will run.
- **Primary key:** `id uuid`.
- **Foreign keys:** `audit_id → audits.id on delete restrict`, unique.
- **Important columns:** `audit_id uuid not null unique`, `config_version integer not null default 1`, `config_hash text not null unique`, `status text not null default 'draft'`, `frozen_at timestamptz`, `target_brand_name text not null`, `target_website_url text not null`, `target_country_code char(2)`, `research_settings_json jsonb not null`, `citation_settings_json jsonb not null`, `runs_per_prompt smallint not null`, `max_concurrency smallint not null`, `max_execution_attempts smallint not null`, `max_estimated_cost_cents integer not null`, `max_actual_cost_cents integer not null`, `max_vendor_requests integer not null`, `created_at`, `updated_at`.
- **Constraints:** numeric limits must be positive; `config_hash` is a canonical digest of all frozen fields and snapshot rows; a trigger rejects updates or deletes when `frozen_at is not null`; `audits.status` cannot leave `draft` until `frozen_at` is set.
- **Indexes:** `unique (audit_id, config_version)`; `index (config_hash)`; `index (status, created_at)`.
- **Relationships:** one-to-one with `audits` and `audit_execution_budgets`; owns platform, competitor, and prompt snapshots.
- **Notes:** freezing occurs before checkout creation. Payment metadata carries `config_hash`, and the worker refuses to execute if the stored hash does not match the payment metadata.

### `audit_execution_config_platforms`

- **Purpose:** frozen AI platform/model allowlist for an audit.
- **Primary key:** composite `(config_id, platform)`.
- **Foreign keys:** `config_id → audit_execution_configs.id on delete cascade`.
- **Important columns:** `platform text not null`, `model text not null`, `enabled boolean not null default true`, `position smallint not null`.
- **Constraints:** `platform` and `model` must be in the approved versioned allowlist; platform count bounded; `position > 0`.
- **Indexes:** primary key; `index (config_id, position)`.
- **Relationships:** many-to-one with `audit_execution_configs`.

### `audit_execution_config_competitors`

- **Purpose:** immutable competitor snapshot independent of later intake edits.
- **Primary key:** `id uuid`.
- **Foreign keys:** `config_id → audit_execution_configs.id on delete cascade`.
- **Important columns:** `config_id uuid not null`, `position smallint not null`, `name text`, `website_url text`, `website_host text`.
- **Constraints:** immutable trigger when parent config is frozen; `position > 0`; same URL rules as intake.
- **Indexes:** `unique (config_id, position)`; `index (config_id)`.
- **Relationships:** many-to-one with `audit_execution_configs`.

### `audit_execution_config_prompts`

- **Purpose:** immutable prompt snapshot used by the worker.
- **Primary key:** `id uuid`.
- **Foreign keys:** `config_id → audit_execution_configs.id on delete cascade`.
- **Important columns:** `config_id uuid not null`, `position smallint not null`, `prompt_text text not null`, `source_prompt_id uuid`.
- **Constraints:** immutable trigger when parent config is frozen; `position > 0`; prompt text non-empty and length-bounded.
- **Indexes:** `unique (config_id, position)`; `index (config_id)`.
- **Relationships:** many-to-one with `audit_execution_configs`; `source_prompt_id` is provenance only and is not a live dependency.

### `audit_execution_budgets`

- **Purpose:** mutable spend and request counters separated from the immutable config.
- **Primary key:** `config_id uuid`.
- **Foreign keys:** `config_id → audit_execution_configs.id on delete cascade`.
- **Important columns:** `remaining_vendor_requests integer not null`, `remaining_research_requests integer not null`, `remaining_judge_requests integer not null`, `remaining_crawl_requests integer not null`, `remaining_estimated_cost_cents integer not null`, `remaining_actual_cost_cents integer not null`, `reserved_vendor_requests integer not null default 0`, `reserved_actual_cost_cents integer not null default 0`, `updated_at`.
- **Constraints:** all counters `>= 0`; decrements only through a budget-gate transaction that checks the remaining value; no direct client access.
- **Indexes:** primary key; `index (config_id)`.
- **Relationships:** one-to-one with `audit_execution_configs`.
- **Notes:** this table is the enforcement point for hard limits. It must not be edited by retry logic without a recorded usage row.

## Payment and idempotency tables

### `audit_payments`

- **Purpose:** one-time test-mode checkout attempts and verified payment results.
- **Primary key:** `id uuid`.
- **Foreign keys:** `audit_id → audits.id on delete restrict`.
- **Important columns:** `provider text not null default 'stripe'`, `checkout_session_id text unique`, `payment_intent_id text unique`, `idempotency_key text unique not null`, `amount_minor_units integer not null`, `currency text not null`, `config_hash text not null`, `free_checkout boolean not null default false`, `checkout_url text`, `status audit_payment_status not null default 'creating'`, `expires_at timestamptz`, `paid_at`, `failed_at`, `refunded_at`, `failure_code text`, `created_at`, `updated_at`.
- **Constraints:** `amount_minor_units >= 0`; currency is a three-letter lowercase code; at most one active checkout per audit.
- **Indexes:** `unique (checkout_session_id)`; `unique (payment_intent_id)`; `unique (idempotency_key)`; `unique (audit_id) where status = 'checkout'`; `index (audit_id, created_at)`.
- **Relationships:** many-to-one with `audits`; driven by verified webhook events.

### `audit_webhook_events`

- **Purpose:** provider event idempotency guard and processing record.
- **Primary key:** `id uuid`.
- **Foreign keys:** `payment_id → audit_payments.id` nullable.
- **Important columns:** `provider text not null default 'stripe'`, `event_id text not null`, `event_type text not null`, `payload_hash text not null`, `status audit_webhook_event_status not null default 'received'`, `attempt_count integer not null default 1`, `last_error text`, `received_at`, `processed_at`.
- **Constraints:** `unique (provider, event_id)`; `attempt_count > 0`; the payload hash detects a replayed event ID with altered content. Signatures are verified before the row is claimed.
- **Indexes:** `unique (provider, event_id)`; `index (status, received_at)`; `index (event_type, received_at)`.
- **Relationships:** optionally linked to one payment.

## Execution, usage, and cost tables

### `audit_execution_jobs`

- **Purpose:** durable logical jobs for orchestration, provider calls, aggregation, PDF generation, and email.
- **Primary key:** `id uuid`.
- **Foreign keys:** `audit_id → audits.id on delete restrict`; `config_id → audit_execution_configs.id on delete restrict`; `attempt_id → audit_execution_attempts.id` nullable.
- **Important columns:** `audit_id uuid not null`, `config_id uuid not null`, `job_type text not null`, `stage_key text not null`, `status audit_job_status not null default 'queued'`, `idempotency_key text not null unique`, `payload_hash text not null`, `depends_on_job_id uuid`, `attempt_count integer not null default 0`, `max_attempts smallint not null`, `locked_at`, `lease_expires_at`, `last_error text`, `created_at`, `started_at`, `finished_at`.
- **Constraints:** `unique (audit_id, job_type, stage_key)`; `job_type` in an approved allowlist; job cannot be enqueued unless config is frozen; AI execution jobs cannot be created by PDF or email workers.
- **Indexes:** `unique (audit_id, job_type, stage_key)`; `index (status, lease_expires_at)`; `index (audit_id, job_type)`; `index (depends_on_job_id)`.
- **Relationships:** many-to-one with `audits` and configs; owns attempts.

### `audit_execution_attempts`

- **Purpose:** bounded retry and checkpoint record for a job.
- **Primary key:** `id uuid`.
- **Foreign keys:** `job_id → audit_execution_jobs.id on delete cascade`.
- **Important columns:** `job_id uuid not null`, `attempt_number smallint not null`, `status text not null default 'running'`, `checkpoint_json jsonb`, `error_code text`, `error_message text`, `started_at`, `finished_at`.
- **Constraints:** `unique (job_id, attempt_number)`; `attempt_number <= max_attempts` enforced against the parent job; checkpoint keys are stable and append-only within the JSON document.
- **Indexes:** `unique (job_id, attempt_number)`; `index (job_id, status)`.
- **Relationships:** many-to-one with jobs; referenced by usage rows.

### `audit_provider_usage`

- **Purpose:** one row per actual external HTTP attempt or external vendor operation.
- **Primary key:** `id uuid`.
- **Foreign keys:** `audit_id → audits.id on delete restrict`; `job_id → audit_execution_jobs.id on delete restrict`; `attempt_id → audit_execution_attempts.id on delete restrict`; `config_id → audit_execution_configs.id on delete restrict`.
- **Important columns:** `audit_id`, `job_id`, `attempt_id`, `config_id`, `logical_operation_key text not null`, `http_attempt_number smallint not null default 1`, `provider text not null`, `operation_type audit_operation_type not null`, `vendor_request_id text`, `request_count integer not null default 1`, `prompt_tokens bigint`, `completion_tokens bigint`, `total_tokens bigint`, `http_status smallint`, `success boolean not null`, `error_code text`, `started_at timestamptz not null`, `finished_at timestamptz`.
- **Constraints:** `unique (job_id, logical_operation_key, http_attempt_number)`; every row must correspond to a budget reservation; token values are nullable when a provider does not report them.
- **Indexes:** `unique (job_id, logical_operation_key, http_attempt_number)`; `index (audit_id, operation_type)`; `index (provider, operation_type, started_at desc)`; `index (vendor_request_id)` where not null.
- **Relationships:** one-to-one optional result; many cost records.
- **Notes:** `logical_operation_key` identifies the intended operation; `http_attempt_number` distinguishes paid retries. Provider-reported tokens are distinct from HTTP attempt counts.

### `audit_cost_tables`

- **Purpose:** versioned configurable unit rates used for estimates and actuals.
- **Primary key:** `id uuid`.
- **Foreign keys:** none.
- **Important columns:** `provider text not null`, `operation_type audit_operation_type not null`, `version integer not null`, `unit_rates_json jsonb not null`, `currency char(3) not null default 'USD'`, `effective_from timestamptz not null`, `effective_to timestamptz`, `created_at`.
- **Constraints:** `unique (provider, operation_type, version)`; non-overlapping effective ranges per provider and operation; rates are data, not code constants; no prices are assumed in Phase 3A.
- **Indexes:** `unique (provider, operation_type, version)`; `index (provider, operation_type, effective_from desc)`.
- **Relationships:** referenced by cost records via `(provider, operation_type, version)`.
- **Notes:** updating a cost table must not mutate an existing frozen config or past cost record.

### `audit_cost_records`

- **Purpose:** estimated and actual recorded cost per operation.
- **Primary key:** `id uuid`.
- **Foreign keys:** `audit_id → audits.id on delete restrict`; `usage_id → audit_provider_usage.id` nullable; `config_id → audit_execution_configs.id on delete restrict`.
- **Important columns:** `audit_id`, `usage_id`, `config_id`, `kind audit_cost_kind not null`, `provider text not null`, `operation_type audit_operation_type not null`, `cost_table_version integer not null`, `units_json jsonb not null`, `estimated_cost_cents integer`, `actual_cost_cents integer`, `currency char(3) not null`, `recorded_at timestamptz not null default now()`.
- **Constraints:** one `estimate` row and at most one `actual` row per usage row; `actual_cost_cents` requires provider-reported or reconciled units; estimate rows may have null `usage_id` for pre-execution planning.
- **Indexes:** `unique (usage_id, kind) where usage_id is not null`; `index (audit_id, kind)`; `index (provider, operation_type, recorded_at desc)`.
- **Relationships:** many-to-one with usage and audits.
- **Notes:** actual cost is recorded cost, not an invented vendor price. Vendor invoice reconciliation remains an unverified assumption.

### `audit_provider_results`

- **Purpose:** immutable parsed and raw outputs used to build structured reports.
- **Primary key:** `id uuid`.
- **Foreign keys:** `usage_id → audit_provider_usage.id on delete restrict`; `audit_id → audits.id on delete restrict`.
- **Important columns:** `usage_id uuid not null unique`, `audit_id uuid not null`, `operation_type audit_operation_type not null`, `raw_response_json jsonb`, `parsed_result_json jsonb not null`, `schema_version integer not null`, `created_at`.
- **Constraints:** one result per successful usage row; immutable after creation; raw response retention subject to the retention decision.
- **Indexes:** `unique (usage_id)`; `index (audit_id, operation_type)`.
- **Relationships:** one-to-one with usage; feeds `audit_reports.result_json`.

## Report, access, and notification tables

### `audit_reports`

- **Purpose:** structured report data and generated PDF metadata.
- **Primary key:** `id uuid`.
- **Foreign keys:** `audit_id → audits.id on delete restrict`, unique.
- **Important columns:** `audit_id uuid not null unique`, `status audit_report_status not null default 'pending'`, `report_schema_version integer not null`, `result_json jsonb`, `object_path text`, `object_version text`, `sha256 text`, `size_bytes bigint`, `generated_at`, `expires_at`, `failure_reason text`, `created_at`, `updated_at`.
- **Constraints:** `result_json` must match `report_schema_version`; `object_path` and `sha256` are required when status is `ready`; at most one `ready` report per audit.
- **Indexes:** `unique (audit_id)`; `unique (audit_id) where status = 'ready'`; `index (status, created_at)`; `index (expires_at)`.
- **Relationships:** one-to-one with audits; owns report tokens and email deliveries.
- **Notes:** PDF generation creates a new version rather than overwriting a ready report.

### `audit_report_tokens`

- **Purpose:** opaque, revocable access tokens for secure report links.
- **Primary key:** `id uuid`.
- **Foreign keys:** `report_id → audit_reports.id on delete cascade`.
- **Important columns:** `report_id uuid not null`, `token_hash bytea not null`, `expires_at timestamptz not null`, `max_uses integer not null default 1`, `used_count integer not null default 0`, `revoked_at`, `created_at`, `last_used_at`.
- **Constraints:** `unique (token_hash)`; `used_count <= max_uses`; only a hash is stored; token value is generated with a cryptographically secure random source.
- **Indexes:** `unique (token_hash)`; `index (report_id, expires_at)`; `index (expires_at)`.
- **Relationships:** many-to-one with reports.
- **Notes:** link lifetime and renewal are decisions requiring approval.

### `audit_email_deliveries`

- **Purpose:** independent email outbox and retry state.
- **Primary key:** `id uuid`.
- **Foreign keys:** `audit_id → audits.id on delete restrict`; `report_id → audit_reports.id` nullable.
- **Important columns:** `audit_id uuid not null`, `report_id uuid`, `to_email text not null`, `template_key text not null`, `status audit_email_status not null default 'queued'`, `provider_message_id text`, `idempotency_key text not null unique`, `attempt_count integer not null default 0`, `max_attempts smallint not null`, `next_attempt_at timestamptz`, `sent_at`, `failed_at`, `last_error text`, `created_at`, `updated_at`.
- **Constraints:** unique idempotency key; retry attempts bounded independently of AI execution; email failure does not change `audits.status`.
- **Indexes:** `unique (idempotency_key)`; `index (status, next_attempt_at)`; `index (audit_id, template_key)`; `index (provider_message_id)` where not null.
- **Relationships:** many-to-one with audits and optionally one report.

### `audit_events`

- **Purpose:** append-only domain event record for lifecycle, payment, execution, report, and email transitions.
- **Primary key:** `id bigint generated always as identity`.
- **Foreign keys:** `audit_id → audits.id` nullable.
- **Important columns:** `audit_id uuid`, `event_type text not null`, `actor_type text not null`, `actor_id text`, `payload_json jsonb not null`, `idempotency_key text`, `occurred_at timestamptz not null`, `created_at timestamptz not null default now()`.
- **Constraints:** append-only; no `updated_at`; `idempotency_key` unique when present; payload must be redacted of secrets and raw report tokens.
- **Indexes:** `unique (idempotency_key) where idempotency_key is not null`; `index (audit_id, occurred_at desc)`; `index (event_type, occurred_at desc)`.
- **Relationships:** many-to-one with audits.

### `audit_status_transitions`

- **Purpose:** declarative allowlist used by the lifecycle state machine.
- **Primary key:** composite `(from_status, to_status)`.
- **Foreign keys:** none; values reference the `audit_status` enum type.
- **Important columns:** `from_status audit_status not null`, `to_status audit_status not null`, `requires_payment boolean not null default false`, `requires_ready_report boolean not null default false`, `allowed_actor_types text[] not null`, `description text not null`.
- **Constraints:** primary key; seeded transitions must match `audit-lifecycle.md`; no unknown pairs allowed.
- **Indexes:** primary key.
- **Relationships:** referenced by the transition trigger or service at runtime.
- **Notes:** this table is an addition to the requested entity list. It is required to prevent invalid transitions in the database, not only in application code.
