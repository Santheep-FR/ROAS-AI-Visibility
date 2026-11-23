# Data and jobs

Source-verified 2026-11-22. Schema line numbers are in `packages/lib/src/db/schema.ts`.

## Tables

| Group | Tables |
|---|---|
| Config | `brands` (L38), `prompts` (L84), `competitors` (L112), `organization_settings` (L312) |
| Runs | `prompt_runs` (L136, append-only), `run_extractions` (L173), `run_mentions` (L184), `citations` (L196), `usage_events` (L336), `cited_pages` (L472) |
| Aggregates | `rollup_prompt_runs` (L389), `rollup_competitor_mentions` (L436), `rollup_citation_urls` (L485), `rollup_citation_pages` (L522), `rollup_web_queries` (L542), `rollup_sentiment_quotes` (L572), `rollup_dirty` (L604), `pipeline_state` (L622) |
| Other | `reports` (L225), `brand_opportunities` (L251), `secrets` (L360), `background_migrations` (L640), `clients` (L668), `client_brands` (L693) |

pg-boss queue and job tables live in its own PostgreSQL schema, not in the Drizzle schema.

## Queues and handlers

Queues are created in `apps/worker/src/index.ts:62` and handlers registered in `apps/worker/src/handlers.ts:45`.

| Queue | Producer | Handler | Notes |
|---|---|---|---|
| `process-prompt` | web scheduler, worker self-reschedule, maintenance | `processPromptJob` (`src/jobs/process-prompt.ts:502`) | concurrency 10; `retryLimit: 0`, 90-minute expiry |
| `derive-runs` | query stage, reprocess, sweeps | `deriveRunsJob` (`src/jobs/derive-runs.ts:370`) | chunks of 50; failed single runs retried alone; 60-second heartbeat, 4-hour expiry |
| `refresh-rollups` | derive stage, cron | `refreshRollupsJob` (`src/jobs/refresh-rollups.ts:94`) | consumes `rollup_dirty` |
| `schedule-maintenance` | cron `*/5 * * * *` | `scheduleMaintenanceJob` | self-healing plus unjudged sweep |
| `request-reprocesses` | cron every minute | `requestReprocessesJob` | queues `reprocess` |
| `reprocess` | request job | `reprocessJob` | re-queues stale runs to `derive-runs` |
| `rollup-catch-up` | started at worker boot via `initializePipeline` | `rollupCatchUpJob` | full-history rebuilds |
| `generate-report` | web `sendReportJob` | `generateReportJob` | separate `report-worker.ts`, feature-gated |
| `analyze-brand`, `suggest-prompts` | onboarding | corresponding jobs | batch size 1 |
| `sync-auth0-memberships` | cron `*/15 * * * *` | handler | whitelabel only |

Cron schedules in `apps/worker/src/index.ts:129`: `schedule-maintenance` every five minutes, `request-reprocesses` and `refresh-rollups` every minute, `sync-auth0-memberships` every 15 minutes in whitelabel mode.

Derived-row stamps come from `packages/lib/src/analysis-versions.ts`. The end-to-end flow is in `scraping-pipeline.md`.
