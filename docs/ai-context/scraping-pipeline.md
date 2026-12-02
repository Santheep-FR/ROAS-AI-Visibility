# Scraping pipeline

Source-verified 2026-11-22 from the Graphify query "How does the scraping pipeline work from prompt scheduling to provider execution and result storage?". Line numbers are from that verification; re-open cited files before relying on them.

## Schedule and fire

- Web-side `createPromptJobScheduler()` (`apps/web/src/lib/job-scheduler.ts:49`) resolves cadence from `brands.delayOverrideHours` or the default, clears any legacy cron schedule, and sends `process-prompt` with `singletonKey: prompt-<id>` and `startAfter` (or immediately). Callers include prompt create/update/delete, onboarding, expedite, and admin retry (`apps/web/src/server/{prompts-core,onboarding-core,admin}.ts`, `apps/web/src/lib/expedite-prompts.ts`).
- Worker-side `scheduleNextRun()` (`apps/worker/src/jobs/process-prompt.ts:68`) sends the next `process-prompt` at cadence, or on `failureBackoffHours()` after a cycle where every run failed. `PROMPT_JOB_OPTIONS` (`process-prompt.ts:51`) sets `retryLimit: 0` and a 90-minute expiry deliberately: a queue retry would re-pay a fan-out that may already have succeeded.
- `schedule-maintenance` runs every five minutes (`apps/worker/src/index.ts:129`) and re-enqueues prompts left without a job. `requestUnjudgedRuns()` re-queues answers that never got a derived row.

## Plan and due targets

`processPrompt()` (`process-prompt.ts:362`) loads prompt and brand, checks the enabled and scraping flags, then resolves a fresh `PromptRunPlan` via `resolveBrandPromptRunPlans()` (`packages/lib/src/run-policy/policy.ts`). Entitlements, platform picks, premium pool, per-target interval, replication, and country are re-read on every firing. `getLastRunsByTargetKey()` plus `selectDueTargets()` meter against `prompt_runs` history so duplicate or expedited firings do not oversample. A 24-hour `usage_events` count enforces the daily run ceiling.

## Provider execution

`processPromptJob()` (`process-prompt.ts:502`) parses `SCRAPE_TARGETS`, then for each due target × replication calls `getProvider(config.provider)` (`packages/lib/src/providers/index.ts:43`) and `providerImpl.run(model, prompt, { webSearch, version, country, signal })`. All calls run concurrently under `Promise.allSettled`. Scraped providers submit an async task and poll (for example Cloro's `submitTask`/`getTask`/`runAsyncTask`, `packages/lib/src/providers/registry/cloro.ts:89`); API providers call model endpoints directly. An `AbortController` checks `brands.scrapingEnabled` every five seconds and cancels in-flight calls if scraping is paused.

## Storage

- Query stage: one append-only `prompt_runs` row per successful call holding `rawOutput`, `webQueries`, and model/provider/version/webSearch/country (`process-prompt.ts:304`, `packages/lib/src/db/schema.ts:136`). A `derive-runs` job is then queued and one `usage_events` row written for success or failure.
- Derive stage: `deriveRunUpdate()` (`apps/worker/src/jobs/derive-runs.ts:135`) calls `extractRun(rawOutput, extractorFor(run))` for answer text and citations, then Jev for brand and competitor mentions. `writeUpdates()` writes `run_extractions` and `run_mentions` and replaces `citations` wholesale in a transaction, guarded by analysis stamps.
- Rollup stage: `markDirty()` plus a `refresh-rollups` job rebuild the aggregate tables.

## Invariants

- Only the query stage calls a paid provider; no later stage can ask again.
- `prompt_runs` is append-only; derived rows are stamped and replaced.
- A failed chunk retries alone; a sweep requests judging for answers with no `run_mentions` row.
- External audits reuse `runPrompt` (`apps/worker/src/report-worker.ts:205`) with caller-supplied prompts, competitors, and platform IDs, pass `targetCountry` into provider options, store each settled run under its `(reference, prompt, platform, run)` identity in `external_audit_runs`, and assemble the answer, citations, and mention flags into `external_audits.result_json` (`apps/worker/src/jobs/external-audit.ts:391`). A retryable failure (timeout, rate limit, invalid response) is repaired once; a success is never re-run. They never write tracked-brand runs. Source-verified 2026-12-01.

Every claim above was checked against source. Graph-derived navigation hints live in `graphify.md`, not here.

## Product B (`apps/audit`)

Source-verified 2026-11-26 from the adapter and execution source.

- Paid Product B audits do not run provider calls locally. `product-a-client.ts` posts the full frozen request with a dedicated bearer token and checkout idempotency key, then polls Product A status; `product-a-execution.ts` imports runs into `audit_provider_results` and reuses Product B analysis and report delivery.
- Legacy Product B Bright Data adapters remain in `apps/audit/src/server/providers/` behind the disabled kill switch and are no longer dispatched. Source-verified 2026-11-27.
- Bright Data HTTP 400 maps to `invalid_request`, which the staged executor treats as a confirmed-safe trigger failure and settles instead of leaving `trigger_unknown` unresolved (`apps/audit/src/server/providers/bright-data-client.ts:57`, `apps/audit/src/server/services/execution.ts:462`).
- AI-assisted prompt and competitor suggestions call Product B's own OpenAI Responses adapter (`apps/audit/src/server/services/ai-suggestions.ts:247`, `apps/audit/src/server/providers/openai.ts:132`).
- Citation URLs are canonicalized for `www`, trailing slashes and tracking parameters before URL-level aggregation, while original URLs stay on report sources. `.com.au` is a public suffix, so `mybos.com.au` and `towerdesk.com.au` remain distinct registrable domains (`apps/audit/src/server/analysis/citation-url.ts:1`, `apps/audit/src/server/reports/report-data.ts:134`).
