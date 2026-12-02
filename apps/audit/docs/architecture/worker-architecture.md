# Worker Architecture

Phase 3A design with Phase 4 implementation notes. Payment, webhook, report, email, cleanup, and reconciliation workers remain proposed.

## Status labels

| Label                          | Meaning                                                           |
| ------------------------------ | ----------------------------------------------------------------- |
| **Verified implementation**    | Present in `apps/audit` source; cited below.                      |
| **Existing Product A pattern** | Source-verified in another app or package; context only.          |
| **Proposed**                   | Phase 3A design recommendation; not implemented and not approved. |
| **Unverified assumption**      | Needs verification before implementation.                         |
| **Decision required**          | Needs explicit approval before Phase 3B.                          |

## Verified baseline and Product A patterns

- Product B currently has no worker or queue (`apps/audit/package.json:13-21`).
- Product A creates pg-boss queues in `apps/worker/src/index.ts:62-126` and registers handlers in `apps/worker/src/handlers.ts:45-120`.
- Product A uses explicit per-queue retry and expiry settings, and deliberately sets `process-prompt` to zero queue retries with a 90-minute expiry because fan-out may already have been billed (`apps/worker/src/jobs/process-prompt.ts:35-54`).
- Product A uses singleton keys and a maintenance sweep to avoid duplicate prompt jobs (`apps/worker/src/jobs/process-prompt.ts:68-89`; `docs/ai-context/scraping-pipeline.md:7-9`).
- Product A cancellation is cooperative through an `AbortController` polled against a database flag (`apps/worker/src/jobs/process-prompt.ts:113-147`, `:437-463`).
- Product A has a separate `generate-report` queue and handler (`apps/worker/src/index.ts:68-75`; `apps/worker/src/jobs/generate-report.ts:33-43`).
- pg-boss state lives in a dedicated PostgreSQL schema (`apps/worker/src/boss.ts:5-14`).
- Product A Jev usage contains token counts but does not persist them (`apps/worker/src/mention-judge/jev.ts:34`).

Product B must not reuse Product A worker handlers, prompt fan-out, derive/rollup jobs, report-worker code, or queue names. The applicable lessons are zero whole-job fan-out retries, singleton dedupe, checkpointing, and separate report handling.

## Phase 4 implementation

- Product B uses one independent database-backed queue in `audit_execution_jobs`, not pg-boss and not Product A's queue schema (`src/server/services/execution-jobs.ts`).
- A job is unique per `(audit_id, job_type, stage_key)`; the worker claims with a lease token, skips locked rows, renews with heartbeats, and requeues expired leases until `max_attempts` (`src/server/services/execution-jobs.ts`).
- `src/server/services/worker-loop.ts` owns polling, heartbeat ticking, per-job error isolation, graceful shutdown, and reservation recovery. `src/server/worker.ts` is the standalone process entrypoint; `pnpm --filter @workspace/audit worker` starts it.
- `src/server/services/execution.ts` performs authorization, frozen-config verification, estimate and budget preflight, research, bounded concurrent adapter calls, raw-result persistence, analysis, scoring, progress projection, and lifecycle transitions.
- Single-shot attempts go through `runBudgetedProviderAttempt`; the reservation is created before the adapter or crawler receives control (`src/server/services/budgeted-execution.ts`, `src/server/services/research.ts`).
- Bright Data operations use a staged `start`/`collect`/`cancel` path in `executeAuditJob`. The trigger intent is checkpointed before the billable request; a known snapshot ID is checkpointed immediately after a successful trigger. Only confirmed-safe trigger failures are retried; ambiguous outcomes require reconciliation and are never retriggered (`src/server/services/execution.ts`).
- A still-running snapshot raises `SnapshotPendingError`, which requeues the job on the same lease without failing the audit. Concurrent operation workers now wait for every in-flight write before propagating a failure, so cleanup cannot race with pending inserts (`src/server/services/execution.ts`).
- Cancellation is cooperative: the worker combines its shutdown signal with per-job heartbeat loss, and `executeAuditJob` checks the `cancel_requested_at` flag before each adapter attempt. Vendor snapshot cancellation uses a separate management request and is recorded as an event; a failed cancel leaves the reservation reserved (`src/server/services/execution.ts`, `src/server/providers/bright-data-adapter.ts`).
- Expired reservations and plan reservations are swept by `recoverExpiredReservations`; an active lease retains its reservation, while an inactive operation releases it and restores the budget. Unresolved snapshot or trigger-intent checkpoints retain their reservations (`src/server/services/reservation-recovery.ts`).
- Report, email, cleanup, webhook reconciliation, and payment queues from the Phase 3A design are still not implemented.

## Proposed worker topology

Use an independent Product B worker process with its own queues in the audit database's pg-boss schema. Product A's pg-boss schema must not be shared.

| Queue                     | Purpose                                                | Retry model                                | Notes                      |
| ------------------------- | ------------------------------------------------------ | ------------------------------------------ | -------------------------- |
| `audit.orchestrate`       | Convert a paid audit into bounded child jobs           | No automatic queue retry; idempotent sweep | One job per audit          |
| `audit.execute`           | Provider answer, research, judge, and crawl operations | Explicit bounded operation retries         | Budget gate required       |
| `audit.aggregate`         | Build structured results from recorded outputs         | Small bounded retry                        | No external paid calls     |
| `audit.report`            | Render PDF from structured results                     | Independent bounded retry                  | No provider credentials    |
| `audit.email`             | Send report and status emails                          | Independent bounded retry                  | Never creates AI jobs      |
| `audit.cleanup`           | Expire tokens, redact data, reconcile stuck jobs       | Bounded retry                              | Runs on schedule           |
| `audit.webhook-reconcile` | Recover missed Stripe events                           | Bounded retry                              | Uses same payment verifier |

All queue names and retry values are **Proposed**. Exact concurrency and retry counts are decisions requiring approval.

## Job lifecycle

```mermaid
flowchart TD
    A[Paid webhook verified] --> B[Orchestrator job inserted]
    B --> C[Claim with lease and version check]
    C --> D[Freeze config hash and budget verified]
    D --> E[Create bounded child jobs with unique stage keys]
    E --> F[Execute logical operation]
    F --> G{Budget reservation granted?}
    G -- no --> H[Mark execution_failed or cancelled]
    G -- yes --> I[One external attempt]
    I --> J[Record usage, tokens, cost, and result]
    J --> K{Complete?}
    K -- no, retryable --> F
    K -- no, exhausted --> H
    K -- yes --> L[Checkpoint completed operation]
    L --> M{All operations complete?}
    M -- no --> F
    M -- yes --> N[Aggregate structured results]
    N --> O[Report job]
    O --> P{Report ready?}
    P -- no, retryable --> O
    P -- no, exhausted --> Q[report_generation_failed]
    P -- yes --> R[Email job]
    R --> S{Email sent?}
    S -- no, retryable --> R
    S -- no, exhausted --> T[Email failure recorded]
    S -- yes --> U[completed]
```

## Checkpointing

- Each `audit_execution_jobs` row has a stable `stage_key`, such as the logical operation identity.
- `audit_execution_attempts.checkpoint_json` records completed logical operation keys and their result references.
- On resume, the worker skips keys already present in the checkpoint; it never infers completion from a job status alone.
- A result is committed only after its usage row and cost record are written in the same transaction where possible.
- Checkpoints are append-only within a single attempt. A new attempt starts from the committed checkpoint, not from an empty state.
- A staged Bright Data checkpoint records `trigger_intent`, `trigger_unknown`, `snapshot_pending`, or `settled`. Resuming `snapshot_pending` reuses the stored `snapshotId`, `triggerIndex`, reservation, and spend policy; it does not generate a new correlation index.
- PDF and email jobs have their own checkpoint data and do not modify provider-execution checkpoints.

## Bounded retries

- Queue-level retries are disabled or minimal for fan-out work; retries are explicit, recorded, and budgeted.
- A transient provider error may retry only up to `max_execution_attempts`.
- Validation errors, authorization errors, invalid configuration, and budget exhaustion are not retryable.
- Rate-limit responses use bounded backoff and count as actual attempts when they incur cost. Only trigger errors confirmed not to have reached Bright Data are retried; ambiguous trigger outcomes and still-running snapshots are requeued for reconciliation instead.
- Report generation retries only PDF work from the structured result.
- Email retries only the outbox row and provider message state.
- A retry of email or PDF must never enqueue `audit.execute` jobs or consume AI budget.

## Cancellation

- Cancellation is represented by `audits.status = 'cancelled'` or `refunded` with a recorded event.
- The worker checks status before creating child jobs, before each budget reservation, and between logical operations.
- In-flight provider calls receive an abort signal and a bounded timeout. Bright Data snapshots are cancelled through a separate management endpoint with its own timeout, independent of the execution signal.
- Once cancellation is observed, no new reservations are granted.
- Vendor cancellation attempts are observable as `execution.snapshot_cancelled` or `execution.snapshot_cancel_failed` events. A failed cancel keeps the snapshot and its reservation unresolved; it never releases an unresolved charge.
- Already recorded usage and cost remain immutable.
- Partial results may be retained only if the approved refund and retention policy allows it.

## Crash recovery

| Crash point                                    | Recovery behavior                                                                                         |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| After payment, before orchestration job        | Orchestration sweep creates missing job using a unique stage key                                          |
| During orchestration                           | Idempotent job insert prevents duplicate child jobs                                                       |
| After claiming execution job                   | Lease expiry makes job claimable again; checkpoint skips completed operations                             |
| After external call, before usage write        | Vendor request ID and bounded reconciliation are required where supported; otherwise attempt limits apply |
| After Bright Data trigger, before result       | The persisted snapshot ID and reservation ID let a resumed job poll and settle without retriggering       |
| After writing trigger intent, before trigger   | The job fails closed and requires reconciliation; no automatic retrigger is issued                        |
| Trigger outcome unknown (timeout or transport) | `trigger_unknown` retains the reservation and blocks automatic execution until reconciled                 |
| Snapshot still running after timeout           | The job is requeued on the same snapshot ID; no new reservation or trigger is created                     |
| After usage write, before checkpoint           | Retry resumes from last committed checkpoint and skips the completed key                                  |
| After results complete, before report job      | Aggregation sweep creates the missing report job                                                          |
| During PDF generation                          | Report worker retries independently; no AI calls                                                          |
| During email send                              | Email worker retries independently; audit status is not changed                                           |
| Worker process dies                            | Leases expire and sweeper requeues only non-terminal jobs                                                 |

**Unverified assumption:** all vendor calls can be correlated after a crash. Where they cannot, the design relies on strict per-call limits rather than speculative replay.

## Duplicate execution prevention

- `unique (audit_id, job_type, stage_key)` in `audit_execution_jobs`.
- Queue singleton keys for orchestration and reconciliation jobs.
- `unique (audit_id, logical_operation_key, http_attempt_number)` in `audit_provider_usage` and `audit_budget_reservations`.
- A unique checkpoint key carries the Bright Data snapshot ID and reservation ID, so a resumed operation cannot trigger a second billable snapshot.
- `config_hash` checked against payment metadata before claiming execution work.
- Every HTTP attempt requires a fresh budget reservation.
- Orchestration sweeps are idempotent and cannot create a second job for the same stage key.
- Refund or cancellation events do not spawn replacement execution jobs.

## Separation from Product A

Product A's `process-prompt` job re-reads recurring cadence, entitlements, enabled models, and target intervals on every firing (`docs/ai-context/scraping-pipeline.md:11-17`). That model is unsuitable for a paid one-time audit because it can change what the customer paid for. Product B executes only the frozen config identified by `config_hash`.

## Decisions required

- Worker hosting model and minimum instance count.
- Queue concurrency values and per-audit concurrency cap.
- Lease duration and sweep interval.
- Whether partial results are retained after cancellation.
- Approved retry counts for provider, report, email, and cleanup jobs.
