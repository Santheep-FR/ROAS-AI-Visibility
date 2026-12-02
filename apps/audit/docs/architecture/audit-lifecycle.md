# Audit Lifecycle

Phase 3A design with Phase 3B and Phase 4 implementation notes. Payment and report-only transitions remain proposed; report-ready email delivery is implemented.

## Status labels

| Label                          | Meaning                                                           |
| ------------------------------ | ----------------------------------------------------------------- |
| **Verified implementation**    | Present in `apps/audit` source; cited below.                      |
| **Existing Product A pattern** | Source-verified in another app or package; context only.          |
| **Proposed**                   | Phase 3A design recommendation; not implemented and not approved. |
| **Unverified assumption**      | Needs verification before implementation.                         |
| **Decision required**          | Needs explicit approval before Phase 3B.                          |

## Verified implementation baseline

- The review screen currently ends at a checkout placeholder and has no lifecycle state (`apps/audit/src/routes/review.tsx:89-99`).
- Intake data is only in memory (`apps/audit/src/lib/audit-state.tsx:33-99`).
- Product A uses append-only prompt runs and a separate report queue, but that pipeline is not Product B lifecycle behavior (`docs/ai-context/scraping-pipeline.md:19-29`; `apps/worker/src/index.ts:68-75`).

## Phase 3B implementation

- Submission creates `draft`, freezes the execution config, and moves to `pending_payment` in one database transaction (`src/server/services/submission.ts`).
- Transition rules live in `src/server/lifecycle/rules.ts` and are seeded into `audit_status_transitions`. The service locks the audit row, checks the actor and prerequisites, increments a version, and appends an event (`src/server/services/lifecycle.ts`).
- There is no public path from `pending_payment` to `paid`. Production requires a `webhook` actor plus a `payment_verified` event, neither of which is implemented in this phase.
- Phase 4 adds one explicit development path: `AUDIT_ENV=development`, `NODE_ENV !== "production"`, `AUDIT_DEV_EXECUTION=1`, and a token of at least 32 characters allow the `developer` actor to record `dev_execution_authorized` and enter `paid` without fake payment records (`src/server/config/development.ts`, `src/server/services/authorization.ts`). Outside that environment, a stored dev event blocks execution.
- The worker moves `queued → processing`, then `processing → completed`, `execution_failed`, or cooperative `cancelled`. `report_generation_failed`, `refunded`, and payment-failure transitions remain unimplemented.
- A Bright Data snapshot that is still running moves the job back to `queued` on the same lease rather than failing the audit; the audit stays `processing` until the snapshot settles or the operation fails terminally (`src/server/services/execution.ts`).
- An unresolved trigger intent or failed vendor cancellation leaves the job in a reconciliation state with its reservation intact; no paid operation is implicitly completed or released.
- The review page shows the submitted reference, status, and persisted execution progress; it redeems the access token through a POST body and does not create checkout (`src/routes/review.tsx`).
- Completion queues one unique `audit.email` job after `getReportReadiness()` succeeds (`src/server/services/execution.ts:1056`, `src/server/email/email-delivery.ts:190`). The worker dispatches it separately from AI execution (`src/server/services/job-dispatch.ts:6`); only completeness, token issuance, and provider send state are retried (`src/server/email/email-delivery.ts:274`).
- Delivery uses a server-only Resend adapter (`src/server/email/email-provider.ts:85`), a fresh expiring report access token, and persisted report findings (`src/server/email/email-template.ts:26`). Status exposes only delivery state, never provider responses or credentials (`src/server/services/audit-status.ts:53`).

## Proposed statuses

| Status                     | Meaning                                                                         |
| -------------------------- | ------------------------------------------------------------------------------- |
| `draft`                    | Intake is in progress or has not been submitted for payment.                    |
| `pending_payment`          | Intake is validated, execution config is frozen, and a checkout session exists. |
| `payment_failed`           | Checkout failed or expired without a confirmed payment.                         |
| `paid`                     | Payment is verified; execution has not been claimed.                            |
| `queued`                   | Execution jobs have been created and are waiting for a worker.                  |
| `processing`               | AI execution, aggregation, report generation, or email dispatch is active.      |
| `completed`                | Report is ready and delivery has been queued.                                   |
| `execution_failed`         | Paid execution stopped because of a terminal validation or budget failure.      |
| `report_generation_failed` | AI results are complete but PDF generation failed.                              |
| `cancelled`                | Customer or operator stopped the audit before completion.                       |
| `refunded`                 | Payment was refunded.                                                           |

`completed` is not the same as “email delivered.” Email success is tracked independently on the unique `audit.email` job; delivery failure does not change audit status or block the PDF download.

## State diagram

```mermaid
stateDiagram-v2
    [*] --> draft
    draft --> pending_payment: submit valid intake
    draft --> cancelled: abandon
    pending_payment --> paid: verified webhook
    pending_payment --> payment_failed: failed or expired checkout
    pending_payment --> cancelled: customer cancels
    payment_failed --> pending_payment: new checkout attempt
    paid --> queued: orchestrator enqueues jobs
    paid --> cancelled: cancel before queue
    paid --> refunded: refund before queue
    queued --> processing: worker claims
    queued --> cancelled: cancel before claim
    queued --> refunded: refund before claim
    processing --> completed: results and report ready
    processing --> execution_failed: terminal execution failure
    processing --> report_generation_failed: PDF failure
    processing --> cancelled: cooperative cancellation
    processing --> refunded: refund and stop
    report_generation_failed --> processing: report-only retry
    execution_failed --> queued: approved retry with new attempt group
    completed --> refunded: post-completion refund
    cancelled --> [*]
    refunded --> [*]
```

## Permitted transitions

| From                       | To                         | Trigger                                 | Preconditions                                                                                      |
| -------------------------- | -------------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `draft`                    | `pending_payment`          | Customer submits intake                 | All server validation passes; execution config frozen; cost estimate recorded; dedupe key accepted |
| `draft`                    | `cancelled`                | Customer or operator                    | No payment session captured                                                                        |
| `pending_payment`          | `paid`                     | Stripe webhook                          | Signature valid; event recorded once; payment amount/currency/config hash match                    |
| `pending_payment`          | `payment_failed`           | Stripe webhook or expiry reconciliation | Checkout session failed or expired; no paid event for that session                                 |
| `payment_failed`           | `pending_payment`          | Customer retries checkout               | New `audit_payments` row and idempotency key; old paid event cannot reactivate the audit           |
| `pending_payment`          | `cancelled`                | Customer or operator                    | No captured payment                                                                                |
| `paid`                     | `queued`                   | Submission orchestrator                 | Frozen config hash verified; budget reservation initialized; no duplicate execution job            |
| `paid`                     | `cancelled` or `refunded`  | Operator or refund webhook              | No provider call has been reserved                                                                 |
| `queued`                   | `processing`               | Worker claim                            | Lease acquired; status still `queued`                                                              |
| `queued`                   | `cancelled` or `refunded`  | Cancellation or refund                  | No claim or worker releases claim safely                                                           |
| `processing`               | `completed`                | Orchestrator                            | All required results present; report status `ready`; email delivery queued                         |
| `processing`               | `execution_failed`         | Worker or budget gate                   | Terminal error or hard limit reached; no further external call permitted                           |
| `processing`               | `report_generation_failed` | PDF worker                              | Results complete; only PDF generation failed                                                       |
| `report_generation_failed` | `processing`               | Report-only retry                       | Retry creates only a new report job; no AI job is created                                          |
| `execution_failed`         | `queued`                   | Explicit approved retry                 | New attempt group, fresh budget check, and operator authorization                                  |
| `processing`               | `cancelled` or `refunded`  | Cancellation or refund                  | Worker observes cancellation before next budget reservation and aborts in-flight calls             |
| `completed`                | `refunded`                 | Refund webhook                          | Refund policy decision determines whether the report remains accessible                            |

All other transitions are invalid.

## How invalid transitions are prevented

All mechanisms in this section are **Proposed**.

1. **Database type:** `audits.status` uses the `audit_status` enum so unknown values cannot be written.
2. **Allowlist table:** `audit_status_transitions` stores every permitted `(from_status, to_status)` pair plus allowed actor types and preconditions.
3. **Transactional transition service:** every mutation loads the audit with `SELECT ... FOR UPDATE`, checks `version`, validates the pair, writes an `audit_events` row, then updates status. A stale `version` fails the transition.
4. **Database trigger:** a `BEFORE UPDATE OF status` trigger rejects any pair absent from the allowlist. Application-only state machines are not sufficient.
5. **Actor restrictions:** webhooks may move `pending_payment → paid` or `payment_failed`, workers may move `queued → processing` and terminal execution states, and only the orchestrator may move `paid → queued`.
6. **Payment proof:** no API client can set `paid` directly. Only signature-verified webhook handling can do so.
7. **Config proof:** leaving `draft` requires a frozen `audit_execution_configs` row and `frozen_at`.
8. **Budget proof:** leaving `paid` for `queued` requires `audit_execution_budgets` counters to be initialized and consistent with the frozen config.
9. **Cancellation cooperativeness:** cancellation writes the desired status; the worker checks it before every budget reservation and aborts in-flight calls. Already recorded external usage is not erased.
10. **Retry isolation:** `report_generation_failed → processing` may enqueue only a report job. Email delivery failure never changes `audits.status`.

## Product A lesson applied

Product A sets `process-prompt` queue retries to zero and uses a 90-minute expiry because a queue retry can repeat already billed fan-out (`apps/worker/src/jobs/process-prompt.ts:35-54`). Product B should adopt the same principle: no automatic whole-audit retries. Retries are explicit logical operations guarded by checkpoints and budgets (`worker-architecture.md`, `cost-control.md`).

## Recovery rules

- A crash while `paid` but before `queued` is recovered by an idempotent orchestration sweep that creates the missing jobs with unique `stage_key` values.
- A crash while `queued` leaves the job claimable; unique logical job keys prevent duplicate enqueue.
- A crash while `processing` is recovered by lease expiry and checkpoint resume, not by re-running paid operations.
- A missed payment webhook is recovered by bounded reconciliation against Stripe using the stored checkout session ID; the same transition service and event idempotency apply.
- A report or email failure never creates provider-call jobs.

## Decisions required

- Whether `execution_failed` is terminal by default or may be retried automatically.
- Whether a completed report remains accessible after refund.
- Cancellation and refund behavior once external calls have begun.
- Which actor may approve an `execution_failed → queued` retry.
