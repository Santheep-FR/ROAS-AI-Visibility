# Cost Control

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

- Product B has no provider calls, usage tracking, cost table, or budget enforcement in the current app (`apps/audit/package.json:13-21`).
- Current client caps are five competitors and twenty prompts, but these are UI validation values, not approved commercial limits (`apps/audit/src/lib/audit-validation.ts:3-4`).
- Product A records one estimated-cost `usage_events` row per provider call (`apps/worker/src/jobs/process-prompt.ts:224-251`, `:324-352`) and computes estimates from configured tables (`packages/lib/src/usage/cost.ts:15-43`).
- Product A has a daily organization run ceiling and token/output caps (`packages/lib/src/run-policy/policy.ts:314-329`; `packages/lib/src/providers/config.ts:25-65`).
- Product A's Jev token usage is available in responses but is not persisted (`apps/worker/src/mention-judge/jev.ts:34`). Product B must not repeat that gap.

## Phase 3B implementation

Implemented foundation:

- All numeric limits, timeouts, TTLs, rate limits, and the cost-table version are centralized and env-overridable in `src/server/config/limits.ts`; the current values are provisional development defaults, not approved commercial numbers.
- Submission freezes limits, platform IDs, prompts, and competitors into a hash-backed config snapshot and initializes budget counters in one transaction (`src/server/services/submission.ts`, `src/server/db/schema.ts`).
- Budget reservation, release, and consumption use conditional SQL updates inside transactions, so concurrent attempts cannot overspend (`src/server/services/budget.ts`). Duplicate logical operation keys are rejected by a unique index.
- Provider usage and cost records capture units, tokens, HTTP status, and the pinned `costTableVersion`; monetary columns stay null because no vendor prices are configured (`src/server/services/budget.ts`, `src/server/db/schema.ts`).
- Initial submission writes one estimate cost record with null cost cents and leaves the audit at `pending_payment`.

Phase 3B limitations:

- No Stripe checkout, webhook, PDF, or email code exists.
- No actual-cost calculation, `max_actual_cost_cents`, audit deadline, global concurrency semaphore, reporting, or alerting is implemented.
- Phase 4 adds the first wired use of the gate and a reservation sweeper; see below.

## Phase 4 implementation

- `src/server/services/budgeted-execution.ts` reserves a specific `(audit_id, logical_operation_key, http_attempt_number)` before any provider adapter runs. A failed reservation prevents the request.
- Bright Data adapters trigger one snapshot and poll it separately. The orchestrator persists a `trigger_intent` checkpoint before the billable trigger and a `snapshot_pending` checkpoint with the snapshot ID and reservation ID immediately after a successful trigger. Polling, snapshot download, and cancellation are management reads; `settleBudgetedProviderTrigger()` consumes the reservation once after collection. A resumed job with a known snapshot ID never triggers again.
- `src/server/services/execution.ts` retries only trigger failures that are confirmed not to have reached Bright Data. A timeout, network interruption, or any response without a snapshot ID is recorded as `trigger_unknown` and fails closed with `TriggerReconciliationRequiredError`; no automatic retrigger is issued.
- `src/server/services/research.ts` wraps every crawl fetch in the same gate, and `src/server/services/execution.ts` gives each retry a new HTTP attempt number and reservation.
- `src/server/services/reservation-recovery.ts` releases expired reservations for inactive operations and restores budget counters; active leases retain their reservations until completion. An unresolved snapshot or trigger-intent checkpoint keeps its reservation reserved until the snapshot outcome is known.
- `src/server/services/execution-config.ts` verifies the frozen hash, validates limits, and blocks execution when remaining budget cannot cover the estimate.
- Delivered records are now part of the settled units. When both `AUDIT_BRIGHTDATA_COST_MICROCENTS_PER_RECORD` and `AUDIT_BRIGHTDATA_MAX_RECORDS_PER_OPERATION` are configured as positive integers, `actualCostCents` is computed as `ceil(deliveredRecords × microcents / 10_000)` and the cap is enforced after collection. Without both variables, paid Bright Data execution fails preflight and monetary cost stays null. These variables are operator-supplied inputs, not vendor quotes.

## Bright Data paid-path safeguards

The staged lifecycle is `trigger_intent → trigger_unknown | snapshot_pending → settled`. A `trigger_intent` or `trigger_unknown` checkpoint requires explicit reconciliation and blocks automatic execution; the reservation stays reserved. A `snapshot_pending` checkpoint carries the original `snapshotId`, `triggerIndex`, reservation ID, and spend policy so a requeued job resumes the same snapshot with the same correlation index.

A polling timeout is not a failed trigger: `ProviderSnapshotPendingError` is converted to `SnapshotPendingError`, the job is requeued without failing the audit, and no new reservation or trigger is created. The same applies when cancellation cannot be verified.

Cancellation is attempted through the Bright Data management endpoint with its own timeout and without depending on the execution `AbortSignal`. Success or failure is written to `audit_events` as `execution.snapshot_cancelled` or `execution.snapshot_cancel_failed`. A failed cancellation leaves the snapshot pending and the reservation reserved; it never releases an unresolved charge.

Settlement validates the reservation state: a consumed reservation without exactly one usage row and one actual cost row raises `SettlementError` before any successful result is recorded. Delivered records above the configured cap are settled but recorded as `data_validation` failures rather than successful answers. Snapshot records must match the requested `index` and prompt; mismatched records are preserved in `vendorErrorRecords` and never attributed to the operation.

## Non-negotiable rule

**Implemented in Phase 4:** no external paid or metered request may be made unless a budget reservation has been atomically granted for that specific HTTP attempt. A missing, exhausted, or stale reservation fails closed.

## Terms

| Term                              | Definition                                                                                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| **Logical operation**             | Intended work item, such as one prompt × platform × run answer, one research lookup, one judge call, or one crawl. It may be retried. |
| **Actual external HTTP attempt**  | One real outbound request, including retries. This is what can incur vendor charge or rate-limit impact.                              |
| **Provider-reported token usage** | Input, output, and total tokens returned by a provider. May be absent for non-token vendors.                                          |
| **Estimated vendor cost**         | Cost calculated before execution from a pinned version of configurable unit rates and planned operation counts.                       |
| **Actual recorded vendor cost**   | Cost recorded after a call from observed usage units and the pinned cost table. It is not an invoice total unless reconciled.         |

## Configurable limits

All values below are **Decision required**. None are assumed by this design.

| Control                    | Purpose                              | Enforcement point                                |
| -------------------------- | ------------------------------------ | ------------------------------------------------ |
| `max_prompt_count`         | Bounds answer fan-out                | Intake API, config freeze, worker revalidation   |
| `max_platform_count`       | Bounds provider diversity            | Config freeze, worker revalidation               |
| `max_runs_per_prompt`      | Bounds repeated measurement          | Config freeze, budget gate                       |
| `max_vendor_requests`      | Hard total outbound request cap      | Budget gate before every HTTP attempt            |
| `max_research_requests`    | Bounds research lookups              | Research operation gate                          |
| `max_judge_requests`       | Bounds model-as-judge calls          | Judge operation gate                             |
| `max_crawl_requests`       | Bounds fetched citation pages        | Crawl operation gate                             |
| `max_concurrency`          | Bounds simultaneous outbound calls   | Worker queue concurrency and per-audit semaphore |
| `max_execution_attempts`   | Bounds retries per logical operation | Attempt record and retry policy                  |
| `max_estimated_cost_cents` | Pre-execution spend ceiling          | Config freeze and checkout validation            |
| `max_actual_cost_cents`    | Runtime spend ceiling                | Budget gate before every HTTP attempt            |
| `request_timeout`          | Bounds per-request exposure          | Provider adapter                                 |
| `audit_deadline`           | Bounds total execution time          | Orchestrator and worker                          |

## Fan-out and estimate model

**Proposed** worst-case estimate for a frozen config:

```text
answer_operations = prompt_count × platform_count × runs_per_prompt
research_operations = min(requested_research, max_research_requests)
judge_operations = min(candidate_mentions, max_judge_requests)
crawl_operations = min(unique_citation_urls, max_crawl_requests)
logical_operations = answer + research + judge + crawl + report + email

estimated_cost_cents = Σ(planned_units[operation, provider] × pinned_unit_rate)
```

The estimate must use the cost-table version pinned in the frozen config. It must not fetch live pricing during execution. If any rate is missing, ambiguous, or marked stale, estimation fails and checkout is not created.

`estimated_cost_cents` must not exceed `max_estimated_cost_cents`. Commercial approval is required to ensure the cap is compatible with price and margin.

## Budget gate flow

```mermaid
flowchart TD
    A[Worker wants external request] --> B{Status still paid queued processing?}
    B -- no --> Z[Stop and mark cancelled or failed]
    B -- yes --> C{Budget counters available?}
    C -- no --> Z
    C -- yes --> D[Atomically reserve request and cost]
    D --> E{Reservation granted?}
    E -- no --> Z
    E -- yes --> F[Make one HTTP attempt]
    F --> G[Record usage, tokens, status, vendor request ID]
    G --> H[Reconcile reservation with actual units]
    H --> I{More work?}
    I -- yes --> A
    I -- no --> J[Complete operation and checkpoint]
```

## Enforcement before execution

1. **Server validation:** the intake API repeats all client validation and applies approved allowlists.
2. **Frozen configuration:** all prompts, competitors, platforms, runs, and settings are copied and hashed before checkout (`database-schema.md`).
3. **Pinned cost table:** the cost-table version is recorded in the frozen config.
4. **Estimate:** the orchestrator computes worst-case logical operations and estimated cost.
5. **Ceiling check:** execution is rejected if the estimate exceeds `max_estimated_cost_cents` or the approved price boundary.
6. **Checkout binding:** Stripe metadata contains `audit_id` and `config_hash`. Payment amount is derived from the approved price, not from mutable client input.
7. **Worker revalidation:** before claiming work, the worker recomputes the config hash and confirms the estimate and budget rows exist.
8. **Duplicate prevention:** unique `(audit_id, job_type, stage_key)` prevents two orchestrators from creating duplicate jobs.

## Enforcement during execution

- The budget gate atomically decrements `remaining_vendor_requests` and reserves cost capacity before each HTTP attempt.
- Reservations are keyed by `(job_id, logical_operation_key, http_attempt_number)`; a retry is a new paid attempt and must obtain a new reservation.
- Provider adapters receive a bounded `AbortSignal`, timeout, maximum response size, and explicit allowlisted settings.
- The worker checks `audits.status` before every reservation. Cancellation stops future reservations and aborts in-flight work.
- Per-audit concurrency and global queue concurrency are separate hard bounds. No unbounded `Promise.all` fan-out is permitted.
- If projected actual cost would exceed `max_actual_cost_cents`, the gate denies the reservation and the audit moves to `execution_failed`.
- If a vendor repeatedly rate-limits or returns transient errors, retries stop at `max_execution_attempts`; there is no queue-level whole-audit retry.
- `AUDIT_BRIGHTDATA_ENABLED` is an operator kill switch that defaults to disabled; only the explicit value `1` allows execution. The check runs before paid execution authorization, the job boundary, staged triggers, and reservations. A verified payment while disabled records `execution.deferred` instead of a job; no background process resumes it. Explicit resume requires the operator token, Bright Data preflight, and spend-policy configuration. Cancellation still stops future reservations and does not erase already recorded usage.

## Usage accounting

Every outbound attempt writes `audit_provider_usage` with:

- `logical_operation_key`: stable identity of intended work.
- `http_attempt_number`: distinguishes paid retries.
- `provider`, `operation_type`, `vendor_request_id`: vendor attribution; Bright Data stores the snapshot ID here.
- `request_count` and token counts when reported.
- HTTP status, success flag, error code, start and finish times.
- Foreign keys to audit, job, attempt, and config.

Every usage row has an estimate cost record and at most one actual cost record. Token counts are nullable because not every vendor reports them. Actual cost uses observed units and the pinned cost table; if the vendor bills on requests instead of tokens, the units reflect requests.

**Unverified assumption:** some vendors provide request IDs or idempotency keys that allow bounded reconciliation after a crash. Where unavailable, Product B must rely on strict attempt limits and must not assume a failed response was not billed.

## Cost-table governance

- Cost tables are data in `audit_cost_tables`, versioned by provider and operation type.
- Configs pin a version; historical estimates and actuals reference the same version unless an approved repricing event occurs.
- Updating a cost table never mutates a frozen config or an existing cost record.
- Missing, expired, or inconsistent rates fail closed.
- No provider prices are invented in this phase.

## Reporting and alerting

Proposed metrics:

- estimated versus recorded actual cost per audit.
- remaining request and cost budget per active audit.
- provider attempts, failures, and retry counts.
- reserve denials and `execution_failed` reasons.
- queue depth and oldest queued age.
- webhook-to-queue latency.
- report and email retry counts.

Alerts should fire before a hard cap is reached, not only after failure. Logs must include `audit_id` and operation keys but not customer email, report tokens, or raw provider responses.

## Decisions required

- Actual numeric values for every limit above.
- Relationship between price and maximum estimated cost.
- Which vendors and operations are included in the pinned cost table.
- Whether judge and crawl calls are permitted in the initial launch.
- Whether partial results may be reported when execution stops at a cap.
